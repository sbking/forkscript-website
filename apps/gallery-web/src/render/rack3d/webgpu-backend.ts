import { BadgeIndices } from "./badge-sheet.ts"
import { CardUniformBytes } from "./card-foil.ts"
import type { CreateCard } from "./card-foil.ts"
import type { CrtDirtyRect } from "./crt-texture.ts"
import { cardWgsl, foilWgsl, studioWgsl } from "./foil-wgsl.ts"
import type { MeshData } from "./geometry.ts"
import { DesktopGlassIndices, MatId, MobileGlassIndices, VertexStrideBytes } from "./geometry.ts"
import {
  MagazineLightField,
  PostitRect,
  PostitSize,
  StickerAtlasHeight,
  StickerAtlasWidth,
  StickerColumns,
  StickerRows,
} from "./layout.ts"
import { createManualAtlas } from "./manual-art.ts"
import type { AtlasPixelRect } from "./panel-atlas.ts"
import { CableShadowPoints } from "./verlet3d.ts"
import { GpuBufferUsage, GpuTextureUsage } from "./webgpu-types.ts"

const RenderCopySource = GpuTextureUsage.renderAttachment + 1

const RenderCopyDestination = GpuTextureUsage.renderAttachment + 2

export const RackUniformFloats = 36 + 2 * CableShadowPoints * 4 + 8

export interface RackPipelineOptions {
  readonly mobile: boolean
  readonly paper: boolean
  readonly samples: 1 | 4
}

export interface RackFrame {
  readonly uniformData: Float32Array
  readonly dynamicOpaque: MeshData
  readonly dynamicTransparent: MeshData
  readonly rackDirty: boolean
  readonly badgeOffset: number
}

export interface RackGpuBackend {
  readonly createCard: CreateCard
  readonly kind: "webgpu" | "webgl2"
  readonly resize: (pixelWidth: number, pixelHeight: number) => void
  readonly uploadPcbTexture: (canvas: HTMLCanvasElement, regions?: readonly AtlasPixelRect[]) => void
  readonly uploadStickers: (canvas: HTMLCanvasElement, regions: readonly AtlasPixelRect[] | null) => void
  readonly uploadPanelAtlas: (canvas: HTMLCanvasElement, regions: readonly AtlasPixelRect[] | null) => void
  readonly uploadStudio: (probe: HTMLImageElement, bench: HTMLImageElement) => void
  readonly uploadManuals: (canvas: HTMLCanvasElement) => void
  readonly uploadPaper: (top: HTMLCanvasElement | null, next: HTMLCanvasElement | null) => void
  readonly uploadCrtTexture: (canvas: HTMLCanvasElement | ImageData, dirtyRect: CrtDirtyRect | null) => void
  readonly uploadStaticMesh: (mesh: MeshData) => void
  readonly renderFrame: (options: RackFrame) => void
  readonly dispose: () => void
}

const crtHelpers = `fn crtIdleRipple(uv: vec2<f32>, time: f32, patchedLevel: f32) -> f32 {
  if (patchedLevel > 0.5) {
    return 0.0;
  }
  let band = 1.0 - smoothstep(0.022, 0.04, abs(uv.y - 0.5));
  let span = smoothstep(0.06, 0.09, uv.x) * (1.0 - smoothstep(0.91, 0.94, uv.x));
  let phase = (uv.x - 0.08) / 0.84 * 24.0;
  return (sin(phase) - sin(phase + time * 4.0)) * 0.0041 * band * span;
}

fn crtScatter(uv: vec2<f32>, level: f32) -> vec3<f32> {
  let light = max(textureSampleLevel(crtTex, linearSampler, uv, level).rgb - 0.055, vec3<f32>(0.0));
  return light * light;
}

`

const crtBody = (mobile: boolean) => `    let motionOn = u.crtCenter.w;
    let time = u.cameraPos.w;
    let pulse = u.fillLightDir.w * motionOn;
    let pulseAge = 1.0 - pow(pulse, 0.625);
    let centered = glassUv * 2.0 - 1.0;
    let radius2 = dot(centered, centered) * 0.5;
    let faceUv = glassUv + centered * (0.007 * radius2);
    let footprint = abs(duv1) + abs(duv2);
    let sync = pulse * exp2(-2.0 * pulseAge) * sin(pulseAge * 27.0 + faceUv.y * 4.0);
    let idle = crtIdleRipple(faceUv, time, u.keyLightDir.w) * motionOn;
    let uv = faceUv + vec2<f32>(2.8 * footprint.x * sync, idle);
    let texel = 1.0 / vec2<f32>(textureDimensions(crtTex, 0));
    let edgeFringe = 0.60 * smoothstep(0.38, 0.94, radius2);
    let dispersion = centered * inverseSqrt(max(0.01, 2.0 * radius2)) * footprint * edgeFringe;

    var signal = textureSampleGrad(crtTex, linearSampler, uv, sampleDx, sampleDy).rgb;
    if (edgeFringe > 0.0) {
      signal.r = textureSampleGrad(crtTex, linearSampler, uv + dispersion, sampleDx, sampleDy).r;
      signal.b = textureSampleGrad(crtTex, linearSampler, uv - dispersion, sampleDx, sampleDy).b;
    }
    var innerHalo: vec3<f32>;
    var outerHalo: vec3<f32>;
${
  mobile
    ? `      let innerOffset = texel * vec2<f32>(0.58, 1.15);
      let outerOffset = texel * vec2<f32>(-1.7, 0.85);
      innerHalo = 2.0 * (crtScatter(uv + innerOffset, 0.0) + crtScatter(uv - innerOffset, 0.0));
      outerHalo = 2.0 * (crtScatter(uv + outerOffset, 0.0) + crtScatter(uv - outerOffset, 0.0));
`
    : `      let nearStep = texel * 2.2;
      let farStep = texel * 5.8;
      innerHalo = crtScatter(uv + vec2<f32>(nearStep.x, 0.0), 1.5)
        + crtScatter(uv - vec2<f32>(nearStep.x, 0.0), 1.5)
        + crtScatter(uv + vec2<f32>(0.0, nearStep.y), 1.5)
        + crtScatter(uv - vec2<f32>(0.0, nearStep.y), 1.5);
      outerHalo = crtScatter(uv + farStep, 3.0) + crtScatter(uv - farStep, 3.0)
        + crtScatter(uv + vec2<f32>(farStep.x, -farStep.y), 3.0)
        + crtScatter(uv - vec2<f32>(farStep.x, -farStep.y), 3.0);
`
}

    let drive = max(signal.r, max(signal.g, signal.b));
    let beamCurrent = smoothstep(0.11, 0.88, drive);
    let beamWidth = mix(0.43, 0.83, beamCurrent);
    let pitch = vec2<f32>(176.0, 192.0);
    let phase = faceUv * pitch * (2.0 * PI);
    let bandwidth = footprint * pitch * (1.0 + 0.042 * radius2);
    let resolved = 1.0 - smoothstep(vec2<f32>(0.27), vec2<f32>(0.49), bandwidth);
    let rib = cos(phase.y) * resolved.y;
    let harmonic = cos(2.0 * phase.y) * (1.0 - smoothstep(0.135, 0.245, bandwidth.y));
    let raster = 0.637 * sin(PI * beamWidth) * rib + 0.318 * sin(2.0 * PI * beamWidth) * harmonic;
    let scanGain = mix(0.90, 1.0, beamCurrent) + mix(0.66, 0.28, beamCurrent) * raster;
    let grille = cos(phase.x) * resolved.x;

    let head = fract(time * 0.235) * 1.24 - 0.04;
    let lag = head - faceUv.y;
    let spotWidth = max(0.0024, 1.25 * footprint.y);
    let leading = exp2(-1.5 * lag * lag / (spotWidth * spotWidth));
    let trail = smoothstep(-spotWidth, spotWidth, lag) * exp2(-max(lag, 0.0) * 30.0);
    let refresh = motionOn * (0.72 * leading + 0.68 * trail);
    let flyback = pulseAge * 1.18 - 0.035 - faceUv.y;
    let burst = pulse * exp2(-abs(flyback) * mix(120.0, 21.0, step(0.0, flyback)));
    let toe = mix(0.14, 1.0, smoothstep(0.07, 0.37, drive));
    let core = toLinear(signal) * (1.42 * toe * scanGain) * (1.0 + mix(0.12, 0.02, beamCurrent) * grille);
    var phosphor = (core + ${mobile ? "0.145" : "0.19"} * innerHalo + ${mobile ? "0.055" : "0.075"} * outerHalo) * (1.0 + 0.42 * refresh + 0.78 * burst);
    phosphor += vec3<f32>(0.014, 0.052, 0.038) * refresh * scanGain;
    phosphor += vec3<f32>(0.055, 0.105, 0.066) * burst + vec3<f32>(0.014, 0.007, 0.002) * pulse;

    let corner = abs(glassUv - 0.5) - vec2<f32>(0.437);
    let inset = 0.057 - length(max(corner, vec2<f32>(0.0))) - min(max(corner.x, corner.y), 0.0);
    let pixel = max(footprint.x, footprint.y);
    let aperture = smoothstep(-pixel, pixel, inset);
    let contact = smoothstep(0.0, 0.013, inset);
    let topShade = smoothstep(0.010, 0.062, glassUv.y);
    let leftShade = smoothstep(0.008, 0.046, glassUv.x);
    let cavity = aperture * (0.20 + 0.80 * contact) * (0.47 + 0.53 * topShade) * (0.56 + 0.44 * leftShade);
    let transmission = cavity * (1.0 - 0.28 * radius2);

    let reflection = reflect(-v, n);
    let topArc = 0.080 + 0.14 * centered.x * centered.x + 0.105 * centered.x + 0.05 * reflection.y;
    let band = (faceUv.y - topArc) / 0.079;
    let softbox = exp(-band * band) * (1.0 - smoothstep(0.32, 0.94, 1.0 - faceUv.x))
      * (0.42 + 0.58 * smoothstep(0.01, 0.15, 1.0 - faceUv.x));
    let angle = 1.0 - clamp(dot(n, v), 0.0, 1.0);
    let fresnel = smoothstep(0.65, 0.96, radius2) * (0.0018 + 0.065 * angle * angle);
    let bevelWidth = max(pixel, 0.0016);
    let bevel = (1.0 - smoothstep(0.0, bevelWidth * 1.6, abs(inset - 0.0035)))
      * smoothstep(0.70, 0.98, max(glassUv.x, glassUv.y));
    let substrate = vec3<f32>(0.00068, 0.0027, 0.0061) * (1.0 + 0.39 * rib + 0.17 * grille);
    let glass = substrate * cavity + vec3<f32>(0.0011, 0.0023, 0.0038) * bevel + aperture * contact * (vec3<f32>(0.0045, 0.007, 0.01) * softbox
      + sampleStudioEnv(reflection, 0.12) * fresnel);
    return vec4<f32>(toSrgb(phosphor * transmission + glass), 1.0);
`

const wgslSource = ({ mobile, paper }: RackPipelineOptions, glassOnly = false): string => {
  const common = `
struct Uniforms {
  viewProj: mat4x4<f32>,
  cameraPos: vec4<f32>,
  keyLightDir: vec4<f32>,
  fillLightDir: vec4<f32>,
  crtCenter: vec4<f32>,
  material: vec4<f32>,
  cablePoints: array<vec4<f32>, ${2 * CableShadowPoints}>,
  cableBounds: array<vec4<f32>, 2>,
};

@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var linearSampler: sampler;
@group(0) @binding(2) var panelAtlasTex: texture_2d<f32>;
@group(0) @binding(3) var crtTex: texture_2d<f32>;
@group(0) @binding(9) var pcbTex: texture_2d<f32>;
@group(0) @binding(4) var stickerTex: texture_2d<f32>;

@group(0) @binding(7) var studioProbe: texture_2d<f32>;
@group(0) @binding(8) var benchLight: texture_2d<f32>;
${
  paper
    ? `@group(0) @binding(10) var manualAtlas: texture_2d<f32>;
@group(0) @binding(5) var paperTop: texture_2d<f32>;
@group(0) @binding(6) var paperNext: texture_2d<f32>;`
    : ""
}

struct VsIn {
  @location(0) pos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) matId: f32,
  @location(4) color: vec3<f32>,
};

struct VsOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) matId: f32,
  @location(4) color: vec3<f32>,
};

@vertex
fn vsMain(in: VsIn) -> VsOut {
  var out: VsOut;
  out.clipPos = u.viewProj * vec4<f32>(in.pos, 1.0);
  if (u.material.w > 0.0 && in.pos.x > ${MagazineLightField.woodX0} && in.matId != 24.0) {
    out.clipPos.x += 3.0 * out.clipPos.w * smoothstep(0.0, 0.19, u.material.w);
  }
  out.worldPos = in.pos;
  out.normal = in.normal;
  out.uv = in.uv;
  out.matId = in.matId;
  out.color = in.color;
  return out;
}

${studioWgsl(mobile)}

`

  if (glassOnly) {
    return `${common}${crtHelpers}
@fragment
fn fsMain(in: VsOut) -> @location(0) vec4<f32> {
  let v = normalize(u.cameraPos.xyz - in.worldPos);
  let edge = in.uv * 2.0 - 1.0;
  let surface = 1.0 - edge * edge;
  let glassUv = in.uv + vec2<f32>(v.x, -v.y) * in.color.xy * surface.x * surface.y / max(v.z, 0.1);
  let n = normalize(vec3<f32>(4.0 * in.color.xy * vec2<f32>(edge.x, -edge.y) * surface.yx, 1.0));
  let duv1 = dpdx(glassUv);
  let duv2 = dpdy(glassUv);
  let sampleDx = duv1;
  let sampleDy = duv2;
${crtBody(true)}
}`
  }

  return `${common}fn distGgx(nDotH: f32, roughness: f32) -> f32 {
  let a = roughness * roughness;
  let a2 = a * a;
  let denom = nDotH * nDotH * (a2 - 1.0) + 1.0;
  return a2 / max(PI * denom * denom, 0.0001);
}

fn geomSchlick(nDotX: f32, roughness: f32) -> f32 {
  let r = roughness + 1.0;
  let k = (r * r) / 8.0;
  return nDotX / max(nDotX * (1.0 - k) + k, 0.0001);
}

fn evalLight(
  n: vec3<f32>,
  v: vec3<f32>,
  l: vec3<f32>,
  radiance: vec3<f32>,
  albedo: vec3<f32>,
  metallic: f32,
  roughness: f32,
  specScale: f32
) -> vec3<f32> {
  let h = normalize(v + l);
  let nDotL = max(dot(n, l), 0.0);
  let nDotV = max(dot(n, v), 0.001);
  let nDotH = max(dot(n, h), 0.0);
  let hDotV = max(dot(h, v), 0.0);

  let f0 = mix(vec3<f32>(0.04), albedo, metallic);
  let ndf = distGgx(nDotH, roughness);
  let geom = geomSchlick(nDotV, roughness) * geomSchlick(nDotL, roughness);
  let fres = fresnelSchlick(hDotV, f0);
  let spec = ((ndf * geom * fres) / max(4.0 * nDotV * nDotL, 0.001)) * specScale;
  let kd = (vec3<f32>(1.0) - fres * specScale) * (1.0 - metallic);
  return (kd * albedo / PI + spec) * radiance * nDotL;
}

${
  mobile
    ? `fn ledOptics(lens: vec2<f32>, n: vec3<f32>, v: vec3<f32>, tint: vec3<f32>, power: f32, pixel: f32) -> vec3<f32> {
  let r2 = dot(lens, lens);
  let dieAxis = vec2<f32>(dot(lens, vec2<f32>(0.71, 0.71)), dot(lens, vec2<f32>(-0.71, 0.71)));
  let die = exp2(-23.0 * dot(dieAxis + vec2<f32>(0.06, 0.0), dieAxis + vec2<f32>(0.06, 0.0)));
  let wire = exp2(-75.0 * dieAxis.y * dieAxis.y) * (1.0 - smoothstep(0.18, 0.43, r2));
  let glass = normalize(n + vec3<f32>(lens * 0.15, 0.04));
  let glint = pow(max(dot(glass, normalize(v + vec3<f32>(-0.61, 0.87, 0.32))), 0.0), 62.0);
  let rim = smoothstep(0.35, 0.87, r2);
  let arc = exp2(-170.0 * (r2 - 0.55) * (r2 - 0.55)) * max(0.0, dieAxis.y);
  let resin = toLinear(tint) * (0.020 + power * (0.31 + 2.8 * die + 0.34 * wire));
  let foil = vec3<f32>(0.029, 0.033, 0.038) + vec3<f32>(0.18 * wire + 0.9 * die * power);
  return (resin + foil) * (1.0 - 0.63 * rim) + vec3<f32>(1.9 * glint + 0.34 * arc);
}`
    : `fn ledOptics(lens: vec2<f32>, n: vec3<f32>, v: vec3<f32>, tint: vec3<f32>, power: f32, pixel: f32) -> vec3<f32> {
  let radial = length(lens);
  var depth = 0.37 + sqrt(max(0.0, 0.81 - dot(lens, lens)));
  if (radial > 0.894) { depth = mix(0.37, 0.17, smoothstep(0.894, 1.01, radial)); }
  let ray = refract(-v, n, 1.0 / 1.52);
  let path = depth / max(-ray.z, 0.23);
  let refracted = lens + ray.xy * path;
  let hit = vec2<f32>(dot(refracted, vec2<f32>(0.70, 0.714)), dot(refracted, vec2<f32>(-0.714, 0.70)));
  let cup = hit - vec2<f32>(-0.105, 0.025);
  let d = length(cup);
  let aa = clamp(pixel * 0.33, 0.004, 0.075);

  let bowl = 1.0 - smoothstep(0.218-aa, 0.218+aa, d);
  let shoulder = abs(hit.y + 0.040 + 0.040*hit.x) - (0.045 + 0.046 * smoothstep(-0.46, -0.18, hit.x));
  let anvil = (1.0 - smoothstep(-aa, aa, shoulder)) * (1.0 - smoothstep(-0.17-aa, -0.17+aa, hit.x));
  let postEdge = max(0.155 - hit.x + 0.46*abs(hit.y-0.039), abs(hit.y - 0.039) - (0.035 + 0.031 * smoothstep(0.28, 0.60, hit.x)));
  let post = 1.0 - smoothstep(-aa, aa, postEdge);
  let cupNormal = normalize(vec3<f32>(-refracted + vec2<f32>(-0.091,-0.058), 0.135 + 0.17*d));
  let foil = sampleStudioEnv(reflect(ray, cupNormal), 0.17);
  let lip = 1.0 - smoothstep(0.004, 0.017+aa, abs(d-0.207));
  let edgeFlash = smoothstep(-0.1,0.93,dot(cup/max(d,0.001),vec2<f32>(-0.56,0.83)));
  let legEnd = 1.0 - smoothstep(0.28, 0.57, abs(hit.x));
  let edge = 1.0 - smoothstep(0.003, 0.017+aa, min(abs(shoulder), abs(postEdge)));
  let face = (0.115 + 0.17*smoothstep(-0.07,0.08,hit.y) + 0.32*edge) * legEnd;
  let backing = vec3<f32>(0.032,0.040,0.048) + vec3<f32>(0.050,0.059,0.065) * smoothstep(-0.55,0.68,0.68*refracted.x-0.80*refracted.y);
  var frame = mix(backing, vec3<f32>(0.76, 0.81, 0.84)*face, max(anvil,post)*legEnd);
  frame = mix(frame, 0.023 + (0.36 + 0.29*edgeFlash)*foil + (0.043 + 0.32*edgeFlash)*lip, bowl);

  let t = clamp((hit.x + 0.105) / 0.325, 0.0, 1.0);
  let wire = vec2<f32>(-0.105 + 0.325*t, 0.025 + 0.012*t + 0.25*t*(1.0-t));
  let bond = 1.0 - smoothstep(0.003, 0.009+aa, length(hit-wire));
  frame = mix(frame, vec3<f32>(0.74, 0.51, 0.23), bond * (0.012 / (0.012+aa)));
  let chip = 1.0 - smoothstep(0.025-aa*0.35, 0.036+aa, max(abs(cup.x), abs(cup.y)));
  frame = mix(frame, vec3<f32>(0.043, 0.048, 0.056), chip);

  let spectrum = pow(toLinear(tint), vec3<f32>(1.24));
  let transmission = exp(-path * (vec3<f32>(0.12) + 0.36 * (1.0-spectrum)));
  let offset = (radial-0.945)/0.055;
  let internalRay = normalize(vec3<f32>(lens - vec2<f32>(-0.091,-0.058),depth));
  let cosIncidence = abs(dot(n,internalRay));
  let criticalCos = sqrt(1.0 - 1.0/(1.52*1.52));
  let trapped = 1.0-smoothstep(criticalCos-0.04,criticalCos+0.04,cosIncidence);
  let skirt = (0.32+0.92*trapped)*exp(-offset*offset) * (0.64 + 0.30*lens.x - 0.20*lens.y);
  let pool = exp(-12.0*d*d);
  let die = chip * 5.8 + 2.6 * exp(-215.0*d*d);
  var emission = spectrum * (0.052 + 0.70*pool + 0.17*bowl + 0.80*skirt + die);
  emission += mix(spectrum, vec3<f32>(1.0), 0.87) * (0.77*die);
  let inside = transmission * (frame + power*emission) + 0.008*spectrum;

  let reflection = reflect(-v, n);
  let f = 0.0426 + 0.9574 * pow(1.0-clamp(dot(n,v), 0.0, 1.0), 5.0);
  let card = reflection.xy - vec2<f32>(0.57, 0.70);
  let strip = 1.0 - smoothstep(0.0, 0.04+aa, max(abs(0.88*card.y - card.x)-0.18, abs(card.y + 0.14*card.x)-0.061));
  let glint = 1.0 - smoothstep(0.03, 0.08+aa, length(reflection.xy-vec2<f32>(-0.72,0.33)));
  let surface = sampleStudioEnv(reflection, 0.04) + (18.0*strip + 5.5*glint)*smoothstep(0.0,0.30,reflection.z);
  return mix(inside, surface, f);
}

`
}
${mobile ? "" : crtHelpers}
fn magazineUv(world: vec3<f32>) -> vec2<f32> {
  return vec2<f32>(0.5 + (world.x - ${MagazineLightField.centerX}) / ${MagazineLightField.width},
    (${MagazineLightField.top} - world.y) / ${MagazineLightField.height});
}

const KeyRadiance = vec3<f32>(3.3, 2.5, 1.66);
const FrontRadiance = vec3<f32>(2.52, 2.6, 2.73);
const SteelRadiance = vec3<f32>(2.4, 2.6, 2.9);
const RakeRadiance = vec3<f32>(3.95, 2.6, 1.4);
const CoolEnv = vec3<f32>(0.95, 1.0, 1.09);
const SteelEnv = vec3<f32>(0.88, 1.0, 1.2);

${foilWgsl}
fn rakeWeight(p: vec3<f32>, n: vec3<f32>, side: f32) -> f32 {
  let across = smoothstep(-6.0, 7.0, p.x);
  return clamp(smoothstep(0.6, 0.97, n.y) * across + side * smoothstep(0.5, 0.92, n.x), 0.0, 1.0);
}

fn studioFalloff(p: vec3<f32>) -> f32 {
  return smoothstep(-13.0, 15.0, p.x * 0.85 + p.y * 0.75 + p.z * 0.3);
}

${
  paper
    ? `fn paperTooth(p: vec2<f32>, footprint: f32) -> f32 {
  let fibre = vec2<f32>(p.x * 0.94 + p.y * 0.34, p.y * 0.94 - p.x * 0.34);
  let w0 = 1.0 - smoothstep(0.35, 0.8, footprint * 34.0);
  let w1 = 1.0 - smoothstep(0.35, 0.8, footprint * 88.0);
  let w2 = 1.0 - smoothstep(0.35, 0.8, footprint * 196.0);
  return w0 * 0.5 * (timberNoise(fibre * 34.0) - 0.5)
    + w1 * 0.32 * (timberNoise(fibre * vec2<f32>(88.0, 31.0) + vec2<f32>(7.3, 1.9)) - 0.5)
    + w2 * 0.18 * (timberNoise(fibre * vec2<f32>(196.0, 58.0) + vec2<f32>(3.1, 5.7)) - 0.5);
}

`
    : ""
}${
    mobile
      ? ""
      : `fn braidSample(uv: vec2<f32>) -> vec2<f32> {
  let uCoord = uv.x * 5.2;
  let vCoord = uv.y * 9.0;
  let s = uCoord + vCoord;
  let t = uCoord - vCoord;
  let checker = cos(s * PI) * cos(t * PI);
  let overA = 0.5 + 0.5 * checker;
  let overB = 1.0 - overA;
  let crossA = pow(max(0.0001, 0.5 + 0.5 * cos(t * 2.0 * PI)), 0.52);
  let crossB = pow(max(0.0001, 0.5 + 0.5 * cos(s * 2.0 * PI)), 0.52);
  let filA = 0.9 + 0.1 * cos(t * 10.0 * PI);
  let filB = 0.9 + 0.1 * cos(s * 10.0 * PI);
  let hA = crossA * (0.24 + 0.76 * overA) * filA;
  let hB = crossB * (0.24 + 0.76 * overB) * filB;
  let k = 0.06;
  let diff = clamp(0.5 + 0.5 * (hB - hA) / k, 0.0, 1.0);
  let h = mix(hA, hB, diff) + k * diff * (1.0 - diff);
  let isA = smoothstep(-0.08, 0.08, hA - hB);
  return vec2<f32>(h, isA);
}

`
  }fn cableVisibility(p: vec3<f32>) -> f32 {
  let slope = -u.keyLightDir.xy / u.keyLightDir.z;
  let projected = p.xy + slope * p.z;
  var occlusion = 0.0;
  for (var rope = 0; rope < 2; rope++) {
    var a = u.cablePoints[rope * ${CableShadowPoints}];
    if (a.w == 0.0) { continue; }
    let bounds = u.cableBounds[rope];
    let pad = 0.145 * max(-p.z, 0.0);
    if (any(projected < bounds.xy - pad) || any(projected > bounds.zw + pad)) { continue; }
    var a0 = a.xy + slope * a.z;
    for (var i = 1; i < ${CableShadowPoints}; i++) {
      let b = u.cablePoints[rope * ${CableShadowPoints} + i];
      let b0 = b.xy + slope * b.z;
      let segment = b0 - a0;
      let t = clamp(dot(projected - a0, segment) / max(dot(segment, segment), 0.00001), 0.0, 1.0);
      let height = mix(a.z, b.z, t) - p.z;
      let penumbra = 0.017 + max(height, 0.0) * 0.145;
      let dist = length(projected - a0 - t * segment);
      let cover = 1.0 - smoothstep(a.w - 0.65 * penumbra, a.w + penumbra, dist);
      occlusion = max(occlusion, cover * smoothstep(-a.w, a.w, height) / (1.0 + 0.36 * max(height, 0.0)));
      a0 = b0;
      a = b;
    }
  }
  return 1.0 - 0.77 * occlusion;
}

@fragment
fn fsMain(in: VsOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4<f32> {
  let mid = i32(in.matId + 0.5);
  let dp1 = dpdx(in.worldPos);
  let dp2 = dpdy(in.worldPos);
  let duv1 = dpdx(in.uv);
  let duv2 = dpdy(in.uv);
  let sheetDx = dpdx(in.color.xy);
  let sheetDy = dpdy(in.color.xy);
  let bendX = dpdx(in.normal);
  let bendY = dpdy(in.normal);
  let mipScale = select(1.0, 0.8, u.material.z > 0.5);
  let sampleDx = duv1 * mipScale;
  let sampleDy = duv2 * mipScale;

${
  paper
    ? `  if (mid == ${MatId.manualCover}) {
    let ink = textureSampleGrad(manualAtlas, linearSampler, in.uv, sampleDx * 0.76, sampleDy * 0.76).rgb;
    let tooth = timberNoise(in.uv * vec2<f32>(611.0, 386.0)) - 0.5;
    let diffuse = max(0.0, dot(normalize(in.normal), normalize(u.keyLightDir.xyz)));
    let overlap = max(in.color.x - 1.0, in.color.y - 1.0);
    let coverShade = (1.0 - smoothstep(-0.016, 0.056 + 0.065 * in.color.z, overlap)) * (1.0 - in.color.z * 0.84) * step(0.5, in.uv.x);
    let wash = (0.835 + 0.15 * diffuse + 0.053 * in.uv.y) * (1.0 - 0.54 * coverShade);
    return vec4<f32>(ink * wash + vec3<f32>(0.031 * tooth), 1.0);
  }
  if (mid == ${MatId.pageEdges}) {
    let strata = cos(31.416 * in.uv.y) * (1.0 - smoothstep(0.09, 0.22, abs(duv2.y)));
    let edge = smoothstep(0.0, 0.14, min(in.uv.y, 1.0 - in.uv.y));
    return vec4<f32>(in.color * (0.43 + edge * (0.48 + 0.088 * strata)), 1.0);
  }
  if (mid == 22) {
    let boundary = min(in.uv, vec2<f32>(1.0) - in.uv);
    let falloff = smoothstep(0.0, 0.05, min(boundary.x, boundary.y));
    return vec4<f32>(0.0, 0.0, 0.0, in.color.r * falloff);
  }
`
    : ""
}  if (mid == 23) {
    let r2 = dot(in.uv, in.uv);
    let brush = in.uv * vec2<f32>(0.64, 1.24);
    let glare = 0.31 * exp(-0.63 * r2) + 0.105 * exp(-0.14 * dot(brush, brush));
    let edge = 1.0 - smoothstep(4.0, 5.5, length(in.uv));
    return vec4<f32>(in.color, glare * edge);
  }

  if (mid == 24) {
    let xz = in.worldPos.xz;
    let benchUv = (xz + vec2<f32>(19.0, 19.0)) / vec2<f32>(40.0, 30.0);
    let poolOffset = (xz - vec2<f32>(9.6, 2.4)) * vec2<f32>(0.088, 0.15);
    let behind = 1.0 - smoothstep(-22.0, -2.0, u.cameraPos.z);
    let pool = exp(-dot(poolOffset, poolOffset)) * (1.0 - behind);
    let light = mix(0.46 + 0.54 * pool, textureSampleLevel(benchLight, linearSampler, benchUv, 0.0).r, u.material.y);
    let tooth = 0.62 * timberNoise(xz * vec2<f32>(17.0, 19.0)) + 0.38 * timberNoise(xz * vec2<f32>(41.0, 37.0));
    let near = 1.0 - smoothstep(9.0, 70.0, length((xz - vec2<f32>(2.5, -3.0)) * vec2<f32>(0.8, 1.0)));
    let sweep = smoothstep(-24.0, 20.0, xz.x + 0.55 * xz.y);
    let lit = vec3<f32>(0.018, 0.0205, 0.025) * (0.28 + 0.72 * sweep) + vec3<f32>(0.052, 0.026, 0.0025) * pool;
    let desk = vec3<f32>(0.0158, 0.0168, 0.0188) * (1.0 + 0.14 * near * (tooth - 0.5)) + near * mix(light,0.39,behind) * lit * (0.9 + 0.2 * tooth);
    let base = max(abs(xz - vec2<f32>(0.0,-2.65)) - vec2<f32>(8.22,3.94), vec2<f32>(0.0));
    let gap = length(base);
    let contact = 1.0 - behind * (0.68 * exp(-gap*5.4) + 0.275 * exp(-gap*0.89));
    let bench = desk + behind * near * vec3<f32>(0.025,0.019,0.012) * (0.6 + 0.65 * tooth) * (0.34 + 0.66 * sweep);
    return vec4<f32>(toSrgb(bench * contact), 1.0);
  }
  if (mid == 14) {
    let height = abs(in.color.z);
    let normal = normalize(in.normal);
    let tangent = vec3<f32>(0.0, normal.z, -normal.y);
    let shift = -vec2<f32>(u.keyLightDir.x, dot(tangent, u.keyLightDir.xyz)) * height / dot(normal,u.keyLightDir.xyz);
    let halfSize = in.color.xy;
    let radius = mix(min(0.04, min(halfSize.x, halfSize.y)), min(halfSize.x, halfSize.y), step(0.0, in.color.z));
    let nearest = clamp(in.uv, -halfSize + vec2<f32>(radius), halfSize - vec2<f32>(radius));
    let t = clamp(dot(in.uv-nearest, shift)/max(dot(shift,shift),0.00001), 0.0, 1.0);
    let q = abs(in.uv-t*shift) - halfSize + vec2<f32>(radius);
    let d = length(max(q,vec2<f32>(0.0))) + min(max(q.x,q.y),0.0) - radius;
    let blur = 0.022 + 0.25 * height;
    let shade = 1.0 - smoothstep(-blur, blur, d);
    return vec4<f32>(0.008, 0.011, 0.015, 0.60 * shade);
  }

  var n = normalize(in.normal);
  if (!frontFacing) {
    n = -n;
  }

  let v = normalize(u.cameraPos.xyz - in.worldPos);
  let keyL = normalize(u.keyLightDir.xyz);
  let fillL = normalize(u.fillLightDir.xyz);

${
  mobile
    ? ""
    : `  if (mid == 13) {
    let glassUv = in.uv;
${crtBody(false)}  }

`
}
  if (mid == ${MatId.badgeRecess} && (max(in.color.x, in.color.y) <= 0.0 || foilDistance(in.uv) > -0.012)) { discard; }
  if (mid >= ${MatId.foilEffectHolo} && mid <= ${MatId.foilAlchemySecurity}) {
    if (foilDistance(in.color.xy) > 0.0) { discard; }
    if (!frontFacing) {
      return vec4<f32>(toSrgb(vec3<f32>(0.32, 0.345, 0.37) * (0.2 + 1.3 * max(dot(n, keyL), 0.0))), 1.0);
    }
    let ink = textureSampleGrad(panelAtlasTex, linearSampler, in.uv, sampleDx, sampleDy).rgb;
    let pixel = max(length(sheetDx * vec2<f32>(1.8, 1.0)), length(sheetDy * vec2<f32>(1.8, 1.0)));
    let variance = 0.12 * (dot(bendX, bendX) + dot(bendY, bendY));
    let tangent = normalize(dp1 * sheetDy.y - dp2 * sheetDx.y) * sign(sheetDx.x * sheetDy.y - sheetDy.x * sheetDx.y);
    let foil = foilSurface(mid, ink, in.color, n, tangent, v, keyL, fillL, pixel, variance, u.cameraPos.w);
    return vec4<f32>(toSrgb(foilRim(foil, n, v) * cableVisibility(in.worldPos)), 1.0);
  }

  if (mid == 25 || mid == 18) {
    let axes = select(vec3<f32>(1.0), vec3<f32>(-1.0,1.0,-1.0), in.worldPos.z < -5.0);
    let optical = ledOptics(in.uv, n*axes, v*axes, in.color, select(0.0, 1.0, mid == 25), max(length(duv1), length(duv2)));
    return vec4<f32>(toSrgb(optical), 1.0);
  }

  if (mid == 26) {
    let reflected = reflect(-v, n);
    let sweep = dot(reflected, normalize(vec3<f32>(-0.51,0.75,0.39)));
    let strip = smoothstep(0.58,0.67,sweep) * (1.0-smoothstep(0.88,0.98,sweep));
    let bounce = smoothstep(-0.85,0.10,reflected.y);
    let cycles = length(in.uv)*170.0;
    let band = cos(cycles*2.0*PI)*(1.0-smoothstep(0.12,0.54,170.0*max(length(duv1),length(duv2))));
    let metal = (0.011 + 0.10*bounce + 0.73*strip + 0.67*sampleStudioEnv(reflected,0.14)) * (1.0+0.036*band);
    return vec4<f32>(toSrgb(metal*toLinear(in.color)),1.0);
  }

  var albedo = toLinear(in.color);
  var metallic = 0.5;
  var roughness = 0.35;
  var reflectedLight = vec3<f32>(0.0);
  var emissive = vec3<f32>(0.0);
  var specScale = 1.0;
  var tempered = 0.0;
  var rake = 1.0;

  var luminousInk = 0.0;
  let cubbyBack = mid == 0 && in.worldPos.x > ${MagazineLightField.woodX0} && in.color.r < 0.042 && in.color.r > in.color.b + 0.004;

  if ((mid == 0 && !cubbyBack) || mid == ${MatId.badgeRecess}) {
    let grain = 0.95 + 0.05 * sin(in.worldPos.y * 180.0 + in.worldPos.x * 12.0);
    albedo = toLinear(in.color) * grain;
    if (mid == ${MatId.badgeRecess}) {
      let residue = timberNoise(in.uv * vec2<f32>(21.0, 39.0));
      albedo = toLinear(vec3<f32>(0.132, 0.14, 0.145)) * (grain + 0.16 * residue);
    }
    let reflected = reflect(-v, n);
    let strip = reflected.y - 0.46 + reflected.x * 0.17;
    if (in.worldPos.x < ${MagazineLightField.woodX0}) { tempered = 1.0; rake = rakeWeight(in.worldPos, n, 1.0); }
    reflectedLight = mix(vec3<f32>(0.034, 0.042, 0.054), vec3<f32>(0.05, 0.041, 0.029), rake) * exp(-strip * strip * 21.0) * (0.34 + 0.66 * albedo.r) * (0.45 + 0.95 * studioFalloff(in.worldPos))
      + vec3<f32>(0.034, 0.04, 0.048) * smoothstep(0.6, 0.95, n.y) * (1.0 - rake) + vec3<f32>(0.11, 0.075, 0.042) * smoothstep(0.6, 0.95, n.y) * smoothstep(0.25, 0.95, studioFalloff(in.worldPos));
    metallic = 0.58;
    roughness = 0.36;
    if (mid == ${MatId.badgeRecess}) {
      roughness = 0.44;
      specScale = 0.9;
    }
  } else if (mid == ${MatId.pcbBoard}) {
    let ink = textureSampleGrad(pcbTex, linearSampler, in.uv, sampleDx * 0.78, sampleDy * 0.78).rgb;
    let silk = smoothstep(0.32, 0.67, min(ink.b, ink.r));
    let copper = smoothstep(0.08, 0.21, ink.r - ink.b);
    let hot = smoothstep(0.76, 0.98, ink.r) * copper;
    let mint = smoothstep(0.16, 0.42, ink.g - ink.r) * smoothstep(0.44, 0.91, ink.g);
    let weave = sin(in.uv.x * 2416.0) * sin(in.uv.y * 1732.0)
      * (1.0 - smoothstep(0.0008, 0.0017, max(length(duv1), length(duv2))));
    let current = pow(0.5 + 0.5 * cos(dot(in.uv, vec2<f32>(41.0, 23.0)) - u.cameraPos.w * 5.4), 6.0);
    let acrossX = textureSampleGrad(pcbTex, linearSampler, in.uv + vec2<f32>(0.00065, 0.0), sampleDx, sampleDy).rgb;
    let acrossY = textureSampleGrad(pcbTex, linearSampler, in.uv + vec2<f32>(0.0, 0.001), sampleDx, sampleDy).rgb;
    let ridge = ink.r - ink.b;
    let relief = copper * (1.0 - hot);
    n = normalize(n + 0.29 * relief * vec3<f32>(acrossX.r - acrossX.b - ridge, acrossY.r - acrossY.b - ridge, 0.0));
    metallic = mix(mix(0.04, 0.02, silk), 0.76, copper);
    roughness = mix(mix(0.58, 0.55, silk), 0.31, copper) + 0.055 * weave * (1.0 - silk);
    albedo = toLinear(ink) * (1.0 + 0.095 * weave * (1.0 - silk));
    specScale = mix(0.34, 1.0 + 0.13 * weave, copper);
    reflectedLight = albedo * (0.18 * copper + 0.21 * silk);
    emissive = albedo * (hot + mint) * (1.66 + 2.45 * current);
  } else if (mid == 1) {
    let atlasSample = textureSampleGrad(panelAtlasTex, linearSampler, in.uv, sampleDx, sampleDy);
    let grain = 0.96 + 0.04 * sin(in.worldPos.x * 110.0);
    let texCol = toLinear(atlasSample.rgb);
    let lum = dot(atlasSample.rgb, vec3<f32>(0.299, 0.587, 0.114));
    let isInk = smoothstep(0.18, 0.42, lum);
    albedo = texCol * mix(grain, 1.0, isInk);
    metallic = mix(0.54, 0.04, isInk);
    roughness = mix(0.36, 0.42, isInk);
    emissive = texCol * isInk * 0.38;
  } else if (mid == 2) {
    let atlasSample = textureSampleGrad(panelAtlasTex, linearSampler, in.uv, sampleDx, sampleDy);
    let footprintY = max(abs(dp1.y), abs(dp2.y));
${mobile ? `    let strokes = (timberNoise(in.worldPos.xy * vec2<f32>(2.5, 112.0)) - 0.5) * 1.65 * (1.0 - smoothstep(0.7, 1.8, footprintY * 112.0));` : `    let strokes = sin(in.worldPos.y * 192.0 + sin(in.worldPos.x * 3.1)) * (1.0-smoothstep(1.0, 3.0, footprintY*192.0));`}
    let grain = 1.0 + 0.064 * strokes + 0.019 * sin(in.worldPos.y*58.0 + in.worldPos.x*0.82);
    let texCol = toLinear(atlasSample.rgb);
    let lum = dot(atlasSample.rgb, vec3<f32>(0.299, 0.587, 0.114));
    let isMetal = smoothstep(0.45, 0.62, lum);
    albedo = texCol * mix(1.0, grain, isMetal);
    tempered = 1.0;
    rake = 0.24 * smoothstep(-5.0, -1.5, in.worldPos.x);
    metallic = mix(0.06, 0.72, isMetal);
    roughness = mix(0.48, 0.28, isMetal);
    let halfVector = normalize(v + keyL);
    let acrossGrain = normalize(cross(vec3<f32>(1.0,0.0,0.0), n));
    let tilt = dot(halfVector, acrossGrain) + 0.024 * strokes;
    let anisotropy = exp(-13.0 * tilt * tilt - 1.8 * halfVector.x * halfVector.x);
    reflectedLight = texCol * vec3<f32>(0.99, 1.0, 1.01) * isMetal * (0.22 * anisotropy);
    luminousInk = smoothstep(0.06,0.28,max(atlasSample.r,max(atlasSample.g,atlasSample.b))-min(atlasSample.r,min(atlasSample.g,atlasSample.b)));
    let isCyanText = smoothstep(0.18, 0.42, atlasSample.b - atlasSample.r) * smoothstep(0.45, 0.75, atlasSample.g);
    emissive = texCol * isCyanText * 0.55;
  } else if (mid == 3) {
    let grain = 0.95 + 0.05 * sin(in.worldPos.x * 140.0);
    albedo = toLinear(in.color) * grain;
    tempered = 1.0;
    rake = 0.24 * smoothstep(-5.0, -1.5, in.worldPos.x);
    metallic = 0.78;
    roughness = 0.26;
  } else if (mid == 4) {
    albedo = toLinear(in.color);
    metallic = 0.94;
    roughness = 0.16;
  } else if (mid == 5) {
    albedo = toLinear(in.color);
    metallic = 0.74;
    roughness = 0.28;
  } else if (mid == 6) {
    albedo = toLinear(in.color);
    metallic = 0.86;
    roughness = 0.22;
  } else if (mid == 7) {
    let speck = 0.965 + 0.035 * sin(in.worldPos.x * 220.0) * sin(in.worldPos.y * 220.0);
    albedo = toLinear(in.color) * speck;
    metallic = 0.0;
    roughness = 0.34;
    specScale = 0.92;
    let rimLobe = max(dot(reflect(-v, n), normalize(vec3<f32>(0.3, 0.86, 0.43))), 0.0);
    let shoulder = smoothstep(0.2, 0.62, max(n.y, 0.9 * n.x));
    reflectedLight = vec3<f32>(0.098, 0.07, 0.042) * pow(rimLobe, 14.0) * shoulder;
  } else if (mid == 8) {
    let atlasSample = textureSampleGrad(panelAtlasTex, linearSampler, in.uv, sampleDx, sampleDy);
    let texCol = toLinear(atlasSample.rgb);
    albedo = texCol;
    metallic = 0.06;
    roughness = 0.34;
    let lum = dot(atlasSample.rgb, vec3<f32>(0.299, 0.587, 0.114));
    emissive = texCol * smoothstep(0.28, 0.78, lum) * 0.28;
  } else if (mid == 17 || cubbyBack) {
    let alongPost = in.color.g > 0.5;
    let grainDepth = in.worldPos.z - 0.97 * smoothstep(0.0, 3.05, -3.05-in.worldPos.y);
    let p = vec3<f32>(select(in.worldPos.yx, in.worldPos.xy, alongPost), grainDepth);
    let endCut = abs(select(n.x, n.y, alongPost));
    let fiber = p.x + p.z * 0.27 + 0.19 * timberNoise(p.xy * vec2<f32>(2.7, 0.43)) + ${mobile ? "0.0205" : "0.041 * timberNoise(p.xy * vec2<f32>(8.7, 1.32))"};
    let heart = length(vec2<f32>(1.30 * sin(fiber * 1.86), 0.37 * sin(p.y * 0.53 + fiber))) + endCut * p.z;
    let ring = heart * mix(43.0, 77.0, step(1.5, u.material.x)) + sin(fiber * 12.2);
    let lateWood = smoothstep(0.17, 0.95, sin(ring) + 0.18 * sin(ring * 2.0));
    let pores = smoothstep(0.60, 0.95, sin(fiber * 382.0 + 1.6 * sin(p.y * 13.0)) * sin(p.y * 82.0 + fiber * 40.0));
    let rays = smoothstep(0.72, 0.97, sin(p.y * 57.0 + sin(fiber * 14.0)) * sin(fiber * 47.0));
    let walnut = vec3<f32>(0.432, 0.268, 0.174);
    let teak = vec3<f32>(0.69, 0.45, 0.22);
    let oak = vec3<f32>(0.46, 0.394, 0.286);
    let timber = mix(mix(walnut, teak, step(0.5, u.material.x)), oak, step(1.5, u.material.x));
    let variation = 0.87 + 0.20 * timberNoise(vec2<f32>(fiber * 29.0, p.y * 1.6)) + 0.08 * sin(ring * 0.31) - 0.24 * lateWood - 0.12 * pores + rays * (0.045 + 0.09 * step(1.5, u.material.x));
    albedo = toLinear(timber * variation * (0.86 + 0.14 * abs(n.z) - 0.17 * endCut));
    let figure = vec2<f32>(0.049 * cos(ring) - pores * 0.025, rays * 0.015);
    n = normalize(n + vec3<f32>(select(figure.yx, figure, alongPost), 0.0));
    var woodShade = 1.0;
    if (in.worldPos.x > ${MagazineLightField.woodX0}) {
      let slotLight=textureSampleLevel(benchLight,linearSampler,magazineUv(in.worldPos),0.0).g;
      woodShade = select(mix(0.82,0.34+0.6*slotLight,u.material.y), mix(0.11,0.046+0.12*slotLight,u.material.y), cubbyBack);
      albedo *= woodShade;
      if (cubbyBack) { albedo *= vec3<f32>(1.0, 1.45, 1.6); }
    }
    metallic = 0.0;
    roughness = select(0.6 + pores * 0.12, 0.78 + pores * 0.10, cubbyBack);
    specScale = select(0.5, 0.12, cubbyBack);
    let rimFacing = max(n.y, 0.94 * n.x);
    let bevelBand = smoothstep(0.22, 0.5, rimFacing) * (1.0 - smoothstep(0.82, 0.96, rimFacing));
    let goldenLobe = pow(max(dot(reflect(-v, n), normalize(vec3<f32>(0.42, 0.76, 0.5))), 0.0), 9.0);
    reflectedLight = vec3<f32>(0.092, 0.058, 0.03) * pow(max(dot(n, normalize(keyL + v)), 0.0), 140.0)
      + vec3<f32>(0.15, 0.088, 0.034) * goldenLobe * bevelBand * (1.0 - 0.5 * pores) * min(woodShade, 1.0);
    if (cubbyBack) { reflectedLight = vec3<f32>(0.0); }
${
  paper
    ? `  } else if (mid == 19 || mid == 20 || mid == 21) {
    var stock = in.color;
    if (mid == 19) { stock = textureSampleGrad(paperTop, linearSampler, in.uv, sampleDx, sampleDy).rgb; }
    if (mid == 20) { stock = textureSampleGrad(paperNext, linearSampler, in.uv, sampleDx, sampleDy).rgb; }
    let paperBack = mid == 19 && !frontFacing;
    if (paperBack) {
      let back = textureSampleLevel(paperTop, linearSampler, vec2<f32>(0.06, 0.16), 2.0).rgb;
      let luma = vec3<f32>(0.299, 0.587, 0.114);
      let bleed = 1.0 - min(dot(stock, luma) / max(dot(back, luma), 0.001), 1.0);
      stock = back * (1.0 - 0.11 * bleed);
    }
    let paperLight=mix(0.83,0.54+0.52*textureSampleLevel(benchLight,linearSampler,magazineUv(in.worldPos),0.0).b,u.material.y);
    let sheet = ${(PostitRect.x1 - PostitRect.x0).toFixed(4)};
    let sheetUv = in.uv * sheet;
    let footprint = max(max(length(duv1), length(duv2)) * sheet, 0.0005);
    let tooth = paperTooth(sheetUv, footprint);
    let flocs = timberNoise(sheetUv * 9.0 + vec2<f32>(4.1, 2.3)) - 0.5;
    let toothStep = 0.0035;
    let dToothU = (paperTooth(sheetUv + vec2<f32>(toothStep, 0.0), footprint) - tooth) / toothStep;
    let dToothV = (paperTooth(sheetUv + vec2<f32>(0.0, toothStep), footprint) - tooth) / toothStep;
    let alongU = cross(dp2, n) * duv1.x + cross(n, dp1) * duv2.x;
    let alongV = cross(dp2, n) * duv1.y + cross(n, dp1) * duv2.y;
    let paperT = alongU * inverseSqrt(max(dot(alongU, alongU), 1e-12));
    let paperB = alongV * inverseSqrt(max(dot(alongV, alongV), 1e-12));
    n = normalize(n - (paperT * dToothU + paperB * dToothV) * 0.0032);
    let edgeU = min(in.uv.x, 1.0 - in.uv.x) * sheet;
    let edgeV = min(in.uv.y, 1.0 - in.uv.y) * sheet;
    let edge = min(edgeU, edgeV);
    let outward = select(paperB * sign(in.uv.y - 0.5), paperT * sign(in.uv.x - 0.5), edgeU < edgeV);
    let cutWidth = max(footprint * 1.2, 0.0034);
    let cutCatch = (1.0 - smoothstep(0.0, cutWidth, edge)) * (0.0034 / cutWidth) * (0.25 + 0.75 * max(dot(outward, keyL), 0.0));
    let edgeShade = mix(0.86, 1.0, smoothstep(0.0, 0.026, edge));
    albedo = toLinear(stock) * paperLight * edgeShade * (0.975 + 0.085 * tooth + 0.03 * flocs + 0.03 * smoothstep(0.0, 0.18, in.uv.y));
    metallic = 0.0;
    roughness = 0.97;
    specScale = 0.05;
    let paperNL = max(dot(n, keyL), 0.0);
    let paperNV = max(dot(n, v), 0.0);
    let lightSide = keyL - n * paperNL;
    let viewSide = v - n * paperNV;
    let azimuth = max(dot(lightSide, viewSide) * inverseSqrt(max(dot(lightSide, lightSide) * dot(viewSide, viewSide), 1e-8)), 0.0);
    let grazing = sqrt(1.0 - min(paperNL, paperNV) * min(paperNL, paperNV)) * sqrt(1.0 - max(paperNL, paperNV) * max(paperNL, paperNV)) / max(max(paperNL, paperNV), 0.05);
    let orenNayar = 0.893 + 0.225 * azimuth * grazing;
    let velvet = 0.3 * pow(1.0 - paperNV, 4.0);
    let backTint = vec3<f32>(1.0, 0.94, 0.86);
    let transmitted = max(dot(-n, keyL), 0.0);
    reflectedLight = albedo * KeyRadiance * (paperNL * (orenNayar - 1.0 + velvet) / PI)
      + vec3<f32>(1.0, 0.93, 0.82) * paperLight * 0.11 * cutCatch;
    if (mid == 19) { emissive = albedo * backTint * (0.2 * transmitted * pow(1.0 - paperNV, 2.0)); }
    if (paperBack) { emissive += albedo * backTint * (0.38 * transmitted); }
`
    : ""
}  } else if (mid == 16) {
    let radius = length(in.uv);
${
  mobile
    ? `    let axis = dp1.xy * dot(in.uv, duv1) + dp2.xy * dot(in.uv, duv2);
    let radial = axis / max(length(axis), 0.0000001);`
    : `    let radial = in.uv / max(radius, 0.001);`
}
    let halfLight = normalize(keyL + v);
    let brushed = dot(radial, normalize(halfLight.xy + vec2<f32>(0.0001)));
    let lobe = pow(abs(brushed), 5.0) * smoothstep(0.0, 0.14, radius);
    let cycles = radius * 42.0;
    let footprint = 42.0 * (length(duv1) + length(duv2));
    let turning = cos(cycles * 2.0 * PI) * (1.0 - smoothstep(0.12, 0.68, footprint));
    albedo = toLinear(in.color) * (0.90 + turning * 0.055);
    metallic = 0.83;
    roughness = 0.30;
    reflectedLight = albedo * (0.12 + 0.68 * lobe + 0.02 * turning) * max(dot(n, keyL), 0.0);
  } else if (mid == 15) {
    let ink = toLinear(textureSampleGrad(stickerTex, linearSampler, in.uv, sampleDx, sampleDy).rgb);
    let cell = fract(in.uv * vec2<f32>(${StickerColumns}.0, ${StickerRows}.0));
    let lip = smoothstep(0.017, 0.045, min(cell.x, cell.y));
    let satin = pow(max(dot(reflect(-v, n), normalize(vec3<f32>(0.44, 0.57, 0.82))), 0.0), 9.0);
    albedo = ink * (0.72 + 0.20 * lip);
    roughness = 0.76;
    metallic = 0.0;
    specScale = 0.19;
    reflectedLight = vec3<f32>(0.012, 0.013, 0.014) * satin;
${
  paper
    ? `  } else if (mid == 27) {
    let tex = textureSampleGrad(stickerTex, linearSampler, in.uv, sampleDx, sampleDy).rgb;
    let footprintY = max(abs(dp1.y), abs(dp2.y));
    let strokes = sin(in.worldPos.y * 220.0 + sin(in.worldPos.x * 4.5)) * (1.0 - smoothstep(1.0, 3.0, footprintY * 220.0));
    let grain = 1.0 + 0.068 * strokes + 0.022 * sin(in.worldPos.y * 64.0 + in.worldPos.x * 1.1);
    let texCol = toLinear(tex);
    let lum = dot(tex, vec3<f32>(0.299, 0.587, 0.114));
    let isMetal = smoothstep(0.24, 0.44, lum);
    let slotLight = textureSampleLevel(benchLight, linearSampler, magazineUv(in.worldPos), 0.0).g;
    let plaqueLight = mix(0.42, 0.26 + 0.24 * slotLight, u.material.y);
    albedo = texCol * mix(1.0, grain, isMetal) * plaqueLight;
    tempered = 1.0;
    rake = 0.08;
    metallic = mix(0.08, 0.78, isMetal);
    roughness = mix(0.62, 0.27, isMetal);
    let halfVector = normalize(v + keyL);
    let acrossGrain = normalize(cross(vec3<f32>(1.0, 0.0, 0.0), n));
    let tilt = dot(halfVector, acrossGrain) + 0.022 * strokes;
    let anisotropy = exp(-12.0 * tilt * tilt - 1.6 * halfVector.x * halfVector.x);
    reflectedLight = texCol * vec3<f32>(0.96, 1.0, 1.05) * isMetal * (0.14 * anisotropy) * plaqueLight;
`
    : ""
}  } else if (mid == 9) {
    albedo = toLinear(in.color);
    metallic = 0.9;
    roughness = 0.21;
    reflectedLight = albedo * (0.34 * max(dot(n, fillL), 0.0) + 1.05 * pow(max(dot(reflect(-v, n), keyL), 0.0), 6.0));
  } else if (mid == 10) {
${
  mobile
    ? `    let threads = in.uv * vec2<f32>(5.2, 9.0);
    let phase = vec2<f32>(threads.x + threads.y, threads.x - threads.y) * PI;
    let wave = cos(phase);
    let over = 0.5 + 0.5 * wave.x * wave.y;
    let relief = mix(abs(wave.x), abs(wave.y), over);
    let weave = 0.72 + 0.24 * relief + 0.045 * over;
    let crest = max(0.0, dot(n,normalize(vec3<f32>(0.45,0.84,0.30))));
`
    : `    let center = braidSample(in.uv);
    let h = center.x;
    let isA = center.y;
    let eps = 0.008;
    let dhdu = clamp((braidSample(in.uv + vec2<f32>(eps, 0.0)).x - h) / eps, -4.5, 4.5);
    let dhdv = clamp((braidSample(in.uv + vec2<f32>(0.0, eps)).x - h) / eps, -4.5, 4.5);
    let dp2perp = cross(dp2, n);
    let dp1perp = cross(n, dp1);
    let tRaw = dp2perp * duv1.x + dp1perp * duv2.x;
    let bRaw = dp2perp * duv1.y + dp1perp * duv2.y;
    let invMax = inverseSqrt(max(dot(tRaw, tRaw), dot(bRaw, bRaw)) + 1e-7);
    let tVec = tRaw * invMax;
    let bVec = bRaw * invMax;
    let crest=max(0.0,dot(n,normalize(vec3<f32>(0.45,0.84,0.30))));
    n=normalize(n-(tVec*dhdu+bVec*dhdv)*0.052);
    let weave=mix(0.76,1.02,h)*mix(0.92,1.0,isA);
`
}
    let diffuse=0.15+0.80*crest+0.10*max(0.0,dot(n,fillL));
    let sheen=0.032*crest*pow(1.0-max(0.0,dot(n,v)),2.6);
    return vec4<f32>(toSrgb(toLinear(in.color)*weave*diffuse+vec3<f32>(sheen)),1.0); 
  } else if (mid == 11) {
    let knurl = 0.9 + 0.1 * sin(in.uv.x * 6.283185 * 22.0);
    albedo = toLinear(in.color) * knurl;
    metallic = 0.66;
    roughness = 0.26;
  } else if (mid == 12) {
    let facing = clamp(dot(n, v), 0.0, 1.0);
    let die = pow(max(dot(n, normalize(vec3<f32>(-0.12, 0.09, 1.0))), 0.0), 24.0);
    let fresnel = pow(1.0 - facing, 3.0);
    albedo = toLinear(in.color) * 0.055;
    metallic = 0.0;
    roughness = 0.15;
    emissive = toLinear(in.color) * (0.38 + 0.58 * facing + 1.28 * die) + vec3<f32>(0.51, 0.42, 0.32) * die;
    reflectedLight = vec3<f32>(0.86, 0.89, 0.92) * (0.12 * fresnel + 0.95 * pow(max(dot(n, normalize(v + keyL)), 0.0), 120.0));
  }

  if (mid == 4 || mid == 5 || mid == 6 || mid == 8 || mid == 11 || mid == 16) {
    tempered = 1.0;
    rake = rakeWeight(in.worldPos, n, 0.0);
  }
  let apronSheen = select(0.0, smoothstep(0.14, 0.24, n.y) * (1.0 - smoothstep(0.5, 0.7, n.y)), mid == 2 || mid == 3);
  let overheadTrim = 1.0 - 0.38 * apronSheen;
  var color = vec3<f32>(0.0);
  let falloff = studioFalloff(in.worldPos);
  let keyRadiance: vec3<f32> = mix(KeyRadiance, mix(select(FrontRadiance, SteelRadiance, mid == 0), RakeRadiance, rake), tempered);
  color += evalLight(n, v, keyL, keyRadiance, albedo, metallic, roughness, specScale);
  color += evalLight(n, v, fillL, vec3<f32>(0.36, 0.45, 0.64), albedo, metallic, roughness, specScale);

  let toCrt = u.crtCenter.xyz - in.worldPos;
  let crtDist = length(toCrt);
  let crtAtten = 1.0 / (1.0 + 0.18 * crtDist * crtDist);
  let crtBounceColor = vec3<f32>(0.22, 0.68, 0.54) * u.keyLightDir.w * crtAtten;
  color += evalLight(n, v, normalize(toCrt), crtBounceColor, albedo, metallic, roughness, specScale);

  let refl = reflect(-v, n);
  let envColor: vec3<f32> = sampleStudioEnv(refl, roughness) * mix(vec3<f32>(1.0), mix(select(CoolEnv, SteelEnv, mid == 0), vec3<f32>(1.0), rake), tempered);
  let f0 = mix(vec3<f32>(0.04), albedo, metallic);
  let fres = fresnelSchlick(max(dot(n, v), 0.0), f0);
  let ambientDiffuse = albedo * (1.0 - metallic) * mix(vec3<f32>(0.118, 0.13, 0.162), vec3<f32>(0.212, 0.186, 0.15), mix(falloff, rake * falloff, tempered));
  let ambientSpec = envColor * fres * (1.0 - roughness * 0.58) * specScale;

  color += ambientDiffuse + ambientSpec + reflectedLight;
  let rear = 1.0 - smoothstep(-22.0, -2.0, u.cameraPos.z);
  if (rear > 0.0) {
    let p = in.worldPos;
    let edge = normalize(vec3<f32>(0.84, 0.65, 0.32));
    color += rear * evalLight(n, v, edge, vec3<f32>(1.45, 1.68, 1.86), albedo, metallic, roughness, specScale);
    let across = refl.x + 0.4 * refl.y + p.x * 0.053;
    let strip = exp(-pow(abs(across - 0.32) * 5.8, 2.0));
    let kicker = exp(-pow(abs(refl.y + 0.62 * refl.x - 0.62) * 8.0, 2.0));
    let lightBox = vec3<f32>(1.0, 0.84, 0.68) * strip + vec3<f32>(0.84, 0.92, 1.0) * kicker;
    let field = 0.5 + 0.5 * cos(0.31 * p.x + 0.27 * p.y + 0.7);
    if (mid == ${MatId.crystalCan}) {
      let axis = p.x - 4.64 + 0.19 * (p.y + 3.19) + 0.75 * refl.x;
      let ribbon = exp(-pow(abs(axis - 0.13) * 3.9, 2.0));
      let burnish = 0.88 + 0.16 * timberNoise(p.xy * vec2<f32>(4.0,218.0));
      let sheen = 0.07 + 0.27 * (0.5 + 0.5 * cos(5.0 * axis + 0.85)) + 0.79 * ribbon;
      color = (0.29 * color + sheen * vec3<f32>(0.98,0.93,0.87)) * burnish * (0.48 + 0.52 * abs(n.z));
    } else if (mid == 4 || mid == 9 || mid == 6) {
      let polish = sampleStudioEnv(vec3<f32>(-refl.x, refl.y, -refl.z), roughness);
      let glint = exp(-pow(abs(refl.y + 0.28 * refl.x + 0.18) * 7.3, 2.0));
      let metal = albedo * (0.44 * polish + 0.55 * lightBox + 0.14 * field + 0.046 + 0.47 * glint);
      color = mix(color, color * 0.38 + metal, rear);
      if (mid == 9 && abs(p.x + 4.64) < 0.5 && abs(p.y + 3.19) < 0.5 && p.z < -5.99 && p.z > -6.46) {
        color *= 0.34 + 0.96 * smoothstep(-0.8,0.65,n.z);
      }
      color *= 0.91 + 0.09 * timberNoise(p.xy * vec2<f32>(4.0,161.0));
    } else if (mid == 0 || mid == 3) {
      let grain = p.y + p.z;
      let brush = timberNoise(vec2<f32>(p.x*1.7, grain*142.0));
      let satin = 0.87 + 0.18 * brush + 0.035 * sin(113.0 * grain + 0.44 * p.x);
      let window = exp(-pow(abs(refl.x + 0.07 * p.x + 0.13 * refl.y + 0.23) * 3.25, 2.0));
      let wash = 0.22 + 0.17 * field + 0.08 * brush;
      let softbox = vec3<f32>(1.0,0.82,0.65) * window * (0.28 + 1.85 * abs(n.y));
      let steel = color * vec3<f32>(0.69, 0.66, 0.63) * (0.5 + 0.65 * field) + albedo * (wash + lightBox * 0.86 + softbox);
      color = mix(color, steel * satin, rear);
      if (mid == 3 && p.z < -6.62) {
        color = mix(color, albedo * (0.25 + 0.42 * wash + 0.36 * lightBox + 1.42 * softbox) * satin, rear);
      }
    } else if (mid == 17) {
      let grain = timberNoise(vec2<f32>(p.z * 13.0 + p.x * 21.0,p.y*0.68));
      let lacquer = pow(max(0.0, dot(n,normalize(vec3<f32>(0.76,0.18,-0.63)))), 7.0);
      let bevel = smoothstep(0.08,0.46,abs(n.x)) * (1.0 - smoothstep(0.86,1.0,abs(n.x)));
      let stain = (0.49 + 0.30 * field) * (0.82 + 0.21 * grain);
      color *= mix(1.0, stain, rear);
      color += rear * (albedo * (0.16 + 0.31 * grain) + vec3<f32>(0.049,0.038,0.028) * (lacquer + bevel));
    } else if (mid == ${MatId.pcbBoard}) {
      let substrate = 1.0 - smoothstep(0.105, 0.31, max(albedo.r, albedo.g));
      let mask = (1.0 - smoothstep(3.15, 4.86, abs(p.y))) * (1.0 - smoothstep(5.8, 6.92, abs(p.x)));
      color += (vec3<f32>(0.009,0.021,0.018) + 0.2 * albedo) * (0.32 + 0.87 * field) * substrate * mask * smoothstep(0.001, 0.01, albedo.g);
      color += albedo * metallic * (lightBox * 0.37 + 0.14);
      color *= 0.91 + 0.09 * timberNoise(p.xy * 162.0);
    }
    if (p.z < -5.22 && p.z > -6.59 && abs(p.x) < 7.28 && abs(p.y) < 5.26) {
      let reveal = min(7.23 - abs(p.x),5.23 - abs(p.y));
      let ao = 0.32 + 0.68 * smoothstep(0.0,0.99,reveal);
      let shade = 1.0 - 0.81 * smoothstep(1.83, 3.58, p.y + 0.061*p.x + 0.38*(p.z+5.56));
      color *= mix(1.0,ao * shade,rear);
    }
  }

  let aluSoftbox = mix(1.42, 0.46, smoothstep(-7.5, 7.5, in.worldPos.x));
  color = color * select(mix(0.72, 1.16, falloff), aluSoftbox, mid == 2 || mid == 3) + emissive;
  if (mid == 1 || mid == 2) {
    let local = in.color.xy;
    let offset = (local - vec2<f32>(0.62, 0.81)) * vec2<f32>(1.68, 1.95);
    let pool = exp(-dot(offset,offset));
    let seamDist = min(local.x, 1.0-local.x) * in.color.z;
    let seam = 0.63 + 0.37 * smoothstep(0.0, 0.025, seamDist);
    let ledge = 0.42 + 0.58 * smoothstep(0.0, 0.082, 1.0-local.y);
    let plate = mix(0.42 + 0.58 * local.y + 0.84 * pool, 0.49 + 0.32 * local.y + 0.32 * pool, apronSheen) * seam * ledge;
    if (mid == 2) {
      color *= mix(plate, 1.05, luminousInk);
    } else {
      color = color * (0.61 + 0.57 * pool) + vec3<f32>(0.0036, 0.0042, 0.0048) * pool;
    }
  }
  if (mid == 0 && !cubbyBack && in.worldPos.x > ${MagazineLightField.woodX0}) {
    color *= mix(0.8, 0.3 + 0.52 * textureSampleLevel(benchLight,linearSampler,magazineUv(in.worldPos),0.0).g, u.material.y);
  }
  color *= mix(overheadTrim, 1.0, luminousInk);
  if (apronSheen > 0.0) {
    let peak = max(color.r, max(color.g, color.b));
    let excess = max(0.0, peak - 0.184);
    let satin = 1.0 - (excess - excess / (1.0 + 4.8 * excess)) / max(0.001, peak);
    color *= mix(vec3<f32>(1.0), vec3<f32>(1.08, 1.08, 1.085) * satin, apronSheen * (1.0 - luminousInk));
  }
  if (mid == 0 || mid == 1 || mid == 2 || mid == 3 || mid == 4 || mid == 8) {
    if (rear < 1.0) { color *= mix(cableVisibility(in.worldPos), 1.0, rear); }
  }

${
  mobile
    ? `  if (mid == 16) {
    let feather = 0.43 * (length(duv1) + length(duv2));
    let edge = max(abs(in.uv.y) - 0.079 * in.uv.x, 0.29 - in.uv.x);
    let ink = 1.0 - smoothstep(-feather, feather, edge);
    color = mix(color, vec3<f32>(1.04, 0.78, 0.52), ink);
  }
`
    : ""
}
  return vec4<f32>(toSrgb(color), 1.0);
}
`
}

const createPipeline = (
  device: GPUDevice,
  shaderModule: GPUShaderModule,
  format: GPUTextureFormat,
  transparent: boolean,
  pipeline: RackPipelineOptions
): GPURenderPipeline =>
  device.createRenderPipeline({
    layout: "auto",
    vertex: {
      module: shaderModule,
      entryPoint: "vsMain",
      buffers: [
        {
          arrayStride: VertexStrideBytes,
          attributes: [
            { shaderLocation: 0, offset: 0, format: "float32x3" },
            { shaderLocation: 1, offset: 12, format: "float32x3" },
            { shaderLocation: 2, offset: 24, format: "float32x2" },
            { shaderLocation: 3, offset: 32, format: "float32" },
            { shaderLocation: 4, offset: 36, format: "float32x3" },
          ],
        },
      ],
    },
    fragment: {
      module: shaderModule,
      entryPoint: "fsMain",
      targets: [
        transparent
          ? {
              format,
              blend: {
                color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
                alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
              },
            }
          : { format },
      ],
    },
    primitive: {
      topology: "triangle-list",
      cullMode: "none",
    },
    depthStencil: {
      depthWriteEnabled: !transparent,
      depthCompare: "less-equal",
      format: "depth24plus",
    },
    multisample: {
      count: pipeline.samples,
    },
  })

const mipWgslSource = `
struct MipVsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vsMip(@builtin(vertex_index) idx: u32) -> MipVsOut {
  var out: MipVsOut;
  let x = f32((idx << 1u) & 2u);
  let y = f32(idx & 2u);
  out.pos = vec4<f32>(x * 2.0 - 1.0, 1.0 - y * 2.0, 0.0, 1.0);
  out.uv = vec2<f32>(x, y);
  return out;
}

@group(0) @binding(0) var mipSampler: sampler;
@group(0) @binding(1) var mipSrc: texture_2d<f32>;

@fragment
fn fsMip(in: MipVsOut) -> @location(0) vec4<f32> {
  return textureSample(mipSrc, mipSampler, in.uv);
}
`

const AtlasMipLevels = 5

const CrtMipLevels = 4

interface MipChainState {
  readonly width: number
  readonly height: number
  readonly levels: number
  readonly targetViews: readonly GPUTextureView[]
  readonly bindGroups: readonly GPUBindGroup[]
}

const createMipChain = (
  device: GPUDevice,
  pipeline: GPURenderPipeline,
  mipSampler: GPUSampler,
  texture: GPUTexture,
  width: number,
  height: number,
  levels: number
): MipChainState => {
  const targetViews: GPUTextureView[] = []
  const bindGroups: GPUBindGroup[] = []
  const layout = pipeline.getBindGroupLayout(0)

  for (let level = 1; level < levels; level += 1) {
    const srcView = texture.createView({ baseMipLevel: level - 1, mipLevelCount: 1 })
    const dstView = texture.createView({ baseMipLevel: level, mipLevelCount: 1 })
    targetViews.push(dstView)
    bindGroups.push(
      device.createBindGroup({
        layout,
        entries: [
          { binding: 0, resource: mipSampler },
          { binding: 1, resource: srcView },
        ],
      })
    )
  }

  return { width, height, levels, targetViews, bindGroups }
}

const encodeMipChain = (
  device: GPUDevice,
  pipeline: GPURenderPipeline,
  chain: MipChainState,
  regions: readonly AtlasPixelRect[] | null,
  frameEncoder?: GPUCommandEncoder
): void => {
  if (chain.targetViews.length === 0) {
    return
  }

  const encoder = frameEncoder ?? device.createCommandEncoder()

  for (let i = 0; i < chain.targetViews.length; i += 1) {
    const view = chain.targetViews[i]
    const bg = chain.bindGroups[i]

    if (view === undefined || bg === undefined) {
      continue
    }

    const level = i + 1
    const scale = 2 ** level
    const mipW = Math.max(1, Math.floor(chain.width / scale))
    const mipH = Math.max(1, Math.floor(chain.height / scale))

    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view,
          loadOp: regions === null ? "clear" : "load",
          storeOp: "store",
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
        },
      ],
    })

    pass.setPipeline(pipeline)
    pass.setBindGroup(0, bg)

    if (regions === null) {
      pass.draw(3)
    } else {
      for (const r of regions) {
        const sx = Math.max(0, Math.floor(r.x / scale) - 1)
        const sy = Math.max(0, Math.floor(r.y / scale) - 1)
        const ex = Math.min(mipW, Math.ceil((r.x + r.w) / scale) + 1)
        const ey = Math.min(mipH, Math.ceil((r.y + r.h) / scale) + 1)

        if (ex > sx && ey > sy) {
          pass.setScissorRect(sx, sy, ex - sx, ey - sy)
          pass.draw(3)
        }
      }
    }

    pass.end()
  }

  if (frameEncoder === undefined) {
    device.queue.submit([encoder.finish()])
  }
}

interface DeltaUploadSlot {
  buffer: GPUBuffer | null
  shadow: Uint32Array
  words: number
}

interface WordSpan {
  readonly start: number
  readonly end: number
}

const createDeltaSlot = (): DeltaUploadSlot => ({ buffer: null, shadow: new Uint32Array(0), words: -1 })

const changedWordSpan = (slot: DeltaUploadSlot, words: Uint32Array, from: number, to: number): WordSpan => {
  if (to > slot.words || (to === words.length && slot.words !== words.length)) {
    return { start: from, end: to }
  }

  const { shadow } = slot
  let start = from
  let end = to

  while (start < end && shadow[start] === words[start]) {
    start += 1
  }

  while (end > start && shadow[end - 1] === words[end - 1]) {
    end -= 1
  }

  return { start, end }
}

const rememberWords = (slot: DeltaUploadSlot, words: Uint32Array, span: WordSpan): void => {
  if (slot.shadow.length < words.length) {
    slot.shadow = new Uint32Array(Math.ceil(words.length * 1.4))
    slot.shadow.set(words)
  } else if (span.end > span.start) {
    slot.shadow.set(words.subarray(span.start, span.end), span.start)
  }
}

export const createWebGpuBackend = (
  canvas: HTMLCanvasElement,
  device: GPUDevice,
  context: GPUCanvasContext,
  format: GPUTextureFormat,
  atlasCanvas: HTMLCanvasElement,
  crtCanvas: HTMLCanvasElement,
  pipeline: RackPipelineOptions
): RackGpuBackend => {
  const { mobile, paper, samples } = pipeline
  context.configure({
    device,
    format,
    alphaMode: "opaque",
    usage: mobile ? RenderCopyDestination : GpuTextureUsage.renderAttachment,
  })

  const shaderModule = device.createShaderModule({ code: wgslSource(pipeline) })
  const opaquePipeline = createPipeline(device, shaderModule, format, false, pipeline)
  const transparentPipeline = createPipeline(device, shaderModule, format, true, pipeline)

  const glassPipeline = mobile
    ? createPipeline(device, device.createShaderModule({ code: wgslSource(pipeline, true) }), format, false, pipeline)
    : null

  const mipModule = device.createShaderModule({ code: mipWgslSource })

  const mipPipeline = device.createRenderPipeline({
    layout: "auto",
    vertex: { module: mipModule, entryPoint: "vsMip" },
    fragment: { module: mipModule, entryPoint: "fsMip", targets: [{ format: "rgba8unorm" }] },
    primitive: { topology: "triangle-list" },
  })

  const uniformBuffer = device.createBuffer({
    size: RackUniformFloats * Float32Array.BYTES_PER_ELEMENT,
    usage: GpuBufferUsage.uniformCopyDst,
  })

  const sampler: GPUSampler = device.createSampler({
    magFilter: "linear",
    minFilter: "linear",
    mipmapFilter: "linear",
    maxAnisotropy: 8,
    addressModeU: "clamp-to-edge",
    addressModeV: "clamp-to-edge",
  })

  const mipSampler: GPUSampler = device.createSampler({
    magFilter: "linear",
    minFilter: "linear",
    addressModeU: "clamp-to-edge",
    addressModeV: "clamp-to-edge",
  })

  const atlasTexture = device.createTexture({
    size: [atlasCanvas.width, atlasCanvas.height],
    mipLevelCount: mobile ? 1 : AtlasMipLevels,
    format: "rgba8unorm",
    usage: GpuTextureUsage.sampledRenderCopyDst,
  })

  const stickerTexture = device.createTexture({
    size: [StickerAtlasWidth, StickerAtlasHeight],
    mipLevelCount: AtlasMipLevels,
    format: "rgba8unorm",
    usage: GpuTextureUsage.sampledRenderCopyDst,
  })

  const stickerMips = createMipChain(
    device,
    mipPipeline,
    mipSampler,
    stickerTexture,
    StickerAtlasWidth,
    StickerAtlasHeight,
    AtlasMipLevels
  )

  const paperTexture = () =>
    device.createTexture({
      size: [PostitSize, PostitSize],
      mipLevelCount: AtlasMipLevels,
      format: "rgba8unorm",
      usage: GpuTextureUsage.sampledRenderCopyDst,
    })

  const createPaper = () => {
    const texture = paperTexture()
    const mips = createMipChain(device, mipPipeline, mipSampler, texture, PostitSize, PostitSize, AtlasMipLevels)

    return { texture, mips }
  }

  const createCovers = () => {
    const source = createManualAtlas()
    const { width, height } = source

    const texture = device.createTexture({
      size: [width, height],
      mipLevelCount: AtlasMipLevels,
      format: "rgba8unorm",
      usage: GpuTextureUsage.sampledRenderCopyDst,
    })

    const mips = createMipChain(device, mipPipeline, mipSampler, texture, width, height, AtlasMipLevels)
    device.queue.copyExternalImageToTexture({ source }, { texture }, [width, height])
    encodeMipChain(device, mipPipeline, mips, null)

    return { texture, mips }
  }

  const covers = paper ? createCovers() : null
  const paperTop = paper ? createPaper() : null
  const paperNext = paper ? createPaper() : null

  const atlasMips = createMipChain(
    device,
    mipPipeline,
    mipSampler,
    atlasTexture,
    atlasCanvas.width,
    atlasCanvas.height,
    atlasTexture.mipLevelCount
  )

  const probeTexture = device.createTexture({
    size: [512, 256],
    format: "rgba8unorm",
    mipLevelCount: 7,
    usage: GpuTextureUsage.sampledRenderCopyDst,
  })

  const benchTexture = device.createTexture({
    size: [768, 576],
    format: "rgba8unorm",
    usage: GpuTextureUsage.sampledRenderCopyDst,
  })

  let cardPipeline: GPURenderPipeline | undefined

  const createCard: CreateCard = (target, artwork) => {
    const output = target.getContext("webgpu")

    if (output === null || !("configure" in output)) {
      return null
    }

    if (cardPipeline === undefined) {
      const module = device.createShaderModule({ code: cardWgsl(mobile) })
      cardPipeline = device.createRenderPipeline({
        layout: "auto",
        vertex: { module, entryPoint: "vsCard" },
        fragment: { module, entryPoint: "fsCard", targets: [{ format }] },
      })
    }

    const passPipeline = cardPipeline
    output.configure({ device, format, alphaMode: "premultiplied" })

    const texture = device.createTexture({
      size: [artwork.width, artwork.height],
      format: "rgba8unorm",
      usage: GpuTextureUsage.sampledRenderCopyDst,
    })

    device.queue.copyExternalImageToTexture({ source: artwork }, { texture }, [artwork.width, artwork.height])
    const data = device.createBuffer({ size: CardUniformBytes, usage: GpuBufferUsage.uniformCopyDst })

    const group = device.createBindGroup({
      layout: passPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: data } },
        { binding: 1, resource: sampler },
        { binding: 2, resource: texture.createView() },
        { binding: 3, resource: probeTexture.createView() },
      ],
    })

    return {
      draw: (frame) => {
        device.queue.writeBuffer(data, 0, frame)
        const encoder = device.createCommandEncoder()

        const pass = encoder.beginRenderPass({
          colorAttachments: [
            {
              view: output.getCurrentTexture().createView(),
              loadOp: "clear",
              storeOp: "store",
              clearValue: [0, 0, 0, 0],
            },
          ],
        })

        pass.setPipeline(passPipeline)
        pass.setBindGroup(0, group)
        pass.draw(3)
        pass.end()
        device.queue.submit([encoder.finish()])
      },
      dispose: () => {
        output.unconfigure()
        data.destroy()
        texture.destroy()
      },
    }
  }

  const probeMips = createMipChain(device, mipPipeline, mipSampler, probeTexture, 512, 256, 7)

  const uploadStudio = (probe: HTMLImageElement, bench: HTMLImageElement) => {
    device.queue.copyExternalImageToTexture({ source: probe }, { texture: probeTexture }, [512, 256])
    encodeMipChain(device, mipPipeline, probeMips, null)
    device.queue.copyExternalImageToTexture({ source: bench }, { texture: benchTexture }, [768, 576])
  }

  const sharedBindings = [
    { binding: 0, resource: { buffer: uniformBuffer } },
    { binding: 1, resource: sampler },
    { binding: 2, resource: atlasTexture.createView() },
    { binding: 4, resource: stickerTexture.createView() },
    ...(covers !== null && paperTop !== null && paperNext !== null
      ? [
          { binding: 10, resource: covers.texture.createView() },
          { binding: 5, resource: paperTop.texture.createView() },
          { binding: 6, resource: paperNext.texture.createView() },
        ]
      : []),
    { binding: 7, resource: probeTexture.createView() },
    { binding: 8, resource: benchTexture.createView() },
  ]

  const crtTexture = device.createTexture({
    size: [crtCanvas.width, crtCanvas.height],
    mipLevelCount: mobile ? 1 : CrtMipLevels,
    format: "rgba8unorm",
    usage: GpuTextureUsage.sampledRenderCopyDst,
  })

  const crtMips = mobile
    ? null
    : createMipChain(device, mipPipeline, mipSampler, crtTexture, crtCanvas.width, crtCanvas.height, CrtMipLevels)

  const glassBinding = { binding: 3, resource: crtTexture.createView() }
  const entries = mobile ? sharedBindings : [...sharedBindings, glassBinding]

  const bindScene = (texture: GPUTexture) => {
    const bindings = [...entries, { binding: 9, resource: texture.createView() }]

    return {
      opaque: device.createBindGroup({ layout: opaquePipeline.getBindGroupLayout(0), entries: bindings }),
      transparent: device.createBindGroup({ layout: transparentPipeline.getBindGroupLayout(0), entries: bindings }),
    }
  }

  let sceneGroups = bindScene(stickerTexture)
  let pcb: { readonly texture: GPUTexture; readonly mips: ReturnType<typeof createMipChain> } | undefined

  const glassGroup =
    glassPipeline === null
      ? null
      : device.createBindGroup({
          layout: glassPipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: uniformBuffer } },
            { binding: 1, resource: mipSampler },
            glassBinding,
            { binding: 7, resource: probeTexture.createView() },
          ],
        })

  let staticVbo: GPUBuffer | null = null
  let staticIbo: GPUBuffer | null = null
  let staticIndexCount = 0

  const dynOpaqueVbo = createDeltaSlot()
  const dynOpaqueIbo = createDeltaSlot()
  const dynTransVbo = createDeltaSlot()
  const dynTransIbo = createDeltaSlot()

  const createTarget = (width: number, height: number, targetFormat: GPUTextureFormat, backdrop = false) => {
    const texture = device.createTexture({
      size: [width, height],
      format: targetFormat,
      sampleCount: backdrop ? 1 : samples,
      usage: backdrop ? RenderCopySource : GpuTextureUsage.renderAttachment,
    })

    return { texture, view: texture.createView() }
  }

  let targets: {
    readonly color: ReturnType<typeof createTarget> | null
    readonly depth: ReturnType<typeof createTarget>
    readonly backdrop: ReturnType<typeof createTarget> | null
    initialized: boolean
  } | null = null

  const releaseTargets = () => {
    targets?.color?.texture.destroy()
    targets?.depth.texture.destroy()
    targets?.backdrop?.texture.destroy()
  }

  const ensureTargets = (width: number, height: number) => {
    if (targets?.depth.texture.width !== width || targets.depth.texture.height !== height) {
      releaseTargets()
      targets = {
        color: samples === 4 ? createTarget(width, height, format) : null,
        depth: createTarget(width, height, "depth24plus"),
        backdrop: mobile ? createTarget(width, height, format, true) : null,
        initialized: false,
      }
    }

    return targets
  }

  const ensureBuffer = (existing: GPUBuffer | null, byteLength: number, usage: number): GPUBuffer => {
    const aligned = Math.max(64, Math.ceil(byteLength / 4) * 4)

    if (existing !== null && existing.size >= aligned) {
      return existing
    }

    if (existing !== null) {
      existing.destroy()
    }

    return device.createBuffer({
      size: Math.ceil(aligned * 1.4),
      usage,
    })
  }

  const writeSpan = (slot: DeltaUploadSlot, buffer: GPUBuffer, words: Uint32Array, span: WordSpan): void => {
    if (span.end > span.start) {
      device.queue.writeBuffer(buffer, span.start * 4, words, span.start, span.end - span.start)
    }

    rememberWords(slot, words, span)
  }

  const uploadDelta = (
    slot: DeltaUploadSlot,
    data: Float32Array | Uint32Array,
    usage: number,
    headWords: number,
    prefixWords: number,
    tailUnchanged: boolean
  ): void => {
    const words = new Uint32Array(data.buffer, data.byteOffset, data.length)
    const buffer = ensureBuffer(slot.buffer, data.byteLength, usage)

    if (buffer === slot.buffer) {
      if (headWords > 0) {
        writeSpan(slot, buffer, words, changedWordSpan(slot, words, 0, headWords))
      }

      if (!tailUnchanged || slot.words !== words.length) {
        writeSpan(slot, buffer, words, changedWordSpan(slot, words, prefixWords, words.length))
      }
    } else {
      slot.buffer = buffer
      writeSpan(slot, buffer, words, { start: 0, end: words.length })
    }

    slot.words = words.length
  }

  const resize = (pixelWidth: number, pixelHeight: number): void => {
    const w = Math.max(2, pixelWidth)
    const h = Math.max(2, pixelHeight)

    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }

    ensureTargets(w, h)
  }

  const uploadAtlas = (
    texture: GPUTexture,
    mips: MipChainState,
    src: HTMLCanvasElement,
    regions: readonly AtlasPixelRect[] | null
  ): void => {
    if (regions === null) {
      device.queue.copyExternalImageToTexture({ source: src }, { texture }, [src.width, src.height])
      encodeMipChain(device, mipPipeline, mips, null)

      return
    }

    for (const r of regions) {
      device.queue.copyExternalImageToTexture(
        { source: src, origin: { x: r.x, y: r.y } },
        { texture, origin: { x: r.x, y: r.y } },
        [r.w, r.h]
      )
    }

    encodeMipChain(device, mipPipeline, mips, regions)
  }

  let pendingCrtMips: CrtDirtyRect | null | undefined

  const uploadCrtTexture = (src: HTMLCanvasElement | ImageData, dirtyRect: CrtDirtyRect | null): void => {
    const { x, y, w, h } = dirtyRect ?? { x: 0, y: 0, w: src.width, h: src.height }

    if (src instanceof ImageData) {
      device.queue.writeTexture({ texture: crtTexture, origin: { x, y } }, src.data, { bytesPerRow: w * 4 }, [w, h])

      return
    }

    device.queue.copyExternalImageToTexture(
      { source: src, origin: mobile ? { x: 0, y: 0 } : { x, y } },
      { texture: crtTexture, origin: { x, y }, premultipliedAlpha: true },
      [w, h]
    )

    pendingCrtMips = dirtyRect
  }

  const uploadStaticMesh = (mesh: MeshData): void => {
    staticIndexCount = mesh.indexCount

    if (mesh.indexCount === 0) {
      return
    }

    staticVbo = ensureBuffer(staticVbo, mesh.vertices.byteLength, GpuBufferUsage.vertexCopyDst)
    staticIbo = ensureBuffer(staticIbo, mesh.indices.byteLength, GpuBufferUsage.indexCopyDst)
    device.queue.writeBuffer(staticVbo, 0, mesh.vertices)
    device.queue.writeBuffer(staticIbo, 0, mesh.indices)
  }

  const uploadDynamicMesh = (
    mesh: MeshData,
    previous: MeshData | null,
    vertices: DeltaUploadSlot,
    indices: DeltaUploadSlot
  ): void => {
    if (mesh === previous || mesh.indexCount === 0) {
      return
    }

    const prefix = previous?.prefix === mesh.prefix ? mesh.prefix : undefined
    const headFloats = prefix === undefined ? 0 : (mesh.head?.vertices.length ?? 0)
    const tailUnchanged = prefix !== undefined && mesh.tailUnchanged === true

    uploadDelta(
      vertices,
      mesh.vertices,
      GpuBufferUsage.vertexCopyDst,
      headFloats,
      prefix?.vertices.length ?? 0,
      tailUnchanged
    )
    uploadDelta(indices, mesh.indices, GpuBufferUsage.indexCopyDst, 0, prefix?.indices.length ?? 0, tailUnchanged)
  }

  let lastOpaque: MeshData | null = null
  let lastTransparent: MeshData | null = null

  const drawOpaque = (pass: GPURenderPassEncoder, options: RackFrame, full: boolean): void => {
    pass.setPipeline(opaquePipeline)
    pass.setBindGroup(0, sceneGroups.opaque)

    if (staticVbo !== null && staticIbo !== null && staticIndexCount > 0) {
      pass.setVertexBuffer(0, staticVbo)
      pass.setIndexBuffer(staticIbo, "uint32")
      const first = full ? 0 : staticIndexCount - DesktopGlassIndices
      pass.drawIndexed(staticIndexCount - first - (mobile ? MobileGlassIndices : 0), 1, first)
    }

    if (dynOpaqueVbo.buffer !== null && dynOpaqueIbo.buffer !== null && options.dynamicOpaque.indexCount > 0) {
      pass.setVertexBuffer(0, dynOpaqueVbo.buffer)
      pass.setIndexBuffer(dynOpaqueIbo.buffer, "uint32")
      pass.drawIndexed(full ? options.dynamicOpaque.indexCount : BadgeIndices, 1, full ? 0 : options.badgeOffset)
    }
  }

  const drawScene = (pass: GPURenderPassEncoder, options: RackFrame, full: boolean): void => {
    if (full || !mobile) {
      drawOpaque(pass, options, full)
    }

    if (glassPipeline !== null && glassGroup !== null && staticVbo !== null && staticIbo !== null) {
      pass.setPipeline(glassPipeline)
      pass.setBindGroup(0, glassGroup)
      pass.setVertexBuffer(0, staticVbo)
      pass.setIndexBuffer(staticIbo, "uint32")
      pass.drawIndexed(MobileGlassIndices, 1, staticIndexCount - MobileGlassIndices)
    }

    if (
      full &&
      dynTransVbo.buffer !== null &&
      dynTransIbo.buffer !== null &&
      options.dynamicTransparent.indexCount > 0
    ) {
      pass.setPipeline(transparentPipeline)
      pass.setBindGroup(0, sceneGroups.transparent)
      pass.setVertexBuffer(0, dynTransVbo.buffer)
      pass.setIndexBuffer(dynTransIbo.buffer, "uint32")
      pass.drawIndexed(options.dynamicTransparent.indexCount)
    }
  }

  const renderFrame = (options: RackFrame): void => {
    const target = ensureTargets(canvas.width, canvas.height)
    const { color, depth, backdrop } = target
    const full = !target.initialized || options.rackDirty
    device.queue.writeBuffer(uniformBuffer, 0, options.uniformData)

    if (full) {
      uploadDynamicMesh(options.dynamicOpaque, lastOpaque, dynOpaqueVbo, dynOpaqueIbo)
      uploadDynamicMesh(options.dynamicTransparent, lastTransparent, dynTransVbo, dynTransIbo)
      lastOpaque = options.dynamicOpaque
      lastTransparent = options.dynamicTransparent
    }

    const encoder = device.createCommandEncoder()

    if (pendingCrtMips !== undefined && crtMips !== null) {
      encodeMipChain(device, mipPipeline, crtMips, pendingCrtMips === null ? null : [pendingCrtMips], encoder)
      pendingCrtMips = undefined
    }

    const current = context.getCurrentTexture()
    const output = backdrop?.view ?? current.createView()

    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          ...(color === null ? { view: output } : { view: color.view, resolveTarget: output }),
          clearValue: { r: 0.1176, g: 0.1216, b: 0.1294, a: 1 },
          loadOp: full ? "clear" : "load",
          storeOp: "store",
        },
      ],
      depthStencilAttachment: {
        view: depth.view,
        depthClearValue: 1,
        depthLoadOp: full ? "clear" : "load",
        depthStoreOp: "store",
      },
    })

    drawScene(pass, options, full)
    pass.end()

    if (backdrop !== null) {
      encoder.copyTextureToTexture({ texture: backdrop.texture }, { texture: current }, [canvas.width, canvas.height])
    }

    device.queue.submit([encoder.finish()])
    target.initialized = true
  }

  const dispose = (): void => {
    uniformBuffer.destroy()
    atlasTexture.destroy()
    stickerTexture.destroy()
    covers?.texture.destroy()
    pcb?.texture.destroy()
    paperTop?.texture.destroy()
    paperNext?.texture.destroy()
    probeTexture.destroy()
    benchTexture.destroy()
    crtTexture.destroy()
    releaseTargets()

    if (staticVbo !== null) {
      staticVbo.destroy()
    }

    if (staticIbo !== null) {
      staticIbo.destroy()
    }

    for (const slot of [dynOpaqueVbo, dynOpaqueIbo, dynTransVbo, dynTransIbo]) {
      slot.buffer?.destroy()
    }
  }

  return {
    kind: "webgpu",
    createCard,
    resize,
    uploadPanelAtlas: (src, regions) => {
      uploadAtlas(atlasTexture, atlasMips, src, regions)
    },
    uploadPcbTexture: (src, regions) => {
      if (!pcb) {
        const texture = device.createTexture({
          size: [src.width, src.height],
          mipLevelCount: AtlasMipLevels,
          format: "rgba8unorm",
          usage: GpuTextureUsage.sampledRenderCopyDst,
        })

        pcb = {
          texture,
          mips: createMipChain(device, mipPipeline, mipSampler, texture, src.width, src.height, AtlasMipLevels),
        }
        sceneGroups = bindScene(texture)
      }

      uploadAtlas(pcb.texture, pcb.mips, src, regions ?? null)
    },
    uploadStickers: (src, regions) => {
      uploadAtlas(stickerTexture, stickerMips, src, regions)
    },
    uploadManuals: (src) => {
      if (covers !== null) {
        uploadAtlas(covers.texture, covers.mips, src, null)
      }
    },
    uploadPaper: (top, next) => {
      if (top !== null && paperTop !== null) {
        uploadAtlas(paperTop.texture, paperTop.mips, top, null)
      }

      if (next !== null && paperNext !== null) {
        uploadAtlas(paperNext.texture, paperNext.mips, next, null)
      }
    },
    uploadStudio,
    uploadCrtTexture,
    uploadStaticMesh,
    renderFrame,
    dispose,
  }
}
