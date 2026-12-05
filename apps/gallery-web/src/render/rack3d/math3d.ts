export interface Vec2 {
  readonly x: number
  readonly y: number
}

export interface Vec3 {
  readonly x: number
  readonly y: number
  readonly z: number
}

export interface Ray3 {
  readonly origin: Vec3
  readonly dir: Vec3
}

export interface ProjectedQuad {
  readonly tl: Vec2
  readonly tr: Vec2
  readonly br: Vec2
  readonly bl: Vec2
}

export interface ScreenBox {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
  readonly cx: number
  readonly cy: number
}

export const vec3 = (x: number, y: number, z: number): Vec3 => ({ x, y, z })

export const add3 = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.x + b.x,
  y: a.y + b.y,
  z: a.z + b.z,
})

export const sub3 = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.x - b.x,
  y: a.y - b.y,
  z: a.z - b.z,
})

export const scale3 = (v: Vec3, s: number): Vec3 => ({
  x: v.x * s,
  y: v.y * s,
  z: v.z * s,
})

export const dot3 = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z

export const cross3 = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
})

export const len3 = (v: Vec3): number => Math.hypot(v.x, v.y, v.z)

export const norm3 = (v: Vec3): Vec3 => {
  const length = len3(v)

  if (length <= 1e-8) {
    return { x: 0, y: 0, z: 1 }
  }

  return { x: v.x / length, y: v.y / length, z: v.z / length }
}

export const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
  z: a.z + (b.z - a.z) * t,
})

export const mat4Identity = (): Float32Array => {
  const m = new Float32Array(16)
  m[0] = 1
  m[5] = 1
  m[10] = 1
  m[15] = 1

  return m
}

export const mat4Mul = (a: Float32Array, b: Float32Array): Float32Array => {
  const out = new Float32Array(16)

  for (let col = 0; col < 4; col += 1) {
    const b0 = b[col * 4] ?? 0
    const b1 = b[col * 4 + 1] ?? 0
    const b2 = b[col * 4 + 2] ?? 0
    const b3 = b[col * 4 + 3] ?? 0

    for (let row = 0; row < 4; row += 1) {
      const a0 = a[row] ?? 0
      const a1 = a[4 + row] ?? 0
      const a2 = a[8 + row] ?? 0
      const a3 = a[12 + row] ?? 0
      out[col * 4 + row] = a0 * b0 + a1 * b1 + a2 * b2 + a3 * b3
    }
  }

  return out
}

export const mat4PerspectiveGl = (fovRad: number, aspect: number, near: number, far: number): Float32Array => {
  const f = 1 / Math.tan(fovRad * 0.5)
  const nf = 1 / (near - far)
  const m = new Float32Array(16)
  m[0] = f / Math.max(0.1, aspect)
  m[5] = f
  m[10] = (far + near) * nf
  m[11] = -1
  m[14] = 2 * far * near * nf

  return m
}

export const mat4PerspectiveGpu = (fovRad: number, aspect: number, near: number, far: number): Float32Array => {
  const f = 1 / Math.tan(fovRad * 0.5)
  const nf = 1 / (near - far)
  const m = new Float32Array(16)
  m[0] = f / Math.max(0.1, aspect)
  m[5] = f
  m[10] = far * nf
  m[11] = -1
  m[14] = far * near * nf

  return m
}

export const mat4LookAt = (eye: Vec3, target: Vec3, up: Vec3): Float32Array => {
  const zAxis = norm3(sub3(eye, target))
  const xAxis = norm3(cross3(up, zAxis))
  const yAxis = cross3(zAxis, xAxis)
  const m = new Float32Array(16)

  m[0] = xAxis.x
  m[1] = yAxis.x
  m[2] = zAxis.x
  m[3] = 0

  m[4] = xAxis.y
  m[5] = yAxis.y
  m[6] = zAxis.y
  m[7] = 0

  m[8] = xAxis.z
  m[9] = yAxis.z
  m[10] = zAxis.z
  m[11] = 0

  m[12] = -dot3(xAxis, eye)
  m[13] = -dot3(yAxis, eye)
  m[14] = -dot3(zAxis, eye)
  m[15] = 1

  return m
}

export const mat4Invert = (m: Float32Array): Float32Array | null => {
  const m00 = m[0] ?? 0
  const m01 = m[1] ?? 0
  const m02 = m[2] ?? 0
  const m03 = m[3] ?? 0
  const m10 = m[4] ?? 0
  const m11 = m[5] ?? 0
  const m12 = m[6] ?? 0
  const m13 = m[7] ?? 0
  const m20 = m[8] ?? 0
  const m21 = m[9] ?? 0
  const m22 = m[10] ?? 0
  const m23 = m[11] ?? 0
  const m30 = m[12] ?? 0
  const m31 = m[13] ?? 0
  const m32 = m[14] ?? 0
  const m33 = m[15] ?? 0

  const b00 = m00 * m11 - m01 * m10
  const b01 = m00 * m12 - m02 * m10
  const b02 = m00 * m13 - m03 * m10
  const b03 = m01 * m12 - m02 * m11
  const b04 = m01 * m13 - m03 * m11
  const b05 = m02 * m13 - m03 * m12
  const b06 = m20 * m31 - m21 * m30
  const b07 = m20 * m32 - m22 * m30
  const b08 = m20 * m33 - m23 * m30
  const b09 = m21 * m32 - m22 * m31
  const b10 = m21 * m33 - m23 * m31
  const b11 = m22 * m33 - m23 * m32

  const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06

  if (Math.abs(det) < 1e-10) {
    return null
  }

  const invDet = 1 / det
  const out = new Float32Array(16)

  out[0] = (m11 * b11 - m12 * b10 + m13 * b09) * invDet
  out[1] = (m02 * b10 - m01 * b11 - m03 * b09) * invDet
  out[2] = (m31 * b05 - m32 * b04 + m33 * b03) * invDet
  out[3] = (m22 * b04 - m21 * b05 - m23 * b03) * invDet
  out[4] = (m12 * b08 - m10 * b11 - m13 * b07) * invDet
  out[5] = (m00 * b11 - m02 * b08 + m03 * b07) * invDet
  out[6] = (m32 * b02 - m30 * b05 - m33 * b01) * invDet
  out[7] = (m20 * b05 - m22 * b02 + m23 * b01) * invDet
  out[8] = (m10 * b10 - m11 * b08 + m13 * b06) * invDet
  out[9] = (m01 * b08 - m00 * b10 - m03 * b06) * invDet
  out[10] = (m30 * b04 - m31 * b02 + m33 * b00) * invDet
  out[11] = (m21 * b02 - m20 * b04 - m23 * b00) * invDet
  out[12] = (m11 * b07 - m10 * b09 - m12 * b06) * invDet
  out[13] = (m00 * b09 - m01 * b07 + m02 * b06) * invDet
  out[14] = (m31 * b01 - m30 * b03 - m32 * b00) * invDet
  out[15] = (m20 * b03 - m21 * b01 + m22 * b00) * invDet

  return out
}

export const projectWorldPoint = (viewProj: Float32Array, point: Vec3, width: number, height: number): Vec2 => {
  const cx =
    (viewProj[0] ?? 0) * point.x + (viewProj[4] ?? 0) * point.y + (viewProj[8] ?? 0) * point.z + (viewProj[12] ?? 0)

  const cy =
    (viewProj[1] ?? 0) * point.x + (viewProj[5] ?? 0) * point.y + (viewProj[9] ?? 0) * point.z + (viewProj[13] ?? 0)

  const cw =
    (viewProj[3] ?? 0) * point.x + (viewProj[7] ?? 0) * point.y + (viewProj[11] ?? 0) * point.z + (viewProj[15] ?? 1)

  const invW = Math.abs(cw) > 1e-6 ? 1 / cw : 1
  const ndcX = cx * invW
  const ndcY = cy * invW

  return {
    x: (ndcX * 0.5 + 0.5) * width,
    y: (0.5 - ndcY * 0.5) * height,
  }
}

export const screenRay = (invViewProj: Float32Array, px: number, py: number, width: number, height: number): Ray3 => {
  const ndcX = (px / Math.max(1, width)) * 2 - 1
  const ndcY = 1 - (py / Math.max(1, height)) * 2

  const unproject = (ndcZ: number): Vec3 => {
    const x =
      (invViewProj[0] ?? 0) * ndcX +
      (invViewProj[4] ?? 0) * ndcY +
      (invViewProj[8] ?? 0) * ndcZ +
      (invViewProj[12] ?? 0)

    const y =
      (invViewProj[1] ?? 0) * ndcX +
      (invViewProj[5] ?? 0) * ndcY +
      (invViewProj[9] ?? 0) * ndcZ +
      (invViewProj[13] ?? 0)

    const z =
      (invViewProj[2] ?? 0) * ndcX +
      (invViewProj[6] ?? 0) * ndcY +
      (invViewProj[10] ?? 0) * ndcZ +
      (invViewProj[14] ?? 0)

    const w =
      (invViewProj[3] ?? 0) * ndcX +
      (invViewProj[7] ?? 0) * ndcY +
      (invViewProj[11] ?? 0) * ndcZ +
      (invViewProj[15] ?? 1)

    const invW = Math.abs(w) > 1e-6 ? 1 / w : 1

    return { x: x * invW, y: y * invW, z: z * invW }
  }

  const nearPt = unproject(-1)
  const farPt = unproject(1)

  return {
    origin: nearPt,
    dir: norm3(sub3(farPt, nearPt)),
  }
}

export const intersectRayPlaneZ = (ray: Ray3, planeZ: number): Vec3 | null => {
  if (Math.abs(ray.dir.z) < 1e-6) {
    return null
  }

  const t = (planeZ - ray.origin.z) / ray.dir.z

  if (t < 0) {
    return null
  }

  return add3(ray.origin, scale3(ray.dir, t))
}

export const intersectRayBox = (ray: Ray3, min: Vec3, max: Vec3): number | null => {
  let tMin = -Infinity
  let tMax = Infinity

  const checkAxis = (origin: number, dir: number, bMin: number, bMax: number): boolean => {
    if (Math.abs(dir) < 1e-8) {
      return origin >= bMin && origin <= bMax
    }

    const inv = 1 / dir
    let t0 = (bMin - origin) * inv
    let t1 = (bMax - origin) * inv

    if (t0 > t1) {
      const swap = t0
      t0 = t1
      t1 = swap
    }

    if (t0 > tMin) {
      tMin = t0
    }

    if (t1 < tMax) {
      tMax = t1
    }

    return tMax >= tMin
  }

  if (
    !checkAxis(ray.origin.x, ray.dir.x, min.x, max.x) ||
    !checkAxis(ray.origin.y, ray.dir.y, min.y, max.y) ||
    !checkAxis(ray.origin.z, ray.dir.z, min.z, max.z)
  ) {
    return null
  }

  if (tMax < 0) {
    return null
  }

  return tMin >= 0 ? tMin : tMax
}

export const intersectRaySphere = (ray: Ray3, center: Vec3, radius: number): number | null => {
  const oc = sub3(ray.origin, center)
  const b = dot3(oc, ray.dir)
  const c = dot3(oc, oc) - radius * radius
  const disc = b * b - c

  if (disc < 0) {
    return null
  }

  const t = -b - Math.sqrt(disc)

  if (t >= 0) {
    return t
  }

  const tFar = -b + Math.sqrt(disc)

  return tFar >= 0 ? tFar : null
}

export const computeCssMatrix3d = (elemWidth: number, elemHeight: number, quad: ProjectedQuad): string => {
  const x0 = quad.tl.x
  const y0 = quad.tl.y
  const x1 = quad.tr.x
  const y1 = quad.tr.y
  const x2 = quad.br.x
  const y2 = quad.br.y
  const x3 = quad.bl.x
  const y3 = quad.bl.y

  const dx1 = x1 - x2
  const dy1 = y1 - y2
  const dx2 = x3 - x2
  const dy2 = y3 - y2
  const dx3 = x0 - x1 + x2 - x3
  const dy3 = y0 - y1 + y2 - y3
  const det = dx1 * dy2 - dx2 * dy1

  if (Math.abs(det) < 1e-6 || elemWidth <= 1 || elemHeight <= 1) {
    return `translate3d(${x0.toFixed(2)}px, ${y0.toFixed(2)}px, 0)`
  }

  const gP = (dx3 * dy2 - dx2 * dy3) / det
  const hP = (dx1 * dy3 - dx3 * dy1) / det
  const aP = x1 - x0 + gP * x1
  const bP = x3 - x0 + hP * x3
  const dP = y1 - y0 + gP * y1
  const eP = y3 - y0 + hP * y3

  const m11 = aP / elemWidth
  const m12 = dP / elemWidth
  const m14 = gP / elemWidth
  const m21 = bP / elemHeight
  const m22 = eP / elemHeight
  const m24 = hP / elemHeight

  return `matrix3d(${m11.toFixed(7)},${m12.toFixed(7)},0,${m14.toFixed(8)},${m21.toFixed(7)},${m22.toFixed(7)},0,${m24.toFixed(8)},0,0,1,0,${x0.toFixed(3)},${y0.toFixed(3)},0,1)`
}

export const applyCssMatrix3d = (
  elemWidth: number,
  elemHeight: number,
  quad: ProjectedQuad,
  px: number,
  py: number
): Vec2 => {
  const x0 = quad.tl.x
  const y0 = quad.tl.y
  const x1 = quad.tr.x
  const y1 = quad.tr.y
  const x2 = quad.br.x
  const y2 = quad.br.y
  const x3 = quad.bl.x
  const y3 = quad.bl.y

  const dx1 = x1 - x2
  const dy1 = y1 - y2
  const dx2 = x3 - x2
  const dy2 = y3 - y2
  const dx3 = x0 - x1 + x2 - x3
  const dy3 = y0 - y1 + y2 - y3
  const det = dx1 * dy2 - dx2 * dy1

  if (Math.abs(det) < 1e-6 || elemWidth <= 1 || elemHeight <= 1) {
    return { x: x0, y: y0 }
  }

  const gP = (dx3 * dy2 - dx2 * dy3) / det
  const hP = (dx1 * dy3 - dx3 * dy1) / det
  const aP = x1 - x0 + gP * x1
  const bP = x3 - x0 + hP * x3
  const dP = y1 - y0 + gP * y1
  const eP = y3 - y0 + hP * y3

  const s = px / elemWidth
  const t = py / elemHeight
  const denom = gP * s + hP * t + 1

  return {
    x: (aP * s + bP * t + x0) / denom,
    y: (dP * s + eP * t + y0) / denom,
  }
}

export const projectWorldBox = (
  viewProj: Float32Array,
  min: Vec3,
  max: Vec3,
  width: number,
  height: number
): ScreenBox => {
  const corners: readonly Vec3[] = [
    vec3(min.x, min.y, min.z),
    vec3(max.x, min.y, min.z),
    vec3(min.x, max.y, min.z),
    vec3(max.x, max.y, min.z),
    vec3(min.x, min.y, max.z),
    vec3(max.x, min.y, max.z),
    vec3(min.x, max.y, max.z),
    vec3(max.x, max.y, max.z),
  ]

  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity

  for (const corner of corners) {
    const pt = projectWorldPoint(viewProj, corner, width, height)

    if (pt.x < left) {
      left = pt.x
    }

    if (pt.y < top) {
      top = pt.y
    }

    if (pt.x > right) {
      right = pt.x
    }

    if (pt.y > bottom) {
      bottom = pt.y
    }
  }

  const boxW = Math.max(8, right - left)
  const boxH = Math.max(8, bottom - top)

  return {
    left,
    top,
    width: boxW,
    height: boxH,
    cx: left + boxW * 0.5,
    cy: top + boxH * 0.5,
  }
}
