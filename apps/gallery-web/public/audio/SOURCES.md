# Gallery Web Audio Bank — Physical-Modeling Acoustic Architecture

Every cue in this directory is procedurally synthesized from first-principles physical-modeling and modal-transient acoustics in `scripts/render-eurorack-audio.py` (64-bit float internal DSP, zero external room recordings, zero third-party samples, zero musical notes or pitched chimes), mastered dry at **48 kHz stereo** (`libvorbis -q 8.0`, ~256 kbps VBR).

## Synthesis Architecture

- **Zero-reverb nearfield staging**: Dual-capsule micro-delay (`14–34 us`) and subtle transient decorrelation preserve crisp physical focus without room slap or mud.
- **Surgical spectral balance**: Boxy cardboard resonance (`450–800 Hz`) is tightly scooped (`-5.8` to `-7.2 dB`, `Q = 1.2`) while preserving solid machined-body weight (`1.2–2.5 kHz`) and tactile `3–14 kHz` snap, edge-connector friction, and detent air (`13.5–15.5 kHz` ceiling).
- **Physical primitives**:
  - Stationary-resonance surface friction beds driven by Poisson micro-asperity impulses + velvet noise with velocity-shaped spectral tilt (matte-ABS rails, gold PCB edge pins, machined brass TRS barrel).
  - Broadband-anchored Hertzian contact clicks (`0.07–0.13 ms` onset) layered with ultra-short inharmonic eigenmodes (`0.72–2.2 ms` decay) for hardened steel detents, spring latches, toggle bats, and sealed relays.
  - Broadband damped structural bottom-out impacts (rigid housing recoil + dense polymer/aluminum wall knock) tuned for both laptop speakers and studio headphones with zero pitched tail.

## Cue Catalog & Acoustic Audit (Post-Codec OGG Vorbis, 48 kHz Stereo, ~256 kbps VBR)

| Cue | Size | Duration | Onset | RMS | True Peak | Centroid | 400–1.1k | 2.5–6k | >6k | DC | Clips | Physical Role |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `jack-plug.ogg` | 9.4 KB | 107.9 ms | 4.83 ms | -30.45 dBFS | -9.86 dBTP | 4876 Hz | 0.9% | 16.8% | 11.5% | 0.00003 | 0 | Two-stage 3.5mm machined brass Eurorack TRS plug: metallic barrel slide -> sleeve-ring tick -> spring-loaded brass snick-thump |
| `jack-unplug.ogg` | 7.3 KB | 73.0 ms | 1.65 ms | -33.88 dBFS | -11.39 dBTP | 5067 Hz | 1.0% | 30.0% | 20.2% | 0.00003 | 0 | Crisp reverse spring-release snick-shink as 3.5mm brass plug exits jack |
| `knob-tick-0.ogg` | 5.2 KB | 13.6 ms | 1.65 ms | -31.83 dBFS | -12.00 dBTP | 4576 Hz | 2.0% | 59.5% | 9.6% | 0.00004 | 0 | Precision ball-detent rotary encoder tick (round-robin A: weighted steel detent snap + aluminum body) |
| `knob-tick-1.ogg` | 5.3 KB | 13.6 ms | 1.65 ms | -27.82 dBFS | -12.19 dBTP | 4553 Hz | 3.9% | 38.1% | 9.1% | 0.00004 | 0 | Precision ball-detent rotary encoder tick (round-robin B: organic mechanical tolerance shift) |
| `knob-tick-2.ogg` | 5.2 KB | 13.6 ms | 1.65 ms | -29.50 dBFS | -12.02 dBTP | 4524 Hz | 1.2% | 70.2% | 6.9% | 0.00002 | 0 | Precision ball-detent rotary encoder tick (round-robin C: organic mechanical tolerance shift) |
| `knob-tick-3.ogg` | 5.2 KB | 13.6 ms | 1.65 ms | -30.40 dBFS | -12.07 dBTP | 4631 Hz | 2.2% | 56.2% | 8.4% | 0.00004 | 0 | Precision ball-detent rotary encoder tick (round-robin D: organic mechanical tolerance shift) |
| `toggle-on.ogg` | 5.5 KB | 34.0 ms | 1.65 ms | -32.00 dBFS | -10.78 dBTP | 5107 Hz | 1.3% | 30.6% | 9.7% | 0.00005 | 0 | Machined toggle switch decisive bright engage snap (3.5-9.5 kHz) |
| `toggle-off.ogg` | 5.6 KB | 34.0 ms | 1.65 ms | -31.43 dBFS | -11.32 dBTP | 3967 Hz | 1.0% | 36.6% | 5.6% | 0.00005 | 0 | Machined toggle switch slightly warmer, crisp release click (2.2-6.5 kHz) |
| `program-switch.ogg` | 5.5 KB | 38.0 ms | 1.65 ms | -28.72 dBFS | -10.56 dBTP | 3986 Hz | 1.2% | 21.4% | 3.8% | 0.00010 | 0 | Damped boutique instrument pushbutton single-stage PBT tock-snick |
| `crt-switch.ogg` | 7.4 KB | 83.0 ms | 1.65 ms | -38.71 dBFS | -15.78 dBTP | 5384 Hz | 0.1% | 70.3% | 15.1% | 0.00001 | 0 | Sealed analog oscilloscope micro-relay tick + delicate glassy electrostatic phosphor thwip |
| `trace-tick.ogg` | 4.9 KB | 11.1 ms | 1.54 ms | -38.22 dBFS | -19.99 dBTP | 5285 Hz | 0.1% | 84.6% | 11.2% | 0.00000 | 0 | Feather-quiet micro-caliper hover/select detent tick |
| `cartridge-lift.ogg` | 6.3 KB | 50.9 ms | 3.15 ms | -36.78 dBFS | -19.96 dBTP | 4464 Hz | 0.7% | 53.5% | 9.5% | 0.00000 | 0 | Feather-light matte-ABS fingertip pickup brush + soft polymer unseat micro-click |
| `cartridge-launch.ogg` | 14.3 KB | 262.0 ms | 9.75 ms | -34.06 dBFS | -9.12 dBTP | 4472 Hz | 0.8% | 20.5% | 8.9% | 0.00002 | 0 | Hero 4-stage ROM cartridge seat: matte-ABS rail glide -> gold PCB pin bite -> micro-hesitation -> fused solid-body bottom-out + razor spring-latch snick -> whisper contact settle |
| `paper-peel.ogg` | 10.5 KB | 176.0 ms | 3.12 ms | -28.91 dBFS | -13.15 dBTP | 3820 Hz | 2.0% | 60.0% | 3.4% | 0.00000 | 0 | Dry fibrous sticky-note adhesive tack release + crisp 75gsm paper-flick rustle (zero hiss or thud) |
