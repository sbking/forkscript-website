export const UINT32_RANGE = 2 ** 32

const unsigned = (n: number) => (n < 0 ? n + UINT32_RANGE : n)

const xorShift = (value: number, distance: number) => {
  let shifted = Math.floor(value / 2 ** distance)
  let result = value
  let place = 1

  while (shifted > 0) {
    if (shifted % 2 === 1) {
      result += Math.floor(value / place) % 2 === 0 ? place : -place
    }

    shifted = Math.floor(shifted / 2)
    place *= 2
  }

  return result
}

export const seededDraw = (index: number) => {
  const initial = (index * 0x9e_37_79_b1) % UINT32_RANGE
  const first = unsigned(Math.imul(xorShift(initial, 16), 0x85_eb_ca_6b))
  const second = unsigned(Math.imul(xorShift(first, 13), 0xc2_b2_ae_35))

  return xorShift(second, 16)
}
