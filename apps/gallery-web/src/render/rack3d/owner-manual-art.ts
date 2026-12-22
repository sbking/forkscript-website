export const ownerCoverWidth = 768

export const ownerCoverHeight = 1024

const uprightScale = 1.545

const marginLeft = 96

const marginRight = 712

const spineWidth = 46

const bandTop = 622

const bandHeight = 72

const figureTop = bandTop + bandHeight

const palette = {
  stock: "#efe6d2",
  ink: "#24262a",
  signal: "#c44d26",
  prune: "#1b6e74",
  cloth: "#33322d",
  knockout: "#fff8ec",
} as const

const monoFace = '"IBM Plex Mono", ui-monospace, monospace'

interface Wordmark {
  readonly left: number
  readonly d: string
}

const brandWordmark: Wordmark = {
  left: 53,
  d: "M466 -579H199Q194 -579 194 -574V-418Q194 -413 199 -413H365Q370 -413 374 -410Q377 -406 377 -401V-304Q377 -299 374 -296Q370 -292 365 -292H199Q194 -292 194 -287V-12Q194 -7 190 -4Q187 0 182 0H65Q60 0 56 -4Q53 -7 53 -12V-688Q53 -693 56 -696Q60 -700 65 -700H466Q471 -700 474 -696Q478 -693 478 -688V-591Q478 -586 474 -582Q471 -579 466 -579ZM554 -217V-483Q554 -550 583 -601Q612 -652 664 -680Q717 -708 786 -708Q855 -708 908 -680Q961 -652 990 -601Q1019 -550 1019 -483V-217Q1019 -149 990 -98Q961 -47 908 -19Q855 9 786 9Q717 9 664 -19Q612 -47 583 -98Q554 -149 554 -217ZM878 -211V-487Q878 -532 853 -560Q828 -587 786 -587Q745 -587 720 -560Q695 -532 695 -487V-211Q695 -167 720 -140Q745 -112 786 -112Q828 -112 853 -140Q878 -167 878 -211ZM1452 -10 1351 -286Q1349 -290 1346 -290H1283Q1278 -290 1278 -285V-12Q1278 -7 1274 -4Q1271 0 1266 0H1149Q1144 0 1140 -4Q1137 -7 1137 -12V-688Q1137 -693 1140 -696Q1144 -700 1149 -700H1393Q1452 -700 1498 -674Q1544 -647 1569 -599Q1594 -551 1594 -489Q1594 -425 1566 -378Q1538 -331 1487 -308Q1482 -306 1484 -301L1598 -14Q1599 -12 1599 -9Q1599 0 1588 0H1466Q1455 0 1452 -10ZM1278 -574V-403Q1278 -398 1283 -398H1370Q1407 -398 1430 -422Q1453 -447 1453 -488Q1453 -530 1430 -554Q1407 -579 1370 -579H1283Q1278 -579 1278 -574ZM1704 -12V-688Q1704 -693 1708 -696Q1711 -700 1716 -700H1833Q1838 -700 1842 -696Q1845 -693 1845 -688V-422Q1845 -419 1848 -418Q1850 -417 1851 -420L2030 -692Q2035 -700 2044 -700H2173Q2180 -700 2182 -696Q2185 -692 2181 -686L1996 -399Q1995 -396 1996 -392L2192 -14Q2194 -10 2194 -8Q2194 0 2183 0H2055Q2046 0 2041 -9L1899 -283Q1898 -286 1896 -286Q1894 -286 1892 -283L1847 -218Q1845 -214 1845 -212V-12Q1845 -7 1842 -4Q1838 0 1833 0H1716Q1711 0 1708 -4Q1704 -7 1704 -12ZM2244 -188V-214Q2244 -219 2248 -222Q2251 -226 2256 -226H2371Q2376 -226 2380 -222Q2383 -219 2383 -214V-195Q2383 -160 2409 -136Q2435 -113 2479 -113Q2518 -113 2538 -133Q2559 -153 2559 -184Q2559 -207 2546 -224Q2533 -240 2510 -254Q2486 -269 2437 -294Q2377 -324 2339 -350Q2301 -376 2274 -417Q2247 -458 2247 -516Q2247 -574 2274 -618Q2302 -661 2352 -684Q2402 -708 2466 -708Q2533 -708 2585 -682Q2637 -657 2666 -611Q2695 -565 2695 -505V-485Q2695 -480 2692 -476Q2688 -473 2683 -473H2568Q2563 -473 2560 -476Q2556 -480 2556 -485V-503Q2556 -539 2531 -563Q2506 -587 2463 -587Q2427 -587 2406 -568Q2386 -550 2386 -517Q2386 -494 2398 -477Q2410 -460 2435 -444Q2460 -429 2511 -404L2532 -392Q2590 -360 2622 -336Q2655 -313 2677 -277Q2699 -241 2699 -190Q2699 -99 2638 -46Q2576 8 2474 8Q2405 8 2353 -16Q2301 -41 2272 -86Q2244 -130 2244 -188ZM2796 -212V-490Q2796 -555 2824 -604Q2853 -654 2905 -681Q2957 -708 3025 -708Q3093 -708 3145 -682Q3197 -655 3226 -607Q3254 -559 3254 -495V-490Q3254 -485 3250 -481Q3247 -477 3242 -477L3125 -472Q3113 -472 3113 -483V-496Q3113 -537 3089 -562Q3065 -587 3025 -587Q2985 -587 2961 -562Q2937 -537 2937 -496V-203Q2937 -162 2961 -138Q2985 -113 3025 -113Q3065 -113 3089 -138Q3113 -162 3113 -203V-216Q3113 -227 3125 -227L3242 -222Q3247 -222 3250 -218Q3254 -215 3254 -210V-207Q3254 -143 3226 -94Q3197 -45 3145 -18Q3093 8 3025 8Q2957 8 2905 -19Q2853 -46 2824 -96Q2796 -146 2796 -212ZM3683 -10 3582 -286Q3580 -290 3577 -290H3514Q3509 -290 3509 -285V-12Q3509 -7 3506 -4Q3502 0 3497 0H3380Q3375 0 3372 -4Q3368 -7 3368 -12V-688Q3368 -693 3372 -696Q3375 -700 3380 -700H3624Q3683 -700 3729 -674Q3775 -647 3800 -599Q3825 -551 3825 -489Q3825 -425 3797 -378Q3769 -331 3718 -308Q3713 -306 3715 -301L3829 -14Q3830 -12 3830 -9Q3830 0 3819 0H3697Q3686 0 3683 -10ZM3509 -574V-403Q3509 -398 3514 -398H3601Q3638 -398 3661 -422Q3684 -447 3684 -488Q3684 -530 3661 -554Q3638 -579 3601 -579H3514Q3509 -579 3509 -574ZM3935 -12V-688Q3935 -693 3938 -696Q3942 -700 3947 -700H4064Q4069 -700 4072 -696Q4076 -693 4076 -688V-12Q4076 -7 4072 -4Q4069 0 4064 0H3947Q3942 0 3938 -4Q3935 -7 3935 -12ZM4660 -486Q4660 -424 4634 -376Q4609 -329 4562 -303Q4516 -277 4456 -277H4348Q4343 -277 4343 -272V-12Q4343 -7 4340 -4Q4336 0 4331 0H4214Q4209 0 4206 -4Q4202 -7 4202 -12V-689Q4202 -694 4206 -698Q4209 -701 4214 -701H4456Q4516 -701 4562 -674Q4609 -647 4634 -598Q4660 -549 4660 -486ZM4519 -483Q4519 -527 4496 -553Q4472 -579 4433 -579H4348Q4343 -579 4343 -574V-394Q4343 -389 4348 -389H4433Q4472 -389 4496 -414Q4519 -440 4519 -483ZM5207 -688V-590Q5207 -585 5204 -582Q5200 -578 5195 -578H5043Q5038 -578 5038 -573V-12Q5038 -7 5034 -4Q5031 0 5026 0H4909Q4904 0 4900 -4Q4897 -7 4897 -12V-573Q4897 -578 4892 -578H4745Q4740 -578 4736 -582Q4733 -585 4733 -590V-688Q4733 -693 4736 -696Q4740 -700 4745 -700H5195Q5200 -700 5204 -696Q5207 -693 5207 -688Z",
}

const ownersWordmark: Wordmark = {
  left: 41,
  d: "M41 -217V-483Q41 -550 70 -601Q99 -652 152 -680Q204 -708 273 -708Q342 -708 395 -680Q448 -652 477 -601Q506 -550 506 -483V-217Q506 -149 477 -98Q448 -47 395 -19Q342 9 273 9Q204 9 152 -19Q99 -47 70 -98Q41 -149 41 -217ZM365 -211V-487Q365 -532 340 -560Q315 -587 273 -587Q232 -587 207 -560Q182 -532 182 -487V-211Q182 -167 207 -140Q232 -112 273 -112Q315 -112 340 -140Q365 -167 365 -211ZM718 -10 561 -687V-691Q561 -700 572 -700H695Q707 -700 708 -689L784 -305Q785 -302 787 -302Q789 -302 790 -305L863 -689Q864 -700 876 -700H987Q998 -700 1000 -689L1080 -305Q1081 -302 1083 -302Q1085 -302 1086 -305L1158 -689Q1159 -700 1171 -700H1289Q1302 -700 1299 -687L1153 -11Q1151 0 1140 0H1027Q1016 0 1014 -11L933 -413Q932 -416 930 -416Q928 -416 927 -413L854 -11Q853 0 841 0H731Q721 0 718 -10ZM1728 -700H1844Q1849 -700 1852 -696Q1856 -693 1856 -688V-12Q1856 -7 1852 -4Q1849 0 1844 0H1722Q1712 0 1708 -9L1517 -416Q1515 -419 1513 -419Q1511 -419 1511 -415L1512 -12Q1512 -7 1508 -4Q1505 0 1500 0H1384Q1379 0 1376 -4Q1372 -7 1372 -12V-688Q1372 -693 1376 -696Q1379 -700 1384 -700H1505Q1515 -700 1519 -691L1710 -284Q1712 -281 1714 -281Q1716 -281 1716 -285V-688Q1716 -693 1720 -696Q1723 -700 1728 -700ZM2373 -579H2105Q2100 -579 2100 -574V-418Q2100 -413 2105 -413H2272Q2277 -413 2280 -410Q2284 -406 2284 -401V-304Q2284 -299 2280 -296Q2277 -292 2272 -292H2105Q2100 -292 2100 -287V-126Q2100 -121 2105 -121H2373Q2378 -121 2382 -118Q2385 -114 2385 -109V-12Q2385 -7 2382 -4Q2378 0 2373 0H1971Q1966 0 1962 -4Q1959 -7 1959 -12V-688Q1959 -693 1962 -696Q1966 -700 1971 -700H2373Q2378 -700 2382 -696Q2385 -693 2385 -688V-591Q2385 -586 2382 -582Q2378 -579 2373 -579ZM2785 -10 2684 -286Q2682 -290 2679 -290H2616Q2611 -290 2611 -285V-12Q2611 -7 2608 -4Q2604 0 2599 0H2482Q2477 0 2474 -4Q2470 -7 2470 -12V-688Q2470 -693 2474 -696Q2477 -700 2482 -700H2726Q2785 -700 2831 -674Q2877 -647 2902 -599Q2927 -551 2927 -489Q2927 -425 2899 -378Q2871 -331 2820 -308Q2815 -306 2817 -301L2931 -14Q2932 -12 2932 -9Q2932 0 2921 0H2799Q2788 0 2785 -10ZM2611 -574V-403Q2611 -398 2616 -398H2703Q2740 -398 2763 -422Q2786 -447 2786 -488Q2786 -530 2763 -554Q2740 -579 2703 -579H2616Q2611 -579 2611 -574ZM3151 -686 3076 -484Q3073 -474 3062 -474H2974Q2960 -474 2963 -487L3011 -690Q3014 -700 3024 -700H3141Q3156 -700 3151 -686ZM3189 -188V-214Q3189 -219 3192 -222Q3196 -226 3201 -226H3316Q3321 -226 3324 -222Q3328 -219 3328 -214V-195Q3328 -160 3354 -136Q3380 -113 3424 -113Q3463 -113 3484 -133Q3504 -153 3504 -184Q3504 -207 3491 -224Q3478 -240 3454 -254Q3431 -269 3382 -294Q3322 -324 3284 -350Q3246 -376 3219 -417Q3192 -458 3192 -516Q3192 -574 3220 -618Q3247 -661 3297 -684Q3347 -708 3411 -708Q3478 -708 3530 -682Q3582 -657 3611 -611Q3640 -565 3640 -505V-485Q3640 -480 3636 -476Q3633 -473 3628 -473H3513Q3508 -473 3504 -476Q3501 -480 3501 -485V-503Q3501 -539 3476 -563Q3451 -587 3408 -587Q3372 -587 3352 -568Q3331 -550 3331 -517Q3331 -494 3343 -477Q3355 -460 3380 -444Q3405 -429 3456 -404L3477 -392Q3535 -360 3568 -336Q3600 -313 3622 -277Q3644 -241 3644 -190Q3644 -99 3582 -46Q3521 8 3419 8Q3350 8 3298 -16Q3246 -41 3218 -86Q3189 -130 3189 -188Z",
}

const manualWordmark: Wordmark = {
  left: 51,
  d: "M452 -700H568Q573 -700 576 -696Q580 -693 580 -688V-12Q580 -7 576 -4Q573 0 568 0H451Q446 0 442 -4Q439 -7 439 -12V-456Q439 -460 437 -460Q435 -461 433 -458L341 -306Q337 -298 327 -298H304Q294 -298 290 -306L198 -458Q196 -461 194 -460Q192 -460 192 -456V-12Q192 -7 188 -4Q185 0 180 0H63Q58 0 54 -4Q51 -7 51 -12V-688Q51 -693 54 -696Q58 -700 63 -700H179Q189 -700 193 -692L313 -495Q316 -489 319 -495L438 -692Q442 -700 452 -700ZM1040 -10 1017 -108Q1016 -112 1012 -112H825Q821 -112 820 -108L797 -10Q794 0 784 0H663Q650 0 653 -13L833 -690Q836 -700 847 -700H992Q1003 -700 1006 -690L1186 -13L1187 -9Q1187 0 1176 0H1054Q1043 0 1040 -10ZM852 -221H984Q986 -221 988 -222Q990 -224 989 -227L920 -517Q919 -521 917 -521Q915 -521 914 -517L847 -227Q846 -224 848 -222Q850 -221 852 -221ZM1617 -700H1733Q1738 -700 1742 -696Q1745 -693 1745 -688V-12Q1745 -7 1742 -4Q1738 0 1733 0H1611Q1601 0 1597 -9L1406 -416Q1404 -419 1402 -419Q1400 -419 1400 -415L1401 -12Q1401 -7 1398 -4Q1394 0 1389 0H1273Q1268 0 1264 -4Q1261 -7 1261 -12V-688Q1261 -693 1264 -696Q1268 -700 1273 -700H1394Q1404 -700 1408 -691L1599 -284Q1601 -281 1603 -281Q1605 -281 1605 -285V-688Q1605 -693 1608 -696Q1612 -700 1617 -700ZM1846 -215V-688Q1846 -693 1850 -696Q1853 -700 1858 -700H1975Q1980 -700 1984 -696Q1987 -693 1987 -688V-208Q1987 -165 2011 -139Q2035 -113 2075 -113Q2115 -113 2139 -139Q2163 -165 2163 -208V-688Q2163 -693 2166 -696Q2170 -700 2175 -700H2292Q2297 -700 2300 -696Q2304 -693 2304 -688V-215Q2304 -149 2276 -98Q2247 -48 2195 -20Q2143 8 2075 8Q2007 8 1955 -20Q1903 -48 1874 -98Q1846 -149 1846 -215ZM2744 -10 2721 -108Q2720 -112 2716 -112H2529Q2525 -112 2524 -108L2501 -10Q2498 0 2488 0H2367Q2354 0 2357 -13L2537 -690Q2540 -700 2551 -700H2696Q2707 -700 2710 -690L2890 -13L2891 -9Q2891 0 2880 0H2758Q2747 0 2744 -10ZM2556 -221H2688Q2690 -221 2692 -222Q2694 -224 2693 -227L2624 -517Q2623 -521 2621 -521Q2619 -521 2618 -517L2551 -227Q2550 -224 2552 -222Q2554 -221 2556 -221ZM2965 -12V-688Q2965 -693 2968 -696Q2972 -700 2977 -700H3094Q3099 -700 3102 -696Q3106 -693 3106 -688V-126Q3106 -121 3111 -121H3379Q3384 -121 3388 -118Q3391 -114 3391 -109V-12Q3391 -7 3388 -4Q3384 0 3379 0H2977Q2972 0 2968 -4Q2965 -7 2965 -12Z",
}

const createGrain = (seed: number) => {
  let state = seed

  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 899_999

    return state / 899_999
  }
}

const setWordmark = (
  ctx: CanvasRenderingContext2D,
  wordmark: Wordmark,
  baseline: number,
  size: number,
  color: string
) => {
  const fillPath = ctx.fill.bind(ctx)
  ctx.save()
  ctx.translate(marginLeft - wordmark.left * size, baseline)
  ctx.scale(size, size * uprightScale)
  ctx.fillStyle = color
  fillPath(new Path2D(wordmark.d))
  ctx.restore()
}

const inUprightFrame = (ctx: CanvasRenderingContext2D, top: number, draw: () => void) => {
  ctx.save()
  ctx.translate(0, top)
  ctx.scale(1, uprightScale)
  draw()
  ctx.restore()
}

const disc = (ctx: CanvasRenderingContext2D, x: number, y: number, radius: number) => {
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, Math.PI * 2)
}

const fibreTones = ["#fffaec70", "#8a744a24", "#b39a6a2e"] as const

const paintStock = (ctx: CanvasRenderingContext2D) => {
  const grain = createGrain(80_286)
  ctx.fillStyle = palette.stock
  ctx.fillRect(0, 0, ownerCoverWidth, ownerCoverHeight)

  for (let patch = 0; patch < 16; patch += 1) {
    const x = grain() * ownerCoverWidth
    const y = grain() * ownerCoverHeight
    const radius = 120 + grain() * 220
    const tint = patch % 2 === 0 ? "#c9b48a" : "#fffaf0"
    const cloud = ctx.createRadialGradient(x, y, 0, x, y, radius)
    cloud.addColorStop(0, `${tint}24`)
    cloud.addColorStop(1, `${tint}00`)
    ctx.fillStyle = cloud
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2)
  }

  ctx.lineCap = "round"

  for (const [index, tone] of fibreTones.entries()) {
    ctx.strokeStyle = tone
    ctx.lineWidth = 1 + index * 0.35
    ctx.beginPath()

    for (let fibre = 0; fibre < 320; fibre += 1) {
      const x = grain() * ownerCoverWidth
      const y = grain() * ownerCoverHeight
      const angle = grain() * Math.PI * 2
      const length = 7 + grain() * 21
      const bend = (grain() - 0.5) * 12
      const dx = Math.cos(angle) * length
      const dy = Math.sin(angle) * length
      ctx.moveTo(x, y)
      ctx.quadraticCurveTo(x + dx * 0.5 + bend, y + dy * 0.5 - bend, x + dx, y + dy)
    }

    ctx.stroke()
  }

  ctx.fillStyle = "#5c48261f"

  for (let speck = 0; speck < 900; speck += 1) {
    const size = 1 + grain() * 1.6
    ctx.fillRect(grain() * ownerCoverWidth, grain() * ownerCoverHeight, size, size)
  }
}

const paintRegistration = (ctx: CanvasRenderingContext2D) => {
  ctx.strokeStyle = palette.ink
  ctx.lineWidth = 2

  for (const top of [30, 994]) {
    inUprightFrame(ctx, top, () => {
      disc(ctx, 740, 0, 6)
      ctx.stroke()
      ctx.stroke(new Path2D("M728 0H752M740 -11V11"))
    })
  }
}

const paintTitle = (ctx: CanvasRenderingContext2D) => {
  setWordmark(ctx, brandWordmark, 146, 0.0943, palette.ink)
  inUprightFrame(ctx, 44, () => {
    ctx.strokeStyle = palette.signal
    ctx.lineWidth = 9
    ctx.lineCap = "butt"
    ctx.lineJoin = "miter"
    ctx.stroke(new Path2D("M610 33H646L676 8H712M646 33L676 58H712"))
  })
  ctx.fillStyle = palette.ink
  ctx.fillRect(marginLeft, 164, marginRight - marginLeft, 8)
  setWordmark(ctx, ownersWordmark, 383, 0.171, palette.ink)
  setWordmark(ctx, manualWordmark, 592, 0.171, palette.ink)
}

const paintBand = (ctx: CanvasRenderingContext2D) => {
  ctx.fillStyle = palette.signal
  ctx.fillRect(spineWidth, bandTop, ownerCoverWidth - spineWidth, bandHeight)
  ctx.fillStyle = palette.stock

  for (const [x, width] of [
    [648, 14],
    [674, 9],
    [695, 5],
  ] as const) {
    ctx.fillRect(x, bandTop, width, bandHeight)
  }

  inUprightFrame(ctx, bandTop + bandHeight / 2, () => {
    ctx.fillStyle = palette.knockout
    ctx.font = `600 29px ${monoFace}`
    ctx.textAlign = "left"
    ctx.textBaseline = "middle"
    ctx.fillText("MODEL FS-02 · VM REV 2.0", marginLeft, 1)
  })
}

const paintCells = (ctx: CanvasRenderingContext2D, y: number, written: number) => {
  ctx.lineWidth = 3

  for (const cell of [0, 1, 2]) {
    const x = 462 + cell * 24
    ctx.fillStyle = cell === written ? palette.signal : palette.stock
    ctx.strokeStyle = palette.ink
    ctx.fillRect(x, y - 8, 16, 16)
    ctx.strokeRect(x, y - 8, 16, 16)
  }
}

const cross = (x: number, y: number, size: number) =>
  new Path2D(`M${x - size} ${y - size}L${x + size} ${y + size}M${x + size} ${y - size}L${x - size} ${y + size}`)

const paintTraces = (ctx: CanvasRenderingContext2D) => {
  ctx.lineCap = "butt"
  ctx.lineJoin = "miter"
  ctx.lineWidth = 6
  ctx.strokeStyle = palette.signal
  ctx.stroke(new Path2D("M372 100L424 42H596M372 100H596"))
  ctx.strokeStyle = palette.prune
  ctx.setLineDash([14, 7])
  ctx.stroke(new Path2D("M372 100L424 158H508"))
  ctx.setLineDash([])
  ctx.stroke(cross(520, 158, 8))
  ctx.strokeStyle = palette.ink
  ctx.stroke(new Path2D("M114 100H362"))
  ctx.lineWidth = 3
  ctx.stroke(new Path2D("M160 92V108M210 92V108M260 92V108M310 92V108"))
}

const paintTerminals = (ctx: CanvasRenderingContext2D) => {
  ctx.lineWidth = 5
  ctx.strokeStyle = palette.ink
  ctx.fillStyle = palette.stock
  disc(ctx, 105, 100, 8)
  ctx.fill()
  ctx.stroke()
  disc(ctx, 372, 100, 13)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = palette.ink
  ctx.fillRect(367, 94, 3.5, 12)
  ctx.fillRect(373.5, 94, 3.5, 12)
  ctx.fillStyle = palette.signal

  for (const y of [42, 100]) {
    disc(ctx, 602, y, 9)
    ctx.fill()
    ctx.stroke()
  }
}

const paintFigureText = (ctx: CanvasRenderingContext2D) => {
  ctx.textAlign = "left"
  ctx.textBaseline = "alphabetic"
  ctx.fillStyle = palette.ink
  ctx.font = `600 27px ${monoFace}`
  ctx.fillText("code → Fx.pick()", marginLeft, 78)
  ctx.font = `600 23px ${monoFace}`
  ctx.fillText("fork A", 624, 50)
  ctx.fillText("fork B", 624, 108)
  ctx.fillStyle = palette.prune
  ctx.fillText("prune", 540, 166)
}

const paintLegend = (ctx: CanvasRenderingContext2D) => {
  ctx.font = `500 17px ${monoFace}`
  ctx.fillStyle = palette.ink
  ctx.fillText("pause", 116, 196)
  ctx.fillText("resume", 218, 196)
  ctx.fillText("prune", 330, 196)
  ctx.textAlign = "right"
  ctx.fillText("FIG. 1", marginRight, 196)
  ctx.lineWidth = 3
  ctx.strokeStyle = palette.ink
  disc(ctx, 102, 190, 6)
  ctx.stroke()
  ctx.fillStyle = palette.signal
  disc(ctx, 204, 190, 6)
  ctx.fill()
  ctx.strokeStyle = palette.prune
  ctx.stroke(cross(316, 190, 5))
}

const paintFigure = (ctx: CanvasRenderingContext2D) => {
  inUprightFrame(ctx, figureTop, () => {
    paintTraces(ctx)
    paintCells(ctx, 42, 2)
    paintCells(ctx, 100, 1)
    paintTerminals(ctx)
    paintFigureText(ctx)
    paintLegend(ctx)
  })
}

const paintStaple = (ctx: CanvasRenderingContext2D, y: number) => {
  ctx.fillStyle = "#0000008c"
  ctx.fillRect(23, y + 3, 8, 72)
  const steel = ctx.createLinearGradient(19, 0, 28, 0)
  steel.addColorStop(0, "#74777a")
  steel.addColorStop(0.42, "#fbfbf7")
  steel.addColorStop(1, "#83868a")
  ctx.fillStyle = steel
  ctx.fillRect(19, y, 9, 72)
  ctx.fillStyle = "#15140f"
  ctx.fillRect(18, y - 4, 11, 5)
  ctx.fillRect(18, y + 71, 11, 5)
}

const paintSpine = (ctx: CanvasRenderingContext2D) => {
  ctx.fillStyle = palette.cloth
  ctx.fillRect(0, 0, spineWidth, ownerCoverHeight)
  ctx.fillStyle = "#fff6dc12"

  for (let y = 0; y < ownerCoverHeight; y += 6) {
    ctx.fillRect(0, y, spineWidth, 2)
  }

  ctx.fillStyle = "#00000030"

  for (let x = 0; x < spineWidth; x += 5) {
    ctx.fillRect(x, 0, 1.5, ownerCoverHeight)
  }

  const hinge = ctx.createLinearGradient(spineWidth, 0, spineWidth + 20, 0)
  hinge.addColorStop(0, "#3c2a1259")
  hinge.addColorStop(1, "#3c2a1200")
  ctx.fillStyle = hinge
  ctx.fillRect(spineWidth, 0, 20, ownerCoverHeight)
  paintStaple(ctx, 236)
  paintStaple(ctx, 716)
}

const wornEdges = [
  { from: [0, 0], to: [0, 30] },
  { from: [0, ownerCoverHeight], to: [0, ownerCoverHeight - 34] },
  { from: [ownerCoverWidth, 0], to: [ownerCoverWidth - 26, 0] },
] as const

const paintWear = (ctx: CanvasRenderingContext2D) => {
  const grain = createGrain(1983)

  for (const { from, to } of wornEdges) {
    const edge = ctx.createLinearGradient(from[0], from[1], to[0], to[1])
    edge.addColorStop(0, "#6f522838")
    edge.addColorStop(0.4, "#6f522814")
    edge.addColorStop(1, "#6f522800")
    ctx.fillStyle = edge
    ctx.fillRect(0, 0, ownerCoverWidth, ownerCoverHeight)
  }

  ctx.fillStyle = "#fffaf0a8"

  for (let nick = 0; nick < 46; nick += 1) {
    const depth = 2 + grain() * grain() * 15
    ctx.fillRect(ownerCoverWidth - depth, grain() * ownerCoverHeight, depth, 2 + grain() * 6)
  }

  for (const y of [0, ownerCoverHeight]) {
    const corner = ctx.createRadialGradient(ownerCoverWidth, y, 0, ownerCoverWidth, y, 46)
    corner.addColorStop(0, "#fffaf0d9")
    corner.addColorStop(0.45, "#fffaf04d")
    corner.addColorStop(1, "#fffaf000")
    ctx.fillStyle = corner
    ctx.fillRect(ownerCoverWidth - 46, y === 0 ? 0 : y - 46, 46, 46)
  }
}

export const paintOwnerManualCover = (ctx: CanvasRenderingContext2D): void => {
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, ownerCoverWidth, ownerCoverHeight)
  ctx.clip()
  paintStock(ctx)
  paintTitle(ctx)
  paintBand(ctx)
  paintFigure(ctx)
  paintRegistration(ctx)
  paintSpine(ctx)
  paintWear(ctx)
  ctx.restore()
}
