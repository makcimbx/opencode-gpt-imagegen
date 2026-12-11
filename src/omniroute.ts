import { Buffer } from "node:buffer"
import { codexImageOptions, type ImageResult, type ImagesResponse, imageResult } from "./codex"
import type { ImageSize } from "./size"
import type { OmniRouteAuth } from "./types"

export async function callViaOmniRoute(
  auth: OmniRouteAuth,
  args: { prompt: string; size: ImageSize; background?: string | null },
  inputImageDataUrls: string[],
  signal?: AbortSignal,
): Promise<ImageResult> {
  const isCodexEdit = auth.model.startsWith("codex/") && inputImageDataUrls.length > 0
  // OmniRoute's Codex edit handler forwards the prompt but can drop the background field.
  const prompt = isCodexEdit && args.background ? `${args.prompt} Background: ${args.background}.` : args.prompt
  const body: Record<string, unknown> = {
    model: auth.model,
    response_format: "b64_json",
    ...(auth.model.startsWith("codex/gpt-image-") ? codexImageOptions(prompt, args.size) : { prompt, size: args.size }),
    ...(args.background ? { background: args.background } : {}),
  }
  if (isCodexEdit) {
    body.images = inputImageDataUrls.map((image_url) => ({ image_url }))
  } else if (inputImageDataUrls.length > 0) {
    body.image_url = inputImageDataUrls[0]
    body.image_urls = inputImageDataUrls
  }

  const res = await fetch(`${auth.baseURL}/images/${isCodexEdit ? "edits" : "generations"}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${auth.key}`,
    },
    body: JSON.stringify(body),
    signal,
  })

  if (!res.ok) {
    const detail = await res.text().catch(() => "")
    throw new Error(`omniroute image generation request failed: ${res.status} ${detail.slice(0, 500)}`)
  }

  const json = (await res.json()) as ImagesResponse
  const image = json.data?.[0]
  if (typeof image?.b64_json === "string" && image.b64_json) return imageResult(image.b64_json, json)

  if (typeof image?.url === "string") {
    const imageRes = await fetch(image.url, { signal })
    if (!imageRes.ok) {
      const detail = await imageRes.text().catch(() => "")
      throw new Error(`omniroute image download failed: ${imageRes.status} ${detail.slice(0, 500)}`)
    }
    return imageResult(Buffer.from(await imageRes.arrayBuffer()).toString("base64"), json)
  }

  throw new Error("no image data returned by omniroute image generation endpoint")
}
