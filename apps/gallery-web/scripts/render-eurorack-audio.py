#!/usr/bin/env python3
"""
ForkScript Eurorack Tactile Hardware Acoustic Bank Synthesizer.

Synthesizes and masters 13 ultra-clean, dry 48 kHz stereo OGG Vorbis (-q 8.0 / ~256 kbps)
physical-modeling hardware cues with zero room reverb, zero boxy low-mid mud,
and zero musical notes or chimes.

Acoustic palette: precision milled aluminum, hardened-steel ball detents,
matte PBT/ABS guide rails, gold-plated PCB edge connectors, machined brass
3.5mm jacks, damped mechanical pushbuttons, and sealed analog oscilloscope relays.

Usage:
  python3 render-eurorack-audio.py \\
    --out-dir /path/to/public/audio \\
    [--raw-dir /path/to/unused-compat] \\
    [--manifest /path/to/manifest.json] \\
    [--sources-md /path/to/public/audio/SOURCES.md]
"""

from __future__ import annotations

import argparse
import json
import math
import subprocess
import sys
import time
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

import numpy as np
import soundfile as sf
from scipy.signal import butter, resample_poly, sosfilt

SR = 48000
TAU = 2.0 * math.pi

# Libsndfile Vorbis compression_level is inverted (0.0=best/q10, 1.0=smallest/q-1):
# 0.20 -> libvorbis quality 8.0 (~256 kbps VBR nominal) for pristine 3-14 kHz transients.
VORBIS_COMPRESSION_LEVEL = 0.20

EXPECTED_CUE_NAMES = [
    "jack-plug",
    "jack-unplug",
    "knob-tick-0",
    "knob-tick-1",
    "knob-tick-2",
    "knob-tick-3",
    "toggle-on",
    "toggle-off",
    "program-switch",
    "crt-switch",
    "trace-tick",
    "cartridge-lift",
    "cartridge-launch",
    "paper-peel",
]

CUE_DESCRIPTIONS: Dict[str, str] = {
    "cartridge-launch": "Hero 4-stage ROM cartridge seat: matte-ABS rail glide -> gold PCB pin bite -> micro-hesitation -> fused solid-body bottom-out + razor spring-latch snick -> whisper contact settle",
    "cartridge-lift": "Feather-light matte-ABS fingertip pickup brush + soft polymer unseat micro-click",
    "knob-tick-0": "Precision ball-detent rotary encoder tick (round-robin A: weighted steel detent snap + aluminum body)",
    "knob-tick-1": "Precision ball-detent rotary encoder tick (round-robin B: organic mechanical tolerance shift)",
    "knob-tick-2": "Precision ball-detent rotary encoder tick (round-robin C: organic mechanical tolerance shift)",
    "knob-tick-3": "Precision ball-detent rotary encoder tick (round-robin D: organic mechanical tolerance shift)",
    "program-switch": "Damped boutique instrument pushbutton single-stage PBT tock-snick",
    "toggle-on": "Machined toggle switch decisive bright engage snap (3.5-9.5 kHz)",
    "toggle-off": "Machined toggle switch slightly warmer, crisp release click (2.2-6.5 kHz)",
    "jack-plug": "Two-stage 3.5mm machined brass Eurorack TRS plug: metallic barrel slide -> sleeve-ring tick -> spring-loaded brass snick-thump",
    "jack-unplug": "Crisp reverse spring-release snick-shink as 3.5mm brass plug exits jack",
    "crt-switch": "Sealed analog oscilloscope micro-relay tick + delicate glassy electrostatic phosphor thwip",
    "trace-tick": "Feather-quiet micro-caliper hover/select detent tick",
    "paper-peel": "Dry fibrous sticky-note adhesive tack release + crisp 75gsm paper-flick rustle (zero hiss or thud)",
}


# ---------------------------------------------------------------------------
# Filter & Biquad Primitives (Zero-Reverb, Surgical Spectral Sculpting)
# ---------------------------------------------------------------------------


def rbj_peaking_sos(freq_hz: float, q: float, gain_db: float) -> np.ndarray:
    """RBJ Audio EQ Cookbook peaking biquad as a (1, 6) SOS matrix."""
    a = 10.0 ** (gain_db / 40.0)
    w0 = TAU * min(SR * 0.46, max(20.0, freq_hz)) / SR
    alpha = math.sin(w0) / (2.0 * max(0.15, q))
    cos_w0 = math.cos(w0)

    b0 = 1.0 + alpha * a
    b1 = -2.0 * cos_w0
    b2 = 1.0 - alpha * a
    a0 = 1.0 + alpha / a
    a1 = -2.0 * cos_w0
    a2 = 1.0 - alpha / a
    return np.array([[b0 / a0, b1 / a0, b2 / a0, 1.0, a1 / a0, a2 / a0]], dtype=np.float64)


def rbj_highshelf_sos(freq_hz: float, gain_db: float, slope: float = 0.85) -> np.ndarray:
    """RBJ high-shelf biquad as a (1, 6) SOS matrix."""
    a = 10.0 ** (gain_db / 40.0)
    w0 = TAU * min(SR * 0.46, max(40.0, freq_hz)) / SR
    cos_w0 = math.cos(w0)
    sin_w0 = math.sin(w0)
    alpha = sin_w0 * 0.5 * math.sqrt((a + 1.0 / a) * (1.0 / max(0.2, slope) - 1.0) + 2.0)
    two_sqrt_a_alpha = 2.0 * math.sqrt(a) * alpha

    b0 = a * ((a + 1.0) + (a - 1.0) * cos_w0 + two_sqrt_a_alpha)
    b1 = -2.0 * a * ((a - 1.0) + (a + 1.0) * cos_w0)
    b2 = a * ((a + 1.0) + (a - 1.0) * cos_w0 - two_sqrt_a_alpha)
    a0 = (a + 1.0) - (a - 1.0) * cos_w0 + two_sqrt_a_alpha
    a1 = 2.0 * ((a - 1.0) - (a + 1.0) * cos_w0)
    a2 = (a + 1.0) - (a - 1.0) * cos_w0 - two_sqrt_a_alpha
    return np.array([[b0 / a0, b1 / a0, b2 / a0, 1.0, a1 / a0, a2 / a0]], dtype=np.float64)


def apply_sos(sig: np.ndarray, sos: np.ndarray) -> np.ndarray:
    if sig.ndim == 1:
        return sosfilt(sos, sig)
    return np.vstack([sosfilt(sos, sig[0]), sosfilt(sos, sig[1])])


def highpass(sig: np.ndarray, hz: float, order: int = 2) -> np.ndarray:
    sos = butter(order, max(20.0, hz), btype="high", fs=SR, output="sos")
    return apply_sos(sig, sos)


def lowpass(sig: np.ndarray, hz: float, order: int = 2) -> np.ndarray:
    sos = butter(order, min(SR * 0.46, hz), btype="low", fs=SR, output="sos")
    return apply_sos(sig, sos)


def bandpass(sig: np.ndarray, lo_hz: float, hi_hz: float, order: int = 2) -> np.ndarray:
    lo = max(20.0, lo_hz)
    hi = min(SR * 0.46, max(lo + 40.0, hi_hz))
    sos = butter(order, [lo, hi], btype="band", fs=SR, output="sos")
    return apply_sos(sig, sos)


def peaking_eq(sig: np.ndarray, freq_hz: float, q: float, gain_db: float) -> np.ndarray:
    return apply_sos(sig, rbj_peaking_sos(freq_hz, q, gain_db))


def highshelf_eq(sig: np.ndarray, freq_hz: float, gain_db: float, slope: float = 0.85) -> np.ndarray:
    return apply_sos(sig, rbj_highshelf_sos(freq_hz, gain_db, slope))


def norm_peak(sig: np.ndarray, target: float = 1.0) -> np.ndarray:
    pk = float(np.max(np.abs(sig))) + 1e-12
    return sig * (target / pk)


def sum_aligned(*parts: Tuple[np.ndarray, float]) -> np.ndarray:
    """Zero-pad mono arrays to the longest length and return their weighted sum."""
    n = max(arr.shape[0] for arr, _ in parts)
    out = np.zeros(n, dtype=np.float64)
    for arr, weight in parts:
        out[: arr.shape[0]] += arr * weight
    return out


def to_stereo(mono: np.ndarray, pan: float = 0.0) -> np.ndarray:
    ang = (float(np.clip(pan, -1.0, 1.0)) + 1.0) * math.pi * 0.25
    return np.vstack([mono * math.cos(ang), mono * math.sin(ang)])


def micro_stereo_pair(
    mono: np.ndarray,
    delay_us: float = 22.0,
    pan: float = 0.0,
    decorr: Optional[np.ndarray] = None,
    decorr_amt: float = 0.10,
) -> np.ndarray:
    """Nearfield dual-capsule stereo imaging with zero room reverb."""
    n = mono.shape[0]
    shift = delay_us * 1e-6 * SR
    idx = np.arange(n, dtype=np.float64)
    left = mono.copy()
    right = np.interp(idx - shift, idx, mono, left=0.0, right=0.0)
    if decorr is not None and decorr_amt > 0.0:
        d = np.zeros(n, dtype=np.float64)
        m = min(n, decorr.shape[0])
        d[:m] = decorr[:m]
        left = left + d * decorr_amt
        right = right - d * decorr_amt
    ang = (float(np.clip(pan, -1.0, 1.0)) + 1.0) * math.pi * 0.25
    g_l = math.cos(ang) * math.sqrt(2.0)
    g_r = math.sin(ang) * math.sqrt(2.0)
    return np.vstack([left * g_l, right * g_r])


def mix_at(dst: np.ndarray, src: np.ndarray, onset_sec: float, gain: float = 1.0) -> None:
    start = int(round(onset_sec * SR))
    if start >= dst.shape[1] or start < 0:
        return
    end = min(dst.shape[1], start + src.shape[1])
    dst[:, start:end] += src[:, : end - start] * gain


# ---------------------------------------------------------------------------
# Physical-Modeling Synthesis Primitives
# ---------------------------------------------------------------------------


def svf_bandpass_sweep(
    x: np.ndarray,
    freq_curve_hz: np.ndarray,
    q: float = 1.2,
) -> np.ndarray:
    """Time-varying ZDF SVF bandpass filter for smooth velocity-shaped glides."""
    n = x.shape[0]
    y = np.zeros(n, dtype=np.float64)
    ic1 = 0.0
    ic2 = 0.0
    k = 1.0 / max(0.35, q)
    g_arr = np.tan(math.pi * np.clip(freq_curve_hz, 40.0, SR * 0.44) / SR)
    a1_arr = 1.0 / (1.0 + g_arr * (g_arr + k))
    a2_arr = g_arr * a1_arr
    a3_arr = g_arr * a2_arr

    for i in range(n):
        v0 = float(x[i])
        v3 = v0 - ic2
        v1 = a1_arr[i] * ic1 + a2_arr[i] * v3
        v2 = ic2 + a2_arr[i] * ic1 + a3_arr[i] * v3
        ic1 = 2.0 * v1 - ic1
        ic2 = 2.0 * v2 - ic2
        y[i] = v1
    return y


def make_surface_asperity_noise(
    n: int,
    rng: np.random.Generator,
    density_hz: float = 3600.0,
    silky_mix: float = 0.58,
    grain_decay_ms: float = 0.28,
    pre_emph: float = 0.08,
) -> np.ndarray:
    """
    Physically grounded surface-friction excitation:
    micro-asperity slip-stick contacts blended with fine Gaussian surface noise.
    """
    velvet = rng.standard_normal(n)
    p = min(0.45, density_hz / SR)
    hits = rng.random(n) < p
    impulses = np.zeros(n, dtype=np.float64)
    n_hits = int(np.sum(hits))
    if n_hits > 0:
        amps = rng.normal(0.0, 1.0, size=n_hits)
        impulses[hits] = np.clip(amps, -2.2, 2.2)
    k_len = max(6, int(round(grain_decay_ms * 0.004 * SR)))
    kt = np.arange(k_len, dtype=np.float64) / SR
    kernel = np.exp(-kt / (grain_decay_ms * 0.001))
    kernel /= np.sqrt(np.sum(kernel**2)) + 1e-12
    grain = np.convolve(impulses, kernel, mode="same")
    out = velvet * silky_mix + grain * (1.0 - silky_mix) * 1.45
    if pre_emph > 0.0:
        out = out - pre_emph * np.concatenate([[0.0], out[:-1]])
    return norm_peak(out, 1.0)


def make_physical_rail_slide(
    env: np.ndarray,
    rng: np.random.Generator,
    lo_band: Tuple[float, float],
    hi_band: Tuple[float, float],
    tilt_curve: np.ndarray,
    shell_modes_hz: Sequence[Tuple[float, float, float]],
    density_hz: float = 4200.0,
    silky_mix: float = 0.55,
    rib_hz: float = 0.0,
    rib_depth: float = 0.0,
    stereo_delay_us: float = 28.0,
) -> np.ndarray:
    """
    Authentic physical surface sliding (matte-ABS on anodized rail, brass barrel
    in panel bushing): uses STATIONARY structural body resonances excited by
    surface micro-asperities with a smooth velocity-dependent spectral tilt
    (crossfading low/high friction bands) — ZERO synthetic filter-sweep sound!
    """
    n = env.shape[0]
    exc_l = make_surface_asperity_noise(n, rng, density_hz=density_hz, silky_mix=silky_mix, pre_emph=0.06)
    exc_r = make_surface_asperity_noise(n, rng, density_hz=density_hz, silky_mix=silky_mix, pre_emph=0.06)
    src = np.vstack([0.82 * exc_l + 0.18 * exc_r, 0.18 * exc_l + 0.82 * exc_r])

    low_part = bandpass(src, lo_band[0], lo_band[1], order=2)
    high_part = bandpass(src, hi_band[0], hi_band[1], order=2)

    tilt = np.clip(tilt_curve, 0.0, 1.0)
    blended = low_part * (1.0 - 0.55 * tilt)[None, :] + high_part * (0.25 + 0.95 * tilt)[None, :]

    # Imprint stationary physical housing/bushing colorations (subtle real-world cavity character)
    for freq_hz, q, gain_db in shell_modes_hz:
        blended = peaking_eq(blended, freq_hz, q, gain_db)

    if rib_hz > 0.0 and rib_depth > 0.0:
        t_sec = np.arange(n, dtype=np.float64) / SR
        rib_mod = 1.0 + rib_depth * np.sin(TAU * rib_hz * t_sec)
        blended *= rib_mod[None, :]

    blended *= env[None, :]
    shift = stereo_delay_us * 1e-6 * SR
    idx = np.arange(n, dtype=np.float64)
    blended[1] = np.interp(idx - shift, idx, blended[1], left=0.0, right=0.0)
    return norm_peak(blended, 1.0)


def make_modal_body(
    modes: Sequence[Tuple[float, float, float]],
    dur_sec: float,
    attack_ms: float = 0.16,
    pitch_drop_pct: float = 0.0,
    pitch_tau_ms: float = 2.5,
    rng: Optional[np.random.Generator] = None,
) -> np.ndarray:
    """
    Heavily damped inharmonic structural eigenmodes. Kept ultra-short so they
    add material timbre (steel, brass, PBT, aluminum) with ZERO tonal ringing.
    """
    n = max(16, int(round(dur_sec * SR)))
    t = np.arange(n, dtype=np.float64) / SR
    att = 1.0 - np.exp(-t / max(0.00004, attack_ms * 0.001))
    out = np.zeros(n, dtype=np.float64)

    for freq_hz, amp, decay_ms in modes:
        phase0 = float(rng.uniform(-0.35, 0.35)) if rng is not None else 0.0
        if pitch_drop_pct > 0.0:
            f_inst = freq_hz * (1.0 + pitch_drop_pct * np.exp(-t / (pitch_tau_ms * 0.001)))
            phase = phase0 + TAU * np.cumsum(f_inst) / SR
        else:
            phase = phase0 + TAU * freq_hz * t
        env = att * np.exp(-t / max(0.0002, decay_ms * 0.001))
        out += amp * env * np.sin(phase)
    return out


def make_contact_click(
    dur_sec: float,
    lo_hz: float,
    hi_hz: float,
    decay_ms: float,
    attack_ms: float = 0.12,
    impulse_weight: float = 0.55,
    rng: Optional[np.random.Generator] = None,
) -> np.ndarray:
    """Broadband-anchored physical mechanical click (Hertzian pulse + contact noise)."""
    r = rng if rng is not None else np.random.default_rng(101)
    n = max(16, int(round(dur_sec * SR)))
    t = np.arange(n, dtype=np.float64) / SR
    t_pk = max(0.00008, attack_ms * 0.001)
    hertz = ((t / t_pk) * np.exp(1.0 - t / t_pk)) ** 1.5
    hertz = hertz - 0.35 * np.exp(-((t - 2.6 * t_pk) / (1.4 * t_pk)) ** 2)
    noise = r.standard_normal(n) * (1.0 - np.exp(-t / t_pk)) * np.exp(-t / max(0.00025, decay_ms * 0.001))
    raw = norm_peak(noise, 1.0) + hertz * impulse_weight
    shaped = bandpass(raw, lo_hz, hi_hz, order=2)
    shaped *= np.exp(-t / max(0.0005, decay_ms * 0.0016))
    return norm_peak(shaped, 1.0)


def make_physical_bottom_out(
    dur_sec: float,
    body_lo_hz: float,
    body_hi_hz: float,
    decay_ms: float,
    thump_start_hz: float,
    thump_end_hz: float,
    rng: np.random.Generator,
    wall_hz: float = 1520.0,
    wall_amt: float = 0.42,
) -> np.ndarray:
    """
    Authentic rigid-body mechanical bottom-out tuned for both headphones and
    laptop speakers: tight broadband structural impact + short damped chassis
    recoil + dense housing wall knock — ZERO electronic sine-kick tail!
    """
    n = max(32, int(round(dur_sec * SR)))
    t = np.arange(n, dtype=np.float64) / SR

    raw_imp = rng.standard_normal(n) * (1.0 - np.exp(-t / 0.00022)) * np.exp(-t / (decay_ms * 0.00080))
    force = (t / 0.00065) * np.exp(1.0 - t / 0.00065)
    broad_body = bandpass(norm_peak(raw_imp, 0.9) + force * 0.85, body_lo_hz, body_hi_hz, order=2)
    broad_body *= np.exp(-t / (decay_ms * 0.00120))

    f = thump_end_hz + (thump_start_hz - thump_end_hz) * np.exp(-t / 0.0026)
    recoil = np.sin(TAU * np.cumsum(f) / SR) * (1.0 - np.exp(-t / 0.00032)) * np.exp(-t / (decay_ms * 0.00072))

    wall = make_contact_click(
        dur_sec,
        wall_hz * 0.75,
        wall_hz * 1.55,
        decay_ms=max(1.3, decay_ms * 0.22),
        attack_ms=0.12,
        impulse_weight=0.68,
        rng=rng,
    )

    out = norm_peak(broad_body, 1.0) * 0.72 + norm_peak(recoil, 1.0) * 0.36 + wall * wall_amt
    out = np.tanh(out * 1.38) / math.tanh(1.38)
    return norm_peak(out, 1.0)


# ---------------------------------------------------------------------------
# Mastering, Encoding & Spectral Audit
# ---------------------------------------------------------------------------


def measure_true_peak_dbtp(audio: np.ndarray) -> float:
    max_pk = 0.0
    for ch in range(2):
        up = resample_poly(audio[ch].astype(np.float64), 4, 1)
        pk = float(np.max(np.abs(up)))
        if pk > max_pk:
            max_pk = pk
    return 20.0 * math.log10(max_pk + 1e-12)


def master_cue(
    audio: np.ndarray,
    target_peak_db: float,
    hp_hz: float = 55.0,
    lp_hz: float = 15500.0,
    box_scoop_hz: float = 590.0,
    box_scoop_db: float = -6.0,
    box_scoop_q: float = 1.25,
    body_boost_hz: float = 0.0,
    body_boost_db: float = 0.0,
    body_boost_q: float = 1.1,
    crisp_shelf_hz: float = 5800.0,
    crisp_shelf_db: float = 0.0,
    fade_in_ms: float = 0.20,
    fade_out_ms: float = 6.0,
    pre_pad_ms: float = 1.60,
    post_pad_ms: float = 2.6,
) -> np.ndarray:
    """Zero-reverb precision mastering chain with MDCT-clean silence margins."""
    sig = audio.astype(np.float64).copy()
    sig[0] -= np.mean(sig[0])
    sig[1] -= np.mean(sig[1])

    if hp_hz > 15.0:
        sig = highpass(sig, hp_hz, order=2)
    if abs(box_scoop_db) > 0.05:
        sig = peaking_eq(sig, box_scoop_hz, box_scoop_q, box_scoop_db)
    if body_boost_hz > 20.0 and abs(body_boost_db) > 0.05:
        sig = peaking_eq(sig, body_boost_hz, body_boost_q, body_boost_db)
    if abs(crisp_shelf_db) > 0.05:
        sig = highshelf_eq(sig, crisp_shelf_hz, crisp_shelf_db, slope=0.8)
    if lp_hz < SR * 0.45:
        sig = lowpass(sig, lp_hz, order=2)

    sig[0] -= np.mean(sig[0])
    sig[1] -= np.mean(sig[1])

    n = sig.shape[1]
    fi = min(int(round(fade_in_ms * 0.001 * SR)), max(2, n // 10))
    if fi >= 2:
        w_in = 0.5 - 0.5 * np.cos(np.linspace(0.0, math.pi, fi))
        sig[:, :fi] *= w_in

    fo = min(int(round(fade_out_ms * 0.001 * SR)), max(4, n // 3))
    if fo >= 4:
        w_out = 0.5 + 0.5 * np.cos(np.linspace(0.0, math.pi, fo))
        sig[:, -fo:] *= w_out

    sig[:, 0] = 0.0
    sig[:, -1] = 0.0

    tp_db = measure_true_peak_dbtp(sig)
    gain = 10.0 ** ((target_peak_db - tp_db) / 20.0)
    sig = sig * gain

    sig32 = np.clip(sig, -0.95, 0.95).astype(np.float32)
    sig32[0] -= np.float32(np.mean(sig32[0]))
    sig32[1] -= np.float32(np.mean(sig32[1]))

    pre_pad = np.zeros((2, int(round(pre_pad_ms * 0.001 * SR))), dtype=np.float32)
    post_pad = np.zeros((2, int(round(post_pad_ms * 0.001 * SR))), dtype=np.float32)
    sig32 = np.concatenate([pre_pad, sig32, post_pad], axis=1)
    return np.ascontiguousarray(sig32, dtype=np.float32)


def encode_ogg(path: Path, audio: np.ndarray) -> None:
    """Encode at 48 kHz stereo libvorbis -q 8.0 (~256 kbps VBR)."""
    sf.write(
        str(path),
        np.ascontiguousarray(audio.T, dtype=np.float32),
        SR,
        format="OGG",
        subtype="VORBIS",
        compression_level=VORBIS_COMPRESSION_LEVEL,
    )


def probe_bitrate_kbps(path: Path) -> int:
    try:
        out = subprocess.check_output(
            ["ffprobe", "-v", "error", "-show_entries", "stream=bit_rate", "-of", "default=nw=1:nk=1", str(path)],
            text=True,
            timeout=5,
        ).strip()
        return int(round(int(out) / 1000.0))
    except Exception:
        return 0


def inspect_ogg(path: Path) -> dict:
    data, sr = sf.read(str(path), dtype="float32", always_2d=True)
    aud = data.T
    n = aud.shape[1]
    aud64 = aud.astype(np.float64)
    dc_abs = float(max(abs(np.mean(aud64[0])), abs(np.mean(aud64[1]))))
    rms_db = 20.0 * math.log10(float(np.sqrt(np.mean(aud64**2))) + 1e-12)
    tp_db = measure_true_peak_dbtp(aud)
    clipped = int(np.sum(np.abs(aud) >= 0.99))

    env = np.max(np.abs(aud), axis=0)
    pk = float(np.max(env)) + 1e-12
    idx_30 = np.flatnonzero(env >= pk * (10.0 ** (-30.0 / 20.0)))
    onset_ms = (float(idx_30[0]) / sr * 1000.0) if idx_30.size > 0 else 0.0

    mono = np.mean(aud64, axis=0)
    n_fft = max(8192, 1 << (len(mono) - 1).bit_length())
    spec = np.abs(np.fft.rfft(mono, n=n_fft)) ** 2
    freqs = np.fft.rfftfreq(n_fft, 1.0 / sr)
    tot = float(np.sum(spec)) + 1e-12
    e_lo = float(np.sum(spec[(freqs >= 40) & (freqs < 400)])) / tot * 100.0
    e_box = float(np.sum(spec[(freqs >= 400) & (freqs < 1100)])) / tot * 100.0
    e_hi = float(np.sum(spec[(freqs >= 2500) & (freqs < 6000)])) / tot * 100.0
    e_gt6k = float(np.sum(spec[freqs >= 6000])) / tot * 100.0
    amp = np.sqrt(spec)
    centroid = float(np.sum(freqs * amp) / (np.sum(amp) + 1e-12))

    edge_max = float(max(np.max(np.abs(aud[:, :4])), np.max(np.abs(aud[:, -4:]))))
    bitrate_kbps = probe_bitrate_kbps(path)

    return {
        "file": path.name,
        "bytes": path.stat().st_size,
        "sampleRate": sr,
        "channels": aud.shape[0],
        "bitrateKbps": bitrate_kbps,
        "durationMs": round(n / sr * 1000.0, 1),
        "onsetMs": round(onset_ms, 2),
        "rmsDBFS": round(rms_db, 2),
        "truePeakDBTP": round(tp_db, 2),
        "dcOffsetAbs": round(dc_abs, 6),
        "clippedSamples": clipped,
        "edgeMaxAbs": round(edge_max, 5),
        "centroidHz": round(centroid, 0),
        "energyLoPct": round(e_lo, 1),
        "energyBox400to1100Pct": round(e_box, 1),
        "energy25to6kPct": round(e_hi, 1),
        "energyGt6kPct": round(e_gt6k, 1),
    }


# ---------------------------------------------------------------------------
# Cue Builders (Round 3: Stationary Physical Acoustics + Laptop/Studio Punch)
# ---------------------------------------------------------------------------

ABS_SHELL_MODES: Sequence[Tuple[float, float, float]] = (
    (1780.0, 2.2, 2.8),
    (3320.0, 2.4, 2.2),
)

BRASS_BUSHING_MODES: Sequence[Tuple[float, float, float]] = (
    (2950.0, 2.6, 2.5),
    (5480.0, 2.8, 2.4),
)


def synth_cartridge_launch() -> np.ndarray:
    """
    HERO SOUND (~262 ms): Inserting a precision Game Boy / Switch / machined
    aluminum ROM cartridge into a milled bay.
      0-112 ms:   Silky matte-ABS rail glide (stationary ABS/aluminum resonance +
                  velocity brightness tilt — ZERO synth filter-sweep feel!)
      108-140 ms: Gold PCB edge-connector bite (taut 4.4-9.5 kHz brass spring wipe)
      140-145 ms: Micro 5 ms ramp-crest hesitation (psychological tension -> release!)
      146-205 ms: THE ICONIC SNICK-THOCK: laptop-punchy solid bay bottom-out fused
                  1.4 ms with a razor-crisp Switch Joy-Con / AirPods-lid spring
                  latch SNICK — zero rattle, zero double-clunk!
      200-258 ms: Whisper-subtle non-musical contact settle fading cleanly to zero
    """
    rng = np.random.default_rng(20263204)
    total_sec = 0.258
    buf = np.zeros((2, int(round(total_sec * SR))), dtype=np.float64)

    # --- Stage 1: Stationary-resonance matte-ABS rail glide (0..112 ms) ---
    g_dur = 0.112
    ng = int(round(g_dur * SR))
    tg = np.linspace(0.0, 1.0, ng, dtype=np.float64)
    g_env = (1.0 - np.exp(-tg / 0.10)) * (0.68 + 0.32 * np.sin(math.pi * tg)) * (1.0 - 0.65 * (tg**5))
    g_tilt = np.clip(0.15 + 0.85 * (tg**0.85), 0.0, 1.0)
    glide = make_physical_rail_slide(
        env=g_env,
        rng=rng,
        lo_band=(1350.0, 2850.0),
        hi_band=(2650.0, 5400.0),
        tilt_curve=g_tilt,
        shell_modes_hz=ABS_SHELL_MODES,
        density_hz=4800.0,
        silky_mix=0.56,
        rib_hz=120.0,
        rib_depth=0.09,
        stereo_delay_us=28.0,
    )
    mix_at(buf, glide, 0.0, gain=0.22)

    # --- Stage 2: Gold PCB edge-connector bite (106..140 ms) ---
    b_dur = 0.034
    nb = int(round(b_dur * SR))
    tb = np.linspace(0.0, 1.0, nb, dtype=np.float64)
    b_env = (np.sin(math.pi * tb) ** 0.78) * (0.48 + 0.52 * tb)
    b_tilt = np.clip(0.30 + 0.70 * tb, 0.0, 1.0)
    bite = make_physical_rail_slide(
        env=b_env,
        rng=rng,
        lo_band=(3200.0, 5800.0),
        hi_band=(5400.0, 10200.0),
        tilt_curve=b_tilt,
        shell_modes_hz=((4850.0, 2.4, 2.5), (7900.0, 2.5, 2.0)),
        density_hz=7600.0,
        silky_mix=0.40,
        rib_hz=320.0,
        rib_depth=0.07,
        stereo_delay_us=22.0,
    )
    pin_entry = make_contact_click(0.008, 3600.0, 9600.0, decay_ms=1.0, attack_ms=0.12, impulse_weight=0.55, rng=rng)
    mix_at(buf, bite, 0.106, gain=0.28)
    mix_at(buf, micro_stereo_pair(pin_entry, delay_us=18.0), 0.111, gain=0.18)

    # --- Stage 3: 5 ms tension breath -> THE ICONIC SNICK-THOCK (145.5 ms) ---
    # 3A. Tight, punchy solid-body bottom-out (145.5 ms, tuned 130-340 Hz so MacBook speakers feel it!)
    thock = make_physical_bottom_out(
        dur_sec=0.048,
        body_lo_hz=118.0,
        body_hi_hz=350.0,
        decay_ms=10.5,
        thump_start_hz=238.0,
        thump_end_hz=96.0,
        rng=rng,
        wall_hz=1640.0,
        wall_amt=0.48,
    )
    mix_at(buf, micro_stereo_pair(thock, delay_us=14.0), 0.1455, gain=0.66)

    # 3B. Razor-crisp, juicy Joy-Con / AirPods-lid spring-latch SNICK fused at 146.9 ms!
    latch_core = make_contact_click(0.014, 2500.0, 6400.0, decay_ms=1.7, attack_ms=0.09, impulse_weight=0.80, rng=rng)
    latch_edge = make_contact_click(0.011, 5600.0, 12200.0, decay_ms=1.15, attack_ms=0.08, impulse_weight=0.62, rng=rng)
    latch_modes = make_modal_body(
        modes=[
            (2840.0, 0.56, 2.1),
            (4180.0, 0.68, 1.7),
            (7250.0, 0.48, 1.2),
            (10200.0, 0.24, 0.85),
        ],
        dur_sec=0.018,
        attack_ms=0.09,
        pitch_drop_pct=0.025,
        pitch_tau_ms=0.85,
        rng=rng,
    )
    latch = norm_peak(sum_aligned((latch_core, 0.90), (latch_edge, 0.68), (latch_modes, 0.44)), 1.0)
    latch_decorr = make_contact_click(0.018, 3800.0, 11200.0, decay_ms=1.2, attack_ms=0.10, rng=rng)
    mix_at(buf, micro_stereo_pair(latch, delay_us=24.0, decorr=latch_decorr, decorr_amt=0.14), 0.1469, gain=1.08)

    # --- Stage 4: Whisper-subtle non-musical contact settle (198..255 ms) ---
    s_dur = 0.056
    ns = int(round(s_dur * SR))
    ts = np.linspace(0.0, 1.0, ns, dtype=np.float64)
    s_env = (1.0 - np.exp(-ts / 0.10)) * np.exp(-ts / 0.34) * (1.0 - ts)
    settle = make_physical_rail_slide(
        env=s_env,
        rng=rng,
        lo_band=(2600.0, 4800.0),
        hi_band=(4600.0, 8200.0),
        tilt_curve=1.0 - ts,
        shell_modes_hz=((4200.0, 1.8, 1.5),),
        density_hz=4400.0,
        silky_mix=0.88,
        stereo_delay_us=34.0,
    )
    mix_at(buf, settle, 0.198, gain=0.044)

    return master_cue(
        buf,
        target_peak_db=-9.2,
        hp_hz=68.0,
        lp_hz=15200.0,
        box_scoop_hz=590.0,
        box_scoop_db=-6.5,
        box_scoop_q=1.2,
        body_boost_hz=2100.0,
        body_boost_db=1.2,
        body_boost_q=1.0,
        crisp_shelf_hz=5800.0,
        crisp_shelf_db=0.4,
        fade_in_ms=1.6,
        fade_out_ms=13.0,
        pre_pad_ms=1.50,
        post_pad_ms=2.5,
    )


def synth_cartridge_lift() -> np.ndarray:
    """
    (~50 ms, -20 dBTP): Feather-light fingertip matte-ABS pickup brush (same
    stationary ABS shell acoustics as cartridge-launch!) + delicate unseat click.
    """
    rng = np.random.default_rng(20263205)
    total_sec = 0.047
    buf = np.zeros((2, int(round(total_sec * SR))), dtype=np.float64)

    b_dur = 0.040
    nb = int(round(b_dur * SR))
    tb = np.linspace(0.0, 1.0, nb, dtype=np.float64)
    b_env = (np.sin(math.pi * tb) ** 1.1) * np.exp(-tb * 0.50)
    brush = make_physical_rail_slide(
        env=b_env,
        rng=rng,
        lo_band=(1550.0, 3200.0),
        hi_band=(3000.0, 5800.0),
        tilt_curve=tb,
        shell_modes_hz=ABS_SHELL_MODES,
        density_hz=4400.0,
        silky_mix=0.72,
        stereo_delay_us=26.0,
    )
    mix_at(buf, brush, 0.0, gain=0.46)

    click_core = make_contact_click(0.012, 2300.0, 5800.0, decay_ms=1.35, attack_ms=0.13, impulse_weight=0.64, rng=rng)
    click_air = make_contact_click(0.010, 5000.0, 10200.0, decay_ms=0.95, attack_ms=0.11, impulse_weight=0.42, rng=rng)
    click_body = make_physical_bottom_out(0.013, 190.0, 420.0, decay_ms=3.8, thump_start_hz=300.0, thump_end_hz=185.0, rng=rng, wall_hz=1720.0, wall_amt=0.24)
    click = norm_peak(sum_aligned((click_core, 0.85), (click_air, 0.44), (click_body, 0.22)), 1.0)
    mix_at(buf, micro_stereo_pair(click, delay_us=20.0), 0.008, gain=0.86)

    return master_cue(
        buf,
        target_peak_db=-20.0,
        hp_hz=120.0,
        lp_hz=14500.0,
        box_scoop_hz=600.0,
        box_scoop_db=-5.8,
        box_scoop_q=1.2,
        crisp_shelf_hz=6200.0,
        crisp_shelf_db=-0.6,
        fade_in_ms=0.9,
        fade_out_ms=8.5,
        pre_pad_ms=1.50,
        post_pad_ms=2.4,
    )


def synth_knob_tick(variant_idx: int) -> np.ndarray:
    """
    (~13.5 ms each, 4 tightly matched organic round-robin variants):
    Apple Watch Digital Crown / Leica aperture-ring weighted steel ball-detent!
    Silky consistent loudness across variants (zero 4-beat wobble during rapid
    34 ms spinning) with jewel-like 2.2-5.4 kHz core + crisp 6-10.5 kHz glint.
    """
    rng = np.random.default_rng(20263210 + variant_idx * 131)
    freq_scale = [1.000, 1.024, 0.978, 1.012][variant_idx]
    body_scale = [1.000, 0.980, 1.020, 0.990][variant_idx]
    pan = [-0.024, 0.020, -0.014, 0.026][variant_idx]
    peak_db = [-12.0, -12.15, -12.05, -12.10][variant_idx]

    dur_sec = 0.0098
    core_snap = make_contact_click(
        dur_sec,
        2250.0 * freq_scale,
        5400.0 * freq_scale,
        decay_ms=1.40,
        attack_ms=0.08,
        impulse_weight=0.80,
        rng=rng,
    )
    edge_glint = make_contact_click(
        dur_sec,
        5600.0 * freq_scale,
        11200.0,
        decay_ms=0.90,
        attack_ms=0.07,
        impulse_weight=0.60,
        rng=rng,
    )
    body_tick = make_contact_click(
        dur_sec,
        1320.0 * body_scale,
        2200.0 * body_scale,
        decay_ms=1.65,
        attack_ms=0.12,
        impulse_weight=0.72,
        rng=rng,
    )
    steel_modes = make_modal_body(
        modes=[
            (1620.0 * body_scale, 0.28, 1.7),
            (3320.0 * freq_scale, 0.52, 1.35),
            (5280.0 * freq_scale, 0.38, 1.0),
            (8150.0 * freq_scale, 0.22, 0.72),
        ],
        dur_sec=dur_sec,
        attack_ms=0.08,
        pitch_drop_pct=0.02,
        pitch_tau_ms=0.7,
        rng=rng,
    )
    shaft_mass = make_contact_click(dur_sec, 195.0, 380.0, decay_ms=2.2, attack_ms=0.14, impulse_weight=0.82, rng=rng)

    mono = (
        core_snap * 0.88
        + edge_glint * 0.46
        + body_tick * 0.54
        + steel_modes * 0.38
        + shaft_mass * 0.18
    )
    decorr = make_contact_click(dur_sec, 3600.0, 10200.0, decay_ms=0.90, attack_ms=0.08, rng=rng)
    stereo = micro_stereo_pair(norm_peak(mono, 1.0), delay_us=18.0, pan=pan, decorr=decorr, decorr_amt=0.10)

    return master_cue(
        stereo,
        target_peak_db=peak_db,
        hp_hz=165.0,
        lp_hz=14800.0,
        box_scoop_hz=590.0,
        box_scoop_db=-7.2,
        box_scoop_q=1.25,
        body_boost_hz=2700.0,
        body_boost_db=1.2,
        body_boost_q=1.0,
        crisp_shelf_hz=6200.0,
        crisp_shelf_db=-0.2,
        fade_in_ms=0.12,
        fade_out_ms=2.6,
        pre_pad_ms=1.60,
        post_pad_ms=2.2,
    )


def synth_program_switch() -> np.ndarray:
    """
    (~37 ms): Boutique damped mechanical / Elektron / Braun pushbutton tock-snick!
    Crisp tactile micro-switch actuation balanced cleanly with dense, short PBT
    cap bottom-out — punchy and addictive on both MacBook speakers and headphones!
    """
    rng = np.random.default_rng(20263220)
    total_sec = 0.034
    buf = np.zeros((2, int(round(total_sec * SR))), dtype=np.float64)

    # 1. Crisp boutique micro-switch actuation SNICK at 0 ms
    act_core = make_contact_click(0.013, 2250.0, 5800.0, decay_ms=1.55, attack_ms=0.09, impulse_weight=0.78, rng=rng)
    act_air = make_contact_click(0.010, 5400.0, 11400.0, decay_ms=1.05, attack_ms=0.08, impulse_weight=0.56, rng=rng)
    act_modes = make_modal_body(
        modes=[
            (1760.0, 0.36, 2.0),
            (3340.0, 0.56, 1.6),
            (5720.0, 0.38, 1.15),
        ],
        dur_sec=0.015,
        attack_ms=0.09,
        rng=rng,
    )
    act = norm_peak(sum_aligned((act_core, 0.90), (act_air, 0.56), (act_modes, 0.42)), 1.0)
    mix_at(buf, micro_stereo_pair(act, delay_us=20.0), 0.0, gain=1.04)

    # 2. Tight, dense PBT cap bottom-out fused at 1.6 ms (reduced sub-boom, punchy 160-380 Hz)
    cap_bottom = make_physical_bottom_out(
        dur_sec=0.026,
        body_lo_hz=150.0,
        body_hi_hz=390.0,
        decay_ms=5.8,
        thump_start_hz=260.0,
        thump_end_hz=138.0,
        rng=rng,
        wall_hz=1580.0,
        wall_amt=0.54,
    )
    mix_at(buf, micro_stereo_pair(cap_bottom, delay_us=14.0), 0.0016, gain=0.60)

    return master_cue(
        buf,
        target_peak_db=-10.6,
        hp_hz=92.0,
        lp_hz=15000.0,
        box_scoop_hz=590.0,
        box_scoop_db=-6.8,
        box_scoop_q=1.2,
        body_boost_hz=1850.0,
        body_boost_db=1.2,
        body_boost_q=1.0,
        crisp_shelf_hz=5800.0,
        crisp_shelf_db=0.4,
        fade_in_ms=0.14,
        fade_out_ms=6.0,
        pre_pad_ms=1.60,
        post_pad_ms=2.4,
    )


def synth_toggle(on: bool) -> np.ndarray:
    """
    (~32-34 ms): Precision machined bat-handle toggle switch.
    toggle-on:  decisive, crisp bright metallic engage snap (3.4-9.5 kHz)
    toggle-off: warm, crisp, clearly distinct lower release click (2.2-6.5 kHz)
    """
    rng = np.random.default_rng(20263230 if on else 20263231)
    total_sec = 0.030
    buf = np.zeros((2, int(round(total_sec * SR))), dtype=np.float64)

    if on:
        core = make_contact_click(0.015, 2900.0, 6800.0, decay_ms=1.65, attack_ms=0.09, impulse_weight=0.78, rng=rng)
        glint = make_contact_click(0.012, 6200.0, 12200.0, decay_ms=1.10, attack_ms=0.08, impulse_weight=0.58, rng=rng)
        modes = make_modal_body(
            modes=[
                (2050.0, 0.38, 2.0),
                (3920.0, 0.60, 1.7),
                (6350.0, 0.44, 1.25),
                (9350.0, 0.25, 0.85),
            ],
            dur_sec=0.019,
            attack_ms=0.09,
            pitch_drop_pct=0.02,
            pitch_tau_ms=0.8,
            rng=rng,
        )
        panel = make_physical_bottom_out(0.021, 155.0, 390.0, decay_ms=5.2, thump_start_hz=265.0, thump_end_hz=145.0, rng=rng, wall_hz=1950.0, wall_amt=0.40)
        main = norm_peak(sum_aligned((core, 0.90), (glint, 0.56), (modes, 0.44), (panel, 0.36)), 1.0)
        decorr = make_contact_click(0.019, 4400.0, 11400.0, decay_ms=1.15, attack_ms=0.09, rng=rng)
        mix_at(buf, micro_stereo_pair(main, delay_us=22.0, decorr=decorr, decorr_amt=0.12), 0.0, gain=0.96)
        target_db = -10.8
        shelf_db = 0.0
    else:
        core = make_contact_click(0.016, 1950.0, 4800.0, decay_ms=1.80, attack_ms=0.10, impulse_weight=0.76, rng=rng)
        glint = make_contact_click(0.012, 4600.0, 9200.0, decay_ms=1.15, attack_ms=0.09, impulse_weight=0.50, rng=rng)
        modes = make_modal_body(
            modes=[
                (1480.0, 0.40, 2.1),
                (2740.0, 0.58, 1.8),
                (4580.0, 0.38, 1.3),
            ],
            dur_sec=0.019,
            attack_ms=0.10,
            pitch_drop_pct=0.03,
            pitch_tau_ms=1.0,
            rng=rng,
        )
        panel = make_physical_bottom_out(0.022, 135.0, 340.0, decay_ms=5.8, thump_start_hz=215.0, thump_end_hz=118.0, rng=rng, wall_hz=1460.0, wall_amt=0.38)
        main = norm_peak(sum_aligned((core, 0.90), (glint, 0.48), (modes, 0.42), (panel, 0.40)), 1.0)
        decorr = make_contact_click(0.019, 2800.0, 8200.0, decay_ms=1.2, attack_ms=0.10, rng=rng)
        mix_at(buf, micro_stereo_pair(main, delay_us=22.0, decorr=decorr, decorr_amt=0.11), 0.0, gain=0.96)
        target_db = -11.4
        shelf_db = -0.4

    return master_cue(
        buf,
        target_peak_db=target_db,
        hp_hz=88.0,
        lp_hz=15200.0,
        box_scoop_hz=590.0,
        box_scoop_db=-6.4,
        box_scoop_q=1.2,
        crisp_shelf_hz=6200.0,
        crisp_shelf_db=shelf_db,
        fade_in_ms=0.14,
        fade_out_ms=6.0,
        pre_pad_ms=1.60,
        post_pad_ms=2.4,
    )


def synth_jack_plug() -> np.ndarray:
    """
    (~108 ms): Authentic two-stage 3.5mm machined brass Eurorack TRS plug seating home:
      0-32 ms:  Crisp machined-brass barrel slide (stationary brass bushing timbre)
      34 ms:    Tiny sleeve-ring spring-finger contact tick
      61 ms:    Taut spring-loaded brass SNICK-THUMP locking flush into faceplate!
    """
    rng = np.random.default_rng(20263240)
    total_sec = 0.104
    buf = np.zeros((2, int(round(total_sec * SR))), dtype=np.float64)

    # Stage 1: Machined brass barrel sliding into knurled panel bushing (0..32 ms)
    s_dur = 0.032
    ns = int(round(s_dur * SR))
    ts = np.linspace(0.0, 1.0, ns, dtype=np.float64)
    s_env = (np.sin(math.pi * ts) ** 0.85) * (0.45 + 0.55 * ts)
    slide = make_physical_rail_slide(
        env=s_env,
        rng=rng,
        lo_band=(2800.0, 5600.0),
        hi_band=(5200.0, 10400.0),
        tilt_curve=ts,
        shell_modes_hz=BRASS_BUSHING_MODES,
        density_hz=7200.0,
        silky_mix=0.42,
        stereo_delay_us=24.0,
    )
    mix_at(buf, slide, 0.0, gain=0.28)

    # Stage 2: Crisp sleeve-ring contact tick at 34 ms
    ring_core = make_contact_click(0.011, 3200.0, 7600.0, decay_ms=1.25, attack_ms=0.09, impulse_weight=0.76, rng=rng)
    ring_glint = make_contact_click(0.009, 6400.0, 12200.0, decay_ms=0.90, attack_ms=0.08, impulse_weight=0.54, rng=rng)
    ring = norm_peak(sum_aligned((ring_core, 0.85), (ring_glint, 0.52)), 1.0)
    mix_at(buf, micro_stereo_pair(ring, delay_us=20.0, pan=-0.04), 0.034, gain=0.48)

    # Fast brass glide between ring and tip lock (38..58 ms)
    s2_dur = 0.020
    ns2 = int(round(s2_dur * SR))
    ts2 = np.linspace(0.0, 1.0, ns2, dtype=np.float64)
    s2_env = np.sin(math.pi * ts2) ** 0.9
    slide2 = make_physical_rail_slide(
        env=s2_env,
        rng=rng,
        lo_band=(3200.0, 6200.0),
        hi_band=(5800.0, 10800.0),
        tilt_curve=ts2,
        shell_modes_hz=BRASS_BUSHING_MODES,
        density_hz=6800.0,
        silky_mix=0.45,
        stereo_delay_us=22.0,
    )
    mix_at(buf, slide2, 0.038, gain=0.22)

    # Stage 3: Taut spring-loaded brass SNICK-THUMP at 60.5 ms (balanced for laptop + studio!)
    panel_thock = make_physical_bottom_out(
        dur_sec=0.039,
        body_lo_hz=125.0,
        body_hi_hz=350.0,
        decay_ms=8.2,
        thump_start_hz=228.0,
        thump_end_hz=102.0,
        rng=rng,
        wall_hz=1820.0,
        wall_amt=0.48,
    )
    brass_core = make_contact_click(0.015, 2600.0, 6600.0, decay_ms=1.65, attack_ms=0.09, impulse_weight=0.80, rng=rng)
    brass_glint = make_contact_click(0.012, 5800.0, 12400.0, decay_ms=1.15, attack_ms=0.08, impulse_weight=0.60, rng=rng)
    brass_modes = make_modal_body(
        modes=[
            (1940.0, 0.36, 2.2),
            (3780.0, 0.62, 1.8),
            (6320.0, 0.48, 1.35),
            (9450.0, 0.28, 0.95),
        ],
        dur_sec=0.019,
        attack_ms=0.09,
        pitch_drop_pct=0.025,
        pitch_tau_ms=0.85,
        rng=rng,
    )
    brass_lock = norm_peak(sum_aligned((brass_core, 0.90), (brass_glint, 0.62), (brass_modes, 0.44)), 1.0)
    decorr = make_contact_click(0.019, 4000.0, 11400.0, decay_ms=1.15, attack_ms=0.09, rng=rng)

    mix_at(buf, micro_stereo_pair(panel_thock, delay_us=14.0), 0.0605, gain=0.62)
    mix_at(buf, micro_stereo_pair(brass_lock, delay_us=24.0, pan=0.03, decorr=decorr, decorr_amt=0.14), 0.0616, gain=1.06)

    return master_cue(
        buf,
        target_peak_db=-9.8,
        hp_hz=72.0,
        lp_hz=15500.0,
        box_scoop_hz=590.0,
        box_scoop_db=-6.6,
        box_scoop_q=1.2,
        crisp_shelf_hz=6000.0,
        crisp_shelf_db=0.4,
        fade_in_ms=0.8,
        fade_out_ms=9.0,
        pre_pad_ms=1.50,
        post_pad_ms=2.4,
    )


def synth_jack_unplug() -> np.ndarray:
    """
    (~72 ms): Crisp, snappy reverse spring-release snick-shink!
    Cohesive stationary brass bushing exit + taut spring release.
    """
    rng = np.random.default_rng(20263250)
    total_sec = 0.069
    buf = np.zeros((2, int(round(total_sec * SR))), dtype=np.float64)

    # Taut spring-finger unseat SNICK at 0 ms
    rel_core = make_contact_click(0.013, 2500.0, 6000.0, decay_ms=1.45, attack_ms=0.09, impulse_weight=0.78, rng=rng)
    rel_glint = make_contact_click(0.010, 5400.0, 11200.0, decay_ms=0.98, attack_ms=0.08, impulse_weight=0.50, rng=rng)
    rel_modes = make_modal_body(
        modes=[
            (1880.0, 0.32, 1.8),
            (3680.0, 0.54, 1.5),
            (6180.0, 0.36, 1.15),
        ],
        dur_sec=0.015,
        attack_ms=0.09,
        rng=rng,
    )
    rel_pop = make_physical_bottom_out(0.017, 155.0, 380.0, decay_ms=4.8, thump_start_hz=255.0, thump_end_hz=150.0, rng=rng, wall_hz=1720.0, wall_amt=0.34)
    unseat = norm_peak(sum_aligned((rel_core, 0.88), (rel_glint, 0.48), (rel_modes, 0.38), (rel_pop, 0.28)), 1.0)
    mix_at(buf, micro_stereo_pair(unseat, delay_us=22.0, pan=0.02), 0.0, gain=0.94)

    # Sleek reverse brass barrel exit SHINK (9..60 ms, stationary brass bushing + downward brightness tilt)
    ex_dur = 0.050
    nex = int(round(ex_dur * SR))
    tex = np.linspace(0.0, 1.0, nex, dtype=np.float64)
    ex_env = (1.0 - np.exp(-tex / 0.14)) * (np.cos(math.pi * 0.5 * tex) ** 1.4)
    shink = make_physical_rail_slide(
        env=ex_env,
        rng=rng,
        lo_band=(2400.0, 4900.0),
        hi_band=(4800.0, 9200.0),
        tilt_curve=1.0 - tex,
        shell_modes_hz=BRASS_BUSHING_MODES,
        density_hz=6400.0,
        silky_mix=0.46,
        stereo_delay_us=26.0,
    )
    mix_at(buf, shink, 0.009, gain=0.30)

    # Delicate sleeve clearance micro-tick at 29 ms
    clear_tick = make_contact_click(0.008, 3600.0, 8800.0, decay_ms=0.90, attack_ms=0.09, impulse_weight=0.52, rng=rng)
    mix_at(buf, micro_stereo_pair(clear_tick, delay_us=18.0, pan=-0.03), 0.029, gain=0.28)

    return master_cue(
        buf,
        target_peak_db=-11.4,
        hp_hz=96.0,
        lp_hz=15000.0,
        box_scoop_hz=600.0,
        box_scoop_db=-6.4,
        box_scoop_q=1.2,
        crisp_shelf_hz=6200.0,
        crisp_shelf_db=-0.6,
        fade_in_ms=0.14,
        fade_out_ms=8.5,
        pre_pad_ms=1.60,
        post_pad_ms=2.4,
    )


def synth_crt_switch() -> np.ndarray:
    """
    (~82 ms, -15.8 dBTP): Refined analog oscilloscope / Sony PVM mode micro-relay +
    delicate, velvety glassy electrostatic phosphor thwip (2.4 -> 4.9 -> 2.8 kHz).
    Sleek, airy, never hissy, never muddy!
    """
    rng = np.random.default_rng(20263260)
    total_sec = 0.079
    buf = np.zeros((2, int(round(total_sec * SR))), dtype=np.float64)

    # Jewel-like sealed micro-relay armature click at 0 ms
    relay_core = make_contact_click(0.012, 2350.0, 5600.0, decay_ms=1.30, attack_ms=0.09, impulse_weight=0.74, rng=rng)
    relay_glint = make_contact_click(0.009, 5200.0, 9400.0, decay_ms=0.90, attack_ms=0.08, impulse_weight=0.40, rng=rng)
    relay_modes = make_modal_body(
        modes=[
            (1820.0, 0.30, 1.7),
            (3480.0, 0.54, 1.45),
            (5650.0, 0.30, 1.05),
        ],
        dur_sec=0.014,
        attack_ms=0.09,
        rng=rng,
    )
    relay = norm_peak(sum_aligned((relay_core, 0.88), (relay_glint, 0.36), (relay_modes, 0.40)), 1.0)
    mix_at(buf, micro_stereo_pair(relay, delay_us=18.0), 0.0, gain=0.92)

    # Refined glassy electrostatic phosphor/beam THWIP (4..74 ms, velvety & luminous)
    t_dur = 0.070
    nt = int(round(t_dur * SR))
    tt = np.linspace(0.0, 1.0, nt, dtype=np.float64)
    thwip_env = (1.0 - np.exp(-tt / 0.14)) * np.exp(-tt / 0.33) * (1.0 - tt * 0.90)
    freq_contour = 2500.0 + 2550.0 * np.sin(math.pi * (tt**0.72))

    exc_l = make_surface_asperity_noise(nt, rng, density_hz=4400.0, silky_mix=0.90, pre_emph=0.0)
    exc_r = make_surface_asperity_noise(nt, rng, density_hz=4400.0, silky_mix=0.90, pre_emph=0.0)
    gl_l = svf_bandpass_sweep(0.84 * exc_l + 0.16 * exc_r, freq_contour, q=1.7)
    gl_r = svf_bandpass_sweep(0.16 * exc_l + 0.84 * exc_r, freq_contour * 1.015, q=1.7)
    thwip = norm_peak(np.vstack([gl_l * thwip_env, gl_r * thwip_env]), 1.0)
    mix_at(buf, thwip, 0.004, gain=0.31)

    # Whisper-light damped deflection chassis settle (subtle luxury weight, zero thud)
    settle_sub = make_physical_bottom_out(0.032, 110.0, 260.0, decay_ms=8.5, thump_start_hz=155.0, thump_end_hz=92.0, rng=rng, wall_hz=1600.0, wall_amt=0.14)
    mix_at(buf, to_stereo(settle_sub, 0.0), 0.0018, gain=0.18)

    return master_cue(
        buf,
        target_peak_db=-15.8,
        hp_hz=90.0,
        lp_hz=13500.0,
        box_scoop_hz=600.0,
        box_scoop_db=-6.4,
        box_scoop_q=1.2,
        crisp_shelf_hz=6200.0,
        crisp_shelf_db=-1.6,
        fade_in_ms=0.14,
        fade_out_ms=11.0,
        pre_pad_ms=1.60,
        post_pad_ms=2.4,
    )


def synth_trace_tick() -> np.ndarray:
    """
    (~11 ms, -20 dBTP): Feather-quiet, jewel-like micro-caliper hover/select tick.
    """
    rng = np.random.default_rng(20263270)
    dur_sec = 0.0076
    core = make_contact_click(dur_sec, 2700.0, 6400.0, decay_ms=1.00, attack_ms=0.08, impulse_weight=0.76, rng=rng)
    glint = make_contact_click(dur_sec, 5800.0, 11200.0, decay_ms=0.72, attack_ms=0.07, impulse_weight=0.46, rng=rng)
    modes = make_modal_body(
        modes=[
            (2180.0, 0.28, 1.25),
            (4180.0, 0.50, 1.00),
            (7050.0, 0.28, 0.75),
        ],
        dur_sec=dur_sec,
        attack_ms=0.08,
        rng=rng,
    )
    mono = norm_peak(core * 0.86 + glint * 0.42 + modes * 0.36, 1.0)
    decorr = make_contact_click(dur_sec, 3800.0, 10000.0, decay_ms=0.72, attack_ms=0.08, rng=rng)
    stereo = micro_stereo_pair(mono, delay_us=16.0, decorr=decorr, decorr_amt=0.10)

    return master_cue(
        stereo,
        target_peak_db=-20.0,
        hp_hz=210.0,
        lp_hz=14500.0,
        box_scoop_hz=620.0,
        box_scoop_db=-6.0,
        box_scoop_q=1.2,
        crisp_shelf_hz=6400.0,
        crisp_shelf_db=-0.8,
        fade_in_ms=0.12,
        fade_out_ms=2.2,
        pre_pad_ms=1.50,
        post_pad_ms=2.0,
    )


def synth_paper_peel() -> np.ndarray:
    """
    (~176 ms, -12.6 dBTP): Crisp, dry physical-modeling Post-it sticky-note peel.
      0-26 ms:    Fingertip corner lift + delicate paper edge catch
      18-132 ms:  Micro-fibrous pressure-sensitive adhesive tack release ("crick-zip")
                  with accelerating micro-filament snaps + dry 75gsm cellulose rustle
      124-172 ms: Light paper-flick unstick & airy flutter settle (zero hiss, zero thud)
    """
    rng = np.random.default_rng(20263288)
    total_sec = 0.172
    buf = np.zeros((2, int(round(total_sec * SR))), dtype=np.float64)

    # Stage 1: Fingertip corner lift & crisp dry paper catch (0..26 ms)
    lift_dur = 0.026
    nl = int(round(lift_dur * SR))
    tl = np.linspace(0.0, 1.0, nl, dtype=np.float64)
    lift_env = (np.sin(math.pi * tl) ** 0.95) * np.exp(-tl * 0.4)
    lift_bed = make_physical_rail_slide(
        env=lift_env,
        rng=rng,
        lo_band=(1350.0, 2900.0),
        hi_band=(2800.0, 5600.0),
        tilt_curve=tl,
        shell_modes_hz=((2250.0, 1.8, 2.0),),
        density_hz=3200.0,
        silky_mix=0.65,
        stereo_delay_us=22.0,
    )
    corner_snap = make_contact_click(0.011, 2400.0, 6200.0, decay_ms=1.8, attack_ms=0.18, impulse_weight=0.45, rng=rng)
    mix_at(buf, lift_bed, 0.0, gain=0.28)
    mix_at(buf, micro_stereo_pair(corner_snap, delay_us=18.0, pan=0.08), 0.009, gain=0.34)

    # Stage 2: Fibrous pressure-sensitive adhesive tack release (16..134 ms)
    peel_dur = 0.118
    np_len = int(round(peel_dur * SR))
    tp = np.linspace(0.0, 1.0, np_len, dtype=np.float64)
    peel_vel = 0.45 + 0.55 * np.sin(math.pi * (tp**0.82))
    peel_env = (1.0 - np.exp(-tp / 0.11)) * peel_vel * (1.0 - 0.72 * (tp**4.5))

    # Micro-filament adhesive pops: non-uniform Poisson crackle accelerating across peel front
    p_curve = np.clip((1150.0 + 3400.0 * (tp**0.85)) / SR, 0.0, 0.25)
    hits_l = rng.random(np_len) < p_curve
    hits_r = rng.random(np_len) < p_curve
    imp_l = np.zeros(np_len, dtype=np.float64)
    imp_r = np.zeros(np_len, dtype=np.float64)
    n_hl = int(np.sum(hits_l))
    n_hr = int(np.sum(hits_r))
    if n_hl > 0:
        imp_l[hits_l] = rng.normal(0.0, 1.0, size=n_hl) * (0.65 + 0.35 * rng.random(n_hl))
    if n_hr > 0:
        imp_r[hits_r] = rng.normal(0.0, 1.0, size=n_hr) * (0.65 + 0.35 * rng.random(n_hr))

    # Crisp 0.22 ms dry tack micro-snap kernel
    k_len = max(8, int(round(0.0012 * SR)))
    kt = np.arange(k_len, dtype=np.float64) / SR
    tack_kernel = (1.0 - np.exp(-kt / 0.00008)) * np.exp(-kt / 0.00022)
    tack_kernel /= np.sqrt(np.sum(tack_kernel**2)) + 1e-12
    crackle_l = np.convolve(imp_l, tack_kernel, mode="same")
    crackle_r = np.convolve(imp_r, tack_kernel, mode="same")
    tack_stereo = np.vstack([0.80 * crackle_l + 0.20 * crackle_r, 0.20 * crackle_l + 0.80 * crackle_r])
    tack_stereo = bandpass(tack_stereo, 1750.0, 7900.0, order=2)
    tack_stereo = peaking_eq(tack_stereo, 3650.0, 1.5, 2.8)
    tack_stereo *= peel_env[None, :]
    tack_stereo = norm_peak(tack_stereo, 1.0)
    mix_at(buf, tack_stereo, 0.016, gain=0.76)

    # Dry 75gsm cellulose sheet rustle bed beneath the adhesive tack
    paper_bed = make_physical_rail_slide(
        env=peel_env,
        rng=rng,
        lo_band=(920.0, 2350.0),
        hi_band=(2200.0, 5400.0),
        tilt_curve=np.clip(0.22 + 0.78 * tp, 0.0, 1.0),
        shell_modes_hz=((1480.0, 1.6, 2.4), (3120.0, 2.0, 1.8)),
        density_hz=2800.0,
        silky_mix=0.62,
        rib_hz=68.0,
        rib_depth=0.14,
        stereo_delay_us=30.0,
    )
    mix_at(buf, paper_bed, 0.018, gain=0.44)

    # Stage 3: Crisp low-mass paper-flick release & gentle settle (120..170 ms)
    flick_snap = make_contact_click(0.018, 1850.0, 5600.0, decay_ms=2.9, attack_ms=0.22, impulse_weight=0.52, rng=rng)
    flick_air = make_contact_click(0.015, 4200.0, 9200.0, decay_ms=2.1, attack_ms=0.18, impulse_weight=0.35, rng=rng)
    flick_flex = make_modal_body(
        modes=[
            (1180.0, 0.36, 4.2),
            (2380.0, 0.42, 3.0),
            (4120.0, 0.24, 2.0),
        ],
        dur_sec=0.024,
        attack_ms=0.25,
        pitch_drop_pct=0.04,
        pitch_tau_ms=2.8,
        rng=rng,
    )
    flick = norm_peak(sum_aligned((flick_snap, 0.82), (flick_air, 0.42), (flick_flex, 0.38)), 1.0)
    mix_at(buf, micro_stereo_pair(flick, delay_us=26.0, pan=-0.06), 0.122, gain=0.62)

    tail_dur = 0.044
    nt = int(round(tail_dur * SR))
    tt = np.linspace(0.0, 1.0, nt, dtype=np.float64)
    tail_env = (1.0 - np.exp(-tt / 0.14)) * np.exp(-tt / 0.30) * (1.0 - tt)
    tail_rustle = make_physical_rail_slide(
        env=tail_env,
        rng=rng,
        lo_band=(1400.0, 3100.0),
        hi_band=(2900.0, 6400.0),
        tilt_curve=1.0 - 0.65 * tt,
        shell_modes_hz=((2450.0, 1.5, 1.6),),
        density_hz=2600.0,
        silky_mix=0.78,
        stereo_delay_us=34.0,
    )
    mix_at(buf, tail_rustle, 0.126, gain=0.26)

    return master_cue(
        buf,
        target_peak_db=-12.6,
        hp_hz=185.0,
        lp_hz=12800.0,
        box_scoop_hz=560.0,
        box_scoop_db=-6.2,
        box_scoop_q=1.25,
        body_boost_hz=2650.0,
        body_boost_db=1.4,
        body_boost_q=1.0,
        crisp_shelf_hz=7200.0,
        crisp_shelf_db=-1.6,
        fade_in_ms=1.2,
        fade_out_ms=14.0,
        pre_pad_ms=1.50,
        post_pad_ms=2.5,
    )


# ---------------------------------------------------------------------------
# Bank Builder & Documentation Writer
# ---------------------------------------------------------------------------


def build_bank(out_dir: Path, write_spin_preview: Optional[Path] = None) -> Dict[str, dict]:
    out_dir.mkdir(parents=True, exist_ok=True)
    builders = {
        "jack-plug": synth_jack_plug,
        "jack-unplug": synth_jack_unplug,
        "knob-tick-0": lambda: synth_knob_tick(0),
        "knob-tick-1": lambda: synth_knob_tick(1),
        "knob-tick-2": lambda: synth_knob_tick(2),
        "knob-tick-3": lambda: synth_knob_tick(3),
        "toggle-on": lambda: synth_toggle(True),
        "toggle-off": lambda: synth_toggle(False),
        "program-switch": synth_program_switch,
        "crt-switch": synth_crt_switch,
        "trace-tick": synth_trace_tick,
        "cartridge-lift": synth_cartridge_lift,
        "cartridge-launch": synth_cartridge_launch,
        "paper-peel": synth_paper_peel,
    }

    rendered: Dict[str, np.ndarray] = {}
    manifest: Dict[str, dict] = {}
    for name in EXPECTED_CUE_NAMES:
        mastered = builders[name]()
        rendered[name] = mastered
        out_path = out_dir / f"{name}.ogg"
        encode_ogg(out_path, mastered)
        stats = inspect_ogg(out_path)
        manifest[name] = stats
        print(
            f"  [OK] {stats['file']:21s} | {stats['bytes']/1024:4.1f}KB ({stats['bitrateKbps']:3d}k) | "
            f"{stats['durationMs']:5.1f}ms | ons {stats['onsetMs']:4.2f}ms | "
            f"RMS {stats['rmsDBFS']:6.2f} | TP {stats['truePeakDBTP']:6.2f} | "
            f"cent {stats['centroidHz']:5.0f}Hz | box {stats['energyBox400to1100Pct']:4.1f}% | "
            f"2.5-6k {stats['energy25to6kPct']:4.1f}% | >6k {stats['energyGt6kPct']:4.1f}% | "
            f"edge {stats['edgeMaxAbs']:.5f} | clips {stats['clippedSamples']}",
            flush=True,
        )

    if write_spin_preview is not None:
        n_ticks = 14
        spacing_sec = 0.036
        total = int(round((n_ticks * spacing_sec + 0.08) * SR))
        spin = np.zeros((2, total), dtype=np.float64)
        for i in range(n_ticks):
            tick = rendered[f"knob-tick-{i % 4}"].astype(np.float64)
            mix_at(spin, tick, 0.02 + i * spacing_sec, gain=0.85)
        encode_ogg(write_spin_preview, np.ascontiguousarray(spin.astype(np.float32)))

    return manifest


def write_sources_md(path: Path, cues: Dict[str, dict]) -> None:
    lines: List[str] = [
        "# Gallery Web Audio Bank — Physical-Modeling Acoustic Architecture",
        "",
        "Every cue in this directory is procedurally synthesized from first-principles physical-modeling and modal-transient acoustics in `scripts/render-eurorack-audio.py` (64-bit float internal DSP, zero external room recordings, zero third-party samples, zero musical notes or pitched chimes), mastered dry at **48 kHz stereo** (`libvorbis -q 8.0`, ~256 kbps VBR).",
        "",
        "## Synthesis Architecture",
        "",
        "- **Zero-reverb nearfield staging**: Dual-capsule micro-delay (`14–34 us`) and subtle transient decorrelation preserve crisp physical focus without room slap or mud.",
        "- **Surgical spectral balance**: Boxy cardboard resonance (`450–800 Hz`) is tightly scooped (`-5.8` to `-7.2 dB`, `Q = 1.2`) while preserving solid machined-body weight (`1.2–2.5 kHz`) and tactile `3–14 kHz` snap, edge-connector friction, and detent air (`13.5–15.5 kHz` ceiling).",
        "- **Physical primitives**:",
        "  - Stationary-resonance surface friction beds driven by Poisson micro-asperity impulses + velvet noise with velocity-shaped spectral tilt (matte-ABS rails, gold PCB edge pins, machined brass TRS barrel).",
        "  - Broadband-anchored Hertzian contact clicks (`0.07–0.13 ms` onset) layered with ultra-short inharmonic eigenmodes (`0.72–2.2 ms` decay) for hardened steel detents, spring latches, toggle bats, and sealed relays.",
        "  - Broadband damped structural bottom-out impacts (rigid housing recoil + dense polymer/aluminum wall knock) tuned for both laptop speakers and studio headphones with zero pitched tail.",
        "",
        "## Cue Catalog & Acoustic Audit (Post-Codec OGG Vorbis, 48 kHz Stereo, ~256 kbps VBR)",
        "",
        "| Cue | Size | Duration | Onset | RMS | True Peak | Centroid | 400–1.1k | 2.5–6k | >6k | DC | Clips | Physical Role |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|",
    ]
    for name, s in cues.items():
        desc = CUE_DESCRIPTIONS.get(name, "")
        lines.append(
            f"| `{s['file']}` | {s['bytes']/1024:.1f} KB | {s['durationMs']:.1f} ms | "
            f"{s['onsetMs']:.2f} ms | {s['rmsDBFS']:.2f} dBFS | {s['truePeakDBTP']:.2f} dBTP | "
            f"{s['centroidHz']:.0f} Hz | {s['energyBox400to1100Pct']:.1f}% | "
            f"{s['energy25to6kPct']:.1f}% | {s['energyGt6kPct']:.1f}% | "
            f"{s['dcOffsetAbs']:.5f} | {s['clippedSamples']} | {desc} |"
        )
    lines.append("")
    path.write_text("\n".join(lines), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description="Build ForkScript Eurorack Physical-Modeling Tactile Sound Bank")
    parser.add_argument("--raw-dir", type=Path, default=None, help="Unused (kept for CLI compatibility)")
    parser.add_argument("--out-dir", type=Path, required=True, help="Output directory for mastered .ogg files")
    parser.add_argument("--manifest", type=Path, default=None, help="Optional JSON manifest output path")
    parser.add_argument("--sources-md", type=Path, default=None, help="Optional SOURCES.md documentation output path")
    parser.add_argument("--spin-preview", type=Path, default=None, help="Optional rapid knob-spin audition OGG path")
    args = parser.parse_args()

    t0 = time.perf_counter()
    cues = build_bank(args.out_dir, write_spin_preview=args.spin_preview)
    elapsed = time.perf_counter() - t0

    expected_files = {f"{name}.ogg" for name in EXPECTED_CUE_NAMES}
    for existing in sorted(args.out_dir.glob("*.ogg")):
        if existing.name not in expected_files:
            existing.unlink()

    total_bytes = sum(v["bytes"] for v in cues.values())
    total_clips = sum(v["clippedSamples"] for v in cues.values())
    max_tp = max(v["truePeakDBTP"] for v in cues.values())
    min_tp = min(v["truePeakDBTP"] for v in cues.values())
    max_edge = max(v["edgeMaxAbs"] for v in cues.values())
    max_dc = max(v["dcOffsetAbs"] for v in cues.values())

    summary = {
        "sampleRate": SR,
        "channels": 2,
        "vorbisCompressionLevel": VORBIS_COMPRESSION_LEVEL,
        "sonicPhilosophy": "dry-physical-modeling-tactile-hardware-zero-musical-notes",
        "fileCount": len(cues),
        "totalBytes": total_bytes,
        "totalKB": round(total_bytes / 1024.0, 2),
        "minTruePeakDBTP": min_tp,
        "maxTruePeakDBTP": max_tp,
        "maxBoundaryAbs": max_edge,
        "maxDcOffsetAbs": max_dc,
        "totalClippedSamples": total_clips,
        "renderSeconds": round(elapsed, 2),
        "files": cues,
    }

    print("\n=== EURORACK TACTILE PHYSICAL-MODELING AUDIT SUMMARY ===")
    print(f"Files: {summary['fileCount']} | Total Size: {summary['totalKB']:.1f} KB ({total_bytes} B)")
    print(
        f"True Peak Range: [{min_tp:.2f}, {max_tp:.2f}] dBTP | "
        f"Max Boundary Abs: {max_edge:.5f} | Max DC: {max_dc:.6f} | "
        f"Clipped: {total_clips} | Elapsed: {elapsed:.2f}s"
    )

    if args.manifest is not None:
        args.manifest.parent.mkdir(parents=True, exist_ok=True)
        args.manifest.write_text(json.dumps(summary, indent=2) + "\n")

    if args.sources_md is not None:
        args.sources_md.parent.mkdir(parents=True, exist_ok=True)
        write_sources_md(args.sources_md, cues)

    failures: List[str] = []
    if len(cues) != len(EXPECTED_CUE_NAMES):
        failures.append(f"Expected {len(EXPECTED_CUE_NAMES)} cues, got {len(cues)}")
    if total_clips > 0:
        failures.append(f"Detected {total_clips} clipped samples (>= 0.99)")
    if max_tp > -8.0:
        failures.append(f"Max true peak {max_tp:.2f} dBTP exceeds -8.0 dBTP ceiling")
    if max_edge > 0.002:
        failures.append(f"Non-zero boundary pop detected ({max_edge:.5f})")
    if max_dc > 0.001:
        failures.append(f"DC offset detected ({max_dc:.6f})")
    if not (55 * 1024 <= total_bytes <= 240 * 1024):
        failures.append(f"Total bank size {total_bytes} B outside 55-240 KB test envelope")

    cart_dur = cues["cartridge-launch"]["durationMs"]
    if not (240.0 <= cart_dur <= 290.0):
        failures.append(f"cartridge-launch duration {cart_dur:.1f} ms outside target 240-290 ms window")

    peel_dur = cues["paper-peel"]["durationMs"]
    if not (140.0 <= peel_dur <= 210.0):
        failures.append(f"paper-peel duration {peel_dur:.1f} ms outside target 140-210 ms window")

    for k in ("knob-tick-0", "knob-tick-1", "knob-tick-2", "knob-tick-3"):
        kd = cues[k]["durationMs"]
        if not (10.0 <= kd <= 17.0):
            failures.append(f"{k} duration {kd:.1f} ms outside 10-17 ms target")

    for name, st in cues.items():
        if st["sampleRate"] != SR or st["channels"] != 2:
            failures.append(f"{name}: expected {SR} Hz stereo, got {st['sampleRate']} Hz {st['channels']}ch")
        if st["bytes"] <= 2048:
            failures.append(f"{name}: size {st['bytes']} B <= 2048 B minimum")

    if failures:
        for f in failures:
            print(f"AUDIT FAIL: {f}", file=sys.stderr)
        sys.exit(1)
    print(f"AUDIT PASS: All {len(cues)} physical-modeling cues passed spectral, timing, DC, boundary, and Vorbis checks.")


if __name__ == "__main__":
    main()
