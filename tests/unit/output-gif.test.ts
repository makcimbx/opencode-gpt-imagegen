import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { encodeGif, saveGeneratedGif } from "../../src/output-gif"
import type { RgbaImage } from "../../src/sprite-sheet"
import { type Box, CLEAR, PNG_BASE64, parseGif, type Rgba, spriteSheetPng } from "./fixtures"

const CENTERED: Box = { x: 5, y: 5, width: 10, height: 10 }

function shade(frame: number): Rgba {
  return [frame * 40, 0, 255 - frame * 40, 255]
}

// A 3x2 sheet of 20px cells, the layout for 6 frames.
function sheetBase64(options: { background?: Rgba; box?: (frame: number) => Box | undefined } = {}): string {
  const { background, box = () => CENTERED } = options
  return spriteSheetPng({ columns: 3, rows: 2, cell: 20, background, box, color: shade }).toString("base64")
}

function solidFrame(width: number, height: number, color: Rgba): RgbaImage {
  const data = new Uint8Array(width * height * 4)
  for (let i = 0; i < data.length; i += 4) data.set(color, i)
  return { width, height, data }
}

describe("encodeGif", () => {
  test("writes a looping GIF with one global palette and the frame delay", () => {
    const frames = [solidFrame(4, 3, [255, 0, 0, 255]), solidFrame(4, 3, [0, 0, 255, 255])]

    const gif = parseGif(encodeGif(frames, 120, false))

    expect([gif.width, gif.height]).toEqual([4, 3])
    expect(gif.globalColorTable).toBeGreaterThan(0)
    expect(gif.loopCount).toBe(0)
    expect(gif.frames).toHaveLength(2)
    for (const frame of gif.frames) {
      expect(frame).toMatchObject({ width: 4, height: 3, delay: 120, localColorTable: false })
      expect(frame.transparentIndex).toBeUndefined()
    }
  })

  test("marks a transparent palette entry and clears each frame before the next", () => {
    const frame = solidFrame(4, 3, [255, 0, 0, 255])
    frame.data.set(CLEAR, 0)

    const gif = parseGif(encodeGif([frame, frame], 80, true))

    for (const parsed of gif.frames) {
      expect(parsed.transparentIndex).toBeNumber()
      expect(parsed.disposal).toBe(2)
      expect(parsed.delay).toBe(80)
    }
  })
})

describe("saveGeneratedGif", () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "out-gif-"))
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  const options = { frames: 6, frameDuration: 120, background: "opaque" } as const

  test("saves the GIF and the sprite sheet next to it", async () => {
    const base64 = sheetBase64()

    const result = await saveGeneratedGif("nested/walk.gif", dir, base64, options, {
      quality: "low",
      outputTokens: 515,
    })

    expect(result.savedPath).toBe(path.join(dir, "nested", "walk.gif"))
    expect(result.sheetPath).toBe(path.join(dir, "nested", "walk-sheet.png"))
    expect(result.versioned).toBe(false)
    expect((await readFile(result.sheetPath)).toString("base64")).toBe(base64)
    const gif = parseGif(await readFile(result.savedPath))
    expect([gif.width, gif.height]).toEqual([20, 20])
    expect(gif.frames).toHaveLength(6)
    expect(gif.frames.every((frame) => frame.delay === 120)).toBe(true)
    expect(result.message).toBe(
      `Generated a 6-frame looping GIF saved to ${result.savedPath}. ` +
        "Each frame is 20x20 pixels and is shown for 120 ms, so one loop lasts 720 ms. " +
        `The sprite sheet it was cut from is saved to ${result.sheetPath}; ` +
        "it is 60x40 pixels (quality: low, output_tokens: 515).",
    )
  })

  test("honors an absolute output path verbatim", async () => {
    const out = path.join(dir, "absolute.gif")

    const result = await saveGeneratedGif(out, "/some/other/ctx", sheetBase64(), options)

    expect(result.savedPath).toBe(out)
    expect(existsSync(out)).toBe(true)
  })

  test("versions the GIF and names the sheet after the versioned GIF", async () => {
    const first = await saveGeneratedGif("walk.gif", dir, sheetBase64(), options)

    const second = await saveGeneratedGif("walk.gif", dir, sheetBase64(), options)

    expect(second.savedPath).toBe(path.join(dir, "walk-v2.gif"))
    expect(second.sheetPath).toBe(path.join(dir, "walk-v2-sheet.png"))
    expect(second.versioned).toBe(true)
    expect(second.message).toStartWith(
      `Generated a 6-frame looping GIF saved to ${second.savedPath} (the requested path ${first.savedPath} ` +
        "already existed; the new GIF was versioned to avoid overwriting it).",
    )
  })

  test("versions the sheet when only its path is taken", async () => {
    await writeFile(path.join(dir, "walk-sheet.png"), "occupied")

    const result = await saveGeneratedGif("walk.gif", dir, sheetBase64(), options)

    expect(result.savedPath).toBe(path.join(dir, "walk.gif"))
    expect(result.sheetPath).toBe(path.join(dir, "walk-sheet-v2.png"))
    expect(await readFile(path.join(dir, "walk-sheet.png"), "utf8")).toBe("occupied")
  })

  test("appends the sheet warnings to the message", async () => {
    const base64 = sheetBase64({ box: (frame) => (frame === 3 ? undefined : CENTERED) })

    const result = await saveGeneratedGif("walk.gif", dir, base64, options)

    expect(result.message).toEndWith("it is 60x40 pixels. Warning: Frame 4 looks empty.")
  })

  test("keeps the background transparent when asked to", async () => {
    const result = await saveGeneratedGif("slime.gif", dir, sheetBase64({ background: CLEAR }), {
      ...options,
      background: "transparent",
    })

    const gif = parseGif(await readFile(result.savedPath))
    expect(gif.frames.every((frame) => frame.transparentIndex !== undefined)).toBe(true)
    expect(result.message).not.toContain("Warning")
  })

  test("keeps the sprite sheet and names it when the GIF cannot be made", async () => {
    // PNG_BASE64 is enough for file-type, but its image data cannot be decoded.
    const sheetPath = path.join(dir, "walk-sheet.png")

    const error = await saveGeneratedGif("walk.gif", dir, PNG_BASE64, options).catch((reason: Error) => reason)

    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toStartWith("Could not turn the generated sprite sheet into a GIF: ")
    expect((error as Error).message).toEndWith(`. The sprite sheet was saved to ${sheetPath}.`)
    expect(existsSync(sheetPath)).toBe(true)
    expect(existsSync(path.join(dir, "walk.gif"))).toBe(false)
  })
})
