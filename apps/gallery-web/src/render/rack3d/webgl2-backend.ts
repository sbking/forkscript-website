import { stars } from "#domain/badges"

import type { CrtDirtyRect } from "./crt-texture.ts"
import type { MeshData } from "./geometry.ts"
import { MatId, MobileGlassIndices, VertexStrideBytes } from "./geometry.ts"
import { MagazineLightField, PostitRect, StickerColumns, StickerRows } from "./layout.ts"
import type { AtlasPixelRect } from "./panel-atlas.ts"
import { CableShadowPoints } from "./verlet3d.ts"
import type { RackGpuBackend, RackFrame, RackPipelineOptions } from "./webgpu-backend.ts"

const glVertexSource = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
layout(location = 3) in float aMatId;
layout(location = 4) in vec3 aColor;

uniform mat4 uViewProj;

out vec3 vWorldPos;
out vec3 vNormal;
out vec2 vUv;
out float vMatId;
out vec3 vColor;

void main() {
  gl_Position = uViewProj * vec4(aPos, 1.0);
  vWorldPos = aPos;
  vNormal = aNormal;
  vUv = aUv;
  vMatId = aMatId;
  vColor = aColor;
}
`

const foilOptics = `float foilLobe(vec2 slope, vec2 axis, float width) {
  float across = dot(slope, axis) / width;
  float along = dot(slope, vec2(-axis.y, axis.x)) / 0.46;
  float d = 1.0 + across * across + along * along;
  return 1.0 / (d * d);
}

vec3 foilSpectrum(float phase) {
  vec3 waves = 0.5 + 0.5 * cos(phase + vec3(0.0, 2.28, 4.04));
  return waves * waves;
}

vec3 foilFlakes(vec2 grid, float pixel, vec3 halfTS, float variance) {
  vec2 cell = floor(grid);
  vec2 seed = vec2(timberHash(cell + 11.1), timberHash(cell + 31.7));
  vec2 d = fract(grid) - 0.5 - 0.39 * (seed - 0.5);
  vec2 slope = vec2(timberHash(cell + 63.8), timberHash(cell + 93.2)) - 0.5;
  vec3 facet = normalize(vec3(vec2(0.145, 0.12) + vec2(0.358, 0.232) * slope, 1.0));
  float rough = 0.00096 + variance + 0.005 * pixel * pixel;
  float flash = pow(max(dot(facet, halfTS), 0.0), 1.0 / rough) * (0.00096 / rough);
  float radius2 = 0.009 + 0.22 * pixel * pixel;
  float spot = exp(-dot(d, d) / radius2) * (0.009 / radius2);
  float arms = exp(-min(d.x * d.x, d.y * d.y) / (0.18 * radius2)) * exp(-dot(d, d) * 21.0);
  float resolved = (1.0 - smoothstep(0.24, 0.48, pixel)) * (1.0 - smoothstep(0.26, 0.30, max(abs(d.x), abs(d.y))));
  vec3 tint = 0.39 + foilSpectrum(6.28 * seed.x + 17.0 * halfTS.x);
  return tint * resolved * (spot + 0.39 * arms) * (0.014 + 9.8 * flash);
}

vec2 foilStar(vec2 d, float scale, float slope, vec3 halfTS, float pixel, float variance) {
  vec3 facet = normalize(vec3(0.156 + slope, 0.125 + 0.32 * slope, 1.0));
  float gloss = 0.00032 + variance + 0.044 * pixel * pixel;
  float flash = pow(max(0.0, dot(facet, halfTS)), 1.0 / gloss) * (0.00032 / gloss);
  vec2 square = d * d;
  float r2 = dot(square, vec2(1.0));
  float spread = 0.000082 + 0.32 * pixel * pixel;
  float points = exp(-min(square.x, square.y) / spread - r2 / (0.008 * scale));
  float center = exp(-r2 / (0.00044 + spread));
  float halo = exp(-r2 / 0.005);
  float mask = 1.0 - smoothstep(0.074 * scale, 0.11 * scale, sqrt(r2));
  return vec2(mask, flash * (center * 1.9 + 1.33 * points + 0.14 * halo));
}

vec3 badgeRecess(vec2 uv, vec3 state) {
  vec2 border = min(uv, 1.0 - uv) * vec2(state.z, 1.0);
  float lip = min(border.x, border.y);
  float adhesive = smoothstep(0.035, 0.063, lip) - 0.8 * smoothstep(0.063, 0.105, lip);
  float diagonal = dot(1.0 - uv, vec2(0.8 * state.z, 0.6));
  float free = state.x * (0.8 * state.z + 0.6) - diagonal;
  float contact = (1.0 - smoothstep(0.084, 0.315, free)) * (1.0 - smoothstep(0.0, 0.16, state.y));
  float grain = timberNoise(uv * vec2(21.0, 39.0));
  return vec3(0.042, 0.046, 0.052) * (0.68 + 0.3 * grain + 0.45 * adhesive) * (1.0 - 0.81 * contact);
}

vec3 foilSurface(int mid, vec3 print, vec3 local, vec3 normal, vec3 tangent, vec3 viewDir, vec3 key, vec3 fill, float pixel, float variance, float time) {
  vec2 uv = local.xy;
  vec2 p = (uv - 0.5) * vec2(1.8, 1.0);
  vec3 n = normalize(normal + local.z * (0.34 * tangent - 0.12 * cross(normal, tangent)));
  vec3 t = normalize(tangent - n * dot(n, tangent));
  vec3 b = cross(n, t);
  vec3 h = normalize(key + viewDir);
  vec3 hFill = normalize(fill + viewDir);
  vec3 halfTS = vec3(dot(h, t), dot(h, b), dot(h, n));
  vec2 halfSlope = halfTS.xy / max(0.4, halfTS.z);
  vec2 sight = vec2(dot(viewDir, t), dot(viewDir, b));
  float nv = clamp(dot(n, viewDir), 0.0, 1.0);
  float nk = max(0.0, dot(key, n));
  float nf = max(0.0, dot(fill, n));
  float drift = 0.004 * sin(time * 0.91);
  vec2 axis = vec2(0.92848, -0.37139);
  float scan = dot(p, axis);
  float width = sqrt(0.0017 + variance + 0.14 * pixel * pixel);
  float sweep = foilLobe(halfSlope - axis * (0.081 + scan * 0.32 + drift), axis, width) * nk;
  vec2 fillSlope = vec2(dot(hFill, t), dot(hFill, b));
  float returnLight = foilLobe(fillSlope + axis * (0.36 + scan * 0.27), axis, 2.1 * width) * nf;
  float satin = foilLobe(halfSlope - axis * (0.07 + scan * 0.25), axis, 0.17) * nk;
  float brush = sin(116.0 * p.y + 1.7 * sin(31.0 * p.y) + 0.8 * p.x) * (1.0 - smoothstep(0.012, 0.026, pixel));
  vec3 env = sampleStudioEnv(reflect(-viewDir, n), 0.25 + width);
  vec3 glint = fresnelSchlick(nv, vec3(0.04)) * (0.11 * env + 1.35 * sweep + 0.5 * returnLight);
  vec3 base = toLinear(print);
  float lum = dot(print, vec3(0.299, 0.587, 0.114));
  vec3 ink = base * (0.66 + 0.44 * nk + 0.19 * nf);
  float phase = 18.0 * sight.x + 10.0 * sight.y + 19.0 * (1.0 - nv) + 24.0 * drift;

  if (mid == ${MatId.foilEffectHolo}) {
    float wave = 6.3 * scan + 0.74 * sin(4.3 * p.y + 2.7 * p.x) + 1.1 * p.y;
    float path = phase * 0.74 + wave;
    float resolved = 1.0 - smoothstep(0.00012, 0.002, variance);
    float band = smoothstep(0.24, 1.0, cos(0.73 * path - 1.0));
    vec3 prism = foilSpectrum(path);
    float gold = pow(max(cos(path + 1.05), 0.0), 10.0);
    vec3 hue = vec3(0.09, 0.005, 0.094) * prism.r + vec3(0.0, 0.107, 0.14) * prism.g
      + vec3(0.025, 0.008, 0.21) * prism.b + vec3(0.12, 0.053, 0.002) * gold;
    vec3 film = hue * (0.116 + 0.884 * band * band) * resolved;
    vec3 facetH = normalize(halfTS - vec3(0.047, 0.23, 0.0) * (1.0 - smoothstep(0.0, 0.27, normal.y)));
    vec3 flakes = foilFlakes(p * 7.05, pixel * 7.05, facetH, variance) + foilFlakes(p * 16.5 + 8.2, pixel * 16.5, facetH, variance);
    vec2 spark = ${stars.map(([x, y, scale], i) => `foilStar(p - vec2(${((x - 90) / 100).toFixed(2)}, ${((50 - y) / 100).toFixed(2)}), ${scale}, ${((((i * 5 + 2) % 7) - 3) * 0.036).toFixed(3)}, facetH, pixel, variance)`).join("\n      + ")};
    vec3 field = base * 0.53 + film * (0.39 + 0.53 * nk + 0.3 * nf) + flakes * nk + 0.43 * glint;
    vec3 pigment = ink * (1.0 - 0.92 * spark.x);
    vec3 flare = vec3(0.71, 0.94, 1.0) * spark.y * nk;
    return mix(field, pigment, smoothstep(0.21, 0.70, lum)) + flare;
  }

  if (mid == ${MatId.foilEffectUiChrome}) {
    if (uv.y > 0.46) {
      vec3 anodized = base * (0.53 + 0.56 * satin) + vec3(0.014, 0.019, 0.027) * (satin + returnLight) + 0.32 * glint;
      return mix(anodized, ink, smoothstep(0.23, 0.71, lum));
    }
    vec3 silver = fresnelSchlick(nv, vec3(0.92, 0.94, 0.98));
    vec3 chrome = silver * (0.078 * env + vec3(0.17, 0.19, 0.22) + 0.16 * satin + 1.25 * sweep + 0.22 * returnLight);
    return mix(ink * 0.44, chrome * (1.0 + 0.075 * brush), smoothstep(0.17, 0.71, lum));
  }

  if (mid == ${MatId.foilPsychoCopper}) {
    vec2 stamp = p + vec2(0.5, 0.0);
    float radius = length(stamp);
    float vinyl = 1.0 - smoothstep(0.27, 0.31, max(abs(stamp.x - 0.105 * stamp.y), abs(stamp.y + 0.105 * stamp.x)));
    float swirl = smoothstep(0.158, 0.181, radius) * (1.0 - smoothstep(0.218, 0.258, radius));
    vec3 spectral = foilSpectrum(phase + radius * 28.0 + 14.0 * stamp.y);
    vec3 copper = fresnelSchlick(nv, vec3(0.95, 0.46, 0.21));
    vec3 metal = base * 0.62 + copper * (0.017 * env + 0.043 * satin + 0.185 * sweep + 0.068 * returnLight);
    float pigment = max(vinyl, smoothstep(0.49, 0.83, print.r));
    vec3 varnish = glint * (0.2 + 0.57 * pigment) + spectral * swirl * (0.09 + 0.48 * sweep + 0.18 * returnLight);
    return mix(metal * (1.0 + 0.11 * brush), ink, pigment) + varnish;
  }

  float groove = dot(p, vec2(0.707107, -0.707107));
  float engraving = cos(2.0 * PI * 13.0 * groove + phase * 0.41) * (1.0 - smoothstep(0.22, 0.48, 13.0 * pixel)) * (1.0 - smoothstep(0.0003, 0.002, variance));
  float diffraction = 0.5 + 0.5 * cos(7.0 * groove + phase);
  vec3 alloy = mix(vec3(0.99, 0.57, 0.16), vec3(0.095, 0.74, 0.38), diffraction);
  float security = foilLobe(halfSlope - vec2(0.707107, -0.707107) * (0.046 + groove * 0.3), vec2(0.707107, -0.707107), width * 1.7);
  vec3 gold = base * 0.8 + alloy * (0.054 + 0.14 * security * nk + 0.14 * returnLight) * (1.0 + 0.54 * engraving);
  float foil = smoothstep(0.37, 0.41, uv.y) * (1.0 - smoothstep(0.32, 0.59, lum));
  return mix(ink, gold, foil) + 0.31 * glint;
}
`

const crtHelpers = `float crtIdleRipple(vec2 uv, float time, float patchedLevel) {
  if (patchedLevel > 0.5) {
    return 0.0;
  }
  float band = 1.0 - smoothstep(0.022, 0.04, abs(uv.y - 0.5));
  float span = smoothstep(0.06, 0.09, uv.x) * (1.0 - smoothstep(0.91, 0.94, uv.x));
  float phase = (uv.x - 0.08) / 0.84 * 24.0;
  return (sin(phase) - sin(phase + time * 4.0)) * 0.0041 * band * span;
}

vec3 crtScatter(vec2 uv, float level) {
  vec3 light = max(textureLod(uCrtTex, uv, level).rgb - 0.055, vec3(0.0));
  return light * light;
}

`

const crtBody = (mobile: boolean) => `    float motionOn = uCrtCenter.w;
    float time = uCameraPos.w;
    float pulse = uFillLightDir.w * motionOn;
    float pulseAge = 1.0 - pow(pulse, 0.625);
    vec2 centered = glassUv * 2.0 - 1.0;
    float radius2 = dot(centered, centered) * 0.5;
    vec2 faceUv = glassUv + centered * (0.007 * radius2);
    vec2 footprint = abs(duv1) + abs(duv2);
    float sync = pulse * exp2(-2.0 * pulseAge) * sin(pulseAge * 27.0 + faceUv.y * 4.0);
    float idle = crtIdleRipple(faceUv, time, uKeyLightDir.w) * motionOn;
    vec2 uv = faceUv + vec2(2.8 * footprint.x * sync, idle);
    vec2 texel = 1.0 / vec2(textureSize(uCrtTex, 0));
    float edgeFringe = 0.60 * smoothstep(0.38, 0.94, radius2);
    vec2 dispersion = centered * inversesqrt(max(0.01, 2.0 * radius2)) * footprint * edgeFringe;

    vec3 signal = textureGrad(uCrtTex, uv, sampleDx, sampleDy).rgb;
    if (edgeFringe > 0.0) {
      signal.r = textureGrad(uCrtTex, uv + dispersion, sampleDx, sampleDy).r;
      signal.b = textureGrad(uCrtTex, uv - dispersion, sampleDx, sampleDy).b;
    }
    vec3 innerHalo;
    vec3 outerHalo;
${
  mobile
    ? `      vec2 innerOffset = texel * vec2(0.58, 1.15);
      vec2 outerOffset = texel * vec2(-1.7, 0.85);
      innerHalo = 2.0 * (crtScatter(uv + innerOffset, 0.0) + crtScatter(uv - innerOffset, 0.0));
      outerHalo = 2.0 * (crtScatter(uv + outerOffset, 0.0) + crtScatter(uv - outerOffset, 0.0));
`
    : `      vec2 nearStep = texel * 2.2;
      vec2 farStep = texel * 5.8;
      innerHalo = crtScatter(uv + vec2(nearStep.x, 0.0), 1.5)
        + crtScatter(uv - vec2(nearStep.x, 0.0), 1.5)
        + crtScatter(uv + vec2(0.0, nearStep.y), 1.5)
        + crtScatter(uv - vec2(0.0, nearStep.y), 1.5);
      outerHalo = crtScatter(uv + farStep, 3.0) + crtScatter(uv - farStep, 3.0)
        + crtScatter(uv + vec2(farStep.x, -farStep.y), 3.0)
        + crtScatter(uv - vec2(farStep.x, -farStep.y), 3.0);
`
}

    float drive = max(signal.r, max(signal.g, signal.b));
    float beamCurrent = smoothstep(0.11, 0.88, drive);
    float beamWidth = mix(0.43, 0.83, beamCurrent);
    vec2 pitch = vec2(176.0, 192.0);
    vec2 phase = faceUv * pitch * (2.0 * PI);
    vec2 bandwidth = footprint * pitch * (1.0 + 0.042 * radius2);
    vec2 resolved = 1.0 - smoothstep(vec2(0.27), vec2(0.49), bandwidth);
    float rib = cos(phase.y) * resolved.y;
    float harmonic = cos(2.0 * phase.y) * (1.0 - smoothstep(0.135, 0.245, bandwidth.y));
    float raster = 0.637 * sin(PI * beamWidth) * rib + 0.318 * sin(2.0 * PI * beamWidth) * harmonic;
    float scanGain = mix(0.90, 1.0, beamCurrent) + mix(0.66, 0.28, beamCurrent) * raster;
    float grille = cos(phase.x) * resolved.x;

    float head = fract(time * 0.235) * 1.24 - 0.04;
    float lag = head - faceUv.y;
    float spotWidth = max(0.0024, 1.25 * footprint.y);
    float leading = exp2(-1.5 * lag * lag / (spotWidth * spotWidth));
    float trail = smoothstep(-spotWidth, spotWidth, lag) * exp2(-max(lag, 0.0) * 30.0);
    float refresh = motionOn * (0.72 * leading + 0.68 * trail);
    float flyback = pulseAge * 1.18 - 0.035 - faceUv.y;
    float burst = pulse * exp2(-abs(flyback) * mix(120.0, 21.0, step(0.0, flyback)));
    float toe = mix(0.14, 1.0, smoothstep(0.07, 0.37, drive));
    vec3 core = toLinear(signal) * (1.42 * toe * scanGain) * (1.0 + mix(0.12, 0.02, beamCurrent) * grille);
    vec3 phosphor = (core + ${mobile ? "0.145" : "0.19"} * innerHalo + ${mobile ? "0.055" : "0.075"} * outerHalo) * (1.0 + 0.42 * refresh + 0.78 * burst);
    phosphor += vec3(0.014, 0.052, 0.038) * refresh * scanGain;
    phosphor += vec3(0.055, 0.105, 0.066) * burst + vec3(0.014, 0.007, 0.002) * pulse;

    vec2 corner = abs(glassUv - 0.5) - vec2(0.437);
    float inset = 0.057 - length(max(corner, vec2(0.0))) - min(max(corner.x, corner.y), 0.0);
    float pixel = max(footprint.x, footprint.y);
    float aperture = smoothstep(-pixel, pixel, inset);
    float contact = smoothstep(0.0, 0.013, inset);
    float topShade = smoothstep(0.010, 0.062, glassUv.y);
    float leftShade = smoothstep(0.008, 0.046, glassUv.x);
    float cavity = aperture * (0.20 + 0.80 * contact) * (0.47 + 0.53 * topShade) * (0.56 + 0.44 * leftShade);
    float transmission = cavity * (1.0 - 0.28 * radius2);

    vec3 reflection = reflect(-v, n);
    float topArc = 0.080 + 0.14 * centered.x * centered.x + 0.105 * centered.x + 0.05 * reflection.y;
    float band = (faceUv.y - topArc) / 0.079;
    float softbox = exp(-band * band) * (1.0 - smoothstep(0.32, 0.94, 1.0 - faceUv.x))
      * (0.42 + 0.58 * smoothstep(0.01, 0.15, 1.0 - faceUv.x));
    float angle = 1.0 - clamp(dot(n, v), 0.0, 1.0);
    float fresnel = smoothstep(0.65, 0.96, radius2) * (0.0018 + 0.065 * angle * angle);
    float bevelWidth = max(pixel, 0.0016);
    float bevel = (1.0 - smoothstep(0.0, bevelWidth * 1.6, abs(inset - 0.0035)))
      * smoothstep(0.70, 0.98, max(glassUv.x, glassUv.y));
    vec3 substrate = vec3(0.00068, 0.0027, 0.0061) * (1.0 + 0.39 * rib + 0.17 * grille);
    vec3 glass = substrate * cavity + vec3(0.0011, 0.0023, 0.0038) * bevel + aperture * contact * (vec3(0.0045, 0.007, 0.01) * softbox
      + sampleStudioEnv(reflection, 0.12) * fresnel);
    fragColor = vec4(toSrgb(phosphor * transmission + glass), 1.0);
    return;
`

const glFragmentSource = ({ mobile, paper }: RackPipelineOptions, glassOnly = false): string => {
  const common = `#version 300 es
precision highp float;

in vec3 vWorldPos;
in vec3 vNormal;
in vec2 vUv;
in float vMatId;
in vec3 vColor;

uniform vec4 uCameraPos;
uniform vec4 uKeyLightDir;
uniform vec4 uCableBounds[2];
uniform vec4 uCablePoints[${2 * CableShadowPoints}];
uniform vec4 uFillLightDir;
uniform vec4 uCrtCenter;
uniform sampler2D uPanelAtlasTex;
uniform sampler2D uCrtTex;
uniform sampler2D uStickerTex;
${
  paper
    ? `uniform sampler2D uPaperTop;
uniform sampler2D uPaperNext;
`
    : ""
}uniform float uWood;
uniform float uTouchNarrow;
uniform float uStudioMix;
uniform sampler2D uStudioProbe;
uniform sampler2D uBenchLight;

out vec4 fragColor;

const float PI = 3.14159265359;

vec3 toLinear(vec3 c) {
  return pow(max(c, vec3(0.0)), vec3(2.2));
}

vec3 toSrgb(vec3 c) {
  vec3 mapped = (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14);
  return pow(clamp(mapped, vec3(0.0), vec3(1.0)), vec3(1.0 / 2.2));
}

vec3 sampleStudioEnv(vec3 r, float roughness) {
  vec3 sky = mix(vec3(0.022, 0.025, 0.031), vec3(0.105, 0.118, 0.146), clamp(r.y * 0.5 + 0.5, 0.0, 1.0));
  float softboxA = smoothstep(0.62 - roughness * 0.35, 0.96, dot(r, normalize(vec3(0.4, 0.7, 0.6))));
  float softboxB = smoothstep(0.7 - roughness * 0.35, 0.96, dot(r, normalize(vec3(-0.62, 0.4, 0.66))));
${
  mobile
    ? `  vec2 axes = abs(r.xz);
  float t = min(axes.x, axes.y) / max(0.00001, max(axes.x, axes.y));
  float theta = t * (0.97239411 - 0.19194795 * t * t);
  float a = axes.x > axes.y ? PI * 0.5 - theta : theta;
  float heading = (r.z > 0.0 ? PI - a : a) * (r.x < 0.0 ? -1.0 : 1.0);
  float y = min(abs(r.y), 1.0);
  float polar = sqrt(1.0 - y) * (1.5707288 + y * (-0.2121144 + y * (0.0742610 - 0.0187293 * y)));
  vec2 envUv = vec2(0.5 + heading / (2.0 * PI), (r.y < 0.0 ? PI - polar : polar) / PI);`
    : `  vec2 envUv = vec2(0.5+atan(r.x,-r.z)/(2.0*PI),acos(clamp(r.y,-1.0,1.0))/PI);`
}
  return mix(sky
    + vec3(1.0, 0.77, 0.5) * softboxA * (0.98 - roughness * 0.55)
    + vec3(0.36, 0.46, 0.66) * softboxB * (0.3 - roughness * 0.18), (0.04+2.7*toLinear(textureLod(uStudioProbe,envUv,roughness*6.0).rgb)) * vec3(1.07, 0.98, 0.84), uStudioMix);
}

`

  if (glassOnly) {
    return `${common}${crtHelpers}
void main() {
  vec3 v = normalize(uCameraPos.xyz - vWorldPos);
  vec2 edge = vUv * 2.0 - 1.0;
  vec2 surface = 1.0 - edge * edge;
  vec2 glassUv = vUv + vec2(v.x, -v.y) * vColor.xy * surface.x * surface.y / max(v.z, 0.1);
  vec3 n = normalize(vec3(4.0 * vColor.xy * vec2(edge.x, -edge.y) * surface.yx, 1.0));
  vec2 duv1 = dFdx(glassUv);
  vec2 duv2 = dFdy(glassUv);
  vec2 sampleDx = duv1;
  vec2 sampleDy = duv2;
${crtBody(true)}
}`
  }

  return `${common}float distGgx(float nDotH, float roughness) {
  float a = roughness * roughness;
  float a2 = a * a;
  float denom = nDotH * nDotH * (a2 - 1.0) + 1.0;
  return a2 / max(PI * denom * denom, 0.0001);
}

float geomSchlick(float nDotX, float roughness) {
  float r = roughness + 1.0;
  float k = (r * r) / 8.0;
  return nDotX / max(nDotX * (1.0 - k) + k, 0.0001);
}

vec3 fresnelSchlick(float cosTheta, vec3 f0) {
  return f0 + (vec3(1.0) - f0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
}

vec3 evalLight(
  vec3 n,
  vec3 v,
  vec3 l,
  vec3 radiance,
  vec3 albedo,
  float metallic,
  float roughness,
  float specScale
) {
  vec3 h = normalize(v + l);
  float nDotL = max(dot(n, l), 0.0);
  float nDotV = max(dot(n, v), 0.001);
  float nDotH = max(dot(n, h), 0.0);
  float hDotV = max(dot(h, v), 0.0);

  vec3 f0 = mix(vec3(0.04), albedo, metallic);
  float ndf = distGgx(nDotH, roughness);
  float geom = geomSchlick(nDotV, roughness) * geomSchlick(nDotL, roughness);
  vec3 fres = fresnelSchlick(hDotV, f0);
  vec3 spec = ((ndf * geom * fres) / max(4.0 * nDotV * nDotL, 0.001)) * specScale;
  vec3 kd = (vec3(1.0) - fres * specScale) * (1.0 - metallic);
  return (kd * albedo / PI + spec) * radiance * nDotL;
}

${
  mobile
    ? `vec3 ledOptics(vec2 lens, vec3 n, vec3 v, vec3 tint, float power, float pixel) {
  float r2 = dot(lens, lens);
  vec2 dieAxis = vec2(dot(lens, vec2(0.71, 0.71)), dot(lens, vec2(-0.71, 0.71)));
  float die = exp2(-23.0 * dot(dieAxis + vec2(0.06, 0.0), dieAxis + vec2(0.06, 0.0)));
  float wire = exp2(-75.0 * dieAxis.y * dieAxis.y) * (1.0 - smoothstep(0.18, 0.43, r2));
  vec3 glass = normalize(n + vec3(lens * 0.15, 0.04));
  float glint = pow(max(dot(glass, normalize(v + vec3(-0.61, 0.87, 0.32))), 0.0), 62.0);
  float rim = smoothstep(0.35, 0.87, r2);
  float arc = exp2(-170.0 * (r2 - 0.55) * (r2 - 0.55)) * max(0.0, dieAxis.y);
  vec3 resin = toLinear(tint) * (0.020 + power * (0.31 + 2.8 * die + 0.34 * wire));
  vec3 foil = vec3(0.029, 0.033, 0.038) + vec3(0.18 * wire + 0.9 * die * power);
  return (resin + foil) * (1.0 - 0.63 * rim) + vec3(1.9 * glint + 0.34 * arc);
}`
    : `vec3 ledOptics(vec2 lens, vec3 n, vec3 v, vec3 tint, float power, float pixel) {
  float radial = length(lens);
  float depth = 0.37 + sqrt(max(0.0, 0.81 - dot(lens, lens)));
  if (radial > 0.894) { depth = mix(0.37, 0.17, smoothstep(0.894, 1.01, radial)); }
  vec3 ray = refract(-v, n, 1.0 / 1.52);
  float path = depth / max(-ray.z, 0.23);
  vec2 refracted = lens + ray.xy * path;
  vec2 hit = vec2(dot(refracted, vec2(0.70, 0.714)), dot(refracted, vec2(-0.714, 0.70)));
  vec2 cup = hit - vec2(-0.105, 0.025);
  float d = length(cup);
  float aa = clamp(pixel * 0.33, 0.004, 0.075);

  float bowl = 1.0 - smoothstep(0.218-aa, 0.218+aa, d);
  float shoulder = abs(hit.y + 0.040 + 0.040*hit.x) - (0.045 + 0.046 * smoothstep(-0.46, -0.18, hit.x));
  float anvil = (1.0 - smoothstep(-aa, aa, shoulder)) * (1.0 - smoothstep(-0.17-aa, -0.17+aa, hit.x));
  float postEdge = max(0.155 - hit.x + 0.46*abs(hit.y-0.039), abs(hit.y - 0.039) - (0.035 + 0.031 * smoothstep(0.28, 0.60, hit.x)));
  float post = 1.0 - smoothstep(-aa, aa, postEdge);
  vec3 cupNormal = normalize(vec3(-refracted + vec2(-0.091,-0.058), 0.135 + 0.17*d));
  vec3 foil = sampleStudioEnv(reflect(ray, cupNormal), 0.17);
  float lip = 1.0 - smoothstep(0.004, 0.017+aa, abs(d-0.207));
  float edgeFlash = smoothstep(-0.1,0.93,dot(cup/max(d,0.001),vec2(-0.56,0.83)));
  float legEnd = 1.0 - smoothstep(0.28, 0.57, abs(hit.x));
  float edge = 1.0 - smoothstep(0.003, 0.017+aa, min(abs(shoulder), abs(postEdge)));
  float face = (0.115 + 0.17*smoothstep(-0.07,0.08,hit.y) + 0.32*edge) * legEnd;
  vec3 backing = vec3(0.032,0.040,0.048) + vec3(0.050,0.059,0.065) * smoothstep(-0.55,0.68,0.68*refracted.x-0.80*refracted.y);
  vec3 frame = mix(backing, vec3(0.76, 0.81, 0.84)*face, max(anvil,post)*legEnd);
  frame = mix(frame, 0.023 + (0.36 + 0.29*edgeFlash)*foil + (0.043 + 0.32*edgeFlash)*lip, bowl);

  float t = clamp((hit.x + 0.105) / 0.325, 0.0, 1.0);
  vec2 wire = vec2(-0.105 + 0.325*t, 0.025 + 0.012*t + 0.25*t*(1.0-t));
  float bond = 1.0 - smoothstep(0.003, 0.009+aa, length(hit-wire));
  frame = mix(frame, vec3(0.74, 0.51, 0.23), bond * (0.012 / (0.012+aa)));
  float chip = 1.0 - smoothstep(0.025-aa*0.35, 0.036+aa, max(abs(cup.x), abs(cup.y)));
  frame = mix(frame, vec3(0.043, 0.048, 0.056), chip);

  vec3 spectrum = pow(toLinear(tint), vec3(1.24));
  vec3 transmission = exp(-path * (vec3(0.12) + 0.36 * (1.0-spectrum)));
  float offset = (radial-0.945)/0.055;
  vec3 internalRay = normalize(vec3(lens - vec2(-0.091,-0.058),depth));
  float cosIncidence = abs(dot(n,internalRay));
  float criticalCos = sqrt(1.0 - 1.0/(1.52*1.52));
  float trapped = 1.0-smoothstep(criticalCos-0.04,criticalCos+0.04,cosIncidence);
  float skirt = (0.32+0.92*trapped)*exp(-offset*offset) * (0.64 + 0.30*lens.x - 0.20*lens.y);
  float pool = exp(-12.0*d*d);
  float die = chip * 5.8 + 2.6 * exp(-215.0*d*d);
  vec3 emission = spectrum * (0.052 + 0.70*pool + 0.17*bowl + 0.80*skirt + die);
  emission += mix(spectrum, vec3(1.0), 0.87) * (0.77*die);
  vec3 inside = transmission * (frame + power*emission) + 0.008*spectrum;

  vec3 reflection = reflect(-v, n);
  float f = 0.0426 + 0.9574 * pow(1.0-clamp(dot(n,v), 0.0, 1.0), 5.0);
  vec2 card = reflection.xy - vec2(0.57, 0.70);
  float strip = 1.0 - smoothstep(0.0, 0.04+aa, max(abs(0.88*card.y - card.x)-0.18, abs(card.y + 0.14*card.x)-0.061));
  float glint = 1.0 - smoothstep(0.03, 0.08+aa, length(reflection.xy-vec2(-0.72,0.33)));
  vec3 surface = sampleStudioEnv(reflection, 0.04) + (18.0*strip + 5.5*glint)*smoothstep(0.0,0.30,reflection.z);
  return mix(inside, surface, f);
}

`
}
${mobile ? "" : crtHelpers}
vec2 magazineUv(vec3 world) {
  return vec2(0.5 + (world.x - ${MagazineLightField.centerX}) / ${MagazineLightField.width},
    (${MagazineLightField.top} - world.y) / ${MagazineLightField.height});
}

float timberHash(vec2 p) {
  vec3 h = fract(vec3(p.x, p.y, p.x) * 0.1031);
  h += dot(h, h.yzx + 33.33);
  return fract((h.x + h.y) * h.z);
}

float timberNoise(vec2 p) {
  vec2 c = floor(p);
  vec2 f = fract(p);
  vec2 w = f * f * (3.0 - 2.0 * f);
  return mix(mix(timberHash(c), timberHash(c + vec2(1.0, 0.0)), w.x),
    mix(timberHash(c + vec2(0.0, 1.0)), timberHash(c + vec2(1.0)), w.x), w.y);
}

const vec3 KeyRadiance = vec3(3.3, 2.5, 1.66);
const vec3 FrontRadiance = vec3(2.52, 2.6, 2.73);
const vec3 SteelRadiance = vec3(2.4, 2.6, 2.9);
const vec3 RakeRadiance = vec3(3.95, 2.6, 1.4);
const vec3 CoolEnv = vec3(0.95, 1.0, 1.09);
const vec3 SteelEnv = vec3(0.88, 1.0, 1.2);

${foilOptics}
float rakeWeight(vec3 p, vec3 n, float side) {
  float across = smoothstep(-6.0, 7.0, p.x);
  return clamp(smoothstep(0.6, 0.97, n.y) * across + side * smoothstep(0.5, 0.92, n.x), 0.0, 1.0);
}

float studioFalloff(vec3 p) {
  return smoothstep(-13.0, 15.0, p.x * 0.85 + p.y * 0.75 + p.z * 0.3);
}

${
  paper
    ? `float paperTooth(vec2 p, float footprint) {
  vec2 fibre = vec2(p.x * 0.94 + p.y * 0.34, p.y * 0.94 - p.x * 0.34);
  float w0 = 1.0 - smoothstep(0.35, 0.8, footprint * 34.0);
  float w1 = 1.0 - smoothstep(0.35, 0.8, footprint * 88.0);
  float w2 = 1.0 - smoothstep(0.35, 0.8, footprint * 196.0);
  return w0 * 0.5 * (timberNoise(fibre * 34.0) - 0.5)
    + w1 * 0.32 * (timberNoise(fibre * vec2(88.0, 31.0) + vec2(7.3, 1.9)) - 0.5)
    + w2 * 0.18 * (timberNoise(fibre * vec2(196.0, 58.0) + vec2(3.1, 5.7)) - 0.5);
}

`
    : ""
}${
    mobile
      ? ""
      : `vec2 braidSample(vec2 uv) {
  float uCoord = uv.x * 5.2;
  float vCoord = uv.y * 9.0;
  float s = uCoord + vCoord;
  float t = uCoord - vCoord;
  float checker = cos(s * PI) * cos(t * PI);
  float overA = 0.5 + 0.5 * checker;
  float overB = 1.0 - overA;
  float crossA = pow(max(0.0001, 0.5 + 0.5 * cos(t * 2.0 * PI)), 0.52);
  float crossB = pow(max(0.0001, 0.5 + 0.5 * cos(s * 2.0 * PI)), 0.52);
  float filA = 0.9 + 0.1 * cos(t * 10.0 * PI);
  float filB = 0.9 + 0.1 * cos(s * 10.0 * PI);
  float hA = crossA * (0.24 + 0.76 * overA) * filA;
  float hB = crossB * (0.24 + 0.76 * overB) * filB;
  float k = 0.06;
  float diff = clamp(0.5 + 0.5 * (hB - hA) / k, 0.0, 1.0);
  float h = mix(hA, hB, diff) + k * diff * (1.0 - diff);
  float isA = smoothstep(-0.08, 0.08, hA - hB);
  return vec2(h, isA);
}

`
  }float cableVisibility(vec3 p) {
  vec2 slope = -uKeyLightDir.xy / uKeyLightDir.z;
  vec2 projected = p.xy + slope * p.z;
  float occlusion = 0.0;
  for (int rope = 0; rope < 2; rope++) {
    vec4 a = uCablePoints[rope * ${CableShadowPoints}];
    if (a.w == 0.0) { continue; }
    vec4 bounds = uCableBounds[rope];
    float pad = 0.145 * max(-p.z, 0.0);
    if (any(lessThan(projected, bounds.xy - pad)) || any(greaterThan(projected, bounds.zw + pad))) { continue; }
    vec2 a0 = a.xy + slope * a.z;
    for (int i = 1; i < ${CableShadowPoints}; i++) {
      vec4 b = uCablePoints[rope * ${CableShadowPoints} + i];
      vec2 b0 = b.xy + slope * b.z;
      vec2 segment = b0 - a0;
      float t = clamp(dot(projected - a0, segment) / max(dot(segment, segment), 0.00001), 0.0, 1.0);
      float height = mix(a.z, b.z, t) - p.z;
      float penumbra = 0.017 + max(height, 0.0) * 0.145;
      float dist = length(projected - a0 - t * segment);
      float cover = 1.0 - smoothstep(a.w - 0.65 * penumbra, a.w + penumbra, dist);
      occlusion = max(occlusion, cover * smoothstep(-a.w, a.w, height) / (1.0 + 0.36 * max(height, 0.0)));
      a0 = b0;
      a = b;
    }
  }
  return 1.0 - 0.77 * occlusion;
}

void main() {
  int mid = int(vMatId + 0.5);
  vec3 dp1 = dFdx(vWorldPos);
  vec3 dp2 = dFdy(vWorldPos);
  vec2 duv1 = dFdx(vUv);
  vec2 duv2 = dFdy(vUv);
  vec2 sheetDx = dFdx(vColor.xy);
  vec2 sheetDy = dFdy(vColor.xy);
  vec3 bendX = dFdx(vNormal);
  vec3 bendY = dFdy(vNormal);
  float mipScale = uTouchNarrow > 0.5 ? 0.8 : 1.0;
  vec2 sampleDx = duv1 * mipScale;
  vec2 sampleDy = duv2 * mipScale;

${
  paper
    ? `  if (mid == 22) {
    vec2 boundary = min(vUv, vec2(1.0) - vUv);
    float falloff = smoothstep(0.0, 0.05, min(boundary.x, boundary.y));
    fragColor = vec4(0.0, 0.0, 0.0, vColor.r * falloff);
    return;
  }
`
    : ""
}  if (mid == 23) {
    float r2 = dot(vUv, vUv);
    vec2 brush = vUv * vec2(0.64, 1.24);
    float glare = 0.31 * exp(-0.63 * r2) + 0.105 * exp(-0.14 * dot(brush, brush));
    float edge = 1.0 - smoothstep(4.0, 5.5, length(vUv));
    fragColor = vec4(vColor, glare * edge);
    return;
  }

  if (mid == 24) {
    vec2 xz = vWorldPos.xz;
    vec2 benchUv = (xz + vec2(19.0, 19.0)) / vec2(40.0, 30.0);
    vec2 poolOffset = (xz - vec2(9.6, 2.4)) * vec2(0.088, 0.15);
    float pool = exp(-dot(poolOffset, poolOffset));
    float light = mix(0.46 + 0.54 * pool, textureLod(uBenchLight, benchUv, 0.0).r, uStudioMix);
    float tooth = 0.62 * timberNoise(xz * vec2(17.0, 19.0)) + 0.38 * timberNoise(xz * vec2(41.0, 37.0));
    float near = 1.0 - smoothstep(9.0, 70.0, length((xz - vec2(2.5, -3.0)) * vec2(0.8, 1.0)));
    float sweep = smoothstep(-24.0, 20.0, xz.x + 0.55 * xz.y);
    vec3 lit = vec3(0.018, 0.0205, 0.025) * (0.28 + 0.72 * sweep) + vec3(0.052, 0.026, 0.0025) * pool;
    vec3 desk = vec3(0.0158, 0.0168, 0.0188) * (1.0 + 0.14 * near * (tooth - 0.5)) + near * light * lit * (0.9 + 0.2 * tooth);
    fragColor = vec4(toSrgb(desk), 1.0); return;
  }
  if (mid == 14) {
    float height = abs(vColor.z);
    vec3 normal = normalize(vNormal);
    vec3 tangent = vec3(0.0, normal.z, -normal.y);
    vec2 shift = -vec2(uKeyLightDir.x,dot(tangent,uKeyLightDir.xyz)) * height / dot(normal,uKeyLightDir.xyz);
    vec2 halfSize = vColor.xy;
    float radius = mix(min(0.04, min(halfSize.x, halfSize.y)), min(halfSize.x, halfSize.y), step(0.0, vColor.z));
    vec2 nearest = clamp(vUv, -halfSize + vec2(radius), halfSize - vec2(radius));
    float t = clamp(dot(vUv-nearest, shift)/max(dot(shift,shift),0.00001), 0.0, 1.0);
    vec2 q = abs(vUv-t*shift) - halfSize + vec2(radius);
    float d = length(max(q,vec2(0.0))) + min(max(q.x,q.y),0.0) - radius;
    float blur = 0.022 + 0.25 * height;
    float shade = 1.0 - smoothstep(-blur, blur, d);
    fragColor = vec4(0.008, 0.011, 0.015, 0.60 * shade); return;
  }

  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) {
    n = -n;
  }

  vec3 v = normalize(uCameraPos.xyz - vWorldPos);
  vec3 keyL = normalize(uKeyLightDir.xyz);
  vec3 fillL = normalize(uFillLightDir.xyz);


${
  mobile
    ? ""
    : `  if (mid == 13) {
    vec2 glassUv = vUv;
${crtBody(false)}  }

`
}
  if (mid == ${MatId.badgeRecess}) {
    fragColor = vec4(toSrgb(badgeRecess(vUv, vColor)), 1.0);
    return;
  }
  if (mid >= ${MatId.foilEffectHolo} && mid <= ${MatId.foilAlchemySecurity}) {
    vec2 corner = abs((vColor.xy - vec2(0.5, 0.51)) * vec2(1.8, 1.0)) - vec2(0.77, 0.37);
    if (length(max(corner, vec2(0.0))) > 0.1) { discard; }
    if (!gl_FrontFacing) {
      fragColor = vec4(toSrgb(vec3(0.32, 0.345, 0.37) * (0.2 + 1.3 * max(dot(n, keyL), 0.0))), 1.0);
      return;
    }
    vec3 ink = textureGrad(uPanelAtlasTex, vUv, sampleDx, sampleDy).rgb;
    float pixel = max(length(sheetDx * vec2(1.8, 1.0)), length(sheetDy * vec2(1.8, 1.0)));
    float variance = 0.12 * (dot(bendX, bendX) + dot(bendY, bendY));
    vec3 tangent = normalize(dp1 * sheetDy.y - dp2 * sheetDx.y) * sign(sheetDx.x * sheetDy.y - sheetDy.x * sheetDx.y);
    vec3 foil = foilSurface(mid, ink, vColor, n, tangent, v, keyL, fillL, pixel, variance, uCameraPos.w);
    float rim = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 3.0);
    vec3 sheen = mix(foil, vec3(0.84, 0.88, 0.92), 0.75 * rim);
    fragColor = vec4(toSrgb(sheen * cableVisibility(vWorldPos)), 1.0);
    return;
  }

  if (mid == 25 || mid == 18) {
    vec3 optical = ledOptics(vUv, n, v, vColor, mid == 25 ? 1.0 : 0.0, max(length(duv1), length(duv2)));
    fragColor = vec4(toSrgb(optical), 1.0);
    return;
  }

  if (mid == 26) {
    vec3 reflected = reflect(-v, n);
    float sweep = dot(reflected, normalize(vec3(-0.51,0.75,0.39)));
    float strip = smoothstep(0.58,0.67,sweep) * (1.0-smoothstep(0.88,0.98,sweep));
    float bounce = smoothstep(-0.85,0.10,reflected.y);
    float cycles = length(vUv)*170.0;
    float band = cos(cycles*2.0*PI)*(1.0-smoothstep(0.12,0.54,170.0*max(length(duv1),length(duv2))));
    vec3 metal = (0.011 + 0.10*bounce + 0.73*strip + 0.67*sampleStudioEnv(reflected,0.14)) * (1.0+0.036*band);
    fragColor = vec4(toSrgb(metal*toLinear(vColor)),1.0);
    return;
  }

  vec3 albedo = toLinear(vColor);
  float metallic = 0.5;
  float roughness = 0.35;
  vec3 reflectedLight = vec3(0.0);
  vec3 emissive = vec3(0.0);
  float specScale = 1.0;
  float tempered = 0.0;
  float rake = 1.0;

  float luminousInk = 0.0;
  bool cubbyBack = mid == 0 && vWorldPos.x > ${MagazineLightField.woodX0} && vColor.r < 0.042 && vColor.r > vColor.b + 0.004;

  if (mid == 0 && !cubbyBack) {
    float grain = 0.95 + 0.05 * sin(vWorldPos.y * 180.0 + vWorldPos.x * 12.0);
    albedo = toLinear(vColor) * grain;
    vec3 reflected = reflect(-v, n);
    float strip = reflected.y - 0.46 + reflected.x * 0.17;
    if (vWorldPos.x < ${MagazineLightField.woodX0}) { tempered = 1.0; rake = rakeWeight(vWorldPos, n, 1.0); }
    reflectedLight = mix(vec3(0.034, 0.042, 0.054), vec3(0.05, 0.041, 0.029), rake) * exp(-strip * strip * 21.0) * (0.34 + 0.66 * albedo.r) * (0.45 + 0.95 * studioFalloff(vWorldPos))
      + vec3(0.034, 0.04, 0.048) * smoothstep(0.6, 0.95, n.y) * (1.0 - rake) + vec3(0.11, 0.075, 0.042) * smoothstep(0.6, 0.95, n.y) * smoothstep(0.25, 0.95, studioFalloff(vWorldPos));
    metallic = 0.58;
    roughness = 0.36;
  } else if (mid == 1) {
    vec4 atlasSample = textureGrad(uPanelAtlasTex, vUv, sampleDx, sampleDy);
    float grain = 0.96 + 0.04 * sin(vWorldPos.x * 110.0);
    vec3 texCol = toLinear(atlasSample.rgb);
    float lum = dot(atlasSample.rgb, vec3(0.299, 0.587, 0.114));
    float isInk = smoothstep(0.18, 0.42, lum);
    albedo = texCol * mix(grain, 1.0, isInk);
    metallic = mix(0.54, 0.04, isInk);
    roughness = mix(0.36, 0.42, isInk);
    emissive = texCol * isInk * 0.38;
  } else if (mid == 2) {
    vec4 atlasSample = textureGrad(uPanelAtlasTex, vUv, sampleDx, sampleDy);
    float footprintY = max(abs(dp1.y), abs(dp2.y));
${mobile ? `    float strokes = (timberNoise(vWorldPos.xy * vec2(2.5, 112.0)) - 0.5) * 1.65 * (1.0 - smoothstep(0.7, 1.8, footprintY * 112.0));` : `    float strokes = sin(vWorldPos.y * 192.0 + sin(vWorldPos.x * 3.1)) * (1.0-smoothstep(1.0, 3.0, footprintY*192.0));`}
    float grain = 1.0 + 0.064 * strokes + 0.019 * sin(vWorldPos.y*58.0 + vWorldPos.x*0.82);
    vec3 texCol = toLinear(atlasSample.rgb);
    float lum = dot(atlasSample.rgb, vec3(0.299, 0.587, 0.114));
    float isMetal = smoothstep(0.45, 0.62, lum);
    albedo = texCol * mix(1.0, grain, isMetal);
    tempered = 1.0;
    rake = 0.24 * smoothstep(-5.0, -1.5, vWorldPos.x);
    metallic = mix(0.06, 0.72, isMetal);
    roughness = mix(0.48, 0.28, isMetal);
    vec3 halfVector = normalize(v + keyL);
    vec3 acrossGrain = normalize(cross(vec3(1.0,0.0,0.0), n));
    float tilt = dot(halfVector, acrossGrain) + 0.024 * strokes;
    float anisotropy = exp(-13.0 * tilt * tilt - 1.8 * halfVector.x * halfVector.x);
    reflectedLight = texCol * vec3(0.99, 1.0, 1.01) * isMetal * (0.22 * anisotropy);
    luminousInk = smoothstep(0.06,0.28,max(atlasSample.r,max(atlasSample.g,atlasSample.b))-min(atlasSample.r,min(atlasSample.g,atlasSample.b)));
    float isCyanText = smoothstep(0.18, 0.42, atlasSample.b - atlasSample.r) * smoothstep(0.45, 0.75, atlasSample.g);
    emissive = texCol * isCyanText * 0.55;
  } else if (mid == 3) {
    float grain = 0.95 + 0.05 * sin(vWorldPos.x * 140.0);
    albedo = toLinear(vColor) * grain;
    tempered = 1.0;
    rake = 0.24 * smoothstep(-5.0, -1.5, vWorldPos.x);
    metallic = 0.78;
    roughness = 0.26;
  } else if (mid == 4) {
    albedo = toLinear(vColor);
    metallic = 0.94;
    roughness = 0.16;
  } else if (mid == 5) {
    albedo = toLinear(vColor);
    metallic = 0.74;
    roughness = 0.28;
  } else if (mid == 6) {
    albedo = toLinear(vColor);
    metallic = 0.86;
    roughness = 0.22;
  } else if (mid == 7) {
    float speck = 0.965 + 0.035 * sin(vWorldPos.x * 220.0) * sin(vWorldPos.y * 220.0);
    albedo = toLinear(vColor) * speck;
    metallic = 0.0;
    roughness = 0.34;
    specScale = 0.92;
    float rimLobe = max(dot(reflect(-v, n), normalize(vec3(0.3, 0.86, 0.43))), 0.0);
    float shoulder = smoothstep(0.2, 0.62, max(n.y, 0.9 * n.x));
    reflectedLight = vec3(0.098, 0.07, 0.042) * pow(rimLobe, 14.0) * shoulder;
  } else if (mid == 8) {
    vec4 atlasSample = textureGrad(uPanelAtlasTex, vUv, sampleDx, sampleDy);
    vec3 texCol = toLinear(atlasSample.rgb);
    albedo = texCol;
    metallic = 0.06;
    roughness = 0.34;
    float lum = dot(atlasSample.rgb, vec3(0.299, 0.587, 0.114));
    emissive = texCol * smoothstep(0.28, 0.78, lum) * 0.28;
  } else if (mid == 17 || cubbyBack) {
    bool alongPost = vColor.g > 0.5;
    float grainDepth = vWorldPos.z - 0.97 * smoothstep(0.0, 3.05, -3.05-vWorldPos.y);
    vec3 p = vec3(alongPost ? vWorldPos.xy : vWorldPos.yx, grainDepth);
    float endCut = abs(alongPost ? n.y : n.x);
    float fiber = p.x + p.z * 0.27 + 0.19 * timberNoise(p.xy * vec2(2.7, 0.43)) + ${mobile ? "0.0205" : "0.041 * timberNoise(p.xy * vec2(8.7, 1.32))"};
    float heart = length(vec2(1.30 * sin(fiber * 1.86), 0.37 * sin(p.y * 0.53 + fiber))) + endCut * p.z;
    float ring = heart * mix(43.0, 77.0, step(1.5, uWood)) + sin(fiber * 12.2);
    float lateWood = smoothstep(0.17, 0.95, sin(ring) + 0.18 * sin(ring * 2.0));
    float pores = smoothstep(0.60, 0.95, sin(fiber * 382.0 + 1.6 * sin(p.y * 13.0)) * sin(p.y * 82.0 + fiber * 40.0));
    float rays = smoothstep(0.72, 0.97, sin(p.y * 57.0 + sin(fiber * 14.0)) * sin(fiber * 47.0));
    vec3 walnut = vec3(0.432, 0.268, 0.174);
    vec3 teak = vec3(0.69, 0.45, 0.22);
    vec3 oak = vec3(0.46, 0.394, 0.286);
    vec3 timber = mix(mix(walnut, teak, step(0.5, uWood)), oak, step(1.5, uWood));
    float variation = 0.87 + 0.20 * timberNoise(vec2(fiber * 29.0, p.y * 1.6)) + 0.08 * sin(ring * 0.31) - 0.24 * lateWood - 0.12 * pores + rays * (0.045 + 0.09 * step(1.5, uWood));
    albedo = toLinear(timber * variation * (0.86 + 0.14 * abs(n.z) - 0.17 * endCut));
    vec2 figure = vec2(0.049 * cos(ring) - pores * 0.025, rays * 0.015);
    n = normalize(n + vec3(alongPost ? figure : figure.yx, 0.0));
    float woodShade = 1.0;
    if (vWorldPos.x > ${MagazineLightField.woodX0}) {
      float slotLight=textureLod(uBenchLight,magazineUv(vWorldPos),0.0).g;
      woodShade = cubbyBack ? mix(0.11,0.046+0.12*slotLight,uStudioMix) : mix(0.82,0.34+0.6*slotLight,uStudioMix);
      albedo *= woodShade;
      if (cubbyBack) { albedo *= vec3(1.0, 1.45, 1.6); }
    }
    metallic = 0.0;
    roughness = cubbyBack ? 0.78 + pores * 0.10 : 0.6 + pores * 0.12;
    specScale = cubbyBack ? 0.12 : 0.5;
    float rimFacing = max(n.y, 0.94 * n.x);
    float bevelBand = smoothstep(0.22, 0.5, rimFacing) * (1.0 - smoothstep(0.82, 0.96, rimFacing));
    float goldenLobe = pow(max(dot(reflect(-v, n), normalize(vec3(0.42, 0.76, 0.5))), 0.0), 9.0);
    reflectedLight = vec3(0.092, 0.058, 0.03) * pow(max(dot(n, normalize(keyL + v)), 0.0), 140.0)
      + vec3(0.15, 0.088, 0.034) * goldenLobe * bevelBand * (1.0 - 0.5 * pores) * min(woodShade, 1.0);
    if (cubbyBack) { reflectedLight = vec3(0.0); }
${
  paper
    ? `  } else if (mid == 19 || mid == 20 || mid == 21) {
    vec3 stock = vColor;
    if (mid == 19) { stock = textureGrad(uPaperTop, vUv, sampleDx, sampleDy).rgb; }
    if (mid == 20) { stock = textureGrad(uPaperNext, vUv, sampleDx, sampleDy).rgb; }
    bool paperBack = mid == 19 && !gl_FrontFacing;
    if (paperBack) {
      vec3 back = textureLod(uPaperTop, vec2(0.06, 0.16), 2.0).rgb;
      vec3 luma = vec3(0.299, 0.587, 0.114);
      float bleed = 1.0 - min(dot(stock, luma) / max(dot(back, luma), 0.001), 1.0);
      stock = back * (1.0 - 0.11 * bleed);
    }
    float paperLight=mix(0.83,0.54+0.52*textureLod(uBenchLight,magazineUv(vWorldPos),0.0).b,uStudioMix);
    float sheet = ${(PostitRect.x1 - PostitRect.x0).toFixed(4)};
    vec2 sheetUv = vUv * sheet;
    float footprint = max(max(length(duv1), length(duv2)) * sheet, 0.0005);
    float tooth = paperTooth(sheetUv, footprint);
    float flocs = timberNoise(sheetUv * 9.0 + vec2(4.1, 2.3)) - 0.5;
    float toothStep = 0.0035;
    float dToothU = (paperTooth(sheetUv + vec2(toothStep, 0.0), footprint) - tooth) / toothStep;
    float dToothV = (paperTooth(sheetUv + vec2(0.0, toothStep), footprint) - tooth) / toothStep;
    vec3 alongU = cross(dp2, n) * duv1.x + cross(n, dp1) * duv2.x;
    vec3 alongV = cross(dp2, n) * duv1.y + cross(n, dp1) * duv2.y;
    vec3 paperT = alongU * inversesqrt(max(dot(alongU, alongU), 1e-12));
    vec3 paperB = alongV * inversesqrt(max(dot(alongV, alongV), 1e-12));
    n = normalize(n - (paperT * dToothU + paperB * dToothV) * 0.0032);
    float edgeU = min(vUv.x, 1.0 - vUv.x) * sheet;
    float edgeV = min(vUv.y, 1.0 - vUv.y) * sheet;
    float edge = min(edgeU, edgeV);
    vec3 outward = edgeU < edgeV ? paperT * sign(vUv.x - 0.5) : paperB * sign(vUv.y - 0.5);
    float cutWidth = max(footprint * 1.2, 0.0034);
    float cutCatch = (1.0 - smoothstep(0.0, cutWidth, edge)) * (0.0034 / cutWidth) * (0.25 + 0.75 * max(dot(outward, keyL), 0.0));
    float edgeShade = mix(0.86, 1.0, smoothstep(0.0, 0.026, edge));
    albedo = toLinear(stock) * paperLight * edgeShade * (0.975 + 0.085 * tooth + 0.03 * flocs + 0.03 * smoothstep(0.0, 0.18, vUv.y));
    metallic = 0.0;
    roughness = 0.97;
    specScale = 0.05;
    float paperNL = max(dot(n, keyL), 0.0);
    float paperNV = max(dot(n, v), 0.0);
    vec3 lightSide = keyL - n * paperNL;
    vec3 viewSide = v - n * paperNV;
    float azimuth = max(dot(lightSide, viewSide) * inversesqrt(max(dot(lightSide, lightSide) * dot(viewSide, viewSide), 1e-8)), 0.0);
    float grazing = sqrt(1.0 - min(paperNL, paperNV) * min(paperNL, paperNV)) * sqrt(1.0 - max(paperNL, paperNV) * max(paperNL, paperNV)) / max(max(paperNL, paperNV), 0.05);
    float orenNayar = 0.893 + 0.225 * azimuth * grazing;
    float velvet = 0.3 * pow(1.0 - paperNV, 4.0);
    vec3 backTint = vec3(1.0, 0.94, 0.86);
    float transmitted = max(dot(-n, keyL), 0.0);
    reflectedLight = albedo * KeyRadiance * (paperNL * (orenNayar - 1.0 + velvet) / PI)
      + vec3(1.0, 0.93, 0.82) * paperLight * 0.11 * cutCatch;
    if (mid == 19) { emissive = albedo * backTint * (0.2 * transmitted * pow(1.0 - paperNV, 2.0)); }
    if (paperBack) { emissive += albedo * backTint * (0.38 * transmitted); }
`
    : ""
}  } else if (mid == 16) {
    float radius = length(vUv);
${
  mobile
    ? `    vec2 axis = dp1.xy * dot(vUv, duv1) + dp2.xy * dot(vUv, duv2);
    vec2 radial = axis / max(length(axis), 0.0000001);`
    : `    vec2 radial = vUv / max(radius, 0.001);`
}
    vec3 halfLight = normalize(keyL + v);
    float brushed = dot(radial, normalize(halfLight.xy + vec2(0.0001)));
    float lobe = pow(abs(brushed), 5.0) * smoothstep(0.0, 0.14, radius);
    float cycles = radius * 42.0;
    float footprint = 42.0 * (length(duv1) + length(duv2));
    float turning = cos(cycles * 2.0 * PI) * (1.0 - smoothstep(0.12, 0.68, footprint));
    albedo = toLinear(vColor) * (0.90 + turning * 0.055);
    metallic = 0.83;
    roughness = 0.30;
    reflectedLight = albedo * (0.12 + 0.68 * lobe + 0.02 * turning) * max(dot(n, keyL), 0.0);
  } else if (mid == 15) {
    vec3 ink = toLinear(textureGrad(uStickerTex, vUv, sampleDx, sampleDy).rgb);
    vec2 cell = fract(vUv * vec2(${StickerColumns}.0, ${StickerRows}.0));
    float lip = smoothstep(0.017, 0.045, min(cell.x, cell.y));
    float satin = pow(max(dot(reflect(-v, n), normalize(vec3(0.44, 0.57, 0.82))), 0.0), 9.0);
    albedo = ink * (0.72 + 0.20 * lip);
    roughness = 0.76;
    metallic = 0.0;
    specScale = 0.19;
    reflectedLight = vec3(0.012, 0.013, 0.014) * satin;
${
  paper
    ? `  } else if (mid == 27) {
    vec3 tex = textureGrad(uStickerTex, vUv, sampleDx, sampleDy).rgb;
    float footprintY = max(abs(dp1.y), abs(dp2.y));
    float strokes = sin(vWorldPos.y * 220.0 + sin(vWorldPos.x * 4.5)) * (1.0 - smoothstep(1.0, 3.0, footprintY * 220.0));
    float grain = 1.0 + 0.068 * strokes + 0.022 * sin(vWorldPos.y * 64.0 + vWorldPos.x * 1.1);
    vec3 texCol = toLinear(tex);
    float lum = dot(tex, vec3(0.299, 0.587, 0.114));
    float isMetal = smoothstep(0.24, 0.44, lum);
    float slotLight = textureLod(uBenchLight, magazineUv(vWorldPos), 0.0).g;
    float plaqueLight = mix(0.42, 0.26 + 0.24 * slotLight, uStudioMix);
    albedo = texCol * mix(1.0, grain, isMetal) * plaqueLight;
    tempered = 1.0;
    rake = 0.08;
    metallic = mix(0.08, 0.78, isMetal);
    roughness = mix(0.62, 0.27, isMetal);
    vec3 halfVector = normalize(v + keyL);
    vec3 acrossGrain = normalize(cross(vec3(1.0, 0.0, 0.0), n));
    float tilt = dot(halfVector, acrossGrain) + 0.022 * strokes;
    float anisotropy = exp(-12.0 * tilt * tilt - 1.6 * halfVector.x * halfVector.x);
    reflectedLight = texCol * vec3(0.96, 1.0, 1.05) * isMetal * (0.14 * anisotropy) * plaqueLight;
`
    : ""
}  } else if (mid == 9) {
    albedo = toLinear(vColor);
    metallic = 0.9;
    roughness = 0.21;
    reflectedLight = albedo * (0.34 * max(dot(n, fillL), 0.0) + 1.05 * pow(max(dot(reflect(-v, n), keyL), 0.0), 6.0));
  } else if (mid == 10) {
${
  mobile
    ? `    vec2 threads = vUv * vec2(5.2,9.0);
    vec2 phase = vec2(threads.x + threads.y, threads.x - threads.y) * PI;
    vec2 wave = cos(phase);
    float over = 0.5 + 0.5 * wave.x * wave.y;
    float relief = mix(abs(wave.x), abs(wave.y), over);
    float weave = 0.72 + 0.24 * relief + 0.045 * over;
    float crest = max(0.0,dot(n,normalize(vec3(0.45,0.84,0.30))));
`
    : `    vec2 center = braidSample(vUv);
    float h = center.x;
    float isA = center.y;
    float eps = 0.008;
    float dhdu = clamp((braidSample(vUv + vec2(eps, 0.0)).x - h) / eps, -4.5, 4.5);
    float dhdv = clamp((braidSample(vUv + vec2(0.0, eps)).x - h) / eps, -4.5, 4.5);
    vec3 dp2perp = cross(dp2, n);
    vec3 dp1perp = cross(n, dp1);
    vec3 tRaw = dp2perp * duv1.x + dp1perp * duv2.x;
    vec3 bRaw = dp2perp * duv1.y + dp1perp * duv2.y;
    float invMax = inversesqrt(max(dot(tRaw, tRaw), dot(bRaw, bRaw)) + 1e-7);
    vec3 tVec = tRaw * invMax;
    vec3 bVec = bRaw * invMax;
    float crest=max(0.0,dot(n,normalize(vec3(0.45,0.84,0.30))));
    n=normalize(n-(tVec*dhdu+bVec*dhdv)*0.052);
    float weave=mix(0.76,1.02,h)*mix(0.92,1.0,isA);
`
}
    float diffuse=0.15+0.80*crest+0.10*max(0.0,dot(n,fillL));
    float sheen=0.032*crest*pow(1.0-max(0.0,dot(n,v)),2.6);
    fragColor = vec4(toSrgb(toLinear(vColor)*weave*diffuse+vec3(sheen)),1.0); return;
  } else if (mid == 11) {
    float knurl = 0.9 + 0.1 * sin(vUv.x * 6.283185 * 22.0);
    albedo = toLinear(vColor) * knurl;
    metallic = 0.66;
    roughness = 0.26;
  } else if (mid == 12) {
    float facing = clamp(dot(n, v), 0.0, 1.0);
    float die = pow(max(dot(n, normalize(vec3(-0.12, 0.09, 1.0))), 0.0), 24.0);
    float fresnel = pow(1.0 - facing, 3.0);
    albedo = toLinear(vColor) * 0.055;
    metallic = 0.0;
    roughness = 0.15;
    emissive = toLinear(vColor) * (0.38 + 0.58 * facing + 1.28 * die) + vec3(0.51, 0.42, 0.32) * die;
    reflectedLight = vec3(0.86, 0.89, 0.92) * (0.12 * fresnel + 0.95 * pow(max(dot(n, normalize(v + keyL)), 0.0), 120.0));
  }

  if (mid == 4 || mid == 5 || mid == 6 || mid == 8 || mid == 11 || mid == 16) {
    tempered = 1.0;
    rake = rakeWeight(vWorldPos, n, 0.0);
  }
  float apronSheen = (mid == 2 || mid == 3) ? smoothstep(0.14, 0.24, n.y) * (1.0 - smoothstep(0.5, 0.7, n.y)) : 0.0;
  float overheadTrim = 1.0 - 0.38 * apronSheen;
  vec3 color = vec3(0.0);
  float falloff = studioFalloff(vWorldPos);
  vec3 keyRadiance = mix(KeyRadiance, mix((mid == 0 ? SteelRadiance : FrontRadiance), RakeRadiance, rake), tempered);
  color += evalLight(n, v, keyL, keyRadiance, albedo, metallic, roughness, specScale);
  color += evalLight(n, v, fillL, vec3(0.36, 0.45, 0.64), albedo, metallic, roughness, specScale);

  vec3 toCrt = uCrtCenter.xyz - vWorldPos;
  float crtDist = length(toCrt);
  float crtAtten = 1.0 / (1.0 + 0.18 * crtDist * crtDist);
  vec3 crtBounceColor = vec3(0.22, 0.68, 0.54) * uKeyLightDir.w * crtAtten;
  color += evalLight(n, v, normalize(toCrt), crtBounceColor, albedo, metallic, roughness, specScale);

  vec3 refl = reflect(-v, n);
  vec3 envColor = sampleStudioEnv(refl, roughness) * mix(vec3(1.0), mix((mid == 0 ? SteelEnv : CoolEnv), vec3(1.0), rake), tempered);
  vec3 f0 = mix(vec3(0.04), albedo, metallic);
  vec3 fres = fresnelSchlick(max(dot(n, v), 0.0), f0);
  vec3 ambientDiffuse = albedo * (1.0 - metallic) * mix(vec3(0.118, 0.13, 0.162), vec3(0.212, 0.186, 0.15), mix(falloff, rake * falloff, tempered));
  vec3 ambientSpec = envColor * fres * (1.0 - roughness * 0.58) * specScale;

  color += ambientDiffuse + ambientSpec + reflectedLight;
  float aluSoftbox = mix(1.42, 0.46, smoothstep(-7.5, 7.5, vWorldPos.x));
  color = color * ((mid == 2 || mid == 3) ? aluSoftbox : mix(0.72, 1.16, falloff)) + emissive;
  if (mid == 1 || mid == 2) {
    vec2 local = vColor.xy;
    vec2 offset = (local - vec2(0.62, 0.81)) * vec2(1.68, 1.95);
    float pool = exp(-dot(offset,offset));
    float seamDist = min(local.x, 1.0-local.x) * vColor.z;
    float seam = 0.63 + 0.37 * smoothstep(0.0, 0.025, seamDist);
    float ledge = 0.42 + 0.58 * smoothstep(0.0, 0.082, 1.0-local.y);
    float plate = mix(0.42 + 0.58 * local.y + 0.84 * pool, 0.49 + 0.32 * local.y + 0.32 * pool, apronSheen) * seam * ledge;
    if (mid == 2) {
      color *= mix(plate, 1.05, luminousInk);
    } else {
      color = color * (0.61 + 0.57 * pool) + vec3(0.0036, 0.0042, 0.0048) * pool;
    }
  }
  if (mid == 0 && !cubbyBack && vWorldPos.x > ${MagazineLightField.woodX0}) {
    color *= mix(0.8, 0.3 + 0.52 * textureLod(uBenchLight,magazineUv(vWorldPos),0.0).g, uStudioMix);
  }
  color *= mix(overheadTrim, 1.0, luminousInk);
  if (apronSheen > 0.0) {
    float peak = max(color.r, max(color.g, color.b));
    float excess = max(0.0, peak - 0.184);
    float satin = 1.0 - (excess - excess / (1.0 + 4.8 * excess)) / max(0.001, peak);
    color *= mix(vec3(1.0), vec3(1.08, 1.08, 1.085) * satin, apronSheen * (1.0 - luminousInk));
  }
  if (mid == 0 || mid == 1 || mid == 2 || mid == 3 || mid == 4 || mid == 8) {
    color *= cableVisibility(vWorldPos);
  }

${
  mobile
    ? `  if (mid == 16) {
    float feather = 0.43 * (length(duv1) + length(duv2));
    float edge = max(abs(vUv.y) - 0.079 * vUv.x, 0.29 - vUv.x);
    float ink = 1.0 - smoothstep(-feather, feather, edge);
    color = mix(color, vec3(1.04, 0.78, 0.52), ink);
  }
`
    : ""
}
  fragColor = vec4(toSrgb(color), 1.0);
}
`
}

const compileGlShader = (gl: WebGL2RenderingContext, type: number, source: string): WebGLShader | null => {
  const shader = gl.createShader(type)

  if (shader === null) {
    return null
  }

  gl.shaderSource(shader, source)
  gl.compileShader(shader)

  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS) !== true) {
    gl.deleteShader(shader)

    return null
  }

  return shader
}

const createGlProgram = (
  gl: WebGL2RenderingContext,
  fragment: string,
  vertex = glVertexSource
): WebGLProgram | null => {
  const vs = compileGlShader(gl, gl.VERTEX_SHADER, vertex)
  const fs = compileGlShader(gl, gl.FRAGMENT_SHADER, fragment)

  if (vs === null || fs === null) {
    if (vs !== null) {
      gl.deleteShader(vs)
    }

    if (fs !== null) {
      gl.deleteShader(fs)
    }

    return null
  }

  const program = gl.createProgram()

  if (program === null) {
    gl.deleteShader(vs)
    gl.deleteShader(fs)

    return null
  }

  gl.attachShader(program, vs)
  gl.attachShader(program, fs)
  gl.linkProgram(program)
  gl.deleteShader(vs)
  gl.deleteShader(fs)

  if (gl.getProgramParameter(program, gl.LINK_STATUS) !== true) {
    gl.deleteProgram(program)

    return null
  }

  return program
}

interface GlMeshSlot {
  readonly vao: WebGLVertexArrayObject
  readonly vbo: WebGLBuffer
  readonly ibo: WebGLBuffer
  indexCount: number
  vboBytes: number
  iboBytes: number
}

const createGlMeshSlot = (gl: WebGL2RenderingContext): GlMeshSlot | null => {
  const vao = gl.createVertexArray()
  const vbo = gl.createBuffer()
  const ibo = gl.createBuffer()

  if (vao === null || vbo === null || ibo === null) {
    if (vao !== null) {
      gl.deleteVertexArray(vao)
    }

    if (vbo !== null) {
      gl.deleteBuffer(vbo)
    }

    if (ibo !== null) {
      gl.deleteBuffer(ibo)
    }

    return null
  }

  gl.bindVertexArray(vao)
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)

  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, VertexStrideBytes, 0)
  gl.enableVertexAttribArray(1)
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, VertexStrideBytes, 12)
  gl.enableVertexAttribArray(2)
  gl.vertexAttribPointer(2, 2, gl.FLOAT, false, VertexStrideBytes, 24)
  gl.enableVertexAttribArray(3)
  gl.vertexAttribPointer(3, 1, gl.FLOAT, false, VertexStrideBytes, 32)
  gl.enableVertexAttribArray(4)
  gl.vertexAttribPointer(4, 3, gl.FLOAT, false, VertexStrideBytes, 36)

  gl.bindVertexArray(null)

  return { vao, vbo, ibo, indexCount: 0, vboBytes: 0, iboBytes: 0 }
}

const uploadGlBuffer = (
  gl: WebGL2RenderingContext,
  target: number,
  data: Float32Array | Uint32Array,
  capacityBytes: number,
  usage: number,
  range: { readonly head: number; readonly tailFrom: number }
): number => {
  if (data.byteLength > capacityBytes) {
    const grown = Math.ceil(data.byteLength * 1.4)
    gl.bufferData(target, grown, usage)
    gl.bufferSubData(target, 0, data, 0, data.length)

    return grown
  }

  if (range.head > 0) {
    gl.bufferSubData(target, 0, data, 0, range.head)
  }

  if (range.tailFrom < data.length) {
    gl.bufferSubData(target, range.tailFrom * 4, data, range.tailFrom, data.length - range.tailFrom)
  }

  return capacityBytes
}

const uploadGlSlot = (
  gl: WebGL2RenderingContext,
  slot: GlMeshSlot,
  mesh: MeshData,
  usage: number,
  previous?: MeshData | null
): void => {
  slot.indexCount = mesh.indexCount

  if (mesh.indexCount === 0) {
    return
  }

  const keepPrefix = previous?.prefix === mesh.prefix
  const keepTail = keepPrefix && mesh.tailUnchanged === true && previous?.vertices.length === mesh.vertices.length

  const tailFrom = (prefixLength: number | undefined, length: number): number => {
    if (keepTail) {
      return length
    }

    return keepPrefix ? (prefixLength ?? 0) : 0
  }

  gl.bindVertexArray(slot.vao)
  gl.bindBuffer(gl.ARRAY_BUFFER, slot.vbo)
  slot.vboBytes = uploadGlBuffer(gl, gl.ARRAY_BUFFER, mesh.vertices, slot.vboBytes, usage, {
    head: keepPrefix ? (mesh.head?.vertices.length ?? 0) : 0,
    tailFrom: tailFrom(mesh.prefix?.vertices.length, mesh.vertices.length),
  })
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, slot.ibo)
  slot.iboBytes = uploadGlBuffer(gl, gl.ELEMENT_ARRAY_BUFFER, mesh.indices, slot.iboBytes, usage, {
    head: 0,
    tailFrom: tailFrom(mesh.prefix?.indices.length, mesh.indices.length),
  })
  gl.bindVertexArray(null)
}

const AtlasMaxMipLevel = 4

const CrtMaxMipLevel = 3

const configureGlTexture = (gl: WebGL2RenderingContext, tex: WebGLTexture, maxLevel: number): void => {
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, maxLevel === 0 ? gl.LINEAR : gl.LINEAR_MIPMAP_LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, 0)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, maxLevel)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)

  const aniso = gl.getExtension("EXT_texture_filter_anisotropic")

  if (aniso !== null && maxLevel > 0) {
    const maxAniso = Number(gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT))

    if (Number.isFinite(maxAniso) && maxAniso >= 2) {
      gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, maxAniso))
    }
  }
}

const drawScratch = (
  target: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  rect: AtlasPixelRect,
  width: number,
  height: number
): void => {
  if (target.width !== width || target.height !== height) {
    target.width = width
    target.height = height
  }

  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = "high"
  ctx.clearRect(0, 0, width, height)
  ctx.drawImage(source, rect.x, rect.y, rect.w, rect.h, 0, 0, width, height)
}

const copyBackdropVertex = `#version 300 es
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(p, 0.0, 1.0);
}`

const copyBackdropFragment = `#version 300 es
precision highp float;
uniform sampler2D backdrop;
out vec4 color;
void main() {
  color = texelFetch(backdrop, ivec2(gl_FragCoord.xy), 0);
}`

const createGlBackdrop = (gl: WebGL2RenderingContext, samples: 1 | 4) => {
  const frame = gl.createFramebuffer()
  const depth = gl.createRenderbuffer()
  const texture = samples === 1 ? gl.createTexture() : null
  const color = samples === 4 ? gl.createRenderbuffer() : null
  const multisampledCanvas = gl.getContextAttributes()?.antialias === true
  const copy = multisampledCanvas ? createGlProgram(gl, copyBackdropFragment, copyBackdropVertex) : null

  if (
    frame === null ||
    depth === null ||
    (texture === null && color === null) ||
    (multisampledCanvas && copy === null)
  ) {
    return null
  }

  let width = 0
  let height = 0

  return {
    frame,
    resize: (w: number, h: number) => {
      if (w === width && h === height) {
        return
      }

      width = w
      height = h
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame)
      gl.bindRenderbuffer(gl.RENDERBUFFER, depth)
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples === 1 ? 0 : samples, gl.DEPTH_COMPONENT24, w, h)
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth)

      if (texture === null) {
        gl.bindRenderbuffer(gl.RENDERBUFFER, color)
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGB8, w, h)
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color)
      } else {
        configureGlTexture(gl, texture, 0)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
        gl.bindTexture(gl.TEXTURE_2D, null)
      }

      gl.bindRenderbuffer(gl.RENDERBUFFER, null)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    },
    present: () => {
      if (copy !== null) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        gl.disable(gl.DEPTH_TEST)
        gl.useProgram(copy)
        gl.activeTexture(gl.TEXTURE0)
        gl.bindTexture(gl.TEXTURE_2D, texture)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
        gl.bindTexture(gl.TEXTURE_2D, null)

        return
      }

      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null)
      gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST)
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null)
    },
    dispose: () => {
      gl.deleteProgram(copy)
      gl.deleteTexture(texture)
      gl.deleteRenderbuffer(color)
      gl.deleteRenderbuffer(depth)
      gl.deleteFramebuffer(frame)
    },
  }
}

const createGlResources = (gl: WebGL2RenderingContext, paper: boolean) => {
  const staticSlot = createGlMeshSlot(gl)
  const dynOpaqueSlot = createGlMeshSlot(gl)
  const dynTransSlot = createGlMeshSlot(gl)
  const atlasTex = gl.createTexture()
  const stickerTex = gl.createTexture()
  const crtTex = gl.createTexture()
  const probeTex = gl.createTexture()
  const benchTex = gl.createTexture()
  const paperTop = paper ? gl.createTexture() : null
  const paperNext = paper ? gl.createTexture() : null

  if (
    staticSlot === null ||
    dynOpaqueSlot === null ||
    dynTransSlot === null ||
    atlasTex === null ||
    stickerTex === null ||
    (paper && (paperTop === null || paperNext === null)) ||
    probeTex === null ||
    benchTex === null ||
    crtTex === null
  ) {
    return null
  }

  return {
    staticSlot,
    dynOpaqueSlot,
    dynTransSlot,
    atlasTex,
    stickerTex,
    crtTex,
    probeTex,
    benchTex,
    paperTop,
    paperNext,
  }
}

export const createWebGl2Backend = (
  canvas: HTMLCanvasElement,
  pipeline: RackPipelineOptions
): RackGpuBackend | null => {
  const { mobile, paper, samples } = pipeline

  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: !mobile,
    depth: !mobile,
    powerPreference: "high-performance",
  })

  if (gl === null) {
    return null
  }

  const program = createGlProgram(gl, glFragmentSource(pipeline))
  const glass = mobile ? createGlProgram(gl, glFragmentSource(pipeline, true)) : null
  const offscreen = mobile || gl.getContextAttributes()?.depth === false
  const backdrop = offscreen ? createGlBackdrop(gl, samples) : null
  let backdropReady = false
  const resources = createGlResources(gl, paper)

  if (program === null || (mobile && glass === null) || (offscreen && backdrop === null) || resources === null) {
    return null
  }

  const {
    staticSlot,
    dynOpaqueSlot,
    dynTransSlot,
    atlasTex,
    stickerTex,
    crtTex,
    probeTex,
    benchTex,
    paperTop,
    paperNext,
  } = resources

  configureGlTexture(gl, atlasTex, mobile ? 0 : AtlasMaxMipLevel)
  configureGlTexture(gl, stickerTex, AtlasMaxMipLevel)
  configureGlTexture(gl, crtTex, mobile ? 0 : CrtMaxMipLevel)

  for (const tex of [paperTop, paperNext]) {
    if (tex === null) {
      continue
    }

    configureGlTexture(gl, tex, AtlasMaxMipLevel)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
  }

  const uPaperTop = gl.getUniformLocation(program, "uPaperTop")
  const uPaperNext = gl.getUniformLocation(program, "uPaperNext")
  const studioLoc = gl.getUniformLocation(program, "uStudioProbe")
  const benchLoc = gl.getUniformLocation(program, "uBenchLight")
  const mixLoc = gl.getUniformLocation(program, "uStudioMix")

  for (const tex of [probeTex, benchTex]) {
    configureGlTexture(gl, tex, 0)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([72, 72, 72, 255]))
  }

  const uploadStudio = (probe: HTMLImageElement, bench: HTMLImageElement) => {
    configureGlTexture(gl, probeTex, 6)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, probe)
    gl.generateMipmap(gl.TEXTURE_2D)
    configureGlTexture(gl, benchTex, 0)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bench)
  }

  const uWood = gl.getUniformLocation(program, "uWood")
  const uTouchNarrow = gl.getUniformLocation(program, "uTouchNarrow")
  const uViewProj = gl.getUniformLocation(program, "uViewProj")
  const uCameraPos = gl.getUniformLocation(program, "uCameraPos")
  const uCableBounds = gl.getUniformLocation(program, "uCableBounds[0]")
  const uCablePoints = gl.getUniformLocation(program, "uCablePoints[0]")
  const uKeyLightDir = gl.getUniformLocation(program, "uKeyLightDir")
  const uFillLightDir = gl.getUniformLocation(program, "uFillLightDir")
  const uCrtCenter = gl.getUniformLocation(program, "uCrtCenter")
  const uPanelAtlasTex = gl.getUniformLocation(program, "uPanelAtlasTex")
  const uStickerTex = gl.getUniformLocation(program, "uStickerTex")
  const uCrtTex = gl.getUniformLocation(program, "uCrtTex")

  const resize = (pixelWidth: number, pixelHeight: number): void => {
    const w = Math.max(2, pixelWidth)
    const h = Math.max(2, pixelHeight)

    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }

    backdrop?.resize(w, h)
    backdropReady = false
    gl.viewport(0, 0, w, h)
  }

  const atlasSize = { w: 0, h: 0 }
  const stickerSize = { w: 0, h: 0 }
  const topSize = { w: 0, h: 0 }
  const nextSize = { w: 0, h: 0 }
  const crtSize = { w: 0, h: 0 }
  const regionScratch = document.createElement("canvas")
  const regionCtx = regionScratch.getContext("2d")
  const levelScratch = document.createElement("canvas")
  const levelCtx = levelScratch.getContext("2d")

  const uploadWhole = (unit: number, tex: WebGLTexture, size: { w: number; h: number }, src: HTMLCanvasElement) => {
    gl.activeTexture(unit)
    gl.bindTexture(gl.TEXTURE_2D, tex)

    if (size.w === src.width && size.h === src.height) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, src)
    } else {
      size.w = src.width
      size.h = src.height
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src)
    }

    if (!mobile || (tex !== atlasTex && tex !== crtTex)) {
      gl.generateMipmap(gl.TEXTURE_2D)
    }
  }

  const uploadAtlas = (
    unit: number,
    tex: WebGLTexture,
    size: { w: number; h: number },
    src: HTMLCanvasElement,
    regions: readonly AtlasPixelRect[] | null
  ): void => {
    if (regions === null || regionCtx === null || levelCtx === null || size.w !== src.width || size.h !== src.height) {
      uploadWhole(unit, tex, size, src)

      return
    }

    gl.activeTexture(unit)
    gl.bindTexture(gl.TEXTURE_2D, tex)
    const maxLevel = mobile && tex === atlasTex ? 0 : AtlasMaxMipLevel
    const align = 2 ** maxLevel

    for (const r of regions) {
      const x0 = Math.max(0, Math.floor(r.x / align) * align)
      const y0 = Math.max(0, Math.floor(r.y / align) * align)
      const x1 = Math.min(src.width, Math.ceil((r.x + r.w) / align) * align)
      const y1 = Math.min(src.height, Math.ceil((r.y + r.h) / align) * align)
      const rw = x1 - x0
      const rh = y1 - y0

      if (rw <= 0 || rh <= 0) {
        continue
      }

      drawScratch(regionScratch, regionCtx, src, { x: x0, y: y0, w: rw, h: rh }, rw, rh)
      gl.texSubImage2D(gl.TEXTURE_2D, 0, x0, y0, gl.RGBA, gl.UNSIGNED_BYTE, regionScratch)

      for (let level = 1; level <= maxLevel; level += 1) {
        const div = 2 ** level
        const lw = Math.max(1, Math.floor(rw / div))
        const lh = Math.max(1, Math.floor(rh / div))

        drawScratch(levelScratch, levelCtx, regionScratch, { x: 0, y: 0, w: rw, h: rh }, lw, lh)
        gl.texSubImage2D(
          gl.TEXTURE_2D,
          level,
          Math.floor(x0 / div),
          Math.floor(y0 / div),
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          levelScratch
        )
      }
    }
  }

  const uploadCrtTexture = (src: HTMLCanvasElement | ImageData, dirtyRect: CrtDirtyRect | null): void => {
    if (src instanceof ImageData) {
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, crtTex)
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        dirtyRect?.x ?? 0,
        dirtyRect?.y ?? 0,
        src.width,
        src.height,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        src.data
      )

      return
    }

    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)

    if (dirtyRect === null) {
      uploadWhole(gl.TEXTURE1, crtTex, crtSize, src)
    } else {
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, crtTex)
      gl.texSubImage2D(gl.TEXTURE_2D, 0, dirtyRect.x, dirtyRect.y, gl.RGBA, gl.UNSIGNED_BYTE, src)
    }

    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
  }

  const uploadStaticMesh = (mesh: MeshData): void => {
    uploadGlSlot(gl, staticSlot, mesh, gl.STATIC_DRAW)
  }

  let lastOpaque: MeshData | null = null
  let lastTransparent: MeshData | null = null

  const drawHardware = (options: RackFrame): void => {
    if (lastOpaque !== options.dynamicOpaque) {
      uploadGlSlot(gl, dynOpaqueSlot, options.dynamicOpaque, gl.DYNAMIC_DRAW, lastOpaque)
      lastOpaque = options.dynamicOpaque
    }

    if (lastTransparent !== options.dynamicTransparent) {
      uploadGlSlot(gl, dynTransSlot, options.dynamicTransparent, gl.DYNAMIC_DRAW, lastTransparent)
      lastTransparent = options.dynamicTransparent
    }

    gl.clearColor(0.1176, 0.1216, 0.1294, 1)
    gl.clear(gl.COLOR_BUFFER_BIT + gl.DEPTH_BUFFER_BIT)

    gl.useProgram(program)
    gl.uniformMatrix4fv(uViewProj, false, options.uniformData.subarray(0, 16))
    gl.uniform4fv(uCameraPos, options.uniformData.subarray(16, 20))
    gl.uniform4fv(uCableBounds, options.uniformData, 36 + 2 * CableShadowPoints * 4, 8)
    gl.uniform4fv(uCablePoints, options.uniformData, 36, 2 * CableShadowPoints * 4)
    gl.uniform4fv(uKeyLightDir, options.uniformData.subarray(20, 24))
    gl.uniform4fv(uFillLightDir, options.uniformData.subarray(24, 28))
    gl.uniform4fv(uCrtCenter, options.uniformData.subarray(28, 32))

    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, atlasTex)
    gl.uniform1i(uPanelAtlasTex, 0)

    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, crtTex)
    gl.uniform1i(uCrtTex, 1)
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, stickerTex)
    gl.uniform1i(uStickerTex, 2)

    if (paper) {
      gl.activeTexture(gl.TEXTURE3)
      gl.bindTexture(gl.TEXTURE_2D, paperTop)
      gl.uniform1i(uPaperTop, 3)
      gl.activeTexture(gl.TEXTURE4)
      gl.bindTexture(gl.TEXTURE_2D, paperNext)
      gl.uniform1i(uPaperNext, 4)
    }

    gl.activeTexture(gl.TEXTURE5)
    gl.bindTexture(gl.TEXTURE_2D, probeTex)
    gl.uniform1i(studioLoc, 5)
    gl.activeTexture(gl.TEXTURE6)
    gl.bindTexture(gl.TEXTURE_2D, benchTex)
    gl.uniform1i(benchLoc, 6)
    gl.uniform1f(mixLoc, options.uniformData[33] ?? 0)
    gl.uniform1f(uWood, options.uniformData[32] ?? 0)
    gl.uniform1f(uTouchNarrow, options.uniformData[34] ?? 0)

    if (staticSlot.indexCount > 0) {
      gl.bindVertexArray(staticSlot.vao)
      gl.drawElements(
        gl.TRIANGLES,
        mobile ? staticSlot.indexCount - MobileGlassIndices : staticSlot.indexCount,
        gl.UNSIGNED_INT,
        0
      )
    }

    if (dynOpaqueSlot.indexCount > 0) {
      gl.bindVertexArray(dynOpaqueSlot.vao)
      gl.drawElements(gl.TRIANGLES, dynOpaqueSlot.indexCount, gl.UNSIGNED_INT, 0)
    }
  }

  const glassLoc =
    glass === null
      ? null
      : {
          view: gl.getUniformLocation(glass, "uViewProj"),
          camera: gl.getUniformLocation(glass, "uCameraPos"),
          key: gl.getUniformLocation(glass, "uKeyLightDir"),
          fill: gl.getUniformLocation(glass, "uFillLightDir"),
          center: gl.getUniformLocation(glass, "uCrtCenter"),
          crt: gl.getUniformLocation(glass, "uCrtTex"),
          studio: gl.getUniformLocation(glass, "uStudioProbe"),
          mix: gl.getUniformLocation(glass, "uStudioMix"),
        }

  const drawGlass = (data: Float32Array): void => {
    if (glass === null || glassLoc === null) {
      return
    }

    gl.useProgram(glass)
    gl.uniformMatrix4fv(glassLoc.view, false, data, 0, 16)
    gl.uniform4fv(glassLoc.camera, data, 16, 4)
    gl.uniform4fv(glassLoc.key, data, 20, 4)
    gl.uniform4fv(glassLoc.fill, data, 24, 4)
    gl.uniform4fv(glassLoc.center, data, 28, 4)
    gl.uniform1f(glassLoc.mix, data[33] ?? 0)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, crtTex)
    gl.uniform1i(glassLoc.crt, 1)
    gl.activeTexture(gl.TEXTURE5)
    gl.bindTexture(gl.TEXTURE_2D, probeTex)
    gl.uniform1i(glassLoc.studio, 5)
    gl.bindVertexArray(staticSlot.vao)
    gl.drawElements(
      gl.TRIANGLES,
      MobileGlassIndices,
      gl.UNSIGNED_INT,
      (staticSlot.indexCount - MobileGlassIndices) * Uint32Array.BYTES_PER_ELEMENT
    )
  }

  const renderFrame = (options: RackFrame): void => {
    const full = !mobile || options.rackDirty || !backdropReady
    gl.bindFramebuffer(gl.FRAMEBUFFER, backdrop?.frame ?? null)
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.enable(gl.DEPTH_TEST)
    gl.depthFunc(gl.LEQUAL)
    gl.depthMask(true)
    gl.disable(gl.BLEND)
    gl.disable(gl.CULL_FACE)

    if (full) {
      drawHardware(options)
    }

    if (mobile) {
      drawGlass(options.uniformData)
    }

    if (full && dynTransSlot.indexCount > 0) {
      gl.useProgram(program)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
      gl.depthMask(false)
      gl.bindVertexArray(dynTransSlot.vao)
      gl.drawElements(gl.TRIANGLES, dynTransSlot.indexCount, gl.UNSIGNED_INT, 0)
      gl.depthMask(true)
      gl.disable(gl.BLEND)
    }

    gl.bindVertexArray(null)
    backdrop?.present()
    backdropReady = true
  }

  const dispose = (): void => {
    backdrop?.dispose()
    gl.deleteProgram(glass)
    gl.deleteProgram(program)
    gl.deleteTexture(atlasTex)
    gl.deleteTexture(crtTex)
    gl.deleteTexture(stickerTex)
    gl.deleteTexture(paperTop)
    gl.deleteTexture(paperNext)
    gl.deleteTexture(probeTex)
    gl.deleteTexture(benchTex)

    for (const slot of [staticSlot, dynOpaqueSlot, dynTransSlot]) {
      gl.deleteVertexArray(slot.vao)
      gl.deleteBuffer(slot.vbo)
      gl.deleteBuffer(slot.ibo)
    }
  }

  return {
    kind: "webgl2",
    resize,
    uploadPanelAtlas: (src, regions) => {
      uploadAtlas(gl.TEXTURE0, atlasTex, atlasSize, src, regions)
    },
    uploadStickers: (src, regions) => {
      uploadAtlas(gl.TEXTURE2, stickerTex, stickerSize, src, regions)
    },
    uploadPaper: (top, next) => {
      if (top !== null && paperTop !== null) {
        uploadWhole(gl.TEXTURE3, paperTop, topSize, top)
      }

      if (next !== null && paperNext !== null) {
        uploadWhole(gl.TEXTURE4, paperNext, nextSize, next)
      }
    },
    uploadStudio,
    uploadCrtTexture,
    uploadStaticMesh,
    renderFrame,
    dispose,
  }
}
