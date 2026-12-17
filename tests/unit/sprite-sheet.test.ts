import { describe, expect, test } from "bun:test"
import { encode } from "fast-png"
import {
  type Background,
  buildSheetPrompt,
  cellSize,
  cutSheet,
  decodeRgba,
  FRAME_COUNTS,
  type RgbaImage,
  SHEET_LAYOUTS,
} from "../../src/sprite-sheet"
import { type Box, CLEAR, encodePng, type Rgba, spriteSheetPng } from "./fixtures"

const GRID = { columns: 3, rows: 2 }
const CELL = 20
const CENTERED: Box = { x: 5, y: 5, width: 10, height: 10 }

function shade(frame: number): Rgba {
  return [frame * 40, 0, 255 - frame * 40, 255]
}

function pixelAt(image: RgbaImage, x: number, y: number): number[] {
  const i = (y * image.width + x) * 4
  return Array.from(image.data.subarray(i, i + 4))
}

function cut(png: Buffer, background: Background = "opaque") {
  return cutSheet(decodeRgba(png), GRID, background)
}

function sheet(box: (frame: number) => Box | undefined, background?: Rgba): Buffer {
  return spriteSheetPng({ ...GRID, cell: CELL, box, color: shade, background })
}

describe("SHEET_LAYOUTS", () => {
  test("fills a supported size with one square cell per frame", () => {
    for (const count of FRAME_COUNTS) {
      const layout = SHEET_LAYOUTS[count]
      const cell = cellSize(layout)

      expect(layout.columns * layout.rows).toBe(count)
      expect(cell.width).toBe(cell.height)
    }
    expect(FRAME_COUNTS.map((count) => cellSize(SHEET_LAYOUTS[count]).width)).toEqual([627, 512, 418, 362])
  })
})

describe("buildSheetPrompt", () => {
  test("describes the animation, the grid and a flat background", () => {
    const prompt = buildSheetPrompt("a fox walking", 6, "opaque")

    expect(prompt).toStartWith("A single animation sprite sheet for a seamless looping GIF. Animation: a fox walking.")
    expect(prompt).toContain(
      "exactly 6 sequential frames arranged in a 3-column by 2-row grid, read left to right, then top to bottom.",
    )
    expect(prompt).toContain("Every cell has identical dimensions (512x512 pixels).")
    expect(prompt).toContain("white unless the animation names another color")
    expect(prompt).toEndWith("No borders, no gutters, no grid lines, no frame numbers, no text, no shadows.")
  })

  test("keeps the animation's own closing punctuation", () => {
    expect(buildSheetPrompt("  a fox walking!  ", 4, "opaque")).toContain("Animation: a fox walking! Layout:")
  })

  test("asks for a transparent background", () => {
    const prompt = buildSheetPrompt("a slime bouncing", 9, "transparent")

    expect(prompt).toContain("Transparent background in every cell.")
    expect(prompt).not.toContain("white")
  })
})

describe("decodeRgba", () => {
  test("adds an opaque alpha channel to RGB pixels", () => {
    const png = encode({ width: 2, height: 1, data: new Uint8Array([10, 20, 30, 40, 50, 60]), channels: 3, depth: 8 })

    expect(decodeRgba(png)).toEqual({ width: 2, height: 1, data: new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255]) })
  })

  test("expands gray and alpha pixels", () => {
    const png = encode({ width: 2, height: 1, data: new Uint8Array([90, 255, 200, 0]), channels: 2, depth: 8 })

    expect(decodeRgba(png).data).toEqual(new Uint8Array([90, 90, 90, 255, 200, 200, 200, 0]))
  })

  test("reduces 16-bit channels to 8 bits", () => {
    const png = encode({
      width: 1,
      height: 1,
      data: new Uint16Array([0xffff, 0x8000, 0x01ff, 0xffff]),
      channels: 4,
      depth: 16,
    })

    expect(decodeRgba(png).data).toEqual(new Uint8Array([255, 128, 1, 255]))
  })
})

describe("cutSheet", () => {
  test("cuts the grid into frames left to right, then top to bottom", () => {
    const result = cut(sheet(() => CENTERED))

    expect(result.transparent).toBe(false)
    expect(result.warnings).toEqual([])
    expect(result.frames).toHaveLength(6)
    result.frames.forEach((frame, index) => {
      expect([frame.width, frame.height]).toEqual([CELL, CELL])
      expect(pixelAt(frame, 10, 10)).toEqual(shade(index))
      expect(pixelAt(frame, 0, 0)).toEqual([255, 255, 255, 255])
    })
  })

  test("rounds the cell origins so a sheet 1px larger than the grid still splits evenly", () => {
    // Each pixel stores its own coordinates, so a frame's first pixel shows where its cell starts.
    const png = encodePng(61, 41, (x, y) => [x, y, 0, 255])

    const result = cut(png)

    expect(result.frames.map((frame) => [frame.width, frame.height])).toEqual(Array(6).fill([20, 20]))
    expect(result.frames.map((frame) => pixelAt(frame, 0, 0).slice(0, 2))).toEqual([
      [0, 0],
      [20, 0],
      [41, 0],
      [0, 21],
      [20, 21],
      [41, 21],
    ])
  })

  test("warns about a frame whose subject touches the edge of its cell", () => {
    const result = cut(sheet((frame) => (frame === 1 ? { x: 12, y: 5, width: 8, height: 10 } : CENTERED)))

    expect(result.warnings).toEqual([
      "Frame 2 touches the edge of its cell, so the subject may be cut off or include part of a neighboring frame.",
    ])
  })

  test("lists every frame whose subject touches the edge of its cell", () => {
    const result = cut(
      sheet((frame) => {
        if (frame === 1) return { x: 0, y: 5, width: 8, height: 10 }
        if (frame === 4) return { x: 5, y: 12, width: 10, height: 8 }
        return CENTERED
      }),
    )

    expect(result.warnings).toEqual([
      "Frames 2 and 5 touch the edges of their cells, so the subject may be cut off or include parts of neighboring frames.",
    ])
  })

  test("warns about empty frames", () => {
    const result = cut(sheet((frame) => (frame === 2 || frame === 4 ? undefined : CENTERED)))

    expect(result.warnings).toEqual(["Frames 3 and 5 look empty."])
  })

  test("warns once when every frame is empty", () => {
    const result = cut(sheet(() => undefined))

    expect(result.warnings).toEqual(["Frames 1, 2, 3, 4, 5 and 6 look empty."])
  })

  test("warns when the sheet repeats a shorter cycle", () => {
    // Frames 4 to 6 repeat frames 1 to 3, which do not overlap each other.
    const result = cut(sheet((frame) => ({ x: 1 + 6 * (frame % 3), y: 5, width: 6, height: 10 })))

    expect(result.warnings).toEqual([
      "The sheet repeats the same 3-frame cycle 2 times, so the GIF has only 3 distinct frames.",
    ])
  })

  test("does not count a subtle animation with an unchanged silhouette as a repeat", () => {
    const result = cut(sheet(() => CENTERED))

    expect(result.warnings).toEqual([])
  })

  test("skips the checks when the background is not a flat color", () => {
    const png = encodePng(60, 40, (x, y) => [(x * 37 + y * 91) % 256, (x * 53) % 256, (y * 17) % 256, 255])

    const result = cut(png)

    expect(result.frames).toHaveLength(6)
    expect(result.warnings).toEqual([
      "The background is not a plain flat color, so the frames were not checked for cut-off, empty or repeated frames.",
    ])
  })

  test("makes every pixel fully transparent or fully opaque for a transparent GIF", () => {
    const halo: Rgba = [255, 255, 255, 30]
    const png = spriteSheetPng({
      ...GRID,
      cell: CELL,
      background: halo,
      box: () => CENTERED,
      color: () => [200, 0, 0, 200],
    })

    const result = cut(png, "transparent")

    expect(result.transparent).toBe(true)
    expect(result.warnings).toEqual([])
    expect(pixelAt(result.frames[0], 0, 0)).toEqual([0, 0, 0, 0])
    expect(pixelAt(result.frames[0], 10, 10)).toEqual([200, 0, 0, 255])
  })

  test("keeps an opaque GIF and warns when a transparent sheet comes back without transparency", () => {
    const result = cut(
      sheet(() => CENTERED),
      "transparent",
    )

    expect(result.transparent).toBe(false)
    expect(result.warnings).toEqual([
      "The backend returned the sprite sheet without transparency, so the GIF has an opaque background.",
    ])
  })

  test("flattens transparent pixels over white for an opaque GIF", () => {
    const result = cut(sheet(() => CENTERED, CLEAR))

    expect(result.transparent).toBe(false)
    expect(result.warnings).toEqual([])
    expect(pixelAt(result.frames[0], 0, 0)).toEqual([255, 255, 255, 255])
  })

  test("rejects a sheet too small for the grid", () => {
    const png = encodePng(2, 2, () => [0, 0, 0, 255])

    expect(() => cut(png)).toThrow("the sprite sheet is 2x2 pixels, too small for a 3x2 grid")
  })
})
