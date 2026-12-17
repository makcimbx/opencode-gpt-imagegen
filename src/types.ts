// Credentials needed by the Codex Images endpoints.
export type OpenAIAuth = { type: "oauth"; access: string; accountId?: string }

export type LoadOpenAIAuth = () => Promise<OpenAIAuth | undefined>

export type OmniRouteAuth = { type: "api"; key: string; baseURL: string; model: string }
export type ImageProviderMode = "auto" | "codex" | "omniroute"
export type ImageProvider = { kind: "codex"; auth: OpenAIAuth } | { kind: "omniroute"; auth: OmniRouteAuth }

export type ImageGenerationDetails = {
  quality?: string
  outputTokens?: number
}

export type ImagegenResult = {
  provider: ImageProvider["kind"] | "proxy"
  savedPath: string
  versioned: boolean
  message: string
}

export type GifgenResult = ImagegenResult & { sheetPath: string }
