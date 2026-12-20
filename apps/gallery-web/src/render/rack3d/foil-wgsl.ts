import { stars } from "#domain/badges"

import { MatId } from "./geometry.ts"

export const studioWgsl = (mobile: boolean) => `const PI: f32 = 3.14159265359;

fn toLinear(c: vec3<f32>) -> vec3<f32> {
  return pow(max(c, vec3<f32>(0.0001)), vec3<f32>(2.2));
}

fn toSrgb(c: vec3<f32>) -> vec3<f32> {
  let mapped = (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14);
  return pow(clamp(mapped, vec3<f32>(0.0001), vec3<f32>(1.0)), vec3<f32>(1.0 / 2.2));
}

fn sampleStudioEnv(r: vec3<f32>, roughness: f32) -> vec3<f32> {
  let sky = mix(vec3<f32>(0.022, 0.025, 0.031), vec3<f32>(0.105, 0.118, 0.146), clamp(r.y * 0.5 + 0.5, 0.0, 1.0));
  let softboxA = smoothstep(0.62 - roughness * 0.35, 0.96, dot(r, normalize(vec3<f32>(0.4, 0.7, 0.6))));
  let softboxB = smoothstep(0.7 - roughness * 0.35, 0.96, dot(r, normalize(vec3<f32>(-0.62, 0.4, 0.66))));
${
  mobile
    ? `  let axes = abs(r.xz);
  let t = min(axes.x, axes.y) / max(0.00001, max(axes.x, axes.y));
  let theta = t * (0.97239411 - 0.19194795 * t * t);
  let a = select(theta, PI * 0.5 - theta, axes.x > axes.y);
  let heading = select(a, PI - a, r.z > 0.0) * select(-1.0, 1.0, r.x >= 0.0);
  let y = min(abs(r.y), 1.0);
  let polar = sqrt(1.0 - y) * (1.5707288 + y * (-0.2121144 + y * (0.0742610 - 0.0187293 * y)));
  let envUv = vec2<f32>(0.5 + heading / (2.0 * PI), select(polar, PI - polar, r.y < 0.0) / PI);`
    : `  let envUv = vec2<f32>(0.5+atan2(r.x,-r.z)/(2.0*PI),acos(clamp(r.y,-1.0,1.0))/PI);`
}
  return mix(sky + vec3<f32>(1.0, 0.77, 0.5) * softboxA * (0.98 - roughness * 0.55) + vec3<f32>(0.36, 0.46, 0.66) * softboxB * (0.3 - roughness * 0.18), (0.04+2.7*toLinear(textureSampleLevel(studioProbe,linearSampler,envUv,roughness*6.0).rgb)) * vec3<f32>(1.07, 0.98, 0.84), u.material.y);
}

fn fresnelSchlick(cosTheta: f32, f0: vec3<f32>) -> vec3<f32> {
  return f0 + (vec3<f32>(1.0) - f0) * pow(clamp(1.0 - cosTheta, 0.0001, 1.0), 5.0);
}

fn timberHash(p: vec2<f32>) -> f32 {
  var h = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  h += vec3<f32>(dot(h, h.yzx + 33.33));
  return fract((h.x + h.y) * h.z);
}

fn timberNoise(p: vec2<f32>) -> f32 {
  let c = floor(p);
  let f = fract(p);
  let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(timberHash(c), timberHash(c + vec2<f32>(1.0, 0.0)), w.x),
    mix(timberHash(c + vec2<f32>(0.0, 1.0)), timberHash(c + vec2<f32>(1.0)), w.x), w.y);
}
`

export const foilWgsl = `fn foilLobe(slope: vec2<f32>, axis: vec2<f32>, width: f32) -> f32 {
  let across = dot(slope, axis) / width;
  let along = dot(slope, vec2<f32>(-axis.y, axis.x)) / 0.46;
  let d = 1.0 + across * across + along * along;
  return 1.0 / (d * d);
}

fn foilSpectrum(phase: f32) -> vec3<f32> {
  let waves = 0.5 + 0.5 * cos(phase + vec3<f32>(0.0, 2.28, 4.04));
  return waves * waves;
}

fn foilFlakes(grid: vec2<f32>, pixel: f32, halfTS: vec3<f32>, variance: f32) -> vec3<f32> {
  let cell = floor(grid);
  let seed = vec2<f32>(timberHash(cell + 11.1), timberHash(cell + 31.7));
  let d = fract(grid) - 0.5 - 0.39 * (seed - 0.5);
  let slope = vec2<f32>(timberHash(cell + 63.8), timberHash(cell + 93.2)) - 0.5;
  let facet = normalize(vec3<f32>(vec2<f32>(0.145, 0.12) + vec2<f32>(0.358, 0.232) * slope, 1.0));
  let rough = 0.00096 + variance + 0.005 * pixel * pixel;
  let flash = pow(max(dot(facet, halfTS), 0.0), 1.0 / rough) * (0.00096 / rough);
  let radius2 = 0.009 + 0.22 * pixel * pixel;
  let spot = exp(-dot(d, d) / radius2) * (0.009 / radius2);
  let arms = exp(-min(d.x * d.x, d.y * d.y) / (0.18 * radius2)) * exp(-dot(d, d) * 21.0);
  let resolved = (1.0 - smoothstep(0.24, 0.48, pixel)) * (1.0 - smoothstep(0.26, 0.30, max(abs(d.x), abs(d.y))));
  let tint = 0.39 + foilSpectrum(6.28 * seed.x + 17.0 * halfTS.x);
  return tint * resolved * (spot + 0.39 * arms) * (0.014 + 9.8 * flash);
}

fn foilStar(d: vec2<f32>, scale: f32, slope: f32, halfTS: vec3<f32>, pixel: f32, variance: f32) -> vec2<f32> {
  let facet = normalize(vec3<f32>(0.156 + slope, 0.125 + 0.32 * slope, 1.0));
  let gloss = 0.00032 + variance + 0.044 * pixel * pixel;
  let flash = pow(max(0.0, dot(facet, halfTS)), 1.0 / gloss) * (0.00032 / gloss);
  let square = d * d;
  let r2 = dot(square, vec2<f32>(1.0));
  let spread = 0.000082 + 0.32 * pixel * pixel;
  let points = exp(-min(square.x, square.y) / spread - r2 / (0.008 * scale));
  let center = exp(-r2 / (0.00044 + spread));
  let halo = exp(-r2 / 0.005);
  let mask = 1.0 - smoothstep(0.074 * scale, 0.11 * scale, sqrt(r2));
  return vec2<f32>(mask, flash * (center * 1.9 + 1.33 * points + 0.14 * halo));
}

fn foilSurface(mid: i32, print: vec3<f32>, local: vec3<f32>, normal: vec3<f32>, tangent: vec3<f32>, viewDir: vec3<f32>, key: vec3<f32>, fill: vec3<f32>, pixel: f32, variance: f32, time: f32) -> vec3<f32> {
  let uv = local.xy;
  let p = (uv - 0.5) * vec2<f32>(1.8, 1.0);
  let n = normalize(normal + local.z * (0.34 * tangent - 0.12 * cross(normal, tangent)));
  let t = normalize(tangent - n * dot(n, tangent));
  let b = cross(n, t);
  let h = normalize(key + viewDir);
  let hFill = normalize(fill + viewDir);
  let halfTS = vec3<f32>(dot(h, t), dot(h, b), dot(h, n));
  let halfSlope = halfTS.xy / max(0.4, halfTS.z);
  let sight = vec2<f32>(dot(viewDir, t), dot(viewDir, b));
  let nv = clamp(dot(n, viewDir), 0.0, 1.0);
  let nk = max(0.0, dot(key, n));
  let nf = max(0.0, dot(fill, n));
  let drift = 0.004 * sin(time * 0.91);
  let axis = vec2<f32>(0.92848, -0.37139);
  let scan = dot(p, axis);
  let width = sqrt(0.0017 + variance + 0.14 * pixel * pixel);
  let sweep = foilLobe(halfSlope - axis * (0.081 + scan * 0.32 + drift), axis, width) * nk;
  let fillSlope = vec2<f32>(dot(hFill, t), dot(hFill, b));
  let returnLight = foilLobe(fillSlope + axis * (0.36 + scan * 0.27), axis, 2.1 * width) * nf;
  let satin = foilLobe(halfSlope - axis * (0.07 + scan * 0.25), axis, 0.17) * nk;
  let brush = sin(116.0 * p.y + 1.7 * sin(31.0 * p.y) + 0.8 * p.x) * (1.0 - smoothstep(0.012, 0.026, pixel));
  let env = sampleStudioEnv(reflect(-viewDir, n), 0.25 + width);
  let glint = fresnelSchlick(nv, vec3<f32>(0.04)) * (0.11 * env + 1.35 * sweep + 0.5 * returnLight);
  let base = toLinear(print);
  let lum = dot(print, vec3<f32>(0.299, 0.587, 0.114));
  let ink = base * (0.66 + 0.44 * nk + 0.19 * nf);
  let phase = 18.0 * sight.x + 10.0 * sight.y + 19.0 * (1.0 - nv) + 24.0 * drift;

  if (mid == ${MatId.foilEffectHolo}) {
    let wave = 6.3 * scan + 0.74 * sin(4.3 * p.y + 2.7 * p.x) + 1.1 * p.y;
    let path = phase * 0.74 + wave;
    let resolved = 1.0 - smoothstep(0.00012, 0.002, variance);
    let band = smoothstep(0.24, 1.0, cos(0.73 * path - 1.0));
    let prism = foilSpectrum(path);
    let gold = pow(max(cos(path + 1.05), 0.0), 10.0);
    let hue = vec3<f32>(0.09, 0.005, 0.094) * prism.r + vec3<f32>(0.0, 0.107, 0.14) * prism.g
      + vec3<f32>(0.025, 0.008, 0.21) * prism.b + vec3<f32>(0.12, 0.053, 0.002) * gold;
    let film = hue * (0.116 + 0.884 * band * band) * resolved;
    let facetH = normalize(halfTS - vec3<f32>(0.047, 0.23, 0.0) * (1.0 - smoothstep(0.0, 0.27, normal.y)));
    let flakes = foilFlakes(p * 7.05, pixel * 7.05, facetH, variance) + foilFlakes(p * 16.5 + 8.2, pixel * 16.5, facetH, variance);
    let spark = ${stars.map(([x, y, scale], i) => `foilStar(p - vec2<f32>(${((x - 90) / 100).toFixed(2)}, ${((50 - y) / 100).toFixed(2)}), ${scale}, ${((((i * 5 + 2) % 7) - 3) * 0.036).toFixed(3)}, facetH, pixel, variance)`).join("\n      + ")};
    let field = base * 0.53 + film * (0.39 + 0.53 * nk + 0.3 * nf) + flakes * nk + 0.43 * glint;
    let pigment = ink * (1.0 - 0.92 * spark.x);
    let flare = vec3<f32>(0.71, 0.94, 1.0) * spark.y * nk;
    return mix(field, pigment, smoothstep(0.21, 0.70, lum)) + flare;
  }

  if (mid == ${MatId.foilEffectUiChrome}) {
    if (uv.y > 0.46) {
      let anodized = base * (0.53 + 0.56 * satin) + vec3<f32>(0.014, 0.019, 0.027) * (satin + returnLight) + 0.32 * glint;
      return mix(anodized, ink, smoothstep(0.23, 0.71, lum));
    }
    let silver = fresnelSchlick(nv, vec3<f32>(0.92, 0.94, 0.98));
    let chrome = silver * (0.078 * env + vec3<f32>(0.17, 0.19, 0.22) + 0.16 * satin + 1.25 * sweep + 0.22 * returnLight);
    return mix(ink * 0.44, chrome * (1.0 + 0.075 * brush), smoothstep(0.17, 0.71, lum));
  }

  if (mid == ${MatId.foilPsychoCopper}) {
    let stamp = p + vec2<f32>(0.5, 0.0);
    let radius = length(stamp);
    let vinyl = 1.0 - smoothstep(0.27, 0.31, max(abs(stamp.x - 0.105 * stamp.y), abs(stamp.y + 0.105 * stamp.x)));
    let swirl = smoothstep(0.158, 0.181, radius) * (1.0 - smoothstep(0.218, 0.258, radius));
    let spectral = foilSpectrum(phase + radius * 28.0 + 14.0 * stamp.y);
    let copper = fresnelSchlick(nv, vec3<f32>(0.95, 0.46, 0.21));
    let metal = base * 0.62 + copper * (0.017 * env + 0.043 * satin + 0.185 * sweep + 0.068 * returnLight);
    let pigment = max(vinyl, smoothstep(0.49, 0.83, print.r));
    let varnish = glint * (0.2 + 0.57 * pigment) + spectral * swirl * (0.09 + 0.48 * sweep + 0.18 * returnLight);
    return mix(metal * (1.0 + 0.11 * brush), ink, pigment) + varnish;
  }

  let groove = dot(p, vec2<f32>(0.707107, -0.707107));
  let engraving = cos(2.0 * PI * 13.0 * groove + phase * 0.41) * (1.0 - smoothstep(0.22, 0.48, 13.0 * pixel)) * (1.0 - smoothstep(0.0003, 0.002, variance));
  let diffraction = 0.5 + 0.5 * cos(7.0 * groove + phase);
  let alloy = mix(vec3<f32>(0.99, 0.57, 0.16), vec3<f32>(0.095, 0.74, 0.38), diffraction);
  let security = foilLobe(halfSlope - vec2<f32>(0.707107, -0.707107) * (0.046 + groove * 0.3), vec2<f32>(0.707107, -0.707107), width * 1.7);
  let gold = base * 0.8 + alloy * (0.054 + 0.14 * security * nk + 0.14 * returnLight) * (1.0 + 0.54 * engraving);
  let foil = smoothstep(0.37, 0.41, uv.y) * (1.0 - smoothstep(0.32, 0.59, lum));
  return mix(ink, gold, foil) + 0.31 * glint;
}

fn foilDistance(uv: vec2<f32>) -> f32 {
  let corner = abs((uv - vec2<f32>(0.5, 0.51)) * vec2<f32>(1.8, 1.0)) - vec2<f32>(0.77, 0.37);
  return length(max(corner, vec2<f32>(0.0))) - 0.1;
}

fn foilRim(foil: vec3<f32>, n: vec3<f32>, v: vec3<f32>) -> vec3<f32> {
  let rim = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 3.0);
  return mix(foil, vec3<f32>(0.84, 0.88, 0.92), 0.75 * rim);
}
`

export const cardWgsl = (mobile: boolean) => `
struct Card {
  material: vec4<f32>,
  eye: vec4<f32>,
  normal: vec4<f32>,
  tangent: vec4<f32>,
  key: vec4<f32>,
  fill: vec4<f32>,
};
@group(0) @binding(0) var<uniform> u: Card;
@group(0) @binding(1) var linearSampler: sampler;
@group(0) @binding(2) var artwork: texture_2d<f32>;
@group(0) @binding(3) var studioProbe: texture_2d<f32>;

${studioWgsl(mobile)}
${foilWgsl}

@vertex fn vsCard(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  return vec4<f32>(f32((i << 1u) & 2u) * 2.0 - 1.0, f32(i & 2u) * 2.0 - 1.0, 0.0, 1.0);
}

@fragment fn fsCard(@builtin(position) frag: vec4<f32>) -> @location(0) vec4<f32> {
  let cut = frag.xy * vec2<f32>(u.eye.w, u.normal.w);
  let uv = vec2<f32>(0.5, 0.51) + (cut - 0.5) * vec2<f32>(174.0 / 180.0, -0.94);
  let ink = textureSampleLevel(artwork, linearSampler, vec2<f32>(uv.x, 1.0 - uv.y), 0.0).rgb;
  let n = u.normal.xyz;
  let t = u.tangent.xyz;
  let v = normalize(u.eye.xyz - t * (uv.x - 0.5) * u.tangent.w - cross(n,t) * (uv.y - 0.5) * u.key.w);
  let pixel = u.material.w;
  let foil = foilSurface(i32(u.material.x), ink, vec3<f32>(uv, 0.0), n, t, v, u.key.xyz, u.fill.xyz, pixel, 0.0, u.material.z);
  let coverage = clamp(0.5 - foilDistance(uv) / pixel, 0.0, 1.0);
  return vec4<f32>(toSrgb(foilRim(foil, n, v)) * coverage, coverage);
}
`
