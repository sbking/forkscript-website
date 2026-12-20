import { stars } from "#domain/badges"

import { MatId } from "./geometry.ts"

export const studioGlsl = (mobile: boolean) => `const float PI = 3.14159265359;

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

vec3 fresnelSchlick(float cosTheta, vec3 f0) {
  return f0 + (vec3(1.0) - f0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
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
`

export const foilGlsl = `float foilLobe(vec2 slope, vec2 axis, float width) {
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

float foilDistance(vec2 uv) {
  vec2 corner = abs((uv - vec2(0.5, 0.51)) * vec2(1.8, 1.0)) - vec2(0.77, 0.37);
  return length(max(corner, vec2(0.0))) - 0.1;
}

vec3 foilRim(vec3 foil, vec3 n, vec3 v) {
  float rim = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 3.0);
  return mix(foil, vec3(0.84, 0.88, 0.92), 0.75 * rim);
}
`

export const cardVertex = `#version 300 es
void main() {
  gl_Position = vec4(float((gl_VertexID << 1) & 2) * 2.0 - 1.0, float(gl_VertexID & 2) * 2.0 - 1.0, 0.0, 1.0);
}
`

export const cardGlsl = (mobile: boolean) => `#version 300 es
precision highp float;
uniform vec4 frame[6];
uniform sampler2D artwork;
uniform sampler2D uStudioProbe;
#define uStudioMix frame[0].y
out vec4 fragColor;
${studioGlsl(mobile)}
${foilGlsl}

void main() {
  vec2 cut = gl_FragCoord.xy * vec2(frame[1].w, frame[2].w);
  vec2 uv = vec2(0.5, 0.51) + (cut - 0.5) * vec2(174.0 / 180.0, 0.94);
  vec3 ink = textureLod(artwork, vec2(uv.x, 1.0 - uv.y), 0.0).rgb;
  vec3 n = frame[2].xyz;
  vec3 t = frame[3].xyz;
  vec3 v = normalize(frame[1].xyz - t * (uv.x - 0.5) * frame[3].w - cross(n,t) * (uv.y - 0.5) * frame[4].w);
  float pixel = frame[0].w;
  vec3 foil = foilSurface(int(frame[0].x), ink, vec3(uv, 0.0), n, t, v, frame[4].xyz, frame[5].xyz, pixel, 0.0, frame[0].z);
  float coverage = clamp(0.5 - foilDistance(uv) / pixel, 0.0, 1.0);
  fragColor = vec4(toSrgb(foilRim(foil, n, v)) * coverage, coverage);
}
`
