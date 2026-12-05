#!/usr/bin/env python3
"""
ForkGame physical-modeling and modal-transient audio bank.

Renders every ForkGame sound cue offline in 64-bit float DSP and masters it dry to 48 kHz stereo OGG Vorbis
(libvorbis -q 8.0). The palette is the game's own: dark slate floor tiles, stone and iron crates, machined brass
pressure plates and clockwork, geared vault doors, and a glowing timeline. Nothing here is a square or sawtooth
oscillator; every sound is a struck, rubbed or blown physical model:

- Hertzian contact clicks (sub-millisecond force pulse + contact noise) for detents, latches and boot heels.
- Damped inharmonic eigenmodes for stone, brass, iron, wood, glass and bronze bodies.
- Poisson micro-asperity friction beds whose density and spectral tilt follow the on-screen velocity curve.
- Sparse stone-grit and shard cascades with per-grain stereo placement.
- Dual-capsule nearfield micro-delay (14-34 us) for width without room reverb.

Every cue whose motion is drawn by `src/canvas/Renderer.ts` is shaped to that tween: the crate push settles on
the 160 ms easeOut, the door's latch lands at the end of its 300 ms easeInOut, the rewind detent lands at the end
of the 190 ms snap. `src/services/SoundChoreography.ts` schedules each cue so that its sync marker (listed in
SYNC_MARKERS_MS and audited below) lands on the matching visual frame.

Usage:
  python3 render-forkgame-audio.py --out-dir public/audio [--manifest out.json] [--sources-md public/audio/SOURCES.md]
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

# Mastering standard shared with gallery-web's Eurorack bank.
PRE_PAD_MS = 1.6
POST_PAD_MS = 2.6
TRUE_PEAK_CEILING_DB = -3.0
LOUDNESS_WINDOW_MS = 50.0

Mode = Tuple[float, float, float]  # (frequency Hz, amplitude, decay ms)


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


def stage(mono: np.ndarray, delay_us: float = 22.0, pan: float = 0.0, decorr: Optional[np.ndarray] = None,
          decorr_amt: float = 0.0) -> np.ndarray:
    """Nearfield dual-capsule pair: the far capsule hears the source `delay_us` later; no room, no reverb."""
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
    """|d/dt| of Renderer.ts `easeOut` (1 - (1 - t)^3) over `dur_sec`, normalised to a peak of 1."""
    t = np.clip(time_axis(n) / dur_sec, 0.0, 1.0)
    v = 3.0 * (1.0 - t) ** 2
    v[time_axis(n) > dur_sec] = 0.0
    return v / 3.0


def velocity_ease_in_out_cubic(n: int, dur_sec: float) -> np.ndarray:
    """|d/dt| of Renderer.ts `easeInOut` over `dur_sec`, normalised to a peak of 1."""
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


def rng_for(name: str) -> np.random.Generator:
    return np.random.default_rng(abs(hash_name(name)))


def hash_name(name: str) -> int:
    h = 2166136261
    for ch in name.encode():
        h = ((h ^ ch) * 16777619) % (1 << 32)
    return h


def synth_step(k: int) -> np.ndarray:
    """Weighted boot heel on slate, rolling to the toe; four tolerance-shifted variants for round-robin."""
    rng = rng_for(f"step-{k}")
    heel_f = (118.0, 126.0, 112.0, 122.0)[k]
    toe_at = (0.019, 0.023, 0.017, 0.021)[k]
    out = stereo_canvas(0.105)
    heel = stone_impact(0.09, rng, f0=heel_f, f1=heel_f * 0.62, thump_decay_ms=14.0, body_lo=140.0,
                        body_hi=2600.0, body_decay_ms=6.5, knock_hz=1500.0 + 90.0 * k, knock_amt=0.28,
                        thump_amt=0.62)
    sole = click(0.02, 1800.0, 5200.0, 1.4, rng, attack_ms=0.18, impulse=0.3)
    place(out, stage(heel, 18.0 + 3.0 * k, -0.04 + 0.03 * k, rng.standard_normal(heel.shape[0]) * 0.02, 0.4), 0.0)
    place(out, stage(sole, 24.0, 0.02), 0.0005, 0.3)
    toe = stone_impact(0.05, rng, f0=heel_f * 1.5, f1=heel_f, thump_decay_ms=8.0, body_lo=300.0, body_hi=3200.0,
                       body_decay_ms=4.0, knock_hz=2100.0, knock_amt=0.25, thump_amt=0.3)
    place(out, stage(toe, 20.0, 0.05), toe_at, 0.28)
    out += grit(0.105, rng, 16, 0.002, 0.045, 3200.0, 9500.0, fall=3.2, pan_spread=0.35) * 0.13
    return out


def synth_wait() -> np.ndarray:
    """Brass pocket-watch escapement: pallet tick, then a softer, lower tock as the pawn's breath peaks."""
    rng = rng_for("wait")
    out = stereo_canvas(0.27)
    for at, scale, gain in ((0.0, 1.0, 1.0), (0.15, 0.86, 0.72)):
        tick = click(0.03, 3600.0 * scale, 10500.0 * scale, 0.7, rng, attack_ms=0.06, impulse=0.6)
        ring = modal(((3150.0 * scale, 0.5, 7.0), (5320.0 * scale, 0.35, 4.5), (7940.0 * scale, 0.2, 3.0),
                      (1220.0 * scale, 0.18, 6.0)), 0.04, rng)
        case = modal(((2080.0 * scale, 0.3, 3.5),), 0.03, rng)
        voice = norm(mixm((tick, 1.0), (norm(ring), 0.45), (norm(case), 0.2)))
        place(out, stage(voice, 16.0, 0.04 if at == 0.0 else -0.04), at, gain)
    return out


def synth_bump() -> np.ndarray:
    """Shoulder into a stone wall: dense damped knock, a soft recoil, and dust trickling off the wall face."""
    rng = rng_for("bump")
    out = stereo_canvas(0.28)
    knock = stone_impact(0.16, rng, f0=104.0, f1=64.0, thump_decay_ms=26.0, body_lo=90.0, body_hi=1700.0,
                         body_decay_ms=13.0, knock_hz=1200.0, knock_amt=0.32, thump_amt=0.75, drive=1.5)
    place(out, stage(knock, 24.0, 0.0, rng.standard_normal(knock.shape[0]) * 0.02, 0.35), 0.0)
    recoil = stone_impact(0.06, rng, f0=150.0, f1=96.0, thump_decay_ms=10.0, body_lo=200.0, body_hi=2400.0,
                          body_decay_ms=4.5, knock_hz=1900.0, knock_amt=0.2, thump_amt=0.4)
    place(out, stage(recoil, 18.0, -0.06), 0.041, 0.18)
    out += grit(0.28, rng, 16, 0.01, 0.22, 2400.0, 7500.0, fall=2.6, pan_spread=0.4,
                lowpass_curve=(9000.0, 4200.0)) * 0.09
    return out


CRATE_TWEEN_SEC = 0.160
PUSH_SETTLE_SEC = (0.148, 0.151, 0.153)


def synth_push(k: int) -> np.ndarray:
    """Heavy stone/iron-banded crate dragged over slate on the 160 ms easeOut, settling with a weighted thump."""
    rng = rng_for(f"push-{k}")
    dur = 0.34
    n = samples(dur)
    out = np.zeros((2, n))
    v = velocity_ease_out_cubic(n, CRATE_TWEEN_SEC)
    t = time_axis(n)
    # The shove breaks static friction: a 6 ms rise instead of the curve's instant peak.
    v *= 1.0 - np.exp(-t / 0.006)
    # Near rest the stone judders (stick-slip): slow, discrete slips ride on the dying bed.
    judder = np.zeros(n)
    slip_t = 0.095 + 0.004 * k
    gap = 0.011
    while slip_t < PUSH_SETTLE_SEC[k] - 0.006:
        judder[int(slip_t * SR)] = 0.6 + 0.4 * float(rng.random())
        slip_t += gap
        gap *= 1.18
    shift = 1.0 + 0.035 * (k - 1)
    bed = friction_bed(np.clip(v, 0.0, 1.0), rng, lo_band=(150.0 * shift, 420.0 * shift),
                       hi_band=(1400.0 * shift, 6400.0 * shift),
                       body_modes=((236.0 * shift, 3.0, 5.0), (1240.0 * shift, 2.6, 4.0),
                                   (2720.0 * shift, 3.2, 3.0), (4150.0 * shift, 3.4, 2.5)),
                       density_max=3600.0, silky=0.4)
    out += bed * 0.72
    slips = bandpass(np.convolve(judder, np.exp(-time_axis(samples(0.004)) / 0.0009))[:n], 900.0, 4200.0)
    out += stage(norm(slips), 26.0, 0.05) * 0.2
    settle = PUSH_SETTLE_SEC[k]
    land = stone_impact(0.18, rng, f0=118.0 * shift, f1=58.0 * shift, thump_decay_ms=34.0, body_lo=90.0,
                        body_hi=1900.0, body_decay_ms=12.0, knock_hz=1350.0 * shift, knock_amt=0.3,
                        thump_amt=0.85, drive=1.6)
    band = modal(((1820.0 * shift, 0.5, 18.0), (2930.0 * shift, 0.35, 12.0), (4410.0 * shift, 0.2, 7.0)), 0.08, rng)
    place(out, stage(land, 28.0, 0.0, rng.standard_normal(land.shape[0]) * 0.02, 0.3), settle, 1.0)
    place(out, stage(norm(band), 20.0, 0.08), settle + 0.0008, 0.12)
    out += grit(dur, rng, 12, settle + 0.004, 0.08, 2600.0, 8000.0, fall=3.0, pan_spread=0.45) * 0.08
    return out


def synth_clunk() -> np.ndarray:
    """A crate shoved against a wall it cannot pass: solid stone stop, then its iron frame rattles loose."""
    rng = rng_for("clunk")
    out = stereo_canvas(0.32)
    stop = stone_impact(0.2, rng, f0=96.0, f1=54.0, thump_decay_ms=40.0, body_lo=80.0, body_hi=1800.0,
                        body_decay_ms=15.0, knock_hz=1100.0, knock_amt=0.4, thump_amt=0.9, drive=1.6)
    place(out, stage(stop, 26.0, 0.0, rng.standard_normal(stop.shape[0]) * 0.02, 0.3), 0.0)
    frame = modal(((1120.0, 0.5, 30.0), (1930.0, 0.42, 22.0), (3310.0, 0.26, 14.0), (5120.0, 0.12, 8.0)), 0.12, rng)
    place(out, stage(norm(frame), 20.0, 0.1), 0.001, 0.1)
    # The banding rattles: a handful of decaying metal ticks, the last ones as the crate's nudge springs back.
    for i, at in enumerate((0.032, 0.058, 0.081, 0.104, 0.132, 0.161)):
        tick = click(0.02, 2400.0, 6400.0, 1.1, rng, attack_ms=0.07, impulse=0.5)
        ring = modal(((2980.0 + 140.0 * i, 0.5, 5.0), (4510.0, 0.3, 3.0)), 0.02, rng)
        place(out, stage(norm(tick + norm(ring) * 0.5), 18.0, float(rng.uniform(-0.3, 0.3))), at,
              0.16 * math.exp(-0.32 * i))
    return out


def synth_switch(on: bool) -> np.ndarray:
    """Machined brass pressure plate: engage detent snap + warm harmonic lock, or a spring-release detent."""
    rng = rng_for("switch-on" if on else "switch-off")
    out = stereo_canvas(0.26 if on else 0.2)
    if on:
        snap = click(0.03, 3000.0, 9500.0, 1.1, rng, attack_ms=0.07, impulse=0.65)
        plate = stone_impact(0.06, rng, f0=210.0, f1=140.0, thump_decay_ms=10.0, body_lo=180.0, body_hi=2600.0,
                             body_decay_ms=5.0, knock_hz=1900.0, knock_amt=0.25, thump_amt=0.45)
        latch = click(0.02, 4200.0, 11000.0, 0.6, rng, attack_ms=0.05, impulse=0.7)
        lock = modal(((987.77, 0.4, 150.0), (1975.5, 0.26, 110.0), (2963.3, 0.1, 70.0), (3951.1, 0.05, 40.0)),
                     0.24, rng, attack_ms=1.2)
        place(out, stage(snap, 16.0, 0.0), 0.0, 1.0)
        place(out, stage(plate, 22.0, 0.0), 0.0005, 0.5)
        place(out, stage(latch, 14.0, 0.03), 0.0085, 0.42)
        place(out, stage(norm(lock), 20.0, 0.0, rng.standard_normal(samples(0.24)) * 0.01, 0.2), 0.009, 0.16)
    else:
        snap = click(0.03, 2200.0, 6800.0, 1.3, rng, attack_ms=0.09, impulse=0.55)
        spring = modal(((1410.0, 0.5, 34.0), (2630.0, 0.22, 18.0)), 0.1, rng, glide_pct=0.06, glide_ms=12.0)
        lift = stone_impact(0.05, rng, f0=180.0, f1=150.0, thump_decay_ms=8.0, body_lo=220.0, body_hi=2200.0,
                            body_decay_ms=4.0, knock_hz=1500.0, knock_amt=0.2, thump_amt=0.3)
        warm = modal(((880.0, 0.4, 90.0), (1760.0, 0.2, 60.0)), 0.16, rng, attack_ms=1.5)
        place(out, stage(snap, 18.0, 0.0), 0.0, 0.95)
        place(out, stage(lift, 22.0, 0.0), 0.0004, 0.35)
        place(out, stage(norm(spring), 20.0, -0.05), 0.003, 0.14)
        place(out, stage(norm(warm), 22.0, 0.0), 0.006, 0.1)
    return out


DOOR_TWEEN_SEC = 0.300


def synth_door(opening: bool) -> np.ndarray:
    """Geared vault slab on the 300 ms easeInOut: unlatch, hydraulic glide with gear-tooth mesh, damped latch home."""
    rng = rng_for("door-open" if opening else "door-close")
    dur = 0.56
    n = samples(dur)
    t = time_axis(n)
    out = np.zeros((2, n))
    v = velocity_ease_in_out_cubic(n, DOOR_TWEEN_SEC)
    # Unlatch: the bolt draws back before the slab moves.
    unlatch = click(0.03, 1800.0, 6200.0, 1.6, rng, attack_ms=0.1, impulse=0.6)
    knock = stone_impact(0.06, rng, f0=150.0, f1=110.0, thump_decay_ms=10.0, body_lo=160.0, body_hi=2200.0,
                         body_decay_ms=5.0, knock_hz=1400.0, knock_amt=0.3, thump_amt=0.4)
    place(out, stage(norm(mixm((unlatch, 0.6), (knock, 1.0))), 22.0, 0.0), 0.0, 0.42 if opening else 0.34)
    # Stone slab grinding in its track.
    bed = friction_bed(v, rng, lo_band=(90.0, 360.0), hi_band=(1100.0, 4200.0),
                       body_modes=((182.0, 2.6, 4.0), (1310.0, 2.2, 3.0), (2470.0, 2.8, 2.5)),
                       density_max=2400.0, silky=0.55)
    out += bed * 0.42
    # Hydraulic breath, following the slab's speed.
    hiss = bandpass(rng.standard_normal(n), 380.0, 2600.0) * v
    out += stage(norm(hiss), 30.0, -0.05) * 0.1
    # Gear mesh: teeth engage at a rate proportional to speed (up to 95 teeth/s at mid-stroke).
    phase = np.cumsum(95.0 * v) / SR
    tooth_idx = np.flatnonzero(np.diff(np.floor(phase)) > 0)
    for j, i in enumerate(tooth_idx):
        tooth = modal(((1620.0 + (j % 3) * 85.0, 0.5, 3.2), (2840.0, 0.3, 2.0), (4310.0, 0.12, 1.2)), 0.012, rng)
        tooth = norm(tooth + click(0.012, 2000.0, 7000.0, 0.5, rng, attack_ms=0.06) * 0.5)
        pan = (0.12 if opening else -0.12) * (1.0 - 2.0 * t[i] / DOOR_TWEEN_SEC)
        place(out, stage(tooth, 18.0, pan), t[i], 0.06 + 0.1 * float(v[i]))
    # Home: a heavy damped bottom-out exactly at the end of the tween, with the bolt shooting home.
    heavy = 1.0 if not opening else 0.82
    home = stone_impact(0.24, rng, f0=92.0 if not opening else 104.0, f1=46.0, thump_decay_ms=58.0, body_lo=60.0,
                        body_hi=1500.0, body_decay_ms=18.0, knock_hz=980.0, knock_amt=0.32, thump_amt=1.0, drive=1.8)
    bolt = click(0.03, 2600.0, 8800.0, 1.0, rng, attack_ms=0.06, impulse=0.7)
    bolt_ring = modal(((2210.0, 0.5, 22.0), (3570.0, 0.3, 14.0), (5800.0, 0.12, 6.0)), 0.06, rng)
    place(out, stage(home, 30.0, 0.0, rng.standard_normal(home.shape[0]) * 0.02, 0.3), DOOR_TWEEN_SEC, heavy)
    place(out, stage(norm(mixm((bolt, 1.0), (norm(bolt_ring), 0.4))), 16.0, 0.04), DOOR_TWEEN_SEC + 0.0025,
          0.32 if not opening else 0.22)
    out += grit(dur, rng, 10, DOOR_TWEEN_SEC + 0.004, 0.12, 2400.0, 7000.0, fall=2.8, pan_spread=0.5) * 0.07
    return out


def synth_crumble() -> np.ndarray:
    """A cracked slate tile gives way: one dry fracture snap, then shards cascading into the dark."""
    rng = rng_for("crumble")
    dur = 0.68
    out = stereo_canvas(dur)
    snap = click(0.03, 900.0, 9000.0, 1.8, rng, attack_ms=0.05, impulse=0.85)
    crack_body = stone_impact(0.08, rng, f0=180.0, f1=110.0, thump_decay_ms=12.0, body_lo=200.0, body_hi=4200.0,
                              body_decay_ms=6.0, knock_hz=2300.0, knock_amt=0.4, thump_amt=0.35)
    place(out, stage(norm(mixm((snap, 1.0), (crack_body, 0.7))), 20.0, 0.0), 0.0)
    for at in (0.006, 0.011, 0.017):
        place(out, stage(click(0.015, 1600.0, 7500.0, 0.9, rng, attack_ms=0.05), 18.0, float(rng.uniform(-0.3, 0.3))),
              at, 0.35)
    # Shards: stone tinks spread across the field, darker and quieter as they fall away (the 130 + 400 ms tween).
    for i in range(18):
        u = (i + float(rng.random())) / 18.0
        at = 0.02 + 0.5 * u**1.1
        f = 2300.0 + 3800.0 * float(rng.random())
        shard = modal(((f, 0.6, 5.0 + 6.0 * float(rng.random())), (f * 1.73, 0.3, 3.0), (f * 2.41, 0.14, 2.0)),
                      0.03, rng)
        shard = norm(mixm((shard, 1.0), (click(0.03, 1500.0, 8000.0, 0.8, rng, attack_ms=0.05), 0.6)))
        shard = lowpass(shard, 9000.0 * (0.35 ** u))
        place(out, stage(shard, 14.0 + 20.0 * float(rng.random()), float(rng.uniform(-0.6, 0.6))), at,
              0.32 * math.exp(-2.4 * u) * (0.5 + 0.5 * float(rng.random())))
    rumble = lowpass(rng.standard_normal(samples(dur)), 420.0, order=2)
    env = np.exp(-time_axis(samples(dur)) / 0.14) * (1.0 - np.exp(-time_axis(samples(dur)) / 0.02))
    out += stage(norm(rumble * env), 30.0, 0.0) * 0.16
    return out


def synth_laser() -> np.ndarray:
    """High-voltage relay closes, then a focused, warm-saturated plasma pulse: no buzz, no sawtooth."""
    rng = rng_for("laser")
    dur = 0.46
    n = samples(dur)
    t = time_axis(n)
    out = np.zeros((2, n))
    relay = click(0.03, 2600.0, 9800.0, 0.9, rng, attack_ms=0.05, impulse=0.75)
    coil = modal(((1730.0, 0.4, 6.0), (3120.0, 0.25, 3.5)), 0.03, rng)
    place(out, stage(norm(relay + norm(coil) * 0.4), 14.0, 0.0), 0.0, 0.8)
    # Plasma core: a slightly falling sine through soft saturation (odd harmonics only), 150 ms like the hot flash.
    f = 330.0 + 120.0 * np.exp(-t / 0.03)
    core = np.sin(TAU * np.cumsum(f) / SR)
    env = (1.0 - np.exp(-t / 0.0025)) * np.exp(-t / 0.075)
    core = np.tanh(core * 2.2) / math.tanh(2.2) * env
    core = lowpass(core, 4200.0)
    place(out, stage(norm(core), 22.0, 0.0), 0.003, 0.55)
    # Ionised air: a narrow crackle band that dies with the flash.
    crackle = asperity_noise(n, rng, 2600.0 * np.exp(-t / 0.06), silky=0.3)
    crackle = bandpass(crackle, 2800.0, 7400.0) * np.exp(-t / 0.05) * (1.0 - np.exp(-t / 0.003))
    out += stage(norm(crackle), 26.0, 0.0, rng.standard_normal(n) * 0.05, 0.4) * 0.16
    # The body takes the hit.
    hit = stone_impact(0.3, rng, f0=86.0, f1=48.0, thump_decay_ms=70.0, body_lo=70.0, body_hi=900.0,
                       body_decay_ms=22.0, knock_hz=900.0, knock_amt=0.15, thump_amt=1.0, drive=1.4)
    place(out, stage(hit, 28.0, 0.0), 0.004, 0.55)
    return out


def synth_pit() -> np.ndarray:
    """A hollow drop: resonant stone shaft, a downward rush of air over the 400 ms fall, a distant damped thud."""
    rng = rng_for("pit")
    dur = 0.78
    n = samples(dur)
    t = time_axis(n)
    out = np.zeros((2, n))
    lip = stone_impact(0.12, rng, f0=150.0, f1=96.0, thump_decay_ms=16.0, body_lo=150.0, body_hi=2600.0,
                       body_decay_ms=8.0, knock_hz=1600.0, knock_amt=0.3, thump_amt=0.55)
    place(out, stage(lip, 22.0, 0.0), 0.0, 0.62)
    # The shaft's hollow resonance, excited by the lip and fading as the pawn drops away.
    shaft = modal(((148.0, 0.6, 210.0), (302.0, 0.35, 160.0), (459.0, 0.16, 110.0), (627.0, 0.08, 80.0)), 0.5, rng,
                  attack_ms=3.0, glide_pct=-0.05, glide_ms=200.0)
    place(out, stage(norm(shaft), 34.0, 0.0), 0.002, 0.36)
    # Air rushing past: a broad band whose centre falls and fades over the fall.
    rush = rng.standard_normal(n)
    lo = bandpass(rush, 500.0, 1600.0)
    hi = bandpass(rush, 1600.0, 4200.0)
    fall = np.clip(t / 0.4, 0.0, 1.0)
    swell = np.sin(np.pi * np.clip(t / 0.42, 0.0, 1.0)) ** 1.5
    air = (lo * (0.4 + 0.6 * fall) + hi * (1.0 - fall)) * swell
    out += stage(norm(air), 32.0, 0.0, rng.standard_normal(n) * 0.2, 0.25) * 0.15
    # Far below, the landing: low-passed by distance.
    far = lowpass(stone_impact(0.3, rng, f0=78.0, f1=42.0, thump_decay_ms=60.0, body_lo=60.0, body_hi=900.0,
                               body_decay_ms=20.0, knock_hz=700.0, knock_amt=0.2, thump_amt=1.0), 620.0)
    place(out, stage(norm(far), 30.0, 0.0), 0.43, 0.5)
    out += grit(dur, rng, 8, 0.44, 0.16, 1400.0, 3600.0, fall=2.5, pan_spread=0.3,
                lowpass_curve=(3200.0, 1800.0)) * 0.05
    return out


SENTINEL_CLAMP_SEC = 0.045


def synth_sentinel() -> np.ndarray:
    """Clockwork sentinel lunges: an accelerating brass ratchet, a short throw, and its steel jaws clamp shut."""
    rng = rng_for("sentinel")
    out = stereo_canvas(0.42)
    for i, at in enumerate((0.0, 0.012, 0.022, 0.03, 0.037)):
        tooth = click(0.015, 3000.0, 9000.0, 0.6, rng, attack_ms=0.05, impulse=0.6)
        ring = modal(((3420.0 + 160.0 * i, 0.5, 4.0), (5810.0, 0.25, 2.5)), 0.015, rng)
        place(out, stage(norm(tooth + norm(ring) * 0.5), 16.0, -0.1 + 0.05 * i), at, 0.28 + 0.08 * i)
    throw = bandpass(rng.standard_normal(samples(0.05)), 1200.0, 4800.0)
    throw *= np.sin(np.pi * time_axis(throw.shape[0]) / 0.05) ** 2
    place(out, stage(norm(throw), 24.0, 0.0), 0.004, 0.14)
    jaw = click(0.03, 1500.0, 9000.0, 1.4, rng, attack_ms=0.05, impulse=0.85)
    steel = modal(((1310.0, 0.5, 60.0), (2240.0, 0.42, 42.0), (3610.0, 0.3, 26.0), (5120.0, 0.16, 14.0)), 0.25, rng)
    body = stone_impact(0.16, rng, f0=128.0, f1=72.0, thump_decay_ms=28.0, body_lo=110.0, body_hi=2400.0,
                        body_decay_ms=10.0, knock_hz=1700.0, knock_amt=0.3, thump_amt=0.8, drive=1.5)
    place(out, stage(norm(mixm((jaw, 1.0), (body, 0.9))), 20.0, 0.0), SENTINEL_CLAMP_SEC, 1.0)
    place(out, stage(norm(steel), 24.0, 0.06, rng.standard_normal(samples(0.25)) * 0.01, 0.2),
          SENTINEL_CLAMP_SEC + 0.0005, 0.26)
    catch = click(0.02, 3600.0, 10000.0, 0.6, rng, attack_ms=0.05)
    place(out, stage(catch, 14.0, -0.05), SENTINEL_CLAMP_SEC + 0.012, 0.3)
    return out


def synth_timeout() -> np.ndarray:
    """The turn clock runs down: an escapement slowing to a stop, then a muted low bronze bell, damped by hand."""
    rng = rng_for("timeout")
    dur = 1.8
    out = stereo_canvas(dur)
    at = 0.0
    gap = 0.07
    for i in range(6):
        scale = 1.0 - 0.035 * i
        tick = click(0.03, 3000.0 * scale, 9000.0 * scale, 0.8, rng, attack_ms=0.06, impulse=0.6)
        ring = modal(((2860.0 * scale, 0.5, 6.0), (4870.0 * scale, 0.3, 4.0)), 0.03, rng)
        place(out, stage(norm(tick + norm(ring) * 0.45), 16.0, 0.05 if i % 2 == 0 else -0.05), at,
              0.5 * math.exp(-0.18 * i))
        at += gap
        gap *= 1.22
    bell = struck_note(146.8, 1.0, rng, mallet_ms=2.5, **BRONZE)
    t = time_axis(bell.shape[0])
    # A palm damps the bell after its first bloom.
    bell *= np.where(t < 0.18, 1.0, np.exp(-(t - 0.18) / 0.22))
    bell = lowpass(bell, 2400.0)
    place(out, stage(norm(bell), 28.0, 0.0, rng.standard_normal(bell.shape[0]) * 0.01, 0.2), at + 0.02, 0.85)
    return out


SNAP_TWEEN_SEC = 0.190


def synth_rewind(k: int) -> np.ndarray:
    """Timeline rewind: tape head grabs, a silky reverse-swelling whisk over a precision ratchet, detent home."""
    rng = rng_for(f"rewind-{k}")
    dur = 0.27
    n = samples(dur)
    t = time_axis(n)
    out = np.zeros((2, n))
    grab = click(0.02, 2400.0, 8200.0, 0.8, rng, attack_ms=0.07, impulse=0.5)
    place(out, stage(grab, 16.0, 0.08), 0.0, 0.32)
    # Reverse-tape whisk: energy swells toward the detent while its centre slides down, like spooling backwards.
    p = np.clip(t / SNAP_TWEEN_SEC, 0.0, 1.0)
    swell = (np.exp(3.2 * p) - 1.0) / (math.exp(3.2) - 1.0)
    swell[t > SNAP_TWEEN_SEC] = 0.0
    tape = asperity_noise(n, rng, 5200.0, grain_ms=0.18, silky=0.7)
    hi = bandpass(tape, 3800.0 - 400.0 * k, 9800.0)
    mid = bandpass(tape, 1300.0, 3800.0)
    whisk = (hi * (1.0 - 0.7 * p) + mid * (0.3 + 0.7 * p)) * (0.12 + swell)
    out += stage(norm(whisk), 28.0, 0.0, rng.standard_normal(n) * 0.3, 0.2) * 0.3
    # Ratchet pawls: fast at first, slowing like the easeOut sweep, panning right-to-left with the light bar.
    at = 0.012
    gap = 0.011 + 0.0015 * k
    i = 0
    while at < SNAP_TWEEN_SEC - 0.02:
        pawl = click(0.012, 3600.0, 10500.0, 0.45, rng, attack_ms=0.05, impulse=0.6)
        place(out, stage(pawl, 14.0, 0.25 - 0.5 * at / SNAP_TWEEN_SEC), at, 0.09 + 0.12 * at / SNAP_TWEEN_SEC)
        at += gap
        gap *= 1.16
        i += 1
    detent = click(0.03, 2200.0, 9000.0, 0.9, rng, attack_ms=0.06, impulse=0.7)
    seat = modal(((1480.0 - 60.0 * k, 0.5, 9.0), (2650.0, 0.3, 5.0), (4120.0, 0.12, 3.0)), 0.04, rng)
    thunk = stone_impact(0.06, rng, f0=220.0, f1=150.0, thump_decay_ms=9.0, body_lo=200.0, body_hi=2600.0,
                         body_decay_ms=4.0, knock_hz=1800.0, knock_amt=0.2, thump_amt=0.4)
    place(out, stage(norm(mixm((detent, 1.0), (norm(seat), 0.45), (thunk, 0.5))), 18.0, -0.22), SNAP_TWEEN_SEC - 0.004, 0.62)
    return out


def synth_forward(k: int) -> np.ndarray:
    """Timeline redo: a crisp forward detent advance, a short forward whisk, a light seating tick at tween end."""
    rng = rng_for(f"forward-{k}")
    dur = 0.25
    n = samples(dur)
    t = time_axis(n)
    out = np.zeros((2, n))
    detent = click(0.03, 2600.0, 10000.0, 0.8, rng, attack_ms=0.05, impulse=0.75)
    seat = modal(((1720.0 + 70.0 * k, 0.5, 8.0), (3010.0, 0.3, 4.5), (4620.0, 0.14, 2.5)), 0.04, rng)
    thunk = stone_impact(0.05, rng, f0=240.0, f1=170.0, thump_decay_ms=7.0, body_lo=240.0, body_hi=2800.0,
                         body_decay_ms=3.5, knock_hz=2000.0, knock_amt=0.2, thump_amt=0.35)
    place(out, stage(norm(mixm((detent, 1.0), (norm(seat), 0.45), (thunk, 0.45))), 16.0, -0.2), 0.0, 0.78)
    p = np.clip(t / SNAP_TWEEN_SEC, 0.0, 1.0)
    fade = (1.0 - p) ** 2.2 * (1.0 - np.exp(-t / 0.008))
    fade[t > SNAP_TWEEN_SEC] = 0.0
    tape = asperity_noise(n, rng, 4600.0, grain_ms=0.18, silky=0.7)
    whisk = (bandpass(tape, 1500.0, 4200.0) * (1.0 - p) + bandpass(tape, 4200.0, 10500.0) * p) * fade
    out += stage(norm(whisk), 26.0, 0.0, rng.standard_normal(n) * 0.3, 0.2) * 0.22
    at = 0.02
    gap = 0.016 + 0.002 * k
    while at < SNAP_TWEEN_SEC - 0.03:
        pawl = click(0.012, 4000.0, 11000.0, 0.4, rng, attack_ms=0.05, impulse=0.6)
        place(out, stage(pawl, 14.0, -0.2 + 0.4 * at / SNAP_TWEEN_SEC), at, 0.12 * (1.0 - 0.6 * at / SNAP_TWEEN_SEC))
        at += gap
        gap *= 1.22
    settle = click(0.02, 3800.0, 10500.0, 0.5, rng, attack_ms=0.05, impulse=0.6)
    place(out, stage(settle, 14.0, 0.22), SNAP_TWEEN_SEC - 0.002, 0.2)
    return out


def synth_foresight() -> np.ndarray:
    """Crystal resonators struck in a rising pentatonic shimmer: the path, seen ahead."""
    rng = rng_for("foresight")
    dur = 1.5
    out = stereo_canvas(dur)
    notes = (987.77, 1174.66, 1479.98, 1760.0, 2349.32)
    for i, f in enumerate(notes):
        note = struck_note(f, 1.25, rng, mallet_ms=0.8, detune_cents=3.5, **CRYSTAL)
        pan = -0.3 + 0.15 * i
        place(out, stage(norm(note), 18.0 + 3.0 * i, pan), 0.002 + i * 0.048, 0.55 * (1.0 - 0.07 * i))
    air = bandpass(rng.standard_normal(samples(dur)), 6000.0, 12000.0)
    tt = time_axis(samples(dur))
    air *= (1.0 - np.exp(-tt / 0.08)) * np.exp(-tt / 0.35)
    out += stage(norm(air), 30.0, 0.0, rng.standard_normal(samples(dur)) * 0.5, 0.3) * 0.02
    return out


def synth_unwinnable() -> np.ndarray:
    """No way through: two low, muted knocks on a hardwood block, the second lower and closing the matter."""
    rng = rng_for("unwinnable")
    out = stereo_canvas(0.36)
    for at, f, gain in ((0.0, 196.0, 1.0), (0.14, 164.8, 0.82)):
        wood = struck_note(f, 0.12, rng, mallet_ms=0.5, **WOOD)
        knock = stone_impact(0.08, rng, f0=f * 0.9, f1=f * 0.6, thump_decay_ms=18.0, body_lo=f, body_hi=2400.0,
                             body_decay_ms=6.0, knock_hz=1400.0, knock_amt=0.35, thump_amt=0.5)
        felt = lowpass(knock, 2600.0)
        place(out, stage(norm(mixm((norm(wood), 1.0), (felt, 0.7))), 22.0, 0.0), at, gain)
    return out


def synth_unknown() -> np.ndarray:
    """Undecided: a soft brass-bar interval that leans upward, like a question left open."""
    rng = rng_for("unknown")
    out = stereo_canvas(0.72)
    for at, f, gain, pan in ((0.0, 880.0, 0.8, -0.08), (0.13, 1174.66, 0.66, 0.08)):
        note = struck_note(f, 0.55, rng, mallet_ms=2.2, **BRASS_BAR)
        place(out, stage(lowpass(norm(note), 5000.0), 22.0, pan), at, gain)
    return out


def synth_ghosts() -> np.ndarray:
    """The ghost swarm wakes: a glass-harmonica breath, two rubbed tones swelling in over a whisper of air."""
    rng = rng_for("ghosts")
    dur = 1.05
    n = samples(dur)
    t = time_axis(n)
    out = np.zeros((2, n))
    for f, gain, pan in ((987.77, 1.0, -0.15), (1479.98, 0.7, 0.15), (1975.53, 0.3, 0.0)):
        beat = 1.0 + 0.06 * np.sin(TAU * 3.1 * t + float(rng.random()) * TAU)
        tone = (np.sin(TAU * f * t) + 0.12 * np.sin(TAU * 2.0 * f * t) + 0.5 * np.sin(TAU * f * 1.0025 * t)) * beat
        env = taper((1.0 - np.exp(-t / 0.07)) * np.exp(-t / 0.3), 0.4)
        place(out, stage(norm(tone * env), 24.0, pan), 0.0, 0.32 * gain)
    breath = bandpass(rng.standard_normal(n), 1800.0, 5200.0) * (1.0 - np.exp(-t / 0.004)) * np.exp(-t / 0.2)
    out += stage(norm(breath), 30.0, 0.0, rng.standard_normal(n) * 0.5, 0.3) * 0.06
    rub = click(0.02, 2200.0, 7000.0, 1.2, rng, attack_ms=0.2, impulse=0.3)
    place(out, stage(rub, 18.0, 0.0), 0.0, 0.07)
    return out


def synth_seal() -> np.ndarray:
    """A brass die pressed into warm wax: solid strike, the wax yielding, a tacky lift, a faint brass hum."""
    rng = rng_for("seal")
    out = stereo_canvas(0.48)
    strike = stone_impact(0.14, rng, f0=124.0, f1=66.0, thump_decay_ms=30.0, body_lo=100.0, body_hi=2200.0,
                          body_decay_ms=11.0, knock_hz=1500.0, knock_amt=0.3, thump_amt=0.9, drive=1.6)
    die = click(0.03, 2400.0, 8800.0, 1.0, rng, attack_ms=0.06, impulse=0.7)
    place(out, stage(norm(mixm((strike, 1.0), (die, 0.45))), 22.0, 0.0, rng.standard_normal(samples(0.14)) * 0.02, 0.3), 0.0)
    squish = lowpass(asperity_noise(samples(0.09), rng, 900.0, grain_ms=1.2, silky=0.4), 1400.0)
    squish *= np.sin(np.pi * time_axis(squish.shape[0]) / 0.09)
    place(out, stage(norm(squish), 26.0, 0.0), 0.012, 0.12)
    lift = grit(0.08, rng, 9, 0.0, 0.035, 2600.0, 6800.0, fall=2.0, pan_spread=0.25)
    place(out, lift, 0.2, 0.22)
    hum = modal(((523.25, 0.4, 160.0), (1046.5, 0.25, 110.0), (1569.8, 0.1, 70.0)), 0.3, rng, attack_ms=2.0)
    place(out, stage(norm(hum), 22.0, 0.0), 0.002, 0.12)
    return out


def synth_wake() -> np.ndarray:
    """A sealed turn wakes: a relay pulls in with a crisp double clack, then a warm two-bar chime."""
    rng = rng_for("wake")
    out = stereo_canvas(1.0)
    for at, gain in ((0.0, 0.7), (0.009, 0.45)):
        relay = click(0.02, 2600.0, 9800.0, 0.7, rng, attack_ms=0.05, impulse=0.7)
        coil = modal(((1840.0, 0.4, 5.0), (3260.0, 0.2, 3.0)), 0.02, rng)
        place(out, stage(norm(relay + norm(coil) * 0.4), 14.0, -0.05), at, gain)
    for at, f, gain, pan in ((0.03, 1046.5, 0.62, -0.12), (0.1, 1567.98, 0.5, 0.12)):
        note = struck_note(f, 0.86, rng, mallet_ms=1.0, **CELESTA)
        place(out, stage(norm(note), 20.0, pan), at, gain)
    return out


def synth_win() -> np.ndarray:
    """Earned resolution: marimba triad on the win rings (0/130/260 ms), celesta sparkle, a warm brass bloom."""
    rng = rng_for("win")
    dur = 2.3
    n = samples(dur)
    t = time_axis(n)
    out = np.zeros((2, n))
    # Mallet triad lands with each expanding ring the renderer draws.
    for at, f, pan, gain in ((0.0, 261.63, -0.18, 0.9), (0.13, 329.63, 0.0, 0.8), (0.26, 392.0, 0.18, 0.78),
                             (0.39, 523.25, 0.05, 0.62)):
        bar = struck_note(f, 1.4, rng, mallet_ms=1.6, **MARIMBA)
        place(out, stage(norm(bar), 20.0, pan), at + 0.002, gain)
    low = struck_note(130.81, 1.6, rng, mallet_ms=3.0, **MARIMBA)
    place(out, stage(norm(low), 30.0, 0.0), 0.002, 0.45)
    for at, f, pan in ((0.42, 1567.98, -0.25), (0.5, 2093.0, 0.25), (0.6, 2637.02, 0.0)):
        cel = struck_note(f, 1.0, rng, mallet_ms=0.7, **CELESTA)
        place(out, stage(norm(cel), 16.0, pan), at, 0.2)
    pad = brass_pad((130.81, 261.63, 329.63, 392.0), 2.0, rng, attack_ms=90.0, decay_ms=700.0)
    place(out, stage(norm(pad), 26.0, 0.0, rng.standard_normal(pad.shape[0]) * 0.02, 0.3), 0.08, 0.3)
    air = bandpass(rng.standard_normal(n), 6500.0, 12500.0)
    air *= (1.0 - np.exp(-t / 0.25)) * np.exp(-t / 0.6)
    shimmer = 1.0 + 0.3 * np.sin(TAU * 5.3 * t)
    out += stage(norm(air * shimmer), 30.0, 0.0, rng.standard_normal(n) * 0.6, 0.35) * 0.025
    return out


def synth_tick() -> np.ndarray:
    """Micro-caliper detent: a feather-light steel tick for menus and toggles."""
    rng = rng_for("tick")
    out = stereo_canvas(0.018)
    tick = click(0.015, 3400.0, 10500.0, 0.55, rng, attack_ms=0.05, impulse=0.6)
    body = modal(((2780.0, 0.4, 2.4), (4630.0, 0.2, 1.5)), 0.015, rng)
    place(out, stage(norm(tick + norm(body) * 0.35), 16.0, 0.0), 0.0)
    return out


def synth_deny() -> np.ndarray:
    """Refused: a soft, muted tap on a felted wooden block."""
    rng = rng_for("deny")
    out = stereo_canvas(0.1)
    wood = struck_note(233.08, 0.09, rng, mallet_ms=1.0, ratios=(1.0, 2.58, 4.12), amps=(1.0, 0.28, 0.08),
                       decays_ms=(28.0, 13.0, 7.0))
    tap = stone_impact(0.06, rng, f0=200.0, f1=140.0, thump_decay_ms=10.0, body_lo=180.0, body_hi=2200.0,
                       body_decay_ms=4.5, knock_hz=1300.0, knock_amt=0.25, thump_amt=0.45)
    place(out, stage(lowpass(norm(mixm((norm(wood), 1.0), (tap, 0.6))), 3000.0), 20.0, 0.0), 0.0)
    return out


def synth_paint() -> np.ndarray:
    """Editor tile stamp: a crisp little slate tile pressed into its bed."""
    rng = rng_for("paint")
    out = stereo_canvas(0.07)
    tap = stone_impact(0.06, rng, f0=210.0, f1=150.0, thump_decay_ms=8.0, body_lo=220.0, body_hi=4200.0,
                       body_decay_ms=3.5, knock_hz=2400.0, knock_amt=0.35, thump_amt=0.4)
    edge = click(0.02, 3200.0, 9500.0, 0.6, rng, attack_ms=0.05, impulse=0.6)
    place(out, stage(norm(mixm((tap, 1.0), (edge, 0.35))), 18.0, 0.0), 0.0)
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
    for k in range(4):
        bank[f"step-{k}"] = Spec(lambda k=k: synth_step(k), -25.0,
                                 f"Boot heel on slate, round-robin {'ABCD'[k]}: low heel body, dry grit, toe roll", 0.0)
    bank["wait"] = Spec(synth_wait, -28.0, "Brass pocket-watch escapement tick-tock (tock on the 150 ms breath peak)", 150.0)
    bank["bump"] = Spec(synth_bump, -23.0, "Damped stone-wall knock, soft recoil, wall dust", 0.0)
    for k in range(3):
        bank[f"push-{k}"] = Spec(lambda k=k: synth_push(k), -23.0,
                                 f"Stone/iron crate over slate on the 160 ms easeOut, stick-slip judder, settle thump (RR {'ABC'[k]})",
                                 PUSH_SETTLE_SEC[k] * 1000.0)
    bank["clunk"] = Spec(synth_clunk, -23.0, "Crate stopped by a wall: solid stone stop + iron frame rattle", 0.0)
    bank["switch-on"] = Spec(lambda: synth_switch(True), -24.0,
                             "Brass pressure-plate engage snap + latch + warm harmonic lock", 0.0)
    bank["switch-off"] = Spec(lambda: synth_switch(False), -25.0, "Brass pressure-plate spring-release detent", 0.0)
    bank["door-open"] = Spec(lambda: synth_door(True), -23.0,
                             "Geared vault slab opening on the 300 ms easeInOut: unlatch, glide, gear mesh, damped home",
                             DOOR_TWEEN_SEC * 1000.0)
    bank["door-close"] = Spec(lambda: synth_door(False), -22.0,
                              "Geared vault slab closing: heavier damped bottom-out + bolt shooting home at tween end",
                              DOOR_TWEEN_SEC * 1000.0)
    bank["crumble"] = Spec(synth_crumble, -23.0, "Dry slate fracture snap + stereo shard cascade falling away", 0.0)
    bank["laser"] = Spec(synth_laser, -21.0, "HV relay click + warm-saturated plasma pulse (150 ms flash) + body hit", 0.0)
    bank["pit"] = Spec(synth_pit, -22.0, "Hollow shaft drop + falling air rush (400 ms) + distant damped landing", 0.0)
    bank["sentinel"] = Spec(synth_sentinel, -21.0, "Brass ratchet lunge, steel jaws clamp at 45 ms, catch click",
                            SENTINEL_CLAMP_SEC * 1000.0)
    bank["timeout"] = Spec(synth_timeout, -23.0, "Escapement winding down to a stop + palm-damped low bronze bell", 0.0,
                           tonal=True)
    for k in range(2):
        bank[f"rewind-{k}"] = Spec(lambda k=k: synth_rewind(k), -24.0,
                                   f"Reverse tape whisk over a slowing ratchet, detent home at 186 ms (RR {'AB'[k]})",
                                   SNAP_TWEEN_SEC * 1000.0 - 4.0)
        bank[f"forward-{k}"] = Spec(lambda k=k: synth_forward(k), -24.0,
                                    f"Crisp forward detent advance + forward whisk + seating tick (RR {'AB'[k]})", 0.0)
    bank["foresight"] = Spec(synth_foresight, -24.0, "Struck crystal resonators, rising pentatonic shimmer", 0.0,
                             tonal=True)
    bank["unwinnable"] = Spec(synth_unwinnable, -24.0, "Two low muted hardwood knocks", 0.0, tonal=True)
    bank["unknown"] = Spec(synth_unknown, -25.0, "Soft brass-bar rising fourth (A5 to D6), left open", 0.0, tonal=True)
    bank["ghosts"] = Spec(synth_ghosts, -26.0, "Glass-harmonica breath swelling in over air", 0.0, tonal=True)
    bank["seal"] = Spec(synth_seal, -22.0, "Brass die into warm wax: strike, yield, tacky lift, faint hum", 0.0)
    bank["wake"] = Spec(synth_wake, -23.0, "Relay double clack + warm celesta two-bar chime", 0.0, tonal=True)
    bank["win"] = Spec(synth_win, -20.0,
                       "Marimba triad on the 0/130/260 ms win rings, celesta sparkle, warm brass bloom, air", 0.0,
                       tonal=True)
    bank["tick"] = Spec(synth_tick, -29.0, "Micro-caliper UI detent tick", 0.0)
    bank["deny"] = Spec(synth_deny, -26.0, "Soft muted felted-wood tap", 0.0)
    bank["paint"] = Spec(synth_paint, -27.0, "Crisp editor slate-tile stamp", 0.0)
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
    sig = peaking(sig, 610.0, 1.2, -3.5 if spec.tonal else -6.2)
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


def inspect_ogg(path: Path, spec: Spec, limited: bool) -> dict:
    data, sr = sf.read(str(path), dtype="float32", always_2d=True)
    aud = data.T.astype(np.float64)
    n = aud.shape[1]
    env = np.max(np.abs(aud), axis=0)
    pk = float(np.max(env)) + 1e-12
    above = np.flatnonzero(env >= pk * 10.0 ** (-30.0 / 20.0))
    onset_ms = float(above[0]) / sr * 1000.0 if above.size else 0.0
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
    if spec.marker_ms is not None:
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
        "markerDesignMs": spec.marker_ms,
        "markerMeasuredMs": None if marker is None else round(marker, 1),
        "role": spec.role,
    }


def write_sources_md(path: Path, cues: Dict[str, dict], summary: dict) -> None:
    lines = [
        "# ForkGame Audio Bank — Physical-Modeling Foley",
        "",
        "Every cue here is synthesised offline by `scripts/render-forkgame-audio.py` from physical and modal models"
        " (64-bit float DSP; no recordings, no third-party samples, no square or sawtooth oscillators) and mastered"
        " dry to **48 kHz stereo OGG Vorbis** (`libvorbis -q 8.0`). Re-render with:",
        "",
        "```sh",
        "python3 apps/forkgame-web/scripts/render-forkgame-audio.py --out-dir apps/forkgame-web/public/audio \\",
        "  --sources-md apps/forkgame-web/public/audio/SOURCES.md",
        "```",
        "",
        "## Acoustic standard",
        "",
        "- **Dry nearfield staging**: a dual-capsule micro-delay (14–34 µs) and light transient decorrelation give"
        " tactile width with no room, no reverb and no slap.",
        "- **Spectral balance**: the boxy 450–800 Hz band is scooped (−6.2 dB at 610 Hz, Q 1.2; −3.5 dB on tonal"
        " cues), sub-rumble below 38 Hz is removed, and a 15.5 kHz ceiling keeps the air smooth.",
        f"- **Loudness calibration**: each cue is set to a role target on its loudest {LOUDNESS_WINDOW_MS:.0f} ms window"
        f" (frequent cues quieter, verdicts louder) under a {TRUE_PEAK_CEILING_DB:.1f} dBTP true-peak ceiling, so"
        " SoundEngine plays every cue at near-unity gain.",
        "- **Synchronisation**: cues that follow a Renderer tween are shaped to its easing curve; the sync marker is"
        " the designed key transient (crate settle, door latch, sentinel clamp, rewind detent) and the audit measures"
        " the strongest onset within ±15 ms of it in the encoded file.",
        "- **Round-robin**: `step-0..3`, `push-0..2`, `rewind-0..1` and `forward-0..1` are tolerance-shifted"
        " variants for rapid play.",
        "",
        "## Audit (post-codec, decoded from the OGG files)",
        "",
        f"{summary['fileCount']} files, {summary['totalKB']:.1f} KB in total. True peak {summary['minTruePeakDBTP']:.2f}"
        f" to {summary['maxTruePeakDBTP']:.2f} dBTP; max onset {summary['maxOnsetMs']:.2f} ms; max |DC|"
        f" {summary['maxDcOffsetAbs']:.6f}; max boundary sample {summary['maxBoundaryAbs']:.5f};"
        f" {summary['totalClippedSamples']} clipped samples; loudness within ±{summary['maxLoudnessErrorDb']:.2f} dB of"
        " target.",
        "",
        "| Cue | Size | Duration | Onset | RMS | Loudest 50 ms (target) | True peak | Centroid | 40–400 | 450–800 |"
        " 2.5–6k | >6k | DC | Clips | Sync marker (design → measured) | Physical role |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|",
    ]
    for s in cues.values():
        marker = "—"
        if s["markerDesignMs"] is not None and s["markerDesignMs"] > 0.0:
            marker = f"{s['markerDesignMs']:.0f} → {s['markerMeasuredMs']:.1f} ms"
        lines.append(
            f"| `{s['file']}` | {s['bytes'] / 1024:.1f} KB | {s['durationMs']:.0f} ms | {s['onsetMs']:.2f} ms |"
            f" {s['rmsDBFS']:.1f} dBFS | {s['momentaryDBFS']:.1f} ({s['loudnessTargetDBFS']:.0f}) dBFS |"
            f" {s['truePeakDBTP']:.2f} dBTP | {s['centroidHz']:.0f} Hz | {s['energyLowPct']:.1f}% |"
            f" {s['energyBoxPct']:.1f}% | {s['energy25to6kPct']:.1f}% | {s['energyGt6kPct']:.1f}% |"
            f" {s['dcOffsetAbs']:.5f} | {s['clippedSamples']} | {marker} | {s['role']} |"
        )
    lines.append("")
    path.write_text("\n".join(lines), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description="Render the ForkGame physical-modeling audio bank")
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
        mastered, limited = master(spec.build(), spec)
        out = args.out_dir / f"{name}.ogg"
        encode_ogg(out, mastered)
        s = inspect_ogg(out, spec, limited)
        cues[name] = s
        marker = "" if s["markerMeasuredMs"] is None else f" | mark {s['markerDesignMs']:.0f}->{s['markerMeasuredMs']:.1f}"
        print(f"  [OK] {s['file']:16s} {s['bytes'] / 1024:5.1f}KB {s['durationMs']:6.0f}ms ons {s['onsetMs']:4.2f}"
              f" | M {s['momentaryDBFS']:6.2f} ({spec.loudness:.0f}){' TP-LIM' if limited else ''}"
              f" | TP {s['truePeakDBTP']:6.2f} | cent {s['centroidHz']:5.0f} | box {s['energyBoxPct']:4.1f}%"
              f" | >6k {s['energyGt6kPct']:4.1f}% | dc {s['dcOffsetAbs']:.6f} | clips {s['clippedSamples']}{marker}",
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
        "truePeakLimited": [s["file"] for s in cues.values() if s["truePeakLimited"]],
        "renderSeconds": round(elapsed, 2),
        "files": cues,
    }
    print(f"\n{summary['fileCount']} files, {summary['totalKB']} KB | TP [{summary['minTruePeakDBTP']}, "
          f"{summary['maxTruePeakDBTP']}] dBTP | max onset {summary['maxOnsetMs']} ms | max DC "
          f"{summary['maxDcOffsetAbs']} | edge {summary['maxBoundaryAbs']} | clips {summary['totalClippedSamples']} | "
          f"loudness err <= {summary['maxLoudnessErrorDb']} dB | TP-limited {summary['truePeakLimited']} | {elapsed:.1f}s")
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
        if s["dcOffsetAbs"] > 0.001:
            failures.append(f"{name}: DC offset {s['dcOffsetAbs']}")
        if s["edgeMaxAbs"] > 0.002:
            failures.append(f"{name}: boundary pop {s['edgeMaxAbs']}")
        if s["onsetMs"] >= 10.0:
            failures.append(f"{name}: onset {s['onsetMs']} ms >= 10 ms")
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
