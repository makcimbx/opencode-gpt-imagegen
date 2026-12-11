// A 1x1 transparent PNG, recognized by file-type from its header bytes.
export const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="

export const PNG_BUFFER = Buffer.from(PNG_BASE64, "base64")

export function pngDataUrl(buf: Buffer): string {
  return `data:image/png;base64,${buf.toString("base64")}`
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
