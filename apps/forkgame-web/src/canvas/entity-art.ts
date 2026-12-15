import { MoveDelta } from "#domain/board"
import type { Move } from "#domain/game-state"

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
  tau,
  ticks,
} from "./palette.ts"
import type { G, Point } from "./palette.ts"

const shadow = (g: G, x: number, y: number, w: number, h: number) => {
  at(g, x, y, () => {
    g.scale(1, h / w)
    disk(g, 0, 0, w, radial(g, 0, 0, w, "#000f", "#080707be", "#0000"))
  })
}

const oak = (g: G, plank: number) => {
  const wood = linear(g, 0, -8, 0, 8, "#dab378", "#9d6438", "#83522b", "#563522")
  box(g, -32, -7.7, 64, 15.2, 0.7, wood)

  for (let i = 0; i < 24; i += 1) {
    const seed = i * 5.3 + plank
    const x = noise(seed) * 37 - 31
    const y = noise(seed + 1) * 11 - 6
    const length = noise(seed + 2) * 18 + 5
    g.beginPath()
    g.moveTo(x, y)
    g.quadraticCurveTo(x + length * 0.45, y + noise(seed + 3) * 3 - 1.5, x + length, y)
    stroke(g, i % 3 === 0 ? "#ffca743b" : "#4b231667", 0.7)
  }

  oval(g, plank * 5 - 13, 1, 4.5, 1.4, "#51261584")
}

export const crate = (g: G, pressed: boolean) => {
  shadow(g, 3, 26, 56, 32)
  chamfer(g, -40, -36, 80, 80, 4, "#131317")
  chamfer(g, -39, -31, 78, 73, 4, linear(g, 0, 26, 0, 42, "#14100e", "#613e24", "#241916"))
  chamfer(g, -39, -40, 78, 77, 3, "#3c281c")
  chamfer(g, -37, -39, 74, 75, 3, linear(g, -34, -37, 35, 40, "#ebbf77", "#9e6c39", "#5c3b25"))
  chamfer(g, -32, -33, 64, 65, 2, "#321f18")

  for (let i = 0; i < 4; i += 1) {
    at(g, 0, i * 16 - 25, () => {
      oak(g, i)
    })
  }

  for (const direction of [-1, 1]) {
    at(
      g,
      0,
      -1,
      () => {
        box(g, -5, -45, 11, 90, 0.8, "#2c1b14")
        box(g, -4, -45, 8, 90, 0.8, linear(g, -4, 0, 4, 0, "#f6c982", "#c28a45", "#835028"))
        line(g, 1, -30, 1, 29, "#66371480", 0.9)
      },
      (direction * Math.PI) / 4
    )
  }

  const iron = steel(g, 46)
  mark(g, "M-34 -36 H34 V34 H-34 Z", null, "#261b18", 6)
  mark(g, "M-34 -36 H34 V34 H-34 Z", null, iron, 4)

  for (let i = 0; i < 4; i += 1) {
    at(
      g,
      0,
      -1,
      () => {
        mark(
          g,
          "M -38 -33 L -33 -38 H -13 V -29 H -24 L -29 -24 V -13 H -38 Z",
          linear(g, -35, -38, -23, -14, "#c2c1b7", "#646971", "#3b4049", "#1d2027"),
          "#17171a",
          1.3
        )
        mark(g, "M-37 -14 V-33 L-33 -37 H-15", null, "#dad6bd", 1)
        screw(g, -33, -18, 2.1)
        screw(g, -18, -33, 2.1)
        screw(g, -32, -32, 3.1, i * 2 + 0.5)
      },
      (i * Math.PI) / 2
    )
  }

  at(
    g,
    0,
    -1,
    () => {
      chamfer(g, -7, -7, 14, 14, 2, iron)
      stroke(g, "#141113", 1)
      screw(g, 0, 0, 3.8, 0.2)
    },
    Math.PI / 4
  )

  if (pressed) {
    line(g, -34, 40, 34, 40, "#ffe093", 1.8)
    glow(g, 0, 37, 44, "#ffae374f")
  }
}

export interface PawnPose {
  readonly facing: Move
  readonly stretch: number
  readonly lift: number
  readonly time: number
  readonly scale: number
}

const visor = (g: G, dx: number, dy: number, time: number) => {
  const polished = radial(g, -8, -24, 40, "#fffee0", "#ffd67b", "#b56a26", "#5b3519")
  const glass = linear(g, 0, -18, 0, 3, "#45525c", "#162029", "#070c11", "#252124")
  disk(g, 1, -9, 26.6, "#26180d")
  disk(g, 0, -10, 25.4, polished)
  ring(g, 0, -10, 25.4, brass(g, 24), 1.7)
  mark(g, "M-21 -19 Q-16 -33 0 -33 Q-12 -31 -17 -19Z", "#fff8d1bf")
  at(g, dx * 6, dy * 3, () => {
    const width = 19 - Math.abs(dx) * 3
    box(g, -width - 1.5, -20, width * 2 + 3, 23, 10, "#eab86c")
    box(g, -width - 1.5, -21, width * 2 + 3, 22, 10, "#634524")
    box(g, -width, -19.5, width * 2, 19, 9, glass)
    const blink = Math.min(1, Math.abs(((time + 2190) % 4310) - 60) / 56)

    for (const direction of [-1, 1]) {
      const x = direction * 7 + dx * 2
      const y = dy - 10
      glow(g, x, y, 7, "#fff4b965")
      oval(g, x, y, 2.7, 1 + 3.8 * blink, "#ffefac")
      disk(g, x - 0.4, y - 0.9, 1.4, "#fff")
    }

    mark(g, "M-13 -16 Q-4 -20 9 -17 M-11 -4 H8", null, "#fff9e12e", 1)
  })

  for (const sign of [-1, 1]) {
    disk(g, sign * 25, -8, 5.3, "#52331c")
    disk(g, sign * 25, -9, 4.8, linear(g, 0, -14, 0, -4, "#fbe19a", "#a5642e"))
    screw(g, sign * 25, -9, 2.5)
  }

  box(g, -4, -39, 8, 5, 1, "#e2a958")
  box(g, -8, -42, 16, 5, 2, brass(g, 12))

  for (let i = -5; i <= 5; i += 2.5) {
    line(g, i, -41, i, -38, "#54341c")
  }
}

export const pawn = (g: G, pose: PawnPose) => {
  const [dx, dy] = MoveDelta[pose.facing]
  const { lift, scale, stretch, time } = pose
  shadow(g, 2, 30, 46 * scale, 19 * scale)
  at(g, 0, 33 - lift, () => {
    g.scale(scale / stretch, scale * stretch)
    g.translate(0, -33)
    const metal = linear(g, -32, 0, 32, 0, "#73471e", "#ffe49a", "#d99c49", "#ffcd69", "#9a5423", "#623717")
    oval(g, 0, 31, 32, 10, "#201712")
    box(g, -32, 25, 64, 9, 4, metal)
    oval(g, 0, 25, 32, 10, brass(g, 32))
    oval(g, 0, 24, 27, 8, "#392917")
    mark(g, "M -25 23 Q -14 11 -15 0 H 15 Q 14 11 25 23 Q 0 33 -25 23 Z", metal, "#533319", 1)
    oval(g, 0, 8, 21, 6.5, "#48301a")
    oval(g, 0, 6, 23, 7, metal)
    disk(g, 0, 20, 7.4, "#563419")
    disk(g, 0, 19, 6.2, "#f7dc8e")
    disk(g, 0, 19, 4.3, "#523715")
    line(g, 0, 19, -2, 16, "#fff8bf", 1.25)
    const angle = time / 1800
    line(g, 0, 19, 3.7 * Math.cos(angle), 19 + 3.7 * Math.sin(angle), "#fff8bf", 1.2)

    for (const sign of [-1, 1]) {
      at(
        g,
        sign * 23,
        12,
        () => {
          box(g, -5, -6, 10, 17, 4, "#2d1a0c")
          disk(g, 0, 0, 7, radial(g, -2, -3, 9, "#ffe68f", "#cf8b39", "#693819"))
          ring(g, 0, 0, 7, "#603a1f")
        },
        -sign * 0.43
      )
    }

    at(g, dx * 1.4, -1.3 + 1.1 * Math.cos(time / 530), () => {
      visor(g, dx, dy, time)
    })
  })
  at(
    g,
    dx * 42,
    dy * 43,
    () => {
      mark(g, "M -7 -3 L0 5 L7 -3 L0 -1 Z", "#ffdf91", "#291d12", 1.6)
    },
    Math.atan2(-dx, dy)
  )
}

const gear = (g: G, r: number, rotation: number) => {
  at(
    g,
    0,
    0,
    () => {
      const metal = brass(g, r)

      for (let i = 0; i < 10; i += 1) {
        at(
          g,
          0,
          0,
          () => {
            box(g, -r * 0.13, r * 0.64, r * 0.26, r * 0.36, 0.7, metal)
          },
          (i * tau) / 10
        )
      }

      disk(g, 0, 0, r * 0.72, metal)
      ring(g, 0, 0, r * 0.54, "#191d21", 1.6)
      disk(g, 0, 0, r * 0.25, "#242024")
    },
    rotation
  )
}

export const sentinel = (g: G, facing: Point, time: number, clamp: number) => {
  shadow(g, 3, 12, 51, 38)
  const [dx, dy] = facing
  at(
    g,
    0,
    0,
    () => {
      const patina = linear(g, -25, -30, 23, 28, "#b8c6ac", "#50837c", "#234341", "#577667")

      for (const side of [-1, 1]) {
        at(g, side * (31 + clamp * 3), -3, () => {
          chamfer(g, -8, -19, 16, 39, 4, patina)

          for (let j = -14; j <= 14; j += 7) {
            line(g, -8, j, 8, j, "#101619", 2.2)
          }

          at(g, 0, -10, () => {
            gear(g, 11, (side * time) / 900)
          })
        })
      }

      disk(g, 0, 0, 32, "#0d1115")
      disk(g, 0, 0, 30, patina)
      ring(g, 0, 0, 29, brass(g, 28), 2)
      ring(g, 0, 0, 24, "#102123", 2)
      ticks(g, 25, 24, 3, "#c5ab72", 1)
      at(g, 0, -10, () => {
        gear(g, 12, time / 700)
      })
      box(g, -24, 0, 48, 18, 7, "#080d10")
      mark(g, "M-19 5 L-4 9 L-10 14 L-17 12 Z M19 5 L4 9 L10 14 L17 12 Z", "#fa2542")
      line(g, -16, 8, -8, 10, "#ffddc9", 2)
      line(g, 16, 8, 8, 10, "#ffddc9", 2)

      for (const sign of [-1, 1]) {
        glow(g, sign * 11, 8, 23, "#ff122c86")
        at(
          g,
          sign * 17,
          19,
          () => {
            mark(g, "M-6 0 H6 L4 14 L0 20 L-4 14Z", steel(g, 14), "#100f16", 1)
          },
          sign * (0.6 - clamp * 0.55)
        )
      }

      mark(g, "M-6 27 L0 35 L6 27 Z", "#ff5e61")
    },
    Math.atan2(-dx, dy)
  )
}
