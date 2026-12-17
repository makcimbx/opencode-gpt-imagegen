import { convertIndexedToRgb, decode } from "fast-png"
import type { PixelSize } from "./output-image"
import type { ImageSize } from "./size"

export const FRAME_COUNTS = [4, 6, 9, 12] as const
export type FrameCount = (typeof FRAME_COUNTS)[number]
export type Background = "opaque" | "transparent"

export type GridLayout = { columns: number; rows: number }
type SheetLayout = GridLayout & { size: ImageSize }

// Each layout fills one of the supported image sizes with square cells.
// Sixteen frames are left out: in testing, the model drew an 8-frame cycle twice instead.
export const SHEET_LAYOUTS: Record<FrameCount, SheetLayout> = {
  4: { columns: 2, rows: 2, size: "1254x1254" },
  6: { columns: 3, rows: 2, size: "1536x1024" },
  9: { columns: 3, rows: 3, size: "1254x1254" },
  12: { columns: 4, rows: 3, size: "1448x1086" },
}

export function cellSize({ columns, rows, size }: SheetLayout): PixelSize {
  const [width, height] = size.split("x").map(Number)
  return { width: Math.floor(width / columns), height: Math.floor(height / rows) }
}

function asSentence(text: string): string {
  const trimmed = text.trim()
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`
}

export function buildSheetPrompt(animation: string, frames: FrameCount, background: Background): string {
  const layout = SHEET_LAYOUTS[frames]
  const cell = cellSize(layout)
  return [
    "A single animation sprite sheet for a seamless looping GIF.",
    `Animation: ${asSentence(animation)}`,
    `Layout: exactly ${frames} sequential frames arranged in a ${layout.columns}-column by ${layout.rows}-row grid, read left to right, then top to bottom.`,
    `Every cell has identical dimensions (${cell.width}x${cell.height} pixels).`,
    "Each frame shows the next phase of a single motion cycle; the cycle is not repeated within the sheet, and the last frame transitions smoothly back to the first.",
    "In every frame the subject has the same size, design and colors and stays fully inside its cell with a clear margin on every side.",
    "Unless the animation itself moves the subject, it stays at the same place in its cell, on the same ground line when it stands on the ground; the camera is fixed.",
    background === "transparent"
      ? "Transparent background in every cell."
      : "Plain flat background in every cell, the same color in every frame: white unless the animation names another color.",
    "No borders, no gutters, no grid lines, no frame numbers, no text, no shadows.",
  ].join(" ")
}

// 8-bit RGBA pixels, row by row.
export type RgbaImage = { width: number; height: number; data: Uint8Array }

export function decodeRgba(png: Uint8Array): RgbaImage {
  const decoded = decode(png)
  const { width, height } = decoded
  const pixelCount = width * height
  let source: ArrayLike<number> = decoded.data
  let channels = decoded.channels
  let shift = 0
  if (decoded.palette) {
    source = convertIndexedToRgb(decoded)
    channels = source.length / pixelCount
  } else if (decoded.depth === 16) {
    shift = 8
  } else if (decoded.depth !== 8) {
    throw new Error(`unsupported PNG bit depth ${decoded.depth}`)
  }
  const data = new Uint8Array(pixelCount * 4)
  for (let p = 0; p < pixelCount; p++) {
    const s = p * channels
    const d = p * 4
    if (channels <= 2) {
      const gray = source[s] >> shift
      data[d] = gray
      data[d + 1] = gray
      data[d + 2] = gray
      data[d + 3] = channels === 2 ? source[s + 1] >> shift : 255
    } else {
      data[d] = source[s] >> shift
      data[d + 1] = source[s + 1] >> shift
      data[d + 2] = source[s + 2] >> shift
      data[d + 3] = channels === 4 ? source[s + 3] >> shift : 255
    }
  }
  return { width, height, data }
}

// These thresholds were tuned on sprite sheets from the Codex backend.
// A pixel belongs to the subject when one of its channels differs from the background color by more than this.
const FOREGROUND_DIFFERENCE = 48
// GIF has no partial transparency: alpha at or above this becomes opaque, anything below fully transparent.
const ALPHA_THRESHOLD = 128
// The background counts as flat when this share of the sheet's outer edge matches its median color.
const FLAT_BACKGROUND_SHARE = 0.9
// A frame touches an edge of its cell when the subject covers more than this share of that edge.
const EDGE_SHARE = 0.005
// A frame looks empty when the subject covers less than this share of it.
const EMPTY_SHARE = 0.001
// Frames one period apart repeat when the silhouettes of every such pair overlap at least this much,
// and clearly more than neighboring frames do, so that a subtle animation does not count as a repeat.
const REPEAT_OVERLAP = 0.9
const REPEAT_MARGIN = 0.05

type Mask = Uint8Array

function hasTransparentPixels({ data }: RgbaImage): boolean {
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < ALPHA_THRESHOLD) return true
  }
  return false
}

function binarizeAlpha(image: RgbaImage): { image: RgbaImage; mask: Mask } {
  const data = new Uint8Array(image.data)
  const mask = new Uint8Array(image.width * image.height)
  for (let p = 0; p < mask.length; p++) {
    const i = p * 4
    if (data[i + 3] < ALPHA_THRESHOLD) {
      data.fill(0, i, i + 4)
    } else {
      data[i + 3] = 255
      mask[p] = 1
    }
  }
  return { image: { ...image, data }, mask }
}

function flattenOverWhite(image: RgbaImage): RgbaImage {
  const data = new Uint8Array(image.data)
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3]
    if (alpha === 255) continue
    for (let k = 0; k < 3; k++) {
      data[i + k] = Math.round((data[i + k] * alpha + 255 * (255 - alpha)) / 255)
    }
    data[i + 3] = 255
  }
  return { ...image, data }
}

function outerEdgePixels({ width, height }: RgbaImage): number[] {
  const pixels: number[] = []
  for (let x = 0; x < width; x++) pixels.push(x, (height - 1) * width + x)
  for (let y = 1; y < height - 1; y++) pixels.push(y * width, y * width + width - 1)
  return pixels
}

function medianColor({ data }: RgbaImage, pixels: number[]): number[] {
  return [0, 1, 2].map((channel) => {
    const histogram = new Uint32Array(256)
    for (const p of pixels) histogram[data[p * 4 + channel]]++
    let seen = 0
    for (let value = 0; value < 256; value++) {
      seen += histogram[value]
      if (seen * 2 >= pixels.length) return value
    }
    return 255
  })
}

function differsFrom(data: Uint8Array, i: number, color: number[]): boolean {
  return (
    Math.abs(data[i] - color[0]) > FOREGROUND_DIFFERENCE ||
    Math.abs(data[i + 1] - color[1]) > FOREGROUND_DIFFERENCE ||
    Math.abs(data[i + 2] - color[2]) > FOREGROUND_DIFFERENCE
  )
}

function backgroundMask(image: RgbaImage): { mask: Mask; flat: boolean } {
  const edge = outerEdgePixels(image)
  const color = medianColor(image, edge)
  const matching = edge.filter((p) => !differsFrom(image.data, p * 4, color)).length
  const mask = new Uint8Array(image.width * image.height)
  for (let p = 0; p < mask.length; p++) {
    if (differsFrom(image.data, p * 4, color)) mask[p] = 1
  }
  return { mask, flat: matching >= edge.length * FLAT_BACKGROUND_SHARE }
}

type Frame = { image: RgbaImage; mask: Mask }

// Cuts a fixed grid. The cell origins are rounded, so an edge 1px off from the requested size still splits evenly.
function sliceFrames(sheet: RgbaImage, mask: Mask, { columns, rows }: GridLayout): Frame[] {
  const width = Math.floor(sheet.width / columns)
  const height = Math.floor(sheet.height / rows)
  if (width === 0 || height === 0) {
    throw new Error(
      `the sprite sheet is ${sheet.width}x${sheet.height} pixels, too small for a ${columns}x${rows} grid`,
    )
  }
  const frames: Frame[] = []
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const x0 = Math.round((column * sheet.width) / columns)
      const y0 = Math.round((row * sheet.height) / rows)
      const data = new Uint8Array(width * height * 4)
      const frameMask = new Uint8Array(width * height)
      for (let y = 0; y < height; y++) {
        const start = (y0 + y) * sheet.width + x0
        data.set(sheet.data.subarray(start * 4, (start + width) * 4), y * width * 4)
        frameMask.set(mask.subarray(start, start + width), y * width)
      }
      frames.push({ image: { width, height, data }, mask: frameMask })
    }
  }
  return frames
}

function countLine(mask: Mask, start: number, step: number, length: number): number {
  let count = 0
  for (let i = 0; i < length; i++) count += mask[start + i * step]
  return count
}

function touchesEdge({ image: { width, height }, mask }: Frame): boolean {
  return (
    countLine(mask, 0, 1, width) > width * EDGE_SHARE ||
    countLine(mask, (height - 1) * width, 1, width) > width * EDGE_SHARE ||
    countLine(mask, 0, width, height) > height * EDGE_SHARE ||
    countLine(mask, width - 1, width, height) > height * EDGE_SHARE
  )
}

function isEmpty({ mask }: Frame): boolean {
  return countLine(mask, 0, 1, mask.length) < mask.length * EMPTY_SHARE
}

function overlap(a: Mask, b: Mask): number {
  let intersection = 0
  let union = 0
  for (let i = 0; i < a.length; i++) {
    if (a[i] | b[i]) {
      union++
      intersection += a[i] & b[i]
    }
  }
  return union === 0 ? 1 : intersection / union
}

// Returns the shortest period, shorter than the sheet, after which the frames repeat.
function repeatedPeriod(masks: Mask[]): number | undefined {
  const count = masks.length
  const neighbors = masks.reduce((sum, mask, i) => sum + overlap(mask, masks[(i + 1) % count]), 0) / count
  for (let period = 2; period < count; period++) {
    if (count % period !== 0) continue
    let lowest = 1
    for (let i = 0; i + period < count; i++) lowest = Math.min(lowest, overlap(masks[i], masks[i + period]))
    if (lowest >= REPEAT_OVERLAP && lowest >= neighbors + REPEAT_MARGIN) return period
  }
  return undefined
}

function frameList(indices: number[]): string {
  const numbers = indices.map((index) => String(index + 1))
  return numbers.length === 1 ? numbers[0] : `${numbers.slice(0, -1).join(", ")} and ${numbers.at(-1)}`
}

function checkFrames(frames: Frame[]): string[] {
  const warnings: string[] = []
  const indicesWhere = (test: (frame: Frame) => boolean) =>
    frames.flatMap((frame, index) => (test(frame) ? [index] : []))

  const empty = indicesWhere(isEmpty)
  const touching = indicesWhere((frame) => !isEmpty(frame) && touchesEdge(frame))
  if (touching.length === 1) {
    warnings.push(
      `Frame ${frameList(touching)} touches the edge of its cell, so the subject may be cut off or include part of a neighboring frame.`,
    )
  } else if (touching.length > 1) {
    warnings.push(
      `Frames ${frameList(touching)} touch the edges of their cells, so the subject may be cut off or include parts of neighboring frames.`,
    )
  }
  if (empty.length === 1) warnings.push(`Frame ${frameList(empty)} looks empty.`)
  else if (empty.length > 1) warnings.push(`Frames ${frameList(empty)} look empty.`)

  const period = empty.length === frames.length ? undefined : repeatedPeriod(frames.map((frame) => frame.mask))
  if (period) {
    warnings.push(
      `The sheet repeats the same ${period}-frame cycle ${frames.length / period} times, so the GIF has only ${period} distinct frames.`,
    )
  }
  return warnings
}

export type CutSheet = { frames: RgbaImage[]; transparent: boolean; warnings: string[] }

export function cutSheet(sheet: RgbaImage, layout: GridLayout, background: Background): CutSheet {
  const warnings: string[] = []
  const transparent = background === "transparent" && hasTransparentPixels(sheet)
  if (background === "transparent" && !transparent) {
    warnings.push("The backend returned the sprite sheet without transparency, so the GIF has an opaque background.")
  }

  let frames: Frame[]
  if (transparent) {
    const { image, mask } = binarizeAlpha(sheet)
    frames = sliceFrames(image, mask, layout)
    warnings.push(...checkFrames(frames))
  } else {
    const image = flattenOverWhite(sheet)
    const { mask, flat } = backgroundMask(image)
    frames = sliceFrames(image, mask, layout)
    if (flat) {
      warnings.push(...checkFrames(frames))
    } else {
      warnings.push(
        "The background is not a plain flat color, so the frames were not checked for cut-off, empty or repeated frames.",
      )
    }
  }
  return { frames: frames.map((frame) => frame.image), transparent, warnings }
}
