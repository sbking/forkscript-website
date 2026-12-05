# ForkGame Audio Bank — Physical-Modeling Foley

Every cue here is synthesised offline by `scripts/render-forkgame-audio.py` from physical and modal models (64-bit float DSP; no recordings, no third-party samples, no square or sawtooth oscillators) and mastered dry to **48 kHz stereo OGG Vorbis** (`libvorbis -q 8.0`). Re-render with:

```sh
python3 apps/forkgame-web/scripts/render-forkgame-audio.py --out-dir apps/forkgame-web/public/audio \
  --sources-md apps/forkgame-web/public/audio/SOURCES.md
```

## Acoustic standard

- **Dry nearfield staging**: a dual-capsule micro-delay (14–34 µs) and light transient decorrelation give tactile width with no room, no reverb and no slap.
- **Spectral balance**: the boxy 450–800 Hz band is scooped (−6.2 dB at 610 Hz, Q 1.2; −3.5 dB on tonal cues), sub-rumble below 38 Hz is removed, and a 15.5 kHz ceiling keeps the air smooth.
- **Loudness calibration**: each cue is set to a role target on its loudest 50 ms window (frequent cues quieter, verdicts louder) under a -3.0 dBTP true-peak ceiling, so SoundEngine plays every cue at near-unity gain.
- **Synchronisation**: cues that follow a Renderer tween are shaped to its easing curve; the sync marker is the designed key transient (crate settle, door latch, sentinel clamp, rewind detent) and the audit measures the strongest onset within ±15 ms of it in the encoded file.
- **Round-robin**: `step-0..3`, `push-0..2`, `rewind-0..1` and `forward-0..1` are tolerance-shifted variants for rapid play.

## Audit (post-codec, decoded from the OGG files)

33 files, 573.8 KB in total. True peak -18.36 to -2.98 dBTP; max onset 3.77 ms; max |DC| 0.000159; max boundary sample 0.00168; 0 clipped samples; loudness within ±0.88 dB of target.

| Cue | Size | Duration | Onset | RMS | Loudest 50 ms (target) | True peak | Centroid | 40–400 | 450–800 | 2.5–6k | >6k | DC | Clips | Sync marker (design → measured) | Physical role |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `step-0.ogg` | 8.5 KB | 109 ms | 1.69 ms | -28.3 dBFS | -24.9 (-25) dBFS | -14.21 dBTP | 1967 Hz | 95.4% | 0.7% | 0.9% | 0.1% | 0.00002 | 0 | — | Boot heel on slate, round-robin A: low heel body, dry grit, toe roll |
| `step-1.ogg` | 8.6 KB | 109 ms | 1.69 ms | -28.3 dBFS | -24.9 (-25) dBFS | -13.72 dBTP | 2206 Hz | 94.2% | 0.8% | 1.4% | 0.2% | 0.00003 | 0 | — | Boot heel on slate, round-robin B: low heel body, dry grit, toe roll |
| `step-2.ogg` | 8.1 KB | 109 ms | 1.69 ms | -28.3 dBFS | -24.9 (-25) dBFS | -12.36 dBTP | 2026 Hz | 93.8% | 0.7% | 1.3% | 0.1% | 0.00005 | 0 | — | Boot heel on slate, round-robin C: low heel body, dry grit, toe roll |
| `step-3.ogg` | 8.4 KB | 109 ms | 1.69 ms | -28.3 dBFS | -24.9 (-25) dBFS | -13.88 dBTP | 1957 Hz | 95.7% | 0.9% | 0.9% | 0.1% | 0.00003 | 0 | — | Boot heel on slate, round-robin D: low heel body, dry grit, toe roll |
| `wait.ogg` | 6.7 KB | 274 ms | 1.67 ms | -33.8 dBFS | -27.9 (-28) dBFS | -5.41 dBTP | 5424 Hz | 0.1% | 0.1% | 65.2% | 20.3% | 0.00000 | 0 | 150 → 149.4 ms | Brass pocket-watch escapement tick-tock (tock on the 150 ms breath peak) |
| `bump.ogg` | 13.4 KB | 284 ms | 1.69 ms | -30.3 dBFS | -22.9 (-23) dBFS | -15.93 dBTP | 1206 Hz | 98.3% | 0.2% | 0.2% | 0.0% | 0.00001 | 0 | — | Damped stone-wall knock, soft recoil, wall dust |
| `push-0.ogg` | 14.8 KB | 344 ms | 2.96 ms | -30.4 dBFS | -22.9 (-23) dBFS | -16.14 dBTP | 2835 Hz | 93.7% | 0.2% | 3.2% | 0.4% | 0.00005 | 0 | 148 → 147.4 ms | Stone/iron crate over slate on the 160 ms easeOut, stick-slip judder, settle thump (RR A) |
| `push-1.ogg` | 14.7 KB | 344 ms | 3.06 ms | -30.4 dBFS | -23.0 (-23) dBFS | -16.44 dBTP | 3065 Hz | 92.9% | 0.2% | 3.9% | 0.7% | 0.00016 | 0 | 151 → 150.4 ms | Stone/iron crate over slate on the 160 ms easeOut, stick-slip judder, settle thump (RR B) |
| `push-2.ogg` | 15.6 KB | 344 ms | 3.44 ms | -30.5 dBFS | -22.9 (-23) dBFS | -16.61 dBTP | 3042 Hz | 94.4% | 0.2% | 2.8% | 0.6% | 0.00003 | 0 | 153 → 152.4 ms | Stone/iron crate over slate on the 160 ms easeOut, stick-slip judder, settle thump (RR C) |
| `clunk.ogg` | 14.1 KB | 324 ms | 1.69 ms | -30.3 dBFS | -22.9 (-23) dBFS | -16.58 dBTP | 1372 Hz | 98.3% | 0.1% | 0.2% | 0.0% | 0.00001 | 0 | — | Crate stopped by a wall: solid stone stop + iron frame rattle |
| `switch-on.ogg` | 11.8 KB | 264 ms | 1.67 ms | -30.0 dBFS | -23.9 (-24) dBFS | -5.79 dBTP | 4457 Hz | 37.5% | 0.9% | 6.6% | 6.6% | 0.00002 | 0 | — | Brass pressure-plate engage snap + latch + warm harmonic lock |
| `switch-off.ogg` | 6.4 KB | 204 ms | 1.67 ms | -30.8 dBFS | -25.0 (-25) dBFS | -2.98 dBTP | 4133 Hz | 16.3% | 1.5% | 25.0% | 6.8% | 0.00002 | 0 | — | Brass pressure-plate spring-release detent |
| `door-open.ogg` | 22.5 KB | 564 ms | 1.69 ms | -31.6 dBFS | -22.9 (-23) dBFS | -17.06 dBTP | 2263 Hz | 93.3% | 0.1% | 1.4% | 0.1% | 0.00001 | 0 | 300 → 299.4 ms | Geared vault slab opening on the 300 ms easeInOut: unlatch, glide, gear mesh, damped home |
| `door-close.ogg` | 22.3 KB | 564 ms | 1.69 ms | -30.8 dBFS | -21.9 (-22) dBFS | -16.25 dBTP | 2307 Hz | 94.3% | 0.1% | 1.0% | 0.1% | 0.00002 | 0 | 300 → 299.4 ms | Geared vault slab closing: heavier damped bottom-out + bolt shooting home at tween end |
| `crumble.ogg` | 27.9 KB | 684 ms | 1.67 ms | -32.8 dBFS | -23.0 (-23) dBFS | -3.87 dBTP | 4370 Hz | 52.9% | 3.0% | 18.7% | 8.4% | 0.00001 | 0 | — | Dry slate fracture snap + stereo shard cascade falling away |
| `laser.ogg` | 17.8 KB | 464 ms | 1.67 ms | -28.8 dBFS | -20.9 (-21) dBFS | -12.94 dBTP | 2503 Hz | 86.7% | 0.5% | 0.9% | 0.3% | 0.00001 | 0 | — | HV relay click + warm-saturated plasma pulse (150 ms flash) + body hit |
| `pit.ogg` | 27.3 KB | 784 ms | 1.69 ms | -28.8 dBFS | -21.9 (-22) dBFS | -14.01 dBTP | 1995 Hz | 88.9% | 0.4% | 1.7% | 0.1% | 0.00003 | 0 | — | Hollow shaft drop + falling air rush (400 ms) + distant damped landing |
| `sentinel.ogg` | 15.2 KB | 424 ms | 1.69 ms | -29.7 dBFS | -20.9 (-21) dBFS | -10.62 dBTP | 3842 Hz | 85.9% | 0.1% | 6.4% | 1.4% | 0.00001 | 0 | 45 → 44.4 ms | Brass ratchet lunge, steel jaws clamp at 45 ms, catch click |
| `timeout.ogg` | 38.4 KB | 1804 ms | 1.67 ms | -33.3 dBFS | -23.0 (-23) dBFS | -15.84 dBTP | 2453 Hz | 99.4% | 0.0% | 0.4% | 0.1% | 0.00002 | 0 | — | Escapement winding down to a stop + palm-damped low bronze bell |
| `rewind-0.ogg` | 15.1 KB | 274 ms | 1.69 ms | -29.9 dBFS | -24.0 (-24) dBFS | -7.40 dBTP | 4976 Hz | 16.1% | 0.5% | 25.6% | 17.3% | 0.00000 | 0 | 186 → 185.4 ms | Reverse tape whisk over a slowing ratchet, detent home at 186 ms (RR A) |
| `forward-0.ogg` | 13.4 KB | 254 ms | 1.65 ms | -30.6 dBFS | -24.0 (-24) dBFS | -5.74 dBTP | 4403 Hz | 17.9% | 0.7% | 33.0% | 6.8% | 0.00001 | 0 | — | Crisp forward detent advance + forward whisk + seating tick (RR A) |
| `rewind-1.ogg` | 14.1 KB | 274 ms | 1.69 ms | -29.7 dBFS | -24.1 (-24) dBFS | -4.92 dBTP | 5185 Hz | 15.1% | 0.5% | 26.0% | 21.6% | 0.00003 | 0 | 186 → 185.4 ms | Reverse tape whisk over a slowing ratchet, detent home at 186 ms (RR B) |
| `forward-1.ogg` | 13.8 KB | 254 ms | 1.65 ms | -30.4 dBFS | -24.1 (-24) dBFS | -3.42 dBTP | 4648 Hz | 13.0% | 0.6% | 40.2% | 9.5% | 0.00002 | 0 | — | Crisp forward detent advance + forward whisk + seating tick (RR B) |
| `foresight.ogg` | 48.1 KB | 1504 ms | 3.73 ms | -29.5 dBFS | -23.9 (-24) dBFS | -14.41 dBTP | 2627 Hz | 0.0% | 0.0% | 2.9% | 0.1% | 0.00000 | 0 | — | Struck crystal resonators, rising pentatonic shimmer |
| `unwinnable.ogg` | 6.6 KB | 364 ms | 1.79 ms | -29.3 dBFS | -23.9 (-24) dBFS | -13.81 dBTP | 580 Hz | 96.6% | 1.7% | 0.0% | 0.0% | 0.00002 | 0 | — | Two low muted hardwood knocks |
| `unknown.ogg` | 10.0 KB | 724 ms | 1.73 ms | -29.9 dBFS | -24.9 (-25) dBFS | -17.70 dBTP | 1535 Hz | 0.0% | 0.0% | 0.6% | 0.0% | 0.00000 | 0 | — | Soft brass-bar rising fourth (A5 to D6), left open |
| `ghosts.ogg` | 36.3 KB | 1054 ms | 1.71 ms | -32.1 dBFS | -25.9 (-26) dBFS | -18.36 dBTP | 2898 Hz | 0.0% | 0.0% | 0.8% | 0.0% | 0.00000 | 0 | — | Glass-harmonica breath swelling in over air |
| `seal.ogg` | 11.8 KB | 484 ms | 1.67 ms | -31.5 dBFS | -21.9 (-22) dBFS | -14.94 dBTP | 1734 Hz | 97.4% | 1.0% | 0.2% | 0.1% | 0.00004 | 0 | — | Brass die into warm wax: strike, yield, tacky lift, faint hum |
| `wake.ogg` | 13.8 KB | 1004 ms | 1.65 ms | -26.9 dBFS | -22.9 (-23) dBFS | -16.01 dBTP | 3141 Hz | 0.0% | 0.0% | 0.5% | 0.1% | 0.00000 | 0 | — | Relay double clack + warm celesta two-bar chime |
| `win.ogg` | 72.3 KB | 2304 ms | 3.77 ms | -26.0 dBFS | -19.9 (-20) dBFS | -11.07 dBTP | 1351 Hz | 81.8% | 8.7% | 2.7% | 0.0% | 0.00000 | 0 | — | Marimba triad on the 0/130/260 ms win rings, celesta sparkle, warm brass bloom, air |
| `tick.ogg` | 5.0 KB | 22 ms | 1.65 ms | -29.9 dBFS | -29.9 (-29) dBFS | -9.62 dBTP | 6462 Hz | 0.0% | 0.0% | 70.3% | 29.0% | 0.00000 | 0 | — | Micro-caliper UI detent tick |
| `deny.ogg` | 5.1 KB | 104 ms | 1.79 ms | -29.0 dBFS | -25.9 (-26) dBFS | -15.29 dBTP | 501 Hz | 98.9% | 0.8% | 0.0% | 0.0% | 0.00004 | 0 | — | Soft muted felted-wood tap |
| `paint.ogg` | 6.0 KB | 74 ms | 1.67 ms | -28.7 dBFS | -26.9 (-27) dBFS | -10.60 dBTP | 2991 Hz | 83.1% | 2.3% | 5.8% | 1.3% | 0.00003 | 0 | — | Crisp editor slate-tile stamp |
