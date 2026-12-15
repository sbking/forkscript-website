import { EmitterDirection } from "#domain/board"
import { Tile } from "#domain/level"

import {
  at,
  box,
  brass,
  chamfer,
  disk,
  glow,
  line,
  linear,
  mark,
  noise,
  oval,
  radial,
  ring,
  screw,
  steel,
  stroke,
  ticks,
} from "./palette.ts"
import type { G, Point } from "./palette.ts"

const grain = (g: G, seed: number, dark: boolean) => {
  for (let i = 0; i < 430; i += 1) {
    const k = seed * 1077 + i * 7
    const x = noise(k) * 91 - 45.5
    const y = noise(k + 1) * 90 - 46
    g.fillStyle = i % 4 === 0 ? "#fff4d51b" : "#09060d26"
    g.fillRect(x, y, noise(k + 7) * 1.55 + 0.4, noise(k + 8) * 1.1 + 0.4)
  }

  for (let i = 0; i < 9; i += 1) {
    const k = seed * 889 + i * 3
    const x = noise(k) * 64 - 43
    const y = noise(k + 1) * 73 - 36
    line(g, x, y, x + noise(k + 2) * 16, y - 1 - noise(k + 5) * 5, dark ? "#7d829014" : "#ece3be15", 0.6)
  }
}

const wall = (g: G, seed: number) => {
  const corner = 3.5
  chamfer(g, -49.7, -49.9, 99.3, 99.6, corner, "#080a0e")
  chamfer(g, -49, -49, 98, 95, corner, linear(g, -44, -44, 26, 38, "#414249", "#1c1f24", "#0e0f13"))
  chamfer(g, -47.5, -47.5, 95.4, 92.5, corner, linear(g, -38, -51, 49, 45, "#1d2128", "#191c21", "#121417"))
  grain(g, seed, true)
  mark(g, "M -38 -26 V -38 H -26 M 26 36 H 38 V 24", null, "#080a0d80", 1)
  mark(g, "M -37 -26 V -37 H -26 M 26 37 H 39 V 24", null, "#787d891f", 1)
}

const flagstone = (g: G, seed: number, sand: boolean) => {
  const edge = sand ? "#bd9d69" : "#909090"
  const stone = sand ? ["#9b7b58", "#806549", "#604937"] : ["#636771", "#50545b", "#3c414a"]
  const cut = 3 + noise(seed) * 3.5
  chamfer(g, -49, -49, 98, 98, cut, "#19191c")
  chamfer(g, -48.6, -48.6, 97.3, 95.5, cut, linear(g, -45, -44, 43, 39, edge, "#5b5c60", "#25282e"))
  chamfer(g, -46.4, -46.6, 93.5, 91.5, cut - 1, linear(g, -35, -49, 13 + noise(seed) * 68, 49, ...stone))
  stroke(g, "#ffffff0d", 1)
  g.save()
  g.clip()
  glow(g, noise(seed) * 86 - 43, noise(seed + 3) * 70 - 35, 57, "#c9af8223")
  glow(g, noise(seed + 2) * 86 - 43, noise(seed + 7) * 70 - 35, 50, "#251d2a39")
  grain(g, seed, false)

  for (let i = 0; i < 7; i += 1) {
    const k = seed * 100 + i * 8
    const x = noise(k) * 76 - 38
    const y = noise(k + 3) * 77 - 38
    const r = 0.65 + noise(k + 6) * 1.05
    oval(g, x, y + 0.65, r, r * 0.68, "#ebdcb426")
    oval(g, x, y, r, r * 0.68, "#12171e52")
  }

  g.restore()
  mark(g, "M -31 -42 H -39 L -42 -39 V -31 M 31 40 H 39 L 42 37 V 29", null, "#dad5cb35", 0.8)
}

export const foundation = (g: G, symbol: string, seed: number) => {
  if (symbol === Tile.Wall || EmitterDirection.get(symbol) !== undefined) {
    wall(g, seed)

    return
  }

  flagstone(g, seed, symbol === Tile.Crumble)
}

export const recess = (g: G, north: boolean, west: boolean) => {
  if (north) {
    box(g, -49, -49, 98, 22, 0, linear(g, 0, -49, 0, -27, "#0b0b11b8", "#0b0b1100"))
  }

  if (west) {
    box(g, -49, -49, 16, 98, 0, linear(g, -49, 0, -33, 0, "#0b0b1191", "#0b0b1100"))
  }
}

const fractures = [
  "M-28 -47 L-23 -24 L-7 -16 L-13 -4 L4 9 L-5 20 L8 31 L1 48",
  "M-47 37 L-24 16 L-23 7 L-13 -4 M-7 -16 L14 -20 L22 -10 L46 -21",
  "M4 9 L20 6 L23 20 L46 35 M14 -20 L24 -31 L20 -46",
  "M-46 -17 L-39 -15 L-36 -2 L-23 7 M20 6 L31 -2 L47 1",
]

export const fracture = (g: G, seed: number, stressed: boolean) => {
  for (const [i, path] of fractures.entries()) {
    at(g, -1, 1, () => {
      mark(g, path, null, "#e1b985aa", 4 - i * 0.68)
    })
    mark(g, path, null, "#1c1515", 3.5 - i * 0.63)
  }

  for (let i = 0; i < 29; i += 1) {
    const x = noise(i + seed) * 70 - 35
    const y = noise(77 + i + seed) * 83 - 41
    const size = noise(i + 34) * 3 + 1
    line(g, x, y, x + size, y - 1, "#2f201c", 2.5)
    line(g, x, y - 0.9, x + size, y - 1.7, "#d0ad77", 1.3)
  }

  if (stressed) {
    mark(g, "M-47 12 L-24 16 L-5 20 L11 43 L26 47 M-7 -16 L0 -34 L-3 -47", null, "#281816", 3)
  }
}

export const pit = (g: G) => {
  chamfer(g, -49, -49, 98, 98, 6, "#08080b")
  mark(g, "M-47 43 L-33 29 L-16 32 L-13 42 L0 36 L15 37 L29 29 L46 37 V44 H-46Z", "#685546")
  mark(g, "M-45 43 L-39 18 L-36 7 L-42 -7 L-32 -29 L-45 -43Z", "#362e2a")
  disk(g, 0, 0, 43, radial(g, 0, 0, 42, "#000000", "#00000000"))
  mark(g, "M-43 45 H43 M-44 -42 L-24 -47 L-9 -39 L8 -47 L43 -44", null, "#a78966", 1.6)
}

export const plate = (g: G, pressed: boolean, time: number) => {
  disk(g, 0, 1.5, 42, "#847b69")
  disk(g, 0, 0, 42, "#0e1016")
  ring(g, 0, 0, 38, brass(g, 36), 4)
  disk(g, 0, 1, 35, "#2c201a")

  if (pressed) {
    glow(g, 0, 0, 60, "#ffb6419a")
  }

  ticks(g, 35, 24, 5, pressed ? "#ffe496" : "#b68d59", 2)
  const y = pressed ? 1 : -4
  disk(g, 0, 2, 27, "#120f12")
  disk(g, 0, y, 27, linear(g, -25, -25, 25, 24, "#ffd397", "#c47e40", "#814523", "#cb8442"))
  ring(g, 0, y, 24, "#5b2d1f", 1.5)
  ring(g, 0, y, 21, "#ffcb8396", 1)
  at(g, 0, y, () => {
    mark(g, "M0 -14 L14 0 L0 14 L-14 0Z", "#714227", "#ebbb7c", 1.6)
    mark(g, "M0 -7 L7 0 L0 7 L-7 0Z", pressed ? "#fffbd2" : "#eeb378")
  })

  if (pressed) {
    ring(g, 0, 0, 40, "#ffd371", 2 + Math.sin(time / 280) * 0.75)
  }
}

export const seal = (g: G, time: number) => {
  const pulse = Math.sin(time / 490)
  glow(g, 0, 0, 64, "#25ffab58")
  disk(g, 0, 2, 42, "#0a1717")
  ring(g, 0, 0, 40, brass(g, 40), 2.5)
  disk(g, 0, 0, 37, radial(g, 0, 0, 40, "#126452", "#083230", "#081d1f"))
  ring(g, 0, 0, 34, "#39c393", 1.25)
  ticks(g, 36.5, 48, 5.8, "#86ebc0", 1)
  ring(g, 0, 0, 27.5, "#9eefd59c", 1.2)

  for (let i = 0; i < 4; i += 1) {
    at(
      g,
      0,
      0,
      () => {
        mark(g, "M-5 -39 L0 -46 L5 -39 L0 -32Z", "#d0ad60", "#15191a", 1)
        disk(g, 0, -39, 2, "#ffedb1")
      },
      (i * Math.PI) / 2
    )
  }

  glow(g, 0, 0, 42 + pulse * 3, "#10f39286")
  mark(g, "M0 -24 L21 0 L0 24 L-21 0Z", "#0c302d", "#5ef7b2", 2)
  mark(g, "M0 -22 L-19 0 L-10 0 L0 -11Z", "#beffdf")
  mark(g, "M0 -22 L19 0 H10 L0 -11Z", "#57fbb3")
  mark(g, "M-19 0 L0 22 V11 L-10 0Z", "#179b72")
  mark(g, "M19 0 L0 22 V11 L10 0Z", "#12dc90")
  mark(g, "M0 -11 L10 0 L0 11 L-10 0Z", "#9fffd8")
  glow(g, -8, -8, 11, "#d5ffe7da")
}

export const emitter = (g: G, direction: Point) => {
  at(
    g,
    0,
    0,
    () => {
      chamfer(g, -42, -37, 68, 74, 8, "#0c0c10")
      chamfer(g, -39, -34, 61, 68, 7, steel(g, 34))
      chamfer(g, -35, -30, 54, 60, 6, "#1a1c21")
      box(g, -29, -20, 65, 40, 5, linear(g, 0, -20, 0, 20, "#52212a", "#e04443", "#650d20", "#210d16"))

      for (let i = -27; i <= 0; i += 9) {
        box(g, i, -24, 6, 48, 1, linear(g, 0, -24, 0, 24, "#c79d6b", "#4a4041", "#17151b", "#514346"))
      }

      box(g, 8, -25, 14, 50, 3, brass(g, 30))
      box(g, 19, -21, 16, 42, 3, steel(g, 25))
      box(g, 32, -14, 10, 28, 2, "#160714")
      oval(g, 42, 0, 6, 13, "#cb0c36")
      oval(g, 44, 0, 3.8, 10.5, "#ffafb7")

      for (const y of [-26, 26]) {
        screw(g, -30, y, 2.5)
      }

      glow(g, 44, 0, 30, "#ff103695")
    },
    Math.atan2(direction[1], direction[0])
  )
}

export const door = (g: G, open: number, horizontal: boolean) => {
  at(
    g,
    0,
    0,
    () => {
      g.beginPath()
      g.rect(-50, -50, 100, 100)
      g.clip()

      for (const sign of [-1, 1]) {
        at(
          g,
          0,
          0,
          () => {
            line(g, 0, -33, 50, -33, "#151a1d", 4)
            line(g, 0, -33, 50, -33, "#949083", 0.9)
            at(g, open * 45, 0, () => {
              chamfer(g, 0, -29, 49, 58, 4, "#0c0f13")
              chamfer(g, 2, -28, 48, 54, 4, steel(g, 32))

              for (let i = 10; i <= 40; i += 10) {
                box(g, i, -21, 5, 42, 1, "#171c21")
              }

              box(g, 1, -26, 6, 52, 1, brass(g, 21))
              mark(g, "M0 -16 L16 0 L0 16Z", "#272126", "#cda975", 1.5)
              disk(g, 5, 0, 3.2, open > 0.85 ? "#62ffc1" : "#ffb75b")
            })
            box(g, 40, -41, 10, 82, 2, brass(g, 42))
          },
          sign === 1 ? 0 : Math.PI
        )
      }
    },
    horizontal ? 0 : Math.PI / 2
  )
}
