import * as fs from "node:fs/promises"
import * as path from "node:path"
import * as gifencModule from "gifenc"
import { ensureDir, generationNote, pickNonOverwritePath, versionNote } from "./output-image"
import { type Background, cutSheet, decodeRgba, type FrameCount, type RgbaImage, SHEET_LAYOUTS } from "./sprite-sheet"
import type { ImageGenerationDetails } from "./types"

// gifenc is CommonJS: Bun exposes its named exports, while Node's ESM loader only exposes the default export.
const gifenc: typeof gifencModule.default =
  "GIFEncoder" in (gifencModule as object) ? gifencModule : gifencModule.default

// All frames share one global palette, so colors do not flicker between frames.
export function encodeGif(frames: RgbaImage[], delay: number, transparent: boolean): Uint8Array {
  const { width, height } = frames[0]
  const pixels = new Uint8Array(frames.length * width * height * 4)
  frames.forEach((frame, index) => {
    pixels.set(frame.data, index * frame.data.length)
  })
  const format = transparent ? "rgba4444" : "rgb565"
  const palette = gifenc.quantize(pixels, 256, transparent ? { format, oneBitAlpha: true } : { format })
  const transparentIndex = transparent ? palette.findIndex((color) => color[3] === 0) : -1

  const encoder = gifenc.GIFEncoder()
  frames.forEach((frame, index) => {
    encoder.writeFrame(gifenc.applyPalette(frame.data, palette, format), width, height, {
      ...(index === 0 ? { palette, repeat: 0 } : {}),
      delay,
      transparent: transparentIndex >= 0,
      transparentIndex,
    })
  })
  encoder.finish()
  return encoder.bytes()
}

export type GifOptions = { frames: FrameCount; frameDuration: number; background: Background }

type GifSaveResult = { savedPath: string; versioned: boolean; sheetPath: string; message: string }

// Saves the sprite sheet next to the GIF as <name>-sheet.png before cutting it, so it survives a failed conversion.
// As with PNG output, avoiding an overwrite is best-effort.
export async function saveGeneratedGif(
  out: string,
  ctxDir: string,
  base64: string,
  options: GifOptions,
  details?: ImageGenerationDetails,
): Promise<GifSaveResult> {
  const requestedPath = path.isAbsolute(out) ? out : path.resolve(ctxDir, out)
  await ensureDir(path.dirname(requestedPath))
  const savedPath = await pickNonOverwritePath(requestedPath)
  const stem = path.basename(savedPath, path.extname(savedPath))
  const sheetPath = await pickNonOverwritePath(path.join(path.dirname(savedPath), `${stem}-sheet.png`))
  const png = Buffer.from(base64, "base64")
  await fs.writeFile(sheetPath, png)

  let sheet: RgbaImage
  let cut: ReturnType<typeof cutSheet>
  let gif: Uint8Array
  try {
    sheet = decodeRgba(png)
    cut = cutSheet(sheet, SHEET_LAYOUTS[options.frames], options.background)
    gif = encodeGif(cut.frames, options.frameDuration, cut.transparent)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(
      `Could not turn the generated sprite sheet into a GIF: ${reason}. The sprite sheet was saved to ${sheetPath}.`,
      { cause: error },
    )
  }
  await fs.writeFile(savedPath, gif)

  const count = cut.frames.length
  const { width, height } = cut.frames[0]
  const message = [
    `Generated a ${count}-frame looping GIF saved to ${savedPath}${versionNote(savedPath, requestedPath, "GIF")}.`,
    `Each frame is ${width}x${height} pixels and is shown for ${options.frameDuration} ms, so one loop lasts ${count * options.frameDuration} ms.`,
    `The sprite sheet it was cut from is saved to ${sheetPath}; it is ${sheet.width}x${sheet.height} pixels${generationNote(details)}.`,
    ...cut.warnings.map((warning) => `Warning: ${warning}`),
  ].join(" ")
  return { savedPath, versioned: savedPath !== requestedPath, sheetPath, message }
}
