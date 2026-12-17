// gifenc ships no type declarations. These cover the parts this plugin uses.
// https://github.com/mattdesl/gifenc#api
declare module "gifenc" {
  export type Palette = number[][]
  export type ColorFormat = "rgb565" | "rgb444" | "rgba4444"

  export type QuantizeOptions = {
    format?: ColorFormat
    oneBitAlpha?: boolean | number
  }

  export type WriteFrameOptions = {
    // A palette on the first frame becomes the global color table; on later frames it becomes a local one.
    palette?: Palette
    // Milliseconds, stored in GIF's steps of 10 ms.
    delay?: number
    // 0 loops forever.
    repeat?: number
    transparent?: boolean
    // A negative index turns transparency off.
    transparentIndex?: number
  }

  export type Encoder = {
    writeFrame(index: Uint8Array, width: number, height: number, options?: WriteFrameOptions): void
    finish(): void
    bytes(): Uint8Array
  }

  export function GIFEncoder(): Encoder
  export function quantize(rgba: Uint8Array, maxColors: number, options?: QuantizeOptions): Palette
  export function applyPalette(rgba: Uint8Array, palette: Palette, format?: ColorFormat): Uint8Array

  const gifenc: { GIFEncoder: typeof GIFEncoder; quantize: typeof quantize; applyPalette: typeof applyPalette }
  export default gifenc
}
