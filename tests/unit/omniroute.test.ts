import { afterEach, describe, expect, mock, test } from "bun:test"
import { Buffer } from "node:buffer"
import { callViaOmniRoute } from "../../src/omniroute"
import type { OmniRouteAuth } from "../../src/types"

describe("callViaOmniRoute", () => {
  const originalFetch = globalThis.fetch
  const auth: OmniRouteAuth = { type: "api", key: "omni-key", baseURL: "https://llm.example/v1", model: "auto" }
  const args = { prompt: "a cat", size: "1254x1254" as const }

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  test("posts to the images endpoint and parses b64_json", async () => {
    const fetchMock = mock(async (_url: string, _init: RequestInit) =>
      Response.json({ data: [{ b64_json: "BASE64IMAGE" }] }),
    )
    globalThis.fetch = fetchMock as unknown as typeof fetch

    const result = await callViaOmniRoute(auth, { ...args, background: "transparent" }, [])

    expect(result.base64).toBe("BASE64IMAGE")
    expect(result.outputTokens).toBeUndefined()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe("https://llm.example/v1/images/generations")
    expect(init.method).toBe("POST")
    expect(init.headers).toEqual({
      "Content-Type": "application/json",
      Authorization: "Bearer omni-key",
    })
    expect(JSON.parse(init.body as string)).toEqual({
      model: "auto",
      prompt: "a cat",
      response_format: "b64_json",
      size: "1254x1254",
      background: "transparent",
    })
  })

  test("uses Codex prompt sizing and distinguishes output tokens from total tokens", async () => {
    const fetchMock = mock(async (_url: string, _init: RequestInit) =>
      Response.json({ data: [{ b64_json: "BASE64IMAGE" }], usage: { output_tokens: 1158, total_tokens: 1210 } }),
    )
    globalThis.fetch = fetchMock as unknown as typeof fetch

    const result = await callViaOmniRoute({ ...auth, model: "codex/gpt-image-2" }, { ...args, size: "1672x941" }, [])
    expect(result.outputTokens).toBe(1158)
    expect(result.quality).toBeUndefined()

    const [, init] = fetchMock.mock.calls[0]
    expect(JSON.parse(init.body as string)).toEqual({
      model: "codex/gpt-image-2",
      prompt: expect.stringMatching(/^a cat .*1672.*941.*16:9/),
      size: "auto",
      quality: "auto",
      response_format: "b64_json",
    })
  })

  test("downloads and base64-encodes URL responses", async () => {
    const fetchMock = mock(async (url: string, _init?: RequestInit) => {
      if (url === "https://cdn.example/image.png") return new Response(new Uint8Array([1, 2, 3]))
      return Response.json({ data: [{ url: "https://cdn.example/image.png" }], usage: { output_tokens: 42 } })
    })
    globalThis.fetch = fetchMock as unknown as typeof fetch

    expect(await callViaOmniRoute(auth, args, [])).toMatchObject({
      base64: Buffer.from([1, 2, 3]).toString("base64"),
      outputTokens: 42,
    })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  test("throws with status and body when the generation request fails", async () => {
    const fetchMock = mock(async (_url: string, _init: RequestInit) => new Response("upstream boom", { status: 500 }))
    globalThis.fetch = fetchMock as unknown as typeof fetch

    expect(callViaOmniRoute(auth, args, [])).rejects.toThrow(
      "omniroute image generation request failed: 500 upstream boom",
    )
  })

  test("routes Codex references through edits and keeps the background instruction in the prompt", async () => {
    const fetchMock = mock(async (_url: string, _init: RequestInit) =>
      Response.json({ data: [{ b64_json: "BASE64IMAGE" }] }),
    )
    globalThis.fetch = fetchMock as unknown as typeof fetch
    const images = ["data:image/png;base64,AAA", "data:image/png;base64,BBB"]
    await callViaOmniRoute({ ...auth, model: "codex/gpt-image-2" }, { ...args, background: "transparent" }, images)

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe("https://llm.example/v1/images/edits")
    const body = JSON.parse(init.body as string)
    expect(body.images).toEqual([{ image_url: images[0] }, { image_url: images[1] }])
    expect(body.prompt).toContain("Background: transparent")
    expect(body.background).toBe("transparent")
  })

  test("keeps image_url fields on the generations endpoint for other providers", async () => {
    const fetchMock = mock(async (_url: string, _init: RequestInit) =>
      Response.json({ data: [{ b64_json: "BASE64IMAGE" }] }),
    )
    globalThis.fetch = fetchMock as unknown as typeof fetch

    await callViaOmniRoute(auth, args, ["data:image/png;base64,AAA", "data:image/png;base64,BBB"])

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe("https://llm.example/v1/images/generations")
    expect(JSON.parse(init.body as string)).toEqual({
      model: "auto",
      prompt: "a cat",
      size: "1254x1254",
      response_format: "b64_json",
      image_url: "data:image/png;base64,AAA",
      image_urls: ["data:image/png;base64,AAA", "data:image/png;base64,BBB"],
    })
  })
})
