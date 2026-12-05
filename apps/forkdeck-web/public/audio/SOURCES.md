# ForkDeck Audio Bank — Physical-Modeling Tarot Foley

Every cue here is synthesised offline by `scripts/render-forkdeck-audio.py` from physical and modal models (64-bit float DSP; no recordings, no third-party samples, no square, sawtooth or arcade-beep oscillators) and mastered dry to **48 kHz stereo OGG Vorbis** (`libvorbis -q 8.0`). Re-render with:

```sh
python3 apps/forkdeck-web/scripts/render-forkdeck-audio.py --out-dir apps/forkdeck-web/public/audio \
  --sources-md apps/forkdeck-web/public/audio/SOURCES.md
```

## Acoustic standard

- **Materials**: heavyweight 350gsm linen-finish tarot cardstock (plate eigenmodes + embossed-weave fibre crackle), a dark felt table (felt-absorbed recoil), brass turn tokens and ward plates, struck glass, parchment, stone and hollow wood. Nothing is a retro arcade beep.
- **Dry nearfield staging**: a dual-capsule micro-delay clamped to 14–34 µs (every layer's design delay is logged and audited below, next to the delay measured by upsampled cross-correlation at the onset) plus light transient decorrelation: tactile width, no room, no reverb, no slap.
- **Spectral balance**: the boxy 450–800 Hz band is scooped (-6.4 dB at 620 Hz, Q 1.2; -3.8 dB on tonal cues), sub-rumble below 38 Hz is removed, and a 15.5 kHz ceiling keeps the air smooth.
- **Loudness calibration**: each cue is set to a role target on its loudest 50 ms window (the feather-quiet hover lowest, verdicts loudest) under a -3.0 dBTP true-peak ceiling, so `SoundEngine` plays every cue at near-unity gain.
- **Transients**: every onset is under 5 ms (first sample within 30 dB of the peak), with |DC| ≤ 0.0005 and zero clipped samples.
- **Synchronisation**: each cue's key transient is at its sync marker; `src/domain/SoundScore.ts` schedules it against the PlayFx animation clock (`FxTiming` in `src/domain/PlayFx.ts`, mirrored by `styles.css`): card snap at the flight's mount, strikes on the 100 ms recoil, block/buff/debuff on the combat popup rise. The audit measures the strongest onset within ±15 ms of each marker in the encoded file.
- **Round-robin**: `card-play-0..2` and `card-draw-0..1` are tolerance-shifted variants (plate pitch, crack band, landing time) for rapid play; `SoundEngine` adds ±1.5–2.5% pitch variation on foley only, never on tonal cues.

## Audit (post-codec, decoded from the OGG files)

19 files, 285.6 KB in total. True peak -20.47 to -4.95 dBTP; max onset 1.88 ms; max |DC| 0.000079; max boundary sample 0.00148; 0 clipped samples; loudness within ±0.80 dB of target; capsule delays 14–32 µs.

| Cue | Size | Duration | Onset | RMS | Loudest 50 ms (target) | True peak | Centroid | 40–400 | 450–800 | 2.5–6k | >6k | DC | Clips | Capsule delay (design / measured) | Sync marker (design → measured) | Physical role |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `card-play-0.ogg` | 8.5 KB | 174 ms | 1.65 ms | -27.1 dBFS | -21.9 (-22) dBFS | -6.38 dBTP | 4073 Hz | 73.3% | 0.6% | 9.9% | 2.9% | 0.00004 | 0 | 18–30 / 18 µs | 30 → 29.9 ms | 350gsm linen tarot card snap + soft felt land at 30 ms + skid (round-robin A) |
| `card-play-1.ogg` | 8.9 KB | 174 ms | 1.67 ms | -26.9 dBFS | -21.9 (-22) dBFS | -5.95 dBTP | 4033 Hz | 71.6% | 0.4% | 7.5% | 3.3% | 0.00003 | 0 | 22–30 / 22 µs | 33 → 32.4 ms | 350gsm linen tarot card snap + soft felt land at 33 ms + skid (round-robin B) |
| `card-play-2.ogg` | 9.4 KB | 174 ms | 1.65 ms | -26.5 dBFS | -21.9 (-22) dBFS | -4.95 dBTP | 3626 Hz | 83.5% | 0.6% | 3.5% | 2.4% | 0.00001 | 0 | 26–30 / 25 µs | 36 → 35.4 ms | 350gsm linen tarot card snap + soft felt land at 36 ms + skid (round-robin C) |
| `card-draw-0.ogg` | 10.1 KB | 204 ms | 1.65 ms | -32.1 dBFS | -26.2 (-26) dBFS | -10.08 dBTP | 6586 Hz | 0.0% | 0.1% | 26.0% | 44.0% | 0.00000 | 0 | 16–24 / 23 µs | — | Corner flick + silky linen-on-linen slide off the deck (round-robin A) |
| `card-draw-1.ogg` | 9.9 KB | 204 ms | 1.67 ms | -32.0 dBFS | -26.2 (-26) dBFS | -8.48 dBTP | 6824 Hz | 0.0% | 0.1% | 21.2% | 52.5% | 0.00000 | 0 | 19–24 / 21 µs | — | Corner flick + silky linen-on-linen slide off the deck (round-robin B) |
| `card-hover.ogg` | 7.0 KB | 64 ms | 1.67 ms | -37.4 dBFS | -36.3 (-36) dBFS | -20.47 dBTP | 7061 Hz | 0.0% | 0.0% | 45.2% | 52.8% | 0.00000 | 0 | 16–22 / 23 µs | — | Feather-quiet fingertip brush along a card edge |
| `hit-light.ogg` | 6.0 KB | 164 ms | 1.67 ms | -26.0 dBFS | -20.9 (-21) dBFS | -8.28 dBTP | 3045 Hz | 92.4% | 0.3% | 3.8% | 0.7% | 0.00008 | 0 | 20–24 / 21 µs | — | Steel bite through parchment into a solid wooden body |
| `hit-heavy.ogg` | 19.2 KB | 464 ms | 1.67 ms | -26.9 dBFS | -18.9 (-19) dBFS | -12.20 dBTP | 2042 Hz | 98.3% | 0.2% | 0.7% | 0.1% | 0.00004 | 0 | 15–32 / 20 µs | — | Lethal/heavy strike: bigger bite, heavy wood body, deep chest resonance, debris |
| `block.ogg` | 21.6 KB | 604 ms | 1.67 ms | -30.9 dBFS | -22.9 (-23) dBFS | -12.14 dBTP | 3003 Hz | 5.2% | 0.0% | 3.3% | 0.2% | 0.00000 | 0 | 16–26 / 21 µs | — | Hammer on a hammered-brass ward plate + iron clink, palm-damped |
| `buff.ogg` | 29.1 KB | 954 ms | 1.81 ms | -28.1 dBFS | -24.9 (-25) dBFS | -15.39 dBTP | 2893 Hz | 0.0% | 0.0% | 14.8% | 0.5% | 0.00000 | 0 | 20–30 / 20 µs | — | Soft-mallet struck glass (E6, B6, E7) + bowed-glass harmonic shimmer |
| `debuff.ogg` | 14.3 KB | 364 ms | 1.75 ms | -33.0 dBFS | -26.0 (-26) dBFS | -16.42 dBTP | 2184 Hz | 70.3% | 3.3% | 14.3% | 0.1% | 0.00000 | 0 | 15–32 / 23 µs | — | Dry low stone tock + darkening parchment whisper + stone grit |
| `rewind.ogg` | 19.5 KB | 274 ms | 1.69 ms | -31.0 dBFS | -25.0 (-25) dBFS | -7.67 dBTP | 4881 Hz | 48.8% | 0.3% | 26.1% | 12.9% | 0.00003 | 0 | 14–28 / 21 µs | 186 → 185.4 ms | Reverse tarot riffle: edge grab, accelerating flicks, deck squares home at 186 ms |
| `forward.ogg` | 9.4 KB | 224 ms | 1.67 ms | -31.2 dBFS | -24.9 (-25) dBFS | -9.53 dBTP | 3948 Hz | 86.6% | 0.5% | 5.0% | 3.0% | 0.00001 | 0 | 14–32 / 16 µs | — | Neat forward card snap + slowing forward riffle + light seat at 118 ms |
| `solver-done.ogg` | 10.7 KB | 424 ms | 1.67 ms | -32.0 dBFS | -26.0 (-26) dBFS | -6.82 dBTP | 3892 Hz | 14.8% | 0.1% | 12.0% | 1.8% | 0.00001 | 0 | 16–30 / 17 µs | — | Delicate brass detent + five-card spread settling + faint brass ping |
| `end-turn.ogg` | 10.5 KB | 304 ms | 1.67 ms | -30.6 dBFS | -22.9 (-23) dBFS | -12.94 dBTP | 2663 Hz | 89.7% | 0.3% | 1.3% | 0.4% | 0.00001 | 0 | 16–28 / 16 µs | 72 → 71.4 ms | Brass-rimmed wooden turn token: thumb flick, spin, felt land at 72 ms, wobble settle |
| `win.ogg` | 75.2 KB | 2404 ms | 1.67 ms | -25.0 dBFS | -19.9 (-20) dBFS | -8.57 dBTP | 1886 Hz | 51.4% | 2.0% | 1.3% | 0.1% | 0.00003 | 0 | 18–30 / 22 µs | — | Struck low bronze bowl + blooming dark-gold brass chord (D) + A5-D6-F#6-A6 glass sparkle |
| `loss.ogg` | 6.4 KB | 444 ms | 1.88 ms | -30.7 dBFS | -23.9 (-24) dBFS | -15.52 dBTP | 308 Hz | 99.7% | 0.2% | 0.0% | 0.0% | 0.00001 | 0 | 22–22 / 21 µs | — | Muted low knocks on a hollow wooden box (dead end) |
| `deny.ogg` | 5.1 KB | 104 ms | 1.79 ms | -30.0 dBFS | -26.9 (-27) dBFS | -16.37 dBTP | 502 Hz | 99.0% | 0.8% | 0.0% | 0.0% | 0.00003 | 0 | 20–20 / 19 µs | — | Soft damped tap on a felted wooden block |
| `tick.ogg` | 5.1 KB | 24 ms | 1.65 ms | -30.8 dBFS | -30.8 (-30) dBFS | -10.50 dBTP | 6429 Hz | 0.0% | 0.0% | 71.5% | 27.8% | 0.00001 | 0 | 16–16 / 16 µs | — | Micro brass-detent tick for puzzle and mode switches |
