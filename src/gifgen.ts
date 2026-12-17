import { z } from "zod"
import { loadOpenAIAuth, type OmniRouteSettings } from "./auth"
import { createImageGenerator, imageMetadata } from "./imagegen"
import { saveGeneratedGif } from "./output-gif"
import { buildSheetPrompt, cellSize, FRAME_COUNTS, type FrameCount, SHEET_LAYOUTS } from "./sprite-sheet"
import type { GifgenResult, LoadOpenAIAuth } from "./types"

const DEFAULT_FRAMES: FrameCount = 6
const DEFAULT_FRAME_DURATION = 120

const FRAME_CHOICES = FRAME_COUNTS.join(", ")
const FRAME_SIZES = FRAME_COUNTS.map((count) => {
  const { width, height } = cellSize(SHEET_LAYOUTS[count])
  return `${count} frames are ${width}x${height} pixels`
}).join(", ")

const argsShape = {
  prompt: z
    .string()
    .describe(
      "Description of the animation: the subject, its motion and the style. Do not describe the frame grid, the layout or the background; the tool adds them.",
    ),
  out: z
    .string()
    .regex(/\.gif$/i, { error: "out must be a path ending in .gif" })
    .describe(
      "Output GIF path ending in `.gif`, relative to the project directory unless absolute. The sprite sheet the frames are cut from is saved next to it as `<name>-sheet.png`.",
    ),
  frames: z
    .literal([...FRAME_COUNTS], {
      error: (issue) => `Unsupported frame count ${JSON.stringify(issue.input)}. Use one of: ${FRAME_CHOICES}.`,
    })
    .nullish()
    .describe(
      `Optional number of frames: ${FRAME_CHOICES}. Defaults to ${DEFAULT_FRAMES}. More frames give smoother motion but smaller frames: ${FRAME_SIZES}.`,
    ),
  // Same range as Codex's GIF output (frame_duration_ms).
  frameDuration: z
    .number()
    .int()
    .min(20)
    .max(2000)
    .nullish()
    .describe(
      `Optional time each frame is shown, in milliseconds, from 20 to 2000. Defaults to ${DEFAULT_FRAME_DURATION}. GIF stores it in steps of 10 ms, so it is rounded to the nearest 10 ms.`,
    ),
  images: z
    .array(z.string())
    .max(5)
    .nullish()
    .describe("Optional reference image paths, up to 5, relative to the project directory unless absolute."),
  background: z
    .enum(["opaque", "transparent"])
    .nullish()
    .describe(
      [
        "Optional background of the GIF. Defaults to `opaque`: a plain flat color, white unless `prompt` names another color.",
        "Use `transparent` when the request calls for a transparent background. GIF pixels are either fully transparent or fully opaque, so the edges are hard.",
      ].join(" "),
    ),
}

const argsSchema = z.object(argsShape)

export type GifgenTool = {
  description: string
  schema: typeof argsSchema
  execute(input: unknown, directory: string, signal?: AbortSignal): Promise<GifgenResult>
}

export function gifMetadata(result: GifgenResult) {
  return { ...imageMetadata(result), sheet: result.sheetPath }
}

export function createGifgenTool(
  options: Record<string, unknown> | undefined,
  openai: LoadOpenAIAuth = loadOpenAIAuth,
  omniroute?: (directory: string) => Promise<OmniRouteSettings>,
): GifgenTool {
  const generator = createImageGenerator(options, openai, omniroute)
  return {
    description: [
      "Generate a short looping animated GIF through Codex Images or OmniRoute.",
      "The backend returns one still image per request, so the tool generates a sprite sheet of sequential frames in a grid, cuts it into frames and encodes them as a GIF that loops forever.",
      "One call uses one image generation.",
      "Use for simple loops of one subject, such as a character walking, running or idling, a bouncing object, a spinning icon, or a loading animation.",
      "It does not suit long scenes, camera moves, animated text, or exact timing, and since the model draws every frame, details can vary between frames.",
      "In `prompt`, describe the subject, its motion and the style, but not the frame grid or the frame count.",
      "To animate an existing character or match a style, attach the image through `images` and label its role inline in `prompt`, for example: 'Image 1: the character to animate'.",
      `${generator.authNote} Returns the absolute paths of the saved GIF and of the sprite sheet PNG it was cut from.`,
      "The result can include warnings about frames that look empty, touch the edge of their cell, or repeat. Pass them on to the user and offer to generate the GIF again.",
    ].join(" "),
    schema: argsSchema,
    async execute(input, directory, signal) {
      const parsed = argsSchema.safeParse(input)
      if (!parsed.success) {
        throw new Error(z.prettifyError(parsed.error))
      }
      const args = parsed.data
      const frames = args.frames ?? DEFAULT_FRAMES
      const frameDuration = Math.round((args.frameDuration ?? DEFAULT_FRAME_DURATION) / 10) * 10
      const background = args.background ?? "opaque"

      const { base64, provider, ...details } = await generator.generate(
        {
          prompt: buildSheetPrompt(args.prompt, frames, background),
          size: SHEET_LAYOUTS[frames].size,
          background,
          images: args.images,
        },
        directory,
        signal,
      )

      return {
        ...(await saveGeneratedGif(args.out, directory, base64, { frames, frameDuration, background }, details)),
        provider,
      }
    },
  }
}
