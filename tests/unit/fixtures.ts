import { encode } from "fast-png"

// A 1x1 transparent PNG, recognized by file-type from its header bytes.
export const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="

export const PNG_BUFFER = Buffer.from(PNG_BASE64, "base64")

export function pngDataUrl(buf: Buffer): string {
  return `data:image/png;base64,${buf.toString("base64")}`
}

export type Rgba = [number, number, number, number]

export function encodePng(width: number, height: number, pixel: (x: number, y: number) => Rgba): Buffer<ArrayBuffer> {
  const data = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.set(pixel(x, y), (y * width + x) * 4)
  }
  return Buffer.copyBytesFrom(encode({ width, height, data, channels: 4, depth: 8 }))
}

export type Box = { x: number; y: number; width: number; height: number }

export const WHITE: Rgba = [255, 255, 255, 255]
export const CLEAR: Rgba = [0, 0, 0, 0]

// A sprite sheet of square cells on a flat white or transparent background.
// box(frame) places the frame's subject relative to its cell, and color(frame) fills it.
export function spriteSheetPng(options: {
  columns: number
  rows: number
  cell: number
  background?: Rgba
  box: (frame: number) => Box | undefined
  color?: (frame: number) => Rgba
}): Buffer<ArrayBuffer> {
  const { columns, rows, cell, background = WHITE, box, color = () => [0, 0, 0, 255] } = options
  return encodePng(columns * cell, rows * cell, (x, y) => {
    const frame = Math.floor(y / cell) * columns + Math.floor(x / cell)
    const subject = box(frame)
    const cx = x % cell
    const cy = y % cell
    const inside =
      subject && cx >= subject.x && cx < subject.x + subject.width && cy >= subject.y && cy < subject.y + subject.height
    return inside ? color(frame) : background
  })
}

export type GifFrame = {
  width: number
  height: number
  delay?: number
  disposal?: number
  transparentIndex?: number
  localColorTable: boolean
}

export type ParsedGif = {
  width: number
  height: number
  globalColorTable: number
  loopCount?: number
  frames: GifFrame[]
}

// Walks the GIF blocks without decoding pixels.
export function parseGif(bytes: Uint8Array): ParsedGif {
  const gif = Buffer.from(bytes)
  if (gif.toString("ascii", 0, 6) !== "GIF89a") throw new Error("not a GIF89a file")
  const packed = gif[10]
  const globalColorTable = packed & 0x80 ? 2 ** ((packed & 7) + 1) : 0
  const parsed: ParsedGif = { width: gif.readUInt16LE(6), height: gif.readUInt16LE(8), globalColorTable, frames: [] }
  let pos = 13 + 3 * globalColorTable
  let control: Pick<GifFrame, "delay" | "disposal" | "transparentIndex"> = {}
  const skipSubBlocks = () => {
    while (gif[pos] !== 0) pos += gif[pos] + 1
    pos++
  }
  while (pos < gif.length) {
    const block = gif[pos++]
    if (block === 0x3b) return parsed
    if (block === 0x21) {
      const label = gif[pos++]
      if (label === 0xf9) {
        const flags = gif[pos + 1]
        control = {
          delay: gif.readUInt16LE(pos + 2) * 10,
          disposal: (flags >> 2) & 7,
          transparentIndex: flags & 1 ? gif[pos + 4] : undefined,
        }
      } else if (label === 0xff && gif.toString("ascii", pos + 1, pos + 12) === "NETSCAPE2.0") {
        parsed.loopCount = gif.readUInt16LE(pos + 14)
      }
      skipSubBlocks()
    } else if (block === 0x2c) {
      const flags = gif[pos + 8]
      const frame = { ...control, width: gif.readUInt16LE(pos + 4), height: gif.readUInt16LE(pos + 6) }
      pos += 9
      const localColorTable = Boolean(flags & 0x80)
      if (localColorTable) pos += 3 * 2 ** ((flags & 7) + 1)
      // LZW minimum code size, then the image data.
      pos++
      skipSubBlocks()
      parsed.frames.push({ ...frame, localColorTable })
      control = {}
    } else {
      throw new Error(`unexpected GIF block 0x${block.toString(16)} at ${pos - 1}`)
    }
  }
  throw new Error("GIF has no trailer")
}

export function isolateProviderEnv(directory: string) {
  const keys = [
    "OPENCODE_AUTH_CONTENT",
    "CODEX_HOME",
    "XDG_CONFIG_HOME",
    "GPT_IMAGEGEN_AUTH_PROVIDER",
    "GPT_IMAGEGEN_OMNIROUTE_API_KEY",
    "GPT_IMAGEGEN_OMNIROUTE_BASE_URL",
    "GPT_IMAGEGEN_OMNIROUTE_MODEL",
  ]
  const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]))
  for (const key of keys) delete process.env[key]
  process.env.OPENCODE_AUTH_CONTENT = "{}"
  process.env.CODEX_HOME = directory
  process.env.XDG_CONFIG_HOME = directory
  return () => {
    for (const key of keys) {
      if (original[key] === undefined) delete process.env[key]
      else process.env[key] = original[key]
    }
  }
}
