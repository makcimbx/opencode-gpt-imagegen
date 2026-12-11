import { appendSizeToPrompt, type ImageSize } from "./size"
import type { ImageGenerationDetails, LoadOpenAIAuth } from "./types"

// Codex OAuth images endpoint URLs. Codex calls edits when reference images are given.
// https://github.com/openai/codex/blob/a4ebc509f4cdff88a8e58e175541970a30a2d385/codex-rs/model-provider-info/src/lib.rs#L80
// https://github.com/openai/codex/blob/a4ebc509f4cdff88a8e58e175541970a30a2d385/codex-rs/codex-api/src/endpoint/images.rs#L62-L83
const CODEX_IMAGES_BASE_URL = "https://chatgpt.com/backend-api/codex"

// Same body as Codex. The backend appears to ignore model, quality, and size, and honors only background.
// https://github.com/openai/codex/blob/a4ebc509f4cdff88a8e58e175541970a30a2d385/codex-rs/ext/image-generation/src/tool.rs#L414-L440
// https://github.com/yuji-hatakeyama/opencode-gpt-imagegen/issues/107#issuecomment-6020014602
export function codexImageOptions(prompt: string, size: ImageSize) {
  return { prompt: appendSizeToPrompt(prompt, size), quality: "auto", size: "auto" }
}

export type ImagesResponse = {
  data?: Array<{ b64_json?: unknown; url?: unknown }>
  quality?: unknown
  usage?: { output_tokens?: unknown } | null
}

export type ImageResult = { base64: string } & ImageGenerationDetails

export type CodexImageRequest = {
  prompt: string
  size: ImageSize
  background: "opaque" | "transparent"
  // Reference images as data URLs.
  images: string[]
}

// Where the images endpoints live and which credentials go with them.
type CodexImagesTarget = { baseURL: string; headers: Record<string, string> }

async function resolveImagesTarget(
  connection: { baseURL?: string },
  loadOpenAIAuth: LoadOpenAIAuth,
): Promise<CodexImagesTarget> {
  // A proxy that serves the same endpoints holds the ChatGPT credentials itself, so none are loaded or sent to it.
  if (connection.baseURL) {
    return { baseURL: connection.baseURL, headers: {} }
  }
  const auth = await loadOpenAIAuth()
  if (!auth) {
    throw new Error("OpenAI ChatGPT OAuth credentials not configured.")
  }
  return {
    baseURL: CODEX_IMAGES_BASE_URL,
    headers: {
      Authorization: `Bearer ${auth.access}`,
      ...(auth.accountId ? { "ChatGPT-Account-Id": auth.accountId } : {}),
    },
  }
}

function imagesEndpoint(baseURL: string, operation: "generations" | "edits"): string {
  return new URL(`images/${operation}`, baseURL.endsWith("/") ? baseURL : `${baseURL}/`).toString()
}

// `connection.baseURL` sends the request to a proxy instead of ChatGPT itself.
export async function requestCodexImage(
  connection: { baseURL?: string },
  loadOpenAIAuth: LoadOpenAIAuth,
  request: CodexImageRequest,
  signal?: AbortSignal,
): Promise<ImageResult> {
  const target = await resolveImagesTarget(connection, loadOpenAIAuth)
  const isEdit = request.images.length > 0
  const body = {
    model: "gpt-image-2",
    ...codexImageOptions(request.prompt, request.size),
    background: request.background,
    ...(isEdit ? { images: request.images.map((dataUrl) => ({ image_url: dataUrl })) } : {}),
  }

  const res = await fetch(imagesEndpoint(target.baseURL, isEdit ? "edits" : "generations"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...target.headers,
      originator: "opencode",
    },
    body: JSON.stringify(body),
    signal,
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => "")
    throw new Error(`codex images request failed: ${res.status} ${detail.slice(0, 500)}`)
  }
  const response = (await res.json()) as ImagesResponse
  const base64 = response.data?.[0]?.b64_json
  // Reject an empty image too: decoding it would write a 0-byte file and report success.
  if (typeof base64 !== "string" || !base64) {
    throw new Error("no image returned by codex images endpoint")
  }
  return imageResult(base64, response)
}

export function imageResult(base64: string, { quality, usage }: ImagesResponse): ImageResult {
  const outputTokens = usage?.output_tokens
  return {
    base64,
    quality: typeof quality === "string" ? quality : undefined,
    outputTokens: typeof outputTokens === "number" ? outputTokens : undefined,
  }
}
