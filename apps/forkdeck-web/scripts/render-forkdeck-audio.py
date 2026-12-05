#!/usr/bin/env python3
"""
ForkDeck physical-modeling and modal-transient tarot foley bank.

Renders every ForkDeck sound cue offline in 64-bit float DSP and masters it dry to 48 kHz stereo OGG Vorbis
(libvorbis -q 8.0). The palette is the table's own: heavyweight 350gsm linen-finish tarot cardstock, a dark felt
table, brass turn tokens and ward plates, struck glass, parchment and stone. Nothing here is a square, sawtooth or
arcade beep; every sound is a struck, rubbed, snapped or flicked physical model:

- Hertzian contact clicks (sub-millisecond force pulse + contact noise) for card snaps, edges, detents and bites.
- Damped inharmonic eigenmodes for cardstock plates, felt-damped wood, hammered brass, iron, glass and bronze.
- Poisson micro-asperity friction beds whose slip density follows the card's velocity, with the embossed linen
  finish modulating the slip rate (the faint "zip" of a linen card sliding off a deck).
- Felt-absorbed landings: a low recoil whose stiffness relaxes, under a 1.6-2 kHz felt absorption.
- Dual-capsule nearfield micro-delay (14-34 us, clamped and audited) for width without room reverb.

Every cue is shaped to the card and combat animations in `src/styles.css` that `src/domain/PlayFx.ts` keys:
the card snap is at 0 ms (the flight stage mounts), strikes land with the 100 ms recoil, block/buff/debuff land
on the combat popup rise, and `src/domain/SoundScore.ts` schedules each cue so its key transient (listed as the
sync marker and audited below) lands on the matching frame.

Usage:
  python3 render-forkdeck-audio.py --out-dir public/audio [--manifest out.json] [--sources-md public/audio/SOURCES.md]
"""

from __future__ import annotations

import argparse
import json
import math
import subprocess
import sys
import time
from pathlib import Path
from typing import Callable, Dict, List, Optional, Sequence, Tuple

import numpy as np
import soundfile as sf
from scipy.signal import butter, resample_poly, sosfilt

SR = 48000
TAU = 2.0 * math.pi

# libsndfile's Vorbis compression_level is inverted (0.0 = q10, 1.0 = q-1): 0.20 is libvorbis quality 8.0.
VORBIS_COMPRESSION_LEVEL = 0.20

# Mastering standard shared with gallery-web's Eurorack bank and forkgame-web's foley bank.
PRE_PAD_MS = 1.6
POST_PAD_MS = 2.6
TRUE_PEAK_CEILING_DB = -3.0
LOUDNESS_WINDOW_MS = 50.0
BOX_SCOOP_HZ = 620.0
BOX_SCOOP_Q = 1.2
BOX_SCOOP_FOLEY_DB = -6.4
BOX_SCOOP_TONAL_DB = -3.8

# Audit gates (stricter than forkgame's): crisp onsets, near-zero DC.
MAX_ONSET_MS = 5.0
MAX_DC_OFFSET = 0.0005

Mode = Tuple[float, float, float]  # (frequency Hz, amplitude, decay ms)


# ---------------------------------------------------------------------------------------------------------------
# ---------------------------------------------------------------------------------------------------------------
# Filters
# ---------------------------------------------------------------------------------------------------------------


def _sos_apply(sig: np.ndarray, sos: np.ndarray) -> np.ndarray:
    if sig.ndim == 1:
        return sosfilt(sos, sig)
    return np.vstack([sosfilt(sos, ch) for ch in sig])


def highpass(sig: np.ndarray, hz: float, order: int = 2) -> np.ndarray:
    return _sos_apply(sig, butter(order, max(10.0, hz), btype="high", fs=SR, output="sos"))


def lowpass(sig: np.ndarray, hz: float, order: int = 2) -> np.ndarray:
    return _sos_apply(sig, butter(order, min(SR * 0.46, hz), btype="low", fs=SR, output="sos"))


def bandpass(sig: np.ndarray, lo_hz: float, hi_hz: float, order: int = 2) -> np.ndarray:
    lo = max(15.0, lo_hz)
    hi = min(SR * 0.46, max(lo * 1.05, hi_hz))
    return _sos_apply(sig, butter(order, [lo, hi], btype="band", fs=SR, output="sos"))


def _rbj_peaking(freq_hz: float, q: float, gain_db: float) -> np.ndarray:
    a = 10.0 ** (gain_db / 40.0)
    w0 = TAU * min(SR * 0.46, max(20.0, freq_hz)) / SR
    alpha = math.sin(w0) / (2.0 * max(0.15, q))
    c = math.cos(w0)
    b0, b1, b2 = 1.0 + alpha * a, -2.0 * c, 1.0 - alpha * a
    a0, a1, a2 = 1.0 + alpha / a, -2.0 * c, 1.0 - alpha / a
    return np.array([[b0 / a0, b1 / a0, b2 / a0, 1.0, a1 / a0, a2 / a0]], dtype=np.float64)


def _rbj_highshelf(freq_hz: float, gain_db: float, slope: float = 0.8) -> np.ndarray:
    a = 10.0 ** (gain_db / 40.0)
    w0 = TAU * min(SR * 0.46, max(40.0, freq_hz)) / SR
    c, s = math.cos(w0), math.sin(w0)
    alpha = s * 0.5 * math.sqrt((a + 1.0 / a) * (1.0 / max(0.2, slope) - 1.0) + 2.0)
    k = 2.0 * math.sqrt(a) * alpha
    b0 = a * ((a + 1.0) + (a - 1.0) * c + k)
    b1 = -2.0 * a * ((a - 1.0) + (a + 1.0) * c)
    b2 = a * ((a + 1.0) + (a - 1.0) * c - k)
    a0 = (a + 1.0) - (a - 1.0) * c + k
    a1 = 2.0 * ((a - 1.0) - (a + 1.0) * c)
    a2 = (a + 1.0) - (a - 1.0) * c - k
    return np.array([[b0 / a0, b1 / a0, b2 / a0, 1.0, a1 / a0, a2 / a0]], dtype=np.float64)


def peaking(sig: np.ndarray, freq_hz: float, q: float, gain_db: float) -> np.ndarray:
    return _sos_apply(sig, _rbj_peaking(freq_hz, q, gain_db))


def highshelf(sig: np.ndarray, freq_hz: float, gain_db: float) -> np.ndarray:
    return _sos_apply(sig, _rbj_highshelf(freq_hz, gain_db))


# ---------------------------------------------------------------------------------------------------------------
# Buffers and staging
# ---------------------------------------------------------------------------------------------------------------


def samples(sec: float) -> int:
    return max(1, int(round(sec * SR)))


def time_axis(n: int) -> np.ndarray:
    return np.arange(n, dtype=np.float64) / SR


def norm(sig: np.ndarray, peak: float = 1.0) -> np.ndarray:
    return sig * (peak / (float(np.max(np.abs(sig))) + 1e-12))


def taper(sig: np.ndarray, frac: float = 0.2) -> np.ndarray:
    """Raised-cosine damping over the last `frac` of a layer, so no layer ever stops while it still rings."""
    n = sig.shape[-1]
    k = max(2, int(n * frac))
    out = sig.copy()
    out[..., -k:] *= 0.5 + 0.5 * np.cos(np.linspace(0.0, math.pi, k))
    return out


def mixm(*parts: Tuple[np.ndarray, float]) -> np.ndarray:
    """Weighted sum of mono layers of any lengths, zero-padded to the longest."""
    n = max(a.shape[0] for a, _ in parts)
    out = np.zeros(n)
    for a, g in parts:
        out[: a.shape[0]] += a * g
    return out


def place(dst: np.ndarray, src: np.ndarray, at_sec: float, gain: float = 1.0) -> None:
    """Adds `src` (mono into mono, or stereo into stereo) into `dst` starting at `at_sec`."""
    start = int(round(at_sec * SR))
    if start < 0 or start >= dst.shape[-1]:
        return
    end = min(dst.shape[-1], start + src.shape[-1])
    if dst.ndim == 1:
        dst[start:end] += src[: end - start] * gain
    else:
        dst[:, start:end] += src[:, : end - start] * gain


CAPSULE_DELAY_US = (14.0, 34.0)
STAGE_DELAYS_US: List[float] = []


def stage(mono: np.ndarray, delay_us: float = 22.0, pan: float = 0.0, decorr: Optional[np.ndarray] = None,
          decorr_amt: float = 0.0) -> np.ndarray:
    """
    Nearfield dual-capsule pair: the far capsule hears the source `delay_us` later (clamped to the 14-34 us
    standard and logged for the audit); no room, no reverb.
    """
    delay_us = float(np.clip(delay_us, *CAPSULE_DELAY_US))
    STAGE_DELAYS_US.append(delay_us)
    n = mono.shape[0]
    idx = np.arange(n, dtype=np.float64)
    shift = delay_us * 1e-6 * SR
    left = mono.copy()
    right = np.interp(idx - shift, idx, mono, left=0.0, right=0.0)
    if decorr is not None and decorr_amt > 0.0:
        d = np.zeros(n)
        m = min(n, decorr.shape[0])
        d[:m] = decorr[:m]
        left = left + d * decorr_amt
        right = right - d * decorr_amt
    ang = (float(np.clip(pan, -1.0, 1.0)) + 1.0) * math.pi * 0.25
    return np.vstack([left * math.cos(ang) * math.sqrt(2.0), right * math.sin(ang) * math.sqrt(2.0)])


def stereo_canvas(sec: float) -> np.ndarray:
    return np.zeros((2, samples(sec)), dtype=np.float64)


# ---------------------------------------------------------------------------------------------------------------
# Physical primitives
# ---------------------------------------------------------------------------------------------------------------


def modal(modes: Sequence[Mode], dur_sec: float, rng: np.random.Generator, attack_ms: float = 0.15,
          glide_pct: float = 0.0, glide_ms: float = 3.0) -> np.ndarray:
    """Struck body: a sum of exponentially damped eigenmodes with a Hertzian rise and optional strike pitch-glide."""
    n = samples(dur_sec)
    t = time_axis(n)
    rise = 1.0 - np.exp(-t / max(4e-5, attack_ms * 1e-3))
    out = np.zeros(n)
    for freq, amp, decay_ms in modes:
        phase0 = float(rng.uniform(0.0, TAU))
        if glide_pct != 0.0:
            inst = freq * (1.0 + glide_pct * np.exp(-t / (glide_ms * 1e-3)))
            phase = phase0 + TAU * np.cumsum(inst) / SR
        else:
            phase = phase0 + TAU * freq * t
        out += amp * rise * np.exp(-t / max(0.2e-3, decay_ms * 1e-3)) * np.sin(phase)
    return taper(out, 0.25)


def click(dur_sec: float, lo_hz: float, hi_hz: float, decay_ms: float, rng: np.random.Generator,
          attack_ms: float = 0.1, impulse: float = 0.55) -> np.ndarray:
    """Hertzian contact click: a sub-millisecond force pulse plus contact noise, band-limited to the material."""
    n = samples(dur_sec)
    t = time_axis(n)
    tp = max(6e-5, attack_ms * 1e-3)
    force = ((t / tp) * np.exp(1.0 - t / tp)) ** 1.5
    force = force - 0.35 * np.exp(-(((t - 2.6 * tp) / (1.4 * tp)) ** 2))
    noise = rng.standard_normal(n) * (1.0 - np.exp(-t / tp)) * np.exp(-t / max(2.5e-4, decay_ms * 1e-3))
    raw = norm(noise) + force * impulse
    shaped = bandpass(raw, lo_hz, hi_hz, order=2) * np.exp(-t / max(5e-4, decay_ms * 1.6e-3))
    return taper(norm(shaped), 0.15)


def thump(dur_sec: float, f0: float, f1: float, decay_ms: float, glide_ms: float = 4.0,
          attack_ms: float = 0.4) -> np.ndarray:
    """Low body recoil: a damped sinusoid whose frequency relaxes as the contact stiffness drops."""
    n = samples(dur_sec)
    t = time_axis(n)
    f = f1 + (f0 - f1) * np.exp(-t / (glide_ms * 1e-3))
    out = np.sin(TAU * np.cumsum(f) / SR) * (1.0 - np.exp(-t / (attack_ms * 1e-3))) * np.exp(-t / (decay_ms * 1e-3))
    return taper(out, 0.2)


def body_noise(dur_sec: float, lo_hz: float, hi_hz: float, decay_ms: float, rng: np.random.Generator,
               attack_ms: float = 0.25) -> np.ndarray:
    n = samples(dur_sec)
    t = time_axis(n)
    raw = rng.standard_normal(n) * (1.0 - np.exp(-t / (attack_ms * 1e-3))) * np.exp(-t / (decay_ms * 1e-3))
    force = (t / 6.5e-4) * np.exp(1.0 - t / 6.5e-4)
    return taper(norm(bandpass(norm(raw) + force * 0.8, lo_hz, hi_hz) * np.exp(-t / (decay_ms * 1.3e-3))), 0.15)


def stone_impact(dur_sec: float, rng: np.random.Generator, f0: float = 130.0, f1: float = 72.0,
                 thump_decay_ms: float = 22.0, body_lo: float = 120.0, body_hi: float = 2200.0,
                 body_decay_ms: float = 9.0, knock_hz: float = 1650.0, knock_amt: float = 0.35,
                 thump_amt: float = 0.6, drive: float = 1.3) -> np.ndarray:
    """Dense, damped stone contact: broadband body + low recoil + a short hard knock. No pitched tail."""
    body = body_noise(dur_sec, body_lo, body_hi, body_decay_ms, rng)
    low = norm(thump(dur_sec, f0, f1, thump_decay_ms))
    knock = click(dur_sec, knock_hz * 0.7, knock_hz * 1.7, max(1.2, body_decay_ms * 0.25), rng, impulse=0.7)
    out = body * 0.75 + low * thump_amt + knock * knock_amt
    return norm(np.tanh(out * drive) / math.tanh(drive))


def asperity_noise(n: int, rng: np.random.Generator, density: np.ndarray | float, grain_ms: float = 0.3,
                   silky: float = 0.5) -> np.ndarray:
    """Surface friction excitation: Poisson micro-asperity slips (density per second may vary) over fine noise."""
    dens = np.broadcast_to(np.asarray(density, dtype=np.float64), (n,))
    hits = rng.random(n) < np.clip(dens / SR, 0.0, 0.45)
    imp = np.zeros(n)
    count = int(np.sum(hits))
    if count:
        imp[hits] = np.clip(rng.normal(0.0, 1.0, count), -2.4, 2.4)
    k = max(6, samples(grain_ms * 4e-3))
    kernel = np.exp(-time_axis(k) / (grain_ms * 1e-3))
    kernel /= np.sqrt(np.sum(kernel**2))
    grains = np.convolve(imp, kernel, mode="full")[:n]
    return norm(rng.standard_normal(n) * silky + grains * (1.0 - silky) * 1.5)


def friction_bed(velocity: np.ndarray, rng: np.random.Generator, lo_band: Tuple[float, float],
                 hi_band: Tuple[float, float], body_modes: Sequence[Tuple[float, float, float]],
                 density_max: float = 3200.0, silky: float = 0.45, delay_us: float = 26.0) -> np.ndarray:
    """
    Stationary-resonance sliding contact. The excitation's slip density and spectral tilt follow `velocity`
    (0..1), and the body's own resonances (peaking EQ) colour it, so nothing ever sounds like a filter sweep.
    """
    n = velocity.shape[0]
    v = np.clip(velocity, 0.0, 1.0)
    dens = 250.0 + density_max * v
    a = asperity_noise(n, rng, dens, silky=silky)
    b = asperity_noise(n, rng, dens, silky=silky)
    src = np.vstack([0.8 * a + 0.2 * b, 0.2 * a + 0.8 * b])
    low = bandpass(src, *lo_band)
    high = bandpass(src, *hi_band)
    bed = low * (0.55 + 0.45 * v)[None, :] + high * (0.15 + 0.85 * v**1.4)[None, :]
    for f, q, g in body_modes:
        bed = peaking(bed, f, q, g)
    bed *= v[None, :]
    idx = np.arange(n, dtype=np.float64)
    delay_us = float(np.clip(delay_us, *CAPSULE_DELAY_US))
    STAGE_DELAYS_US.append(delay_us)
    bed[1] = np.interp(idx - delay_us * 1e-6 * SR, idx, bed[1], left=0.0, right=0.0)
    return norm(bed)


def grit(dur_sec: float, rng: np.random.Generator, count: int, start_sec: float, spread_sec: float,
         lo_hz: float, hi_hz: float, fall: float = 3.0, pan_spread: float = 0.5,
         lowpass_curve: Optional[Tuple[float, float]] = None) -> np.ndarray:
    """Sparse stone grit or shards: individual micro-contacts, each placed in the stereo field."""
    out = stereo_canvas(dur_sec)
    for i in range(count):
        u = float(rng.random()) ** 1.25
        at = start_sec + u * spread_sec
        f_lo = lo_hz * (0.8 + 0.4 * float(rng.random()))
        f_hi = hi_hz * (0.8 + 0.4 * float(rng.random()))
        g = math.exp(-fall * u) * (0.35 + 0.65 * float(rng.random()))
        grain = click(0.012, f_lo, f_hi, 0.6 + 1.6 * float(rng.random()), rng, attack_ms=0.06, impulse=0.4)
        if lowpass_curve is not None:
            cut = lowpass_curve[0] * (lowpass_curve[1] / lowpass_curve[0]) ** u
            grain = lowpass(grain, cut)
        pan = float(rng.uniform(-pan_spread, pan_spread))
        place(out, stage(grain, 14.0 + 18.0 * float(rng.random()), pan), at, g)
    return out


def velocity_ease_out_cubic(n: int, dur_sec: float) -> np.ndarray:
    """|d/dt| of an ease-out cubic (1 - (1 - t)^3) over `dur_sec`, normalised to a peak of 1."""
    t = np.clip(time_axis(n) / dur_sec, 0.0, 1.0)
    v = 3.0 * (1.0 - t) ** 2
    v[time_axis(n) > dur_sec] = 0.0
    return v / 3.0


def velocity_ease_in_out_cubic(n: int, dur_sec: float) -> np.ndarray:
    """|d/dt| of an ease-in-out cubic over `dur_sec`, normalised to a peak of 1."""
    t = np.clip(time_axis(n) / dur_sec, 0.0, 1.0)
    v = np.where(t < 0.5, 12.0 * t**2, 3.0 * (2.0 - 2.0 * t) ** 2)
    v[time_axis(n) > dur_sec] = 0.0
    return v / 3.0


def struck_note(f0: float, dur_sec: float, rng: np.random.Generator, ratios: Sequence[float],
                amps: Sequence[float], decays_ms: Sequence[float], mallet_ms: float = 1.2,
                detune_cents: float = 0.0) -> np.ndarray:
    """A struck bar, bell or glass: modal partials, a soft-mallet rise, and optional slow beating pairs."""
    modes: List[Mode] = []
    for r, a, d in zip(ratios, amps, decays_ms):
        modes.append((f0 * r, a, d))
        if detune_cents > 0.0:
            modes.append((f0 * r * 2.0 ** (detune_cents / 1200.0), a * 0.55, d * 0.92))
    note = modal(modes, dur_sec, rng, attack_ms=mallet_ms)
    mallet = body_noise(min(dur_sec, 0.03), f0 * 0.9, min(9000.0, f0 * 7.0), 2.5, rng)
    m = np.zeros_like(note)
    m[: mallet.shape[0]] = mallet
    return taper(norm(note) + m * 0.06, 0.4)


MARIMBA = dict(ratios=(1.0, 3.93, 9.2), amps=(1.0, 0.28, 0.07), decays_ms=(620.0, 140.0, 45.0))
CELESTA = dict(ratios=(1.0, 2.76, 5.40, 8.93), amps=(1.0, 0.1, 0.035, 0.012), decays_ms=(950.0, 260.0, 90.0, 40.0))
CRYSTAL = dict(ratios=(1.0, 2.32, 4.25, 6.63), amps=(1.0, 0.26, 0.12, 0.05), decays_ms=(1150.0, 520.0, 240.0, 110.0))
BRONZE = dict(ratios=(0.5, 1.0, 1.183, 1.506, 2.0, 2.514, 2.662),
              amps=(0.55, 1.0, 0.42, 0.22, 0.32, 0.1, 0.08),
              decays_ms=(780.0, 520.0, 360.0, 260.0, 190.0, 110.0, 90.0))
WOOD = dict(ratios=(1.0, 2.58, 4.12), amps=(1.0, 0.33, 0.12), decays_ms=(42.0, 20.0, 11.0))
BRASS_BAR = dict(ratios=(1.0, 2.0, 3.0, 4.07), amps=(1.0, 0.36, 0.14, 0.05), decays_ms=(280.0, 150.0, 80.0, 40.0))


def brass_pad(freqs: Sequence[float], dur_sec: float, rng: np.random.Generator, attack_ms: float = 70.0,
              decay_ms: float = 900.0, harmonics: int = 9, bright: float = 1.25) -> np.ndarray:
    """Soft brass choir: additive harmonics with a lip-buzz rise, a gentle saturation and a warm low-pass."""
    n = samples(dur_sec)
    t = time_axis(n)
    out = np.zeros(n)
    for f in freqs:
        drift = 1.0 + 0.0009 * np.sin(TAU * (4.2 + float(rng.random())) * t + float(rng.random()) * TAU)
        phase = TAU * np.cumsum(f * drift) / SR
        for k in range(1, harmonics + 1):
            # Higher harmonics bloom later, as a brass player's tone opens up.
            open_up = 1.0 - np.exp(-t / ((attack_ms + 18.0 * k) * 1e-3))
            out += (1.0 / k**bright) * open_up * np.sin(k * phase + float(rng.random()) * TAU)
    out *= np.exp(-t / (decay_ms * 1e-3))
    out = np.tanh(norm(out) * 1.4) / math.tanh(1.4)
    return taper(lowpass(out, 3200.0, order=2), 0.35)


# ---------------------------------------------------------------------------------------------------------------
# Cue builders: each returns (stereo float64, loudness target dBFS, sync marker ms or None)
# ---------------------------------------------------------------------------------------------------------------

Cue = Tuple[np.ndarray, float]



# ---------------------------------------------------------------------------------------------------------------
# Tarot-table primitives
# ---------------------------------------------------------------------------------------------------------------

# Free-plate eigenmode ratios of a stiff rectangular card (first bending/twisting modes), measured-style spread.
CARD_PLATE_RATIOS = (1.0, 1.52, 1.94, 2.71, 3.55, 4.62)
CARD_PLATE_AMPS = (1.0, 0.72, 0.55, 0.38, 0.22, 0.12)
CARD_PLATE_DECAYS_MS = (7.5, 5.6, 4.4, 3.2, 2.3, 1.6)

# A hammered brass ward plate: inharmonic, slightly beating partials.
HAMMERED_BRASS = dict(ratios=(1.0, 1.47, 2.09, 2.56, 3.39, 4.17), amps=(1.0, 0.6, 0.42, 0.3, 0.18, 0.1),
                      decays_ms=(320.0, 220.0, 150.0, 100.0, 62.0, 40.0))


def rng_for(name: str) -> np.random.Generator:
    return np.random.default_rng(abs(hash_name(name)))


def hash_name(name: str) -> int:
    h = 2166136261
    for ch in name.encode():
        h = ((h ^ ch) * 16777619) % (1 << 32)
    return h


def cardstock_plate(f_base: float, dur_sec: float, rng: np.random.Generator, damping: float = 1.0) -> np.ndarray:
    """A 350gsm card's own body: short, dry plate modes that ring for a few milliseconds after a snap."""
    modes = [(f_base * r * float(rng.uniform(0.985, 1.015)), a, d * damping)
             for r, a, d in zip(CARD_PLATE_RATIOS, CARD_PLATE_AMPS, CARD_PLATE_DECAYS_MS)]
    return modal(modes, dur_sec, rng, attack_ms=0.08)


def linen_burst(dur_sec: float, rng: np.random.Generator, lo_hz: float, hi_hz: float, decay_ms: float,
                weave_hz: float = 1100.0) -> np.ndarray:
    """Embossed-linen fibre crackle: dense micro-slips whose rate is modulated by the weave as the card flexes."""
    n = samples(dur_sec)
    t = time_axis(n)
    weave = 0.55 + 0.45 * np.sin(TAU * weave_hz * t + float(rng.uniform(0.0, TAU))) ** 2
    raw = asperity_noise(n, rng, 9000.0 * weave, grain_ms=0.12, silky=0.35)
    env = (1.0 - np.exp(-t / 0.00012)) * np.exp(-t / (decay_ms * 1e-3))
    return taper(norm(bandpass(raw, lo_hz, hi_hz) * env), 0.2)


def card_snap(rng: np.random.Generator, f_plate: float, bright_hz: float = 9800.0, crack_lo: float = 1900.0,
              weight: float = 1.0) -> np.ndarray:
    """The heavyweight-card snap: a bending-release crack, the card's plate modes and its linen fibre crackle."""
    crack = click(0.03, crack_lo, bright_hz, 0.85, rng, attack_ms=0.06, impulse=0.72)
    plate = cardstock_plate(f_plate, 0.03, rng)
    fibre = linen_burst(0.02, rng, 3000.0, 11000.0, 2.4)
    return norm(mixm((crack, 1.0), (norm(plate), 0.42 * weight), (fibre, 0.24)))


def felt_land(rng: np.random.Generator, f0: float = 160.0, f1: float = 98.0, decay_ms: float = 16.0,
              edge: float = 0.18, felt_hz: float = 1900.0) -> np.ndarray:
    """A card or token meeting the felt: a soft low recoil, a felt-absorbed body and a faint edge contact."""
    low = norm(thump(0.1, f0, f1, decay_ms, glide_ms=3.0, attack_ms=0.6))
    body = lowpass(body_noise(0.06, 120.0, 1700.0, 5.0, rng, attack_ms=0.4), felt_hz)
    tick = click(0.012, 2400.0, 7600.0, 0.5, rng, attack_ms=0.07, impulse=0.4)
    return norm(mixm((low, 0.7), (norm(body), 0.6), (tick, edge)))


def felt_brush(dur_sec: float, rng: np.random.Generator, lo_hz: float = 1800.0, hi_hz: float = 6000.0,
               silky: float = 0.7) -> np.ndarray:
    """A card skidding a few millimetres on felt after it lands: a soft velocity hump of fibre friction."""
    n = samples(dur_sec)
    t = time_axis(n)
    hump = np.sin(math.pi * np.clip(t / dur_sec, 0.0, 1.0)) ** 2
    raw = asperity_noise(n, rng, 2600.0 * hump + 200.0, grain_ms=0.22, silky=silky)
    return norm(bandpass(raw, lo_hz, hi_hz) * hump)


def linen_slide(velocity: np.ndarray, rng: np.random.Generator, weave_min: float = 520.0,
                weave_max: float = 1450.0) -> np.ndarray:
    """
    Linen cardstock sliding over linen cardstock: a friction bed whose slip density follows the card's velocity,
    with the emboss weave modulating the slip rate at a pitch that rises with speed (the linen "zip").
    """
    n = velocity.shape[0]
    v = np.clip(velocity, 0.0, 1.0)
    weave_hz = weave_min + (weave_max - weave_min) * v
    phase = TAU * np.cumsum(weave_hz) / SR
    weave = 0.6 + 0.4 * np.sin(phase) ** 2
    dens = (300.0 + 4600.0 * v) * weave
    a = asperity_noise(n, rng, dens, grain_ms=0.16, silky=0.55)
    b = asperity_noise(n, rng, dens, grain_ms=0.16, silky=0.55)
    src = np.vstack([0.8 * a + 0.2 * b, 0.2 * a + 0.8 * b])
    low = bandpass(src, 1100.0, 3400.0)
    high = bandpass(src, 3400.0, 11500.0)
    bed = low * (0.5 + 0.5 * v)[None, :] + high * (0.2 + 0.8 * v**1.3)[None, :]
    bed = peaking(bed, 2600.0, 1.6, 2.5)
    bed = peaking(bed, 5400.0, 2.0, 2.0)
    bed *= v[None, :]
    idx = np.arange(n, dtype=np.float64)
    delay_us = 24.0
    STAGE_DELAYS_US.append(delay_us)
    bed[1] = np.interp(idx - delay_us * 1e-6 * SR, idx, bed[1], left=0.0, right=0.0)
    return norm(bed)


def wood_knock(f0: float, dur_sec: float, rng: np.random.Generator, hollow: float = 1.0,
               mallet_ms: float = 1.0, decay_scale: float = 1.0) -> np.ndarray:
    """A hollow wooden body knocked with a felted knuckle: a cavity mode under the board's own modes."""
    modes = [
        (f0, 1.0, 70.0 * decay_scale * hollow),
        (f0 * 2.33, 0.36, 30.0 * decay_scale),
        (f0 * 3.91, 0.16, 14.0 * decay_scale),
        (f0 * 5.6, 0.07, 7.0 * decay_scale),
    ]
    body = modal(modes, dur_sec, rng, attack_ms=mallet_ms)
    knuckle = body_noise(min(dur_sec, 0.04), 140.0, 1800.0, 4.5, rng, attack_ms=0.3)
    return norm(mixm((norm(body), 1.0), (knuckle, 0.35)))


# ---------------------------------------------------------------------------------------------------------------
# Cue builders: each returns a stereo float64 canvas; the bank below sets its loudness target and sync marker
# ---------------------------------------------------------------------------------------------------------------

# Card-play round-robin: tolerance-shifted plate pitch, crack band and felt landing time.
CARD_LAND_SEC = (0.030, 0.033, 0.036)


def synth_card_play(k: int) -> np.ndarray:
    """350gsm linen tarot card snapped onto the table: bend-release crack, plate modes, felt land, short skid."""
    rng = rng_for(f"card-play-{k}")
    dur = 0.17
    n = samples(dur)
    t = time_axis(n)
    out = np.zeros((2, n))
    snap = card_snap(rng, f_plate=980.0 + 55.0 * k, bright_hz=9800.0 - 300.0 * k, crack_lo=1850.0 + 90.0 * k)
    place(out, stage(snap, 18.0 + 4.0 * k, -0.05 + 0.05 * k, rng.standard_normal(snap.shape[0]) * 0.02, 0.15),
          0.0, 1.0)
    # The air the card pushes as it comes down (a few milliseconds, very quiet).
    swish_env = np.clip(t / CARD_LAND_SEC[k], 0.0, 1.0) ** 2
    swish_env[t > CARD_LAND_SEC[k]] = 0.0
    swish = bandpass(rng.standard_normal(n), 1200.0, 5200.0) * swish_env
    out += stage(norm(swish), 28.0, 0.0) * 0.05
    land = felt_land(rng, f0=165.0 - 8.0 * k, f1=98.0 - 3.0 * k, decay_ms=15.0 + 1.5 * k)
    place(out, stage(land, 26.0, 0.04), CARD_LAND_SEC[k], 0.6)
    skid = felt_brush(0.034, rng, 1800.0, 6200.0)
    place(out, stage(skid, 30.0, 0.08), CARD_LAND_SEC[k] + 0.006, 0.06)
    return out


def synth_card_draw(k: int) -> np.ndarray:
    """A card flicked off the deck: a crisp corner flick, then a silky linen-on-linen slide that eases out."""
    rng = rng_for(f"card-draw-{k}")
    dur = 0.2
    n = samples(dur)
    out = np.zeros((2, n))
    flick = norm(mixm((click(0.02, 2600.0, 10500.0, 0.6, rng, attack_ms=0.05, impulse=0.65), 1.0),
                      (norm(cardstock_plate(1320.0 + 80.0 * k, 0.02, rng, damping=0.7)), 0.3)))
    place(out, stage(flick, 16.0 + 3.0 * k, 0.1 - 0.2 * k), 0.0, 0.72)
    slide_sec = 0.14 + 0.01 * k
    velocity = velocity_ease_out_cubic(n, slide_sec) * (1.0 - np.exp(-time_axis(n) / 0.003))
    out += linen_slide(velocity, rng) * 0.5
    corner = click(0.012, 3000.0, 9000.0, 0.45, rng, attack_ms=0.06, impulse=0.5)
    place(out, stage(corner, 20.0, -0.1 + 0.2 * k), slide_sec - 0.012, 0.1)
    return out


def synth_card_hover() -> np.ndarray:
    """A fingertip brushing a card's edge: the faintest edge contact and a 45 ms linen whisper."""
    rng = rng_for("card-hover")
    dur = 0.06
    out = stereo_canvas(dur)
    edge = click(0.01, 3200.0, 10000.0, 0.35, rng, attack_ms=0.06, impulse=0.4)
    place(out, stage(edge, 16.0, 0.0), 0.0, 0.35)
    brush = felt_brush(0.046, rng, 2600.0, 10500.0, silky=0.78)
    place(out, stage(brush, 22.0, 0.05, rng.standard_normal(brush.shape[0]) * 0.2, 0.15), 0.0005, 0.85)
    return out


def strike_bite(rng: np.random.Generator, steel_hz: float, crack_lo: float) -> np.ndarray:
    """The blade's bite: a steel contact click, steel edge modes and the parchment it cuts."""
    steel = click(0.03, crack_lo, 11500.0, 0.5, rng, attack_ms=0.05, impulse=0.82)
    ring = modal(((steel_hz, 0.5, 5.0), (steel_hz * 1.5, 0.35, 3.5), (steel_hz * 2.2, 0.2, 2.2),
                  (steel_hz * 2.89, 0.1, 1.5)), 0.03, rng, attack_ms=0.05)
    parchment = linen_burst(0.03, rng, 1400.0, 6500.0, 6.0, weave_hz=780.0)
    return norm(mixm((steel, 1.0), (norm(ring), 0.33), (parchment, 0.5)))


def synth_hit_light() -> np.ndarray:
    """A clean strike: steel bite through parchment into a solid wooden body, damped, no tail."""
    rng = rng_for("hit-light")
    dur = 0.16
    out = stereo_canvas(dur)
    bite = strike_bite(rng, 3150.0, 2800.0)
    place(out, stage(bite, 20.0, 0.08), 0.0, 0.8)
    body = stone_impact(0.12, rng, f0=210.0, f1=128.0, thump_decay_ms=22.0, body_lo=180.0, body_hi=2400.0,
                        body_decay_ms=7.0, knock_hz=1500.0, knock_amt=0.3, thump_amt=0.6, drive=1.25)
    place(out, stage(body, 24.0, 0.04), 0.0006, 0.85)
    return out


def synth_hit_heavy() -> np.ndarray:
    """A lethal strike: a bigger bite, a heavy wooden body and a deep chest resonance, with parchment debris."""
    rng = rng_for("hit-heavy")
    dur = 0.46
    n = samples(dur)
    t = time_axis(n)
    out = np.zeros((2, n))
    bite = strike_bite(rng, 2620.0, 2200.0)
    place(out, stage(bite, 20.0, 0.06), 0.0, 0.8)
    body = stone_impact(0.2, rng, f0=172.0, f1=96.0, thump_decay_ms=32.0, body_lo=150.0, body_hi=2200.0,
                        body_decay_ms=9.0, knock_hz=1300.0, knock_amt=0.3, thump_amt=0.7, drive=1.35)
    place(out, stage(body, 24.0, 0.03), 0.0006, 0.9)
    chest = norm(mixm(
        (norm(thump(0.42, 96.0, 52.0, 85.0, glide_ms=10.0, attack_ms=0.8)), 0.85),
        (norm(modal(((82.0, 0.6, 120.0), (164.0 * 1.08, 0.25, 60.0), (291.0, 0.15, 35.0)), 0.42, rng,
                    attack_ms=0.9)), 0.5),
        (norm(bandpass(rng.standard_normal(n), 50.0, 500.0) * np.exp(-t / 0.03)), 0.35),
    ))
    chest = np.tanh(chest * 1.4) / math.tanh(1.4)
    place(out, stage(chest, 30.0, 0.0, rng.standard_normal(chest.shape[0]) * 0.01, 0.2), 0.001, 0.75)
    debris = grit(0.3, rng, 6, 0.02, 0.12, 2000.0, 7000.0, fall=2.6, pan_spread=0.45)
    out[:, : debris.shape[1]] += debris * 0.14
    return out


def synth_block() -> np.ndarray:
    """A ward raised: a hammer on a hammered-brass plate with an iron clink, palm-damped after its first bloom."""
    rng = rng_for("block")
    dur = 0.6
    n = samples(dur)
    t = time_axis(n)
    out = np.zeros((2, n))
    hammer = click(0.02, 2000.0, 8800.0, 0.7, rng, attack_ms=0.06, impulse=0.75)
    place(out, stage(hammer, 16.0, -0.1), 0.0, 0.5)
    plate = struck_note(1108.73, dur, rng, mallet_ms=0.5, detune_cents=3.5, **HAMMERED_BRASS)
    plate = plate * np.where(t < 0.11, 1.0, np.exp(-(t - 0.11) / 0.09))
    place(out, stage(norm(plate), 24.0, -0.1, rng.standard_normal(n) * 0.01, 0.2), 0.0004, 0.62)
    clink = modal(((3320.0, 0.4, 9.0), (4870.0, 0.3, 6.0), (6410.0, 0.15, 4.0)), 0.04, rng, attack_ms=0.05)
    place(out, stage(norm(clink), 18.0, 0.05), 0.0008, 0.22)
    thud = norm(thump(0.08, 180.0, 120.0, 14.0, glide_ms=3.0))
    place(out, stage(thud, 26.0, 0.0), 0.0, 0.28)
    return out


def synth_buff() -> np.ndarray:
    """Luminous struck glass: three soft-mallet glasses (E6, B6, E7) and a faint bowed-glass harmonic shimmer."""
    rng = rng_for("buff")
    dur = 0.95
    n = samples(dur)
    t = time_axis(n)
    out = np.zeros((2, n))
    for at, f, gain, pan in ((0.0, 1318.51, 0.7, -0.12), (0.045, 1975.53, 0.5, 0.12), (0.09, 2637.02, 0.28, 0.0)):
        glass = struck_note(f, dur - at, rng, mallet_ms=1.4, **CRYSTAL)
        place(out, stage(norm(glass), 20.0, pan), at, gain)
    shimmer = np.zeros(n)
    for f, a in ((2637.02, 1.0), (3951.07, 0.6), (5274.04, 0.35)):
        shimmer += a * np.sin(TAU * f * t + float(rng.uniform(0.0, TAU)))
    shimmer *= (1.0 + 0.35 * np.sin(TAU * 6.5 * t)) * (1.0 - np.exp(-t / 0.06)) * np.exp(-t / 0.35)
    out += stage(norm(shimmer), 30.0, 0.0, rng.standard_normal(n) * 0.2, 0.15) * 0.05
    return out


def synth_debuff() -> np.ndarray:
    """A dry low whisper: a soft stone tock, a darkening parchment rub, and a little stone grit settling."""
    rng = rng_for("debuff")
    dur = 0.36
    n = samples(dur)
    t = time_axis(n)
    out = np.zeros((2, n))
    tock = lowpass(stone_impact(0.06, rng, f0=150.0, f1=96.0, thump_decay_ms=11.0, body_lo=140.0, body_hi=1600.0,
                                body_decay_ms=5.0, knock_hz=1100.0, knock_amt=0.2, thump_amt=0.5), 2500.0)
    place(out, stage(norm(tock), 22.0, 0.05), 0.0, 0.55)
    rise = 1.0 - np.exp(-t / 0.03)
    fall = np.clip(1.0 - t / 0.27, 0.0, 1.0) ** 1.6
    velocity = rise * fall
    rub = friction_bed(velocity, rng, (220.0, 1400.0), (1400.0, 4200.0), ((900.0, 1.2, -2.0), (2300.0, 2.0, 2.0)),
                       density_max=1800.0, silky=0.62, delay_us=26.0)
    rub = rub * (1.0 - 0.55 * np.clip(t / 0.27, 0.0, 1.0))[None, :]
    out += lowpass(rub, 3600.0) * 0.5
    out += grit(dur, rng, 7, 0.05, 0.22, 1200.0, 4200.0, fall=2.5, pan_spread=0.4) * 0.2
    return out


RIFFLE_SETTLE_SEC = 0.186


def synth_rewind() -> np.ndarray:
    """A reverse riffle: thumb grabs the deck edge, card edges flick back faster and louder, the deck squares home."""
    rng = rng_for("rewind")
    dur = 0.27
    n = samples(dur)
    t = time_axis(n)
    out = np.zeros((2, n))
    grab = click(0.02, 2400.0, 8800.0, 0.8, rng, attack_ms=0.06, impulse=0.55)
    place(out, stage(grab, 16.0, 0.12), 0.0, 0.34)
    # Reverse air: a riffle's draught swelling toward the settle (the riffle played backwards).
    p = np.clip(t / RIFFLE_SETTLE_SEC, 0.0, 1.0)
    swell = (np.exp(3.0 * p) - 1.0) / (math.exp(3.0) - 1.0)
    swell[t > RIFFLE_SETTLE_SEC] = 0.0
    air = bandpass(asperity_noise(n, rng, 5000.0, grain_ms=0.18, silky=0.72), 1600.0, 7200.0) * (0.1 + swell)
    out += stage(norm(air), 28.0, 0.0, rng.standard_normal(n) * 0.3, 0.2) * 0.2
    # Card edges flicking back: gaps shrink from 22 ms toward 6 ms, each edge a little louder, sweeping right-left.
    at = 0.018
    gap = 0.022
    while at < RIFFLE_SETTLE_SEC - 0.012:
        u = at / RIFFLE_SETTLE_SEC
        edge = norm(mixm((click(0.012, 2200.0, 9500.0, 0.45, rng, attack_ms=0.05, impulse=0.55), 1.0),
                         (norm(cardstock_plate(1500.0 + 300.0 * float(rng.random()), 0.012, rng, 0.5)), 0.25)))
        place(out, stage(edge, 14.0 + 10.0 * float(rng.random()), 0.3 - 0.6 * u), at, 0.08 + 0.22 * u**1.3)
        at += gap
        gap = max(0.006, gap * 0.84)
    # The deck squares home: a stack knock with a paper-plate crack on top.
    stack = norm(mixm((norm(thump(0.06, 235.0, 160.0, 10.0)), 0.6),
                      (body_noise(0.05, 300.0, 3500.0, 4.0, rng), 0.6),
                      (card_snap(rng, 1180.0, 9000.0, 2200.0, weight=0.7), 0.7)))
    place(out, stage(stack, 18.0, -0.25), RIFFLE_SETTLE_SEC, 0.62)
    return out


FORWARD_SEAT_SEC = 0.118


def synth_forward() -> np.ndarray:
    """A neat forward step: one crisp card snap, a few card edges riffling forward and slowing, a light seat."""
    rng = rng_for("forward")
    dur = 0.22
    out = stereo_canvas(dur)
    snap = card_snap(rng, 1240.0, 10200.0, 2300.0, weight=0.8)
    place(out, stage(snap, 16.0, -0.15), 0.0, 0.5)
    # The card's weight under the snap: a short felt-damped body so the step reads as a card, not a click.
    body = felt_land(rng, f0=200.0, f1=140.0, decay_ms=11.0, edge=0.2, felt_hz=2400.0)
    place(out, stage(body, 22.0, -0.1), 0.0015, 0.5)
    at = 0.018
    gap = 0.014
    for i in range(4):
        edge = norm(mixm((click(0.012, 3000.0, 10500.0, 0.42, rng, attack_ms=0.05, impulse=0.55), 1.0),
                         (norm(cardstock_plate(1450.0 + 120.0 * i, 0.012, rng, 0.5)), 0.3)))
        place(out, stage(edge, 14.0 + 6.0 * i, -0.15 + 0.12 * i), at, 0.24 * (1.0 - 0.18 * i))
        at += gap
        gap *= 1.35
    seat = norm(mixm((click(0.02, 3200.0, 9800.0, 0.5, rng, attack_ms=0.05, impulse=0.6), 1.0),
                     (felt_land(rng, f0=210.0, f1=150.0, decay_ms=8.0, edge=0.3), 0.5)))
    place(out, stage(seat, 18.0, 0.25), FORWARD_SEAT_SEC, 0.26)
    return out


def synth_solver_done() -> np.ndarray:
    """The line is proved: a delicate brass detent, five cards settling into a spread, a faint brass ping."""
    rng = rng_for("solver-done")
    dur = 0.42
    out = stereo_canvas(dur)
    detent = norm(mixm((click(0.02, 2600.0, 10500.0, 0.55, rng, attack_ms=0.05, impulse=0.75), 1.0),
                       (norm(modal(((2093.0, 0.5, 14.0), (3380.0, 0.3, 8.0), (5240.0, 0.14, 4.5)), 0.03, rng)), 0.4)))
    place(out, stage(detent, 16.0, 0.0), 0.0, 0.7)
    ping = struck_note(2093.0, 0.36, rng, mallet_ms=0.8, **BRASS_BAR)
    place(out, stage(norm(ping), 22.0, 0.0), 0.004, 0.12)
    for i, at in enumerate((0.03, 0.052, 0.071, 0.088, 0.103)):
        card = norm(mixm((lowpass(click(0.014, 900.0, 4800.0, 0.6, rng, attack_ms=0.07, impulse=0.5), 5200.0), 1.0),
                         (norm(thump(0.03, 220.0, 170.0, 5.0)), 0.35)))
        place(out, stage(card, 18.0 + 3.0 * i, -0.35 + 0.175 * i), at, 0.3 - 0.03 * i)
    return out


TOKEN_LAND_SEC = 0.072


def synth_end_turn() -> np.ndarray:
    """A brass-rimmed wooden turn token flipped onto the felt: thumb flick, a short spin, a solid land, a wobble."""
    rng = rng_for("end-turn")
    dur = 0.3
    n = samples(dur)
    t = time_axis(n)
    out = np.zeros((2, n))
    flick = norm(mixm((click(0.02, 2400.0, 9800.0, 0.6, rng, attack_ms=0.05, impulse=0.7), 1.0),
                      (norm(modal(((1870.0, 0.4, 12.0), (3140.0, 0.3, 7.0), (4650.0, 0.15, 4.0)), 0.03, rng)), 0.35)))
    place(out, stage(flick, 16.0, -0.12), 0.0, 0.55)
    spin = np.clip(t / TOKEN_LAND_SEC, 0.0, 1.0)
    air_env = np.sin(math.pi * spin) ** 2 * (1.0 + 0.5 * np.sin(TAU * 38.0 * t))
    air_env[t > TOKEN_LAND_SEC] = 0.0
    air = bandpass(rng.standard_normal(n), 1500.0, 5000.0) * air_env
    out += stage(norm(air), 28.0, 0.0) * 0.04
    wood = modal(((960.0, 0.5, 16.0), (1720.0, 0.3, 9.0), (2680.0, 0.15, 5.0)), 0.06, rng, attack_ms=0.1)
    land = norm(mixm((felt_land(rng, f0=175.0, f1=112.0, decay_ms=20.0, edge=0.25, felt_hz=2000.0), 1.0),
                     (norm(wood), 0.38)))
    place(out, stage(land, 22.0, 0.05), TOKEN_LAND_SEC, 0.92)
    for at, gain in ((0.095, 0.24), (0.112, 0.15), (0.124, 0.09), (0.132, 0.05)):
        tap = norm(mixm((felt_land(rng, f0=240.0, f1=180.0, decay_ms=6.0, edge=0.4, felt_hz=2600.0), 1.0),
                        (norm(wood[: samples(0.02)]), 0.25)))
        place(out, stage(tap, 22.0, 0.08), at, gain)
    return out


def synth_win() -> np.ndarray:
    """Exact lethal: a struck low bronze bowl and a blooming dark-gold brass chord, with glass sparkle above."""
    rng = rng_for("win")
    dur = 2.4
    n = samples(dur)
    t = time_axis(n)
    out = np.zeros((2, n))
    seal = norm(mixm((norm(thump(0.14, 120.0, 70.0, 30.0, glide_ms=6.0)), 0.7),
                     (card_snap(rng, 1020.0, 8800.0, 1900.0, weight=0.6), 0.45)))
    place(out, stage(seal, 22.0, 0.0), 0.0, 0.42)
    bowl = struck_note(146.83, dur, rng, mallet_ms=2.4, detune_cents=2.0, **BRONZE)
    place(out, stage(norm(bowl), 30.0, 0.0, rng.standard_normal(n) * 0.01, 0.2), 0.002, 0.48)
    pad = brass_pad((73.42, 146.83, 220.0, 293.66, 369.99, 440.0), 2.2, rng, attack_ms=120.0, decay_ms=1100.0,
                    harmonics=8, bright=1.35)
    place(out, stage(norm(pad), 26.0, 0.0, rng.standard_normal(pad.shape[0]) * 0.02, 0.3), 0.01, 0.4)
    for at, f, pan in ((0.12, 880.0, -0.22), (0.19, 1174.66, 0.22), (0.26, 1479.98, -0.1), (0.34, 1760.0, 0.12)):
        glass = struck_note(f, 1.3, rng, mallet_ms=1.0, **CRYSTAL)
        place(out, stage(norm(glass), 18.0, pan), at, 0.2)
    air = bandpass(rng.standard_normal(n), 6000.0, 12000.0)
    air *= (1.0 - np.exp(-t / 0.3)) * np.exp(-t / 0.7) * (1.0 + 0.3 * np.sin(TAU * 4.7 * t))
    out += stage(norm(air), 30.0, 0.0, rng.standard_normal(n) * 0.6, 0.35) * 0.02
    return out


def synth_loss() -> np.ndarray:
    """A dead end: a muted low knock on a hollow wooden box, then a softer, lower one."""
    rng = rng_for("loss")
    dur = 0.44
    out = stereo_canvas(dur)
    for at, f0, gain, pan in ((0.0, 138.59, 1.0, -0.05), (0.17, 116.54, 0.62, 0.05)):
        knock = lowpass(wood_knock(f0, 0.26, rng, hollow=1.2, mallet_ms=1.1), 2600.0)
        place(out, stage(norm(knock), 22.0, pan), at, gain)
    return out


def synth_deny() -> np.ndarray:
    """Not allowed: a soft, damped tap on a felted wooden block."""
    rng = rng_for("deny")
    out = stereo_canvas(0.1)
    wood = struck_note(233.08, 0.09, rng, mallet_ms=1.0, ratios=(1.0, 2.58, 4.12), amps=(1.0, 0.28, 0.08),
                       decays_ms=(28.0, 13.0, 7.0))
    tap = stone_impact(0.06, rng, f0=200.0, f1=140.0, thump_decay_ms=10.0, body_lo=180.0, body_hi=2200.0,
                       body_decay_ms=4.5, knock_hz=1300.0, knock_amt=0.25, thump_amt=0.45)
    place(out, stage(lowpass(norm(mixm((norm(wood), 1.0), (tap, 0.6))), 3000.0), 20.0, 0.0), 0.0)
    return out


def synth_tick() -> np.ndarray:
    """A micro detent: a feather-light steel ball seating in a brass detent, for puzzle and mode switches."""
    rng = rng_for("tick")
    out = stereo_canvas(0.02)
    tick = click(0.015, 3400.0, 10500.0, 0.5, rng, attack_ms=0.05, impulse=0.6)
    body = modal(((2780.0, 0.4, 2.4), (4630.0, 0.2, 1.5)), 0.015, rng)
    place(out, stage(norm(tick + norm(body) * 0.35), 16.0, 0.0), 0.0)
    return out


# ---------------------------------------------------------------------------------------------------------------
# The bank
# ---------------------------------------------------------------------------------------------------------------


class Spec:
    def __init__(self, build: Callable[[], np.ndarray], loudness: float, role: str,
                 marker_ms: Optional[float] = None, tonal: bool = False) -> None:
        self.build = build
        self.loudness = loudness
        self.role = role
        self.marker_ms = marker_ms
        self.tonal = tonal


def _bank() -> Dict[str, Spec]:
    bank: Dict[str, Spec] = {}
    for k in range(3):
        bank[f"card-play-{k}"] = Spec(
            lambda k=k: synth_card_play(k), -22.0,
            f"350gsm linen tarot card snap + soft felt land at {CARD_LAND_SEC[k] * 1000:.0f} ms + skid"
            f" (round-robin {'ABC'[k]})", CARD_LAND_SEC[k] * 1000.0)
    for k in range(2):
        bank[f"card-draw-{k}"] = Spec(lambda k=k: synth_card_draw(k), -26.0,
                                      f"Corner flick + silky linen-on-linen slide off the deck (round-robin {'AB'[k]})",
                                      0.0)
    bank["card-hover"] = Spec(synth_card_hover, -36.0, "Feather-quiet fingertip brush along a card edge", 0.0)
    bank["hit-light"] = Spec(synth_hit_light, -21.0, "Steel bite through parchment into a solid wooden body", 0.0)
    bank["hit-heavy"] = Spec(synth_hit_heavy, -19.0,
                             "Lethal/heavy strike: bigger bite, heavy wood body, deep chest resonance, debris", 0.0)
    bank["block"] = Spec(synth_block, -23.0, "Hammer on a hammered-brass ward plate + iron clink, palm-damped", 0.0,
                         tonal=True)
    bank["buff"] = Spec(synth_buff, -25.0, "Soft-mallet struck glass (E6, B6, E7) + bowed-glass harmonic shimmer", 0.0,
                        tonal=True)
    bank["debuff"] = Spec(synth_debuff, -26.0, "Dry low stone tock + darkening parchment whisper + stone grit", 0.0)
    bank["rewind"] = Spec(synth_rewind, -25.0,
                          f"Reverse tarot riffle: edge grab, accelerating flicks, deck squares home at"
                          f" {RIFFLE_SETTLE_SEC * 1000:.0f} ms", RIFFLE_SETTLE_SEC * 1000.0)
    bank["forward"] = Spec(synth_forward, -25.0,
                           f"Neat forward card snap + slowing forward riffle + light seat at"
                           f" {FORWARD_SEAT_SEC * 1000:.0f} ms", 0.0)
    bank["solver-done"] = Spec(synth_solver_done, -26.0,
                               "Delicate brass detent + five-card spread settling + faint brass ping", 0.0)
    bank["end-turn"] = Spec(synth_end_turn, -23.0,
                            f"Brass-rimmed wooden turn token: thumb flick, spin, felt land at"
                            f" {TOKEN_LAND_SEC * 1000:.0f} ms, wobble settle", TOKEN_LAND_SEC * 1000.0)
    bank["win"] = Spec(synth_win, -20.0,
                       "Struck low bronze bowl + blooming dark-gold brass chord (D) + A5-D6-F#6-A6 glass sparkle", 0.0, tonal=True)
    bank["loss"] = Spec(synth_loss, -24.0, "Muted low knocks on a hollow wooden box (dead end)", 0.0, tonal=True)
    bank["deny"] = Spec(synth_deny, -27.0, "Soft damped tap on a felted wooden block", 0.0)
    bank["tick"] = Spec(synth_tick, -30.0, "Micro brass-detent tick for puzzle and mode switches", 0.0)
    return bank


BANK = _bank()


# ---------------------------------------------------------------------------------------------------------------
# Mastering, encoding, audit
# ---------------------------------------------------------------------------------------------------------------


def true_peak_db(audio: np.ndarray) -> float:
    peak = max(float(np.max(np.abs(resample_poly(ch, 4, 1)))) for ch in audio)
    return 20.0 * math.log10(peak + 1e-12)


def momentary_db(audio: np.ndarray) -> float:
    """Loudest 50 ms window RMS (both channels): a short-term loudness that suits one-shot foley."""
    mono_sq = np.mean(audio.astype(np.float64) ** 2, axis=0)
    w = max(1, samples(LOUDNESS_WINDOW_MS * 1e-3))
    if mono_sq.shape[0] <= w:
        return 10.0 * math.log10(float(np.mean(mono_sq)) + 1e-20)
    c = np.concatenate([[0.0], np.cumsum(mono_sq)])
    win = (c[w:] - c[:-w]) / w
    return 10.0 * math.log10(float(np.max(win)) + 1e-20)


def master(audio: np.ndarray, spec: Spec) -> Tuple[np.ndarray, bool]:
    """Dry mastering: DC removal, sub-rumble HPF, boxy 450-800 Hz scoop, air ceiling, edge fades, loudness, TP."""
    sig = audio.astype(np.float64).copy()
    sig -= np.mean(sig, axis=1, keepdims=True)
    sig = highpass(sig, 38.0)
    sig = peaking(sig, BOX_SCOOP_HZ, BOX_SCOOP_Q, BOX_SCOOP_TONAL_DB if spec.tonal else BOX_SCOOP_FOLEY_DB)
    sig = highshelf(sig, 6200.0, 0.8)
    sig = lowpass(sig, 15500.0)
    sig -= np.mean(sig, axis=1, keepdims=True)
    n = sig.shape[1]
    fi = min(samples(0.2e-3), max(2, n // 10))
    sig[:, :fi] *= 0.5 - 0.5 * np.cos(np.linspace(0.0, math.pi, fi))
    fo = min(samples(40e-3), max(4, n // 5))
    sig[:, -fo:] *= 0.5 + 0.5 * np.cos(np.linspace(0.0, math.pi, fo))
    sig[:, 0] = 0.0
    sig[:, -1] = 0.0
    gain_db = spec.loudness - momentary_db(sig)
    limited = False
    tp_after = true_peak_db(sig) + gain_db
    if tp_after > TRUE_PEAK_CEILING_DB:
        gain_db -= tp_after - TRUE_PEAK_CEILING_DB
        limited = True
    sig *= 10.0 ** (gain_db / 20.0)
    sig32 = np.clip(sig, -0.97, 0.97).astype(np.float32)
    sig32 -= np.mean(sig32, axis=1, keepdims=True).astype(np.float32)
    pre = np.zeros((2, samples(PRE_PAD_MS * 1e-3)), dtype=np.float32)
    post = np.zeros((2, samples(POST_PAD_MS * 1e-3)), dtype=np.float32)
    return np.ascontiguousarray(np.concatenate([pre, sig32, post], axis=1)), limited


def encode_ogg(path: Path, audio: np.ndarray) -> None:
    sf.write(str(path), np.ascontiguousarray(audio.T), SR, format="OGG", subtype="VORBIS",
             compression_level=VORBIS_COMPRESSION_LEVEL)


def probe_bitrate_kbps(path: Path) -> int:
    try:
        out = subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "stream=bit_rate", "-of",
                                       "default=nw=1:nk=1", str(path)], text=True, timeout=5).strip()
        return int(round(int(out) / 1000.0))
    except Exception:
        return 0


def transient_near(env_db: np.ndarray, hop_ms: float, target_ms: float, window_ms: float = 15.0) -> float:
    """Time of the strongest energy rise (onset flux) within `window_ms` of `target_ms`."""
    flux = np.maximum(0.0, np.diff(env_db, prepend=env_db[0]))
    lo = max(0, int((target_ms - window_ms) / hop_ms))
    hi = min(flux.shape[0], int((target_ms + window_ms) / hop_ms) + 1)
    if hi <= lo:
        return float("nan")
    return float(lo + int(np.argmax(flux[lo:hi]))) * hop_ms


def capsule_delay_us(aud: np.ndarray, onset: int, window_ms: float = 20.0, up: int = 32) -> float:
    """Measured inter-capsule delay at the onset: the right channel's lag behind the left, by upsampled xcorr."""
    end = min(aud.shape[1], onset + samples(window_ms * 1e-3))
    # Above 1 kHz the lag is resolvable to a microsecond; a low knock's long period would smear it.
    edge = highpass(aud[:, onset:end], 1000.0, order=4)
    left = resample_poly(edge[0], up, 1)
    right = resample_poly(edge[1], up, 1)
    max_lag = int(math.ceil(60e-6 * SR * up))
    best_lag, best = 0, -float("inf")
    for lag in range(-max_lag, max_lag + 1):
        if lag >= 0:
            score = float(np.dot(left[: left.shape[0] - lag], right[lag:]))
        else:
            score = float(np.dot(left[-lag:], right[: right.shape[0] + lag]))
        if score > best:
            best, best_lag = score, lag
    return best_lag / (SR * up) * 1e6


def inspect_ogg(path: Path, spec: Spec, limited: bool, stage_delays: Sequence[float]) -> dict:
    data, sr = sf.read(str(path), dtype="float32", always_2d=True)
    aud = data.T.astype(np.float64)
    n = aud.shape[1]
    env = np.max(np.abs(aud), axis=0)
    pk = float(np.max(env)) + 1e-12
    above = np.flatnonzero(env >= pk * 10.0 ** (-30.0 / 20.0))
    onset = int(above[0]) if above.size else 0
    onset_ms = float(onset) / sr * 1000.0
    mono = np.mean(aud, axis=0)
    n_fft = max(8192, 1 << (n - 1).bit_length())
    spec_pow = np.abs(np.fft.rfft(mono, n=n_fft)) ** 2
    freqs = np.fft.rfftfreq(n_fft, 1.0 / sr)
    tot = float(np.sum(spec_pow)) + 1e-12

    def band(lo: float, hi: float) -> float:
        return float(np.sum(spec_pow[(freqs >= lo) & (freqs < hi)])) / tot * 100.0

    amp = np.sqrt(spec_pow)
    hop = samples(0.5e-3)
    frames = np.array([np.sqrt(np.mean(mono[i : i + hop * 2] ** 2) + 1e-14) for i in range(0, n - hop * 2, hop)])
    env_db = 20.0 * np.log10(frames + 1e-9)
    marker = None
    if spec.marker_ms is not None and spec.marker_ms > 0.0:
        marker = transient_near(env_db, 0.5, spec.marker_ms + PRE_PAD_MS) - PRE_PAD_MS
    return {
        "file": path.name,
        "bytes": path.stat().st_size,
        "sampleRate": sr,
        "channels": aud.shape[0],
        "bitrateKbps": probe_bitrate_kbps(path),
        "durationMs": round(n / sr * 1000.0, 1),
        "onsetMs": round(onset_ms, 2),
        "rmsDBFS": round(20.0 * math.log10(float(np.sqrt(np.mean(aud**2))) + 1e-12), 2),
        "momentaryDBFS": round(momentary_db(aud), 2),
        "loudnessTargetDBFS": spec.loudness,
        "truePeakLimited": limited,
        "truePeakDBTP": round(true_peak_db(aud), 2),
        "dcOffsetAbs": round(float(max(abs(np.mean(aud[0])), abs(np.mean(aud[1])))), 6),
        "clippedSamples": int(np.sum(np.abs(aud) >= 0.99)),
        "edgeMaxAbs": round(float(max(np.max(np.abs(aud[:, :4])), np.max(np.abs(aud[:, -4:])))), 5),
        "centroidHz": round(float(np.sum(freqs * amp) / (np.sum(amp) + 1e-12)), 0),
        "energyLowPct": round(band(40.0, 400.0), 1),
        "energyBoxPct": round(band(450.0, 800.0), 1),
        "energy25to6kPct": round(band(2500.0, 6000.0), 1),
        "energyGt6kPct": round(band(6000.0, sr / 2.0), 1),
        "capsuleDelayDesignUs": [round(min(stage_delays), 1), round(max(stage_delays), 1)],
        "capsuleDelayMeasuredUs": round(capsule_delay_us(aud, onset), 1),
        "markerDesignMs": spec.marker_ms,
        "markerMeasuredMs": None if marker is None else round(marker, 1),
        "tonal": spec.tonal,
        "role": spec.role,
    }


def write_sources_md(path: Path, cues: Dict[str, dict], summary: dict) -> None:
    lines = [
        "# ForkDeck Audio Bank — Physical-Modeling Tarot Foley",
        "",
        "Every cue here is synthesised offline by `scripts/render-forkdeck-audio.py` from physical and modal models"
        " (64-bit float DSP; no recordings, no third-party samples, no square, sawtooth or arcade-beep oscillators)"
        " and mastered dry to **48 kHz stereo OGG Vorbis** (`libvorbis -q 8.0`). Re-render with:",
        "",
        "```sh",
        "python3 apps/forkdeck-web/scripts/render-forkdeck-audio.py --out-dir apps/forkdeck-web/public/audio \\",
        "  --sources-md apps/forkdeck-web/public/audio/SOURCES.md",
        "```",
        "",
        "## Acoustic standard",
        "",
        "- **Materials**: heavyweight 350gsm linen-finish tarot cardstock (plate eigenmodes + embossed-weave fibre"
        " crackle), a dark felt table (felt-absorbed recoil), brass turn tokens and ward plates, struck glass,"
        " parchment, stone and hollow wood. Nothing is a retro arcade beep.",
        f"- **Dry nearfield staging**: a dual-capsule micro-delay clamped to {CAPSULE_DELAY_US[0]:.0f}–"
        f"{CAPSULE_DELAY_US[1]:.0f} µs (every layer's design delay is logged and audited below, next to the delay"
        " measured by upsampled cross-correlation at the onset) plus light transient decorrelation: tactile width,"
        " no room, no reverb, no slap.",
        f"- **Spectral balance**: the boxy 450–800 Hz band is scooped ({BOX_SCOOP_FOLEY_DB:.1f} dB at"
        f" {BOX_SCOOP_HZ:.0f} Hz, Q {BOX_SCOOP_Q:.1f}; {BOX_SCOOP_TONAL_DB:.1f} dB on tonal cues), sub-rumble below"
        " 38 Hz is removed, and a 15.5 kHz ceiling keeps the air smooth.",
        f"- **Loudness calibration**: each cue is set to a role target on its loudest {LOUDNESS_WINDOW_MS:.0f} ms"
        f" window (the feather-quiet hover lowest, verdicts loudest) under a {TRUE_PEAK_CEILING_DB:.1f} dBTP true-peak"
        " ceiling, so `SoundEngine` plays every cue at near-unity gain.",
        f"- **Transients**: every onset is under {MAX_ONSET_MS:.0f} ms (first sample within 30 dB of the peak), with"
        f" |DC| ≤ {MAX_DC_OFFSET} and zero clipped samples.",
        "- **Synchronisation**: each cue's key transient is at its sync marker; `src/domain/SoundScore.ts` schedules"
        " it against the PlayFx animation clock (`FxTiming` in `src/domain/PlayFx.ts`, mirrored by `styles.css`):"
        " card snap at the flight's mount, strikes on the 100 ms recoil, block/buff/debuff on the combat popup rise."
        " The audit measures the strongest onset within ±15 ms of each marker in the encoded file.",
        "- **Round-robin**: `card-play-0..2` and `card-draw-0..1` are tolerance-shifted variants (plate pitch, crack"
        " band, landing time) for rapid play; `SoundEngine` adds ±1.5–2.5% pitch variation on foley only, never on"
        " tonal cues.",
        "",
        "## Audit (post-codec, decoded from the OGG files)",
        "",
        f"{summary['fileCount']} files, {summary['totalKB']:.1f} KB in total. True peak {summary['minTruePeakDBTP']:.2f}"
        f" to {summary['maxTruePeakDBTP']:.2f} dBTP; max onset {summary['maxOnsetMs']:.2f} ms; max |DC|"
        f" {summary['maxDcOffsetAbs']:.6f}; max boundary sample {summary['maxBoundaryAbs']:.5f};"
        f" {summary['totalClippedSamples']} clipped samples; loudness within ±{summary['maxLoudnessErrorDb']:.2f} dB of"
        f" target; capsule delays {summary['capsuleDelayRangeUs'][0]:.0f}–{summary['capsuleDelayRangeUs'][1]:.0f} µs.",
        "",
        "| Cue | Size | Duration | Onset | RMS | Loudest 50 ms (target) | True peak | Centroid | 40–400 | 450–800 |"
        " 2.5–6k | >6k | DC | Clips | Capsule delay (design / measured) | Sync marker (design → measured) |"
        " Physical role |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|",
    ]
    for s in cues.values():
        marker = "—"
        if s["markerDesignMs"] is not None and s["markerDesignMs"] > 0.0:
            marker = f"{s['markerDesignMs']:.0f} → {s['markerMeasuredMs']:.1f} ms"
        lo, hi = s["capsuleDelayDesignUs"]
        lines.append(
            f"| `{s['file']}` | {s['bytes'] / 1024:.1f} KB | {s['durationMs']:.0f} ms | {s['onsetMs']:.2f} ms |"
            f" {s['rmsDBFS']:.1f} dBFS | {s['momentaryDBFS']:.1f} ({s['loudnessTargetDBFS']:.0f}) dBFS |"
            f" {s['truePeakDBTP']:.2f} dBTP | {s['centroidHz']:.0f} Hz | {s['energyLowPct']:.1f}% |"
            f" {s['energyBoxPct']:.1f}% | {s['energy25to6kPct']:.1f}% | {s['energyGt6kPct']:.1f}% |"
            f" {s['dcOffsetAbs']:.5f} | {s['clippedSamples']} | {lo:.0f}–{hi:.0f} / {s['capsuleDelayMeasuredUs']:.0f} µs |"
            f" {marker} | {s['role']} |"
        )
    lines.append("")
    path.write_text("\n".join(lines), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description="Render the ForkDeck physical-modeling tarot foley bank")
    parser.add_argument("--out-dir", type=Path, required=True)
    parser.add_argument("--manifest", type=Path, default=None)
    parser.add_argument("--sources-md", type=Path, default=None)
    parser.add_argument("--only", nargs="*", default=None, help="Render only these cues (no prune, no SOURCES.md)")
    args = parser.parse_args()
    args.out_dir.mkdir(parents=True, exist_ok=True)

    started = time.perf_counter()
    names = list(BANK) if not args.only else [n for n in BANK if n in args.only]
    cues: Dict[str, dict] = {}
    for name in names:
        spec = BANK[name]
        STAGE_DELAYS_US.clear()
        dry = spec.build()
        delays = list(STAGE_DELAYS_US)
        mastered, limited = master(dry, spec)
        out = args.out_dir / f"{name}.ogg"
        encode_ogg(out, mastered)
        s = inspect_ogg(out, spec, limited, delays)
        cues[name] = s
        marker = "" if s["markerMeasuredMs"] is None else f" | mark {s['markerDesignMs']:.0f}->{s['markerMeasuredMs']:.1f}"
        print(f"  [OK] {s['file']:17s} {s['bytes'] / 1024:5.1f}KB {s['durationMs']:6.0f}ms ons {s['onsetMs']:4.2f}"
              f" | M {s['momentaryDBFS']:6.2f} ({spec.loudness:.0f}){' TP-LIM' if limited else ''}"
              f" | TP {s['truePeakDBTP']:6.2f} | cent {s['centroidHz']:5.0f} | box {s['energyBoxPct']:4.1f}%"
              f" | >6k {s['energyGt6kPct']:4.1f}% | dc {s['dcOffsetAbs']:.6f} | clips {s['clippedSamples']}"
              f" | cap {s['capsuleDelayDesignUs']}/{s['capsuleDelayMeasuredUs']}us{marker}",
              flush=True)
    elapsed = time.perf_counter() - started

    if not args.only:
        keep = {f"{name}.ogg" for name in BANK}
        for existing in sorted(args.out_dir.glob("*.ogg")):
            if existing.name not in keep:
                existing.unlink()

    total = sum(s["bytes"] for s in cues.values())
    loud_err = [abs(s["momentaryDBFS"] - s["loudnessTargetDBFS"]) for s in cues.values() if not s["truePeakLimited"]]
    summary = {
        "sampleRate": SR,
        "channels": 2,
        "vorbisQuality": 8.0,
        "fileCount": len(cues),
        "totalBytes": total,
        "totalKB": round(total / 1024.0, 1),
        "minTruePeakDBTP": min(s["truePeakDBTP"] for s in cues.values()),
        "maxTruePeakDBTP": max(s["truePeakDBTP"] for s in cues.values()),
        "maxOnsetMs": max(s["onsetMs"] for s in cues.values()),
        "maxDcOffsetAbs": max(s["dcOffsetAbs"] for s in cues.values()),
        "maxBoundaryAbs": max(s["edgeMaxAbs"] for s in cues.values()),
        "totalClippedSamples": sum(s["clippedSamples"] for s in cues.values()),
        "maxLoudnessErrorDb": round(max(loud_err) if loud_err else 0.0, 2),
        "capsuleDelayRangeUs": [min(s["capsuleDelayDesignUs"][0] for s in cues.values()),
                                max(s["capsuleDelayDesignUs"][1] for s in cues.values())],
        "truePeakLimited": [s["file"] for s in cues.values() if s["truePeakLimited"]],
        "renderSeconds": round(elapsed, 2),
        "files": cues,
    }
    print(f"\n{summary['fileCount']} files, {summary['totalKB']} KB | TP [{summary['minTruePeakDBTP']}, "
          f"{summary['maxTruePeakDBTP']}] dBTP | max onset {summary['maxOnsetMs']} ms | max DC "
          f"{summary['maxDcOffsetAbs']} | edge {summary['maxBoundaryAbs']} | clips {summary['totalClippedSamples']} | "
          f"loudness err <= {summary['maxLoudnessErrorDb']} dB | capsule {summary['capsuleDelayRangeUs']} us | "
          f"TP-limited {summary['truePeakLimited']} | {elapsed:.1f}s")
    if args.manifest is not None:
        args.manifest.parent.mkdir(parents=True, exist_ok=True)
        args.manifest.write_text(json.dumps(summary, indent=2) + "\n")
    if args.sources_md is not None and not args.only:
        write_sources_md(args.sources_md, cues, summary)

    failures: List[str] = []
    for s in cues.values():
        name = s["file"]
        if s["sampleRate"] != SR or s["channels"] != 2:
            failures.append(f"{name}: not 48 kHz stereo")
        if s["clippedSamples"] > 0:
            failures.append(f"{name}: {s['clippedSamples']} clipped samples")
        if s["truePeakDBTP"] > TRUE_PEAK_CEILING_DB + 0.6:
            failures.append(f"{name}: true peak {s['truePeakDBTP']} dBTP over ceiling")
        if s["dcOffsetAbs"] > MAX_DC_OFFSET:
            failures.append(f"{name}: DC offset {s['dcOffsetAbs']}")
        if s["edgeMaxAbs"] > 0.002:
            failures.append(f"{name}: boundary pop {s['edgeMaxAbs']}")
        if s["onsetMs"] >= MAX_ONSET_MS:
            failures.append(f"{name}: onset {s['onsetMs']} ms >= {MAX_ONSET_MS} ms")
        lo, hi = s["capsuleDelayDesignUs"]
        if lo < CAPSULE_DELAY_US[0] or hi > CAPSULE_DELAY_US[1]:
            failures.append(f"{name}: capsule delay {lo}-{hi} us outside {CAPSULE_DELAY_US}")
        if not s["truePeakLimited"] and abs(s["momentaryDBFS"] - s["loudnessTargetDBFS"]) > 1.0:
            failures.append(f"{name}: loudness {s['momentaryDBFS']} off target {s['loudnessTargetDBFS']}")
        if s["markerDesignMs"] and s["markerMeasuredMs"] is not None and abs(s["markerMeasuredMs"] - s["markerDesignMs"]) > 6.0:
            failures.append(f"{name}: sync marker {s['markerMeasuredMs']} ms vs design {s['markerDesignMs']} ms")
    if failures:
        for f in failures:
            print(f"AUDIT FAIL: {f}", file=sys.stderr)
        sys.exit(1)
    print(f"AUDIT PASS: {len(cues)} cues")


if __name__ == "__main__":
    main()
