import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import { existsSync } from "node:fs"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { z } from "zod"
import { createGifgenTool, gifMetadata } from "../../src/gifgen"
import type { OpenAIAuth } from "../../src/types"
import { type Box, CLEAR, isolateProviderEnv, PNG_BUFFER, parseGif, type Rgba, spriteSheetPng } from "./fixtures"

const originalFetch = globalThis.fetch
let restoreEnv: () => void
let dir: string

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "gifgen-"))
  restoreEnv = isolateProviderEnv(dir)
})

afterEach(async () => {
  globalThis.fetch = originalFetch
  restoreEnv()
  await rm(dir, { recursive: true, force: true })
})

async function loadAuth(): Promise<OpenAIAuth> {
  return { type: "oauth", access: "tok", accountId: "acct" }
}

const CENTERED: Box = { x: 5, y: 5, width: 10, height: 10 }

// The backend does not honor the requested size, so a small sheet with the requested grid stands in for it.
function sheetBase64(columns: number, rows: number, background?: Rgba): string {
  const color = (frame: number): Rgba => [frame * 20, 0, 255 - frame * 20, 255]
  return spriteSheetPng({ columns, rows, cell: 20, background, box: () => CENTERED, color }).toString("base64")
}

function mockBackend(b64Json: string) {
  const fetchMock = mock(async (_url: string, _init: RequestInit) =>
    Response.json({ data: [{ b64_json: b64Json }], quality: "low", usage: { output_tokens: 515 } }),
  )
  globalThis.fetch = fetchMock as unknown as typeof fetch
  return fetchMock
}

function requestBody(fetchMock: ReturnType<typeof mockBackend>) {
  const [, init] = fetchMock.mock.calls[0]
  return JSON.parse(init.body as string)
}

describe("createGifgenTool", () => {
  test("defines the argument descriptions and constraints", () => {
    const gifgen = createGifgenTool(undefined, loadAuth)

    const schema = z.toJSONSchema(gifgen.schema, { io: "input" })

    expect(schema).toMatchObject({
      type: "object",
      required: ["prompt", "out"],
      properties: {
        prompt: { type: "string", description: expect.stringContaining("Do not describe the frame grid") },
        out: { type: "string", description: expect.stringContaining("saved next to it as `<name>-sheet.png`") },
        frames: {
          description: expect.stringContaining(
            "4 frames are 627x627 pixels, 6 frames are 512x512 pixels, 9 frames are 418x418 pixels, 12 frames are 362x362 pixels",
          ),
          anyOf: [{ type: "number", enum: [4, 6, 9, 12] }, { type: "null" }],
        },
        frameDuration: {
          description: expect.stringContaining("Defaults to 120"),
          anyOf: [{ type: "integer", minimum: 20, maximum: 2000 }, { type: "null" }],
        },
        images: { anyOf: [{ type: "array", items: { type: "string" }, maxItems: 5 }, { type: "null" }] },
        background: { anyOf: [{ type: "string", enum: ["opaque", "transparent"] }, { type: "null" }] },
      },
    })
  })

  test("generates a 6-frame sheet and saves the GIF with the sheet next to it", async () => {
    const fetchMock = mockBackend(sheetBase64(3, 2))
    const gifgen = createGifgenTool(undefined, loadAuth)

    const result = await gifgen.execute({ prompt: "a fox walking", out: "fox.gif" }, dir)

    const savedPath = path.join(dir, "fox.gif")
    const sheetPath = path.join(dir, "fox-sheet.png")
    expect(result).toEqual({
      provider: "codex",
      savedPath,
      sheetPath,
      versioned: false,
      message:
        `Generated a 6-frame looping GIF saved to ${savedPath}. ` +
        "Each frame is 20x20 pixels and is shown for 120 ms, so one loop lasts 720 ms. " +
        `The sprite sheet it was cut from is saved to ${sheetPath}; it is 60x40 pixels (quality: low, output_tokens: 515).`,
    })
    expect(parseGif(await readFile(savedPath)).frames).toHaveLength(6)
    expect(existsSync(sheetPath)).toBe(true)
    const [url] = fetchMock.mock.calls[0]
    expect(url).toBe("https://chatgpt.com/backend-api/codex/images/generations")
    const body = requestBody(fetchMock)
    expect(body.prompt).toStartWith(
      "A single animation sprite sheet for a seamless looping GIF. Animation: a fox walking.",
    )
    expect(body.prompt).toContain("exactly 6 sequential frames arranged in a 3-column by 2-row grid")
    expect(body.prompt).toEndWith(
      "Generate the image with a width of 1536 pixels and a height of 1024 pixels (3:2 aspect ratio).",
    )
    expect(body.background).toBe("opaque")
  })

  test.each([
    { frames: 4, grid: [2, 2], size: "a width of 1254 pixels and a height of 1254 pixels" },
    { frames: 9, grid: [3, 3], size: "a width of 1254 pixels and a height of 1254 pixels" },
    { frames: 12, grid: [4, 3], size: "a width of 1448 pixels and a height of 1086 pixels" },
  ])("requests a $grid.0x$grid.1 grid for $frames frames", async ({ frames, grid, size }) => {
    const [columns, rows] = grid
    const fetchMock = mockBackend(sheetBase64(columns, rows))
    const gifgen = createGifgenTool(undefined, loadAuth)

    const result = await gifgen.execute({ prompt: "a coin spinning", out: "coin.gif", frames }, dir)

    expect(parseGif(await readFile(result.savedPath)).frames).toHaveLength(frames)
    const { prompt } = requestBody(fetchMock)
    expect(prompt).toContain(`exactly ${frames} sequential frames arranged in a ${columns}-column by ${rows}-row grid`)
    expect(prompt).toContain(`Generate the image with ${size}`)
  })

  test("rounds the frame duration to the 10 ms steps GIF stores", async () => {
    mockBackend(sheetBase64(3, 2))
    const gifgen = createGifgenTool(undefined, loadAuth)

    const result = await gifgen.execute({ prompt: "a fox walking", out: "fox.gif", frameDuration: 84 }, dir)

    expect(result.message).toContain("is shown for 80 ms, so one loop lasts 480 ms")
    const gif = parseGif(await readFile(result.savedPath))
    expect(gif.frames.every((frame) => frame.delay === 80)).toBe(true)
  })

  test("requests a transparent sheet and keeps its transparency in the GIF", async () => {
    const fetchMock = mockBackend(sheetBase64(3, 2, CLEAR))
    const gifgen = createGifgenTool(undefined, loadAuth)

    const result = await gifgen.execute({ prompt: "a slime", out: "slime.gif", background: "transparent" }, dir)

    expect(requestBody(fetchMock).background).toBe("transparent")
    expect(requestBody(fetchMock).prompt).toContain("Transparent background in every cell.")
    const gif = parseGif(await readFile(result.savedPath))
    expect(gif.frames.every((frame) => frame.transparentIndex !== undefined)).toBe(true)
  })

  test("sends reference images to the edits endpoint", async () => {
    const fetchMock = mockBackend(sheetBase64(3, 2))
    await writeFile(path.join(dir, "hero.png"), PNG_BUFFER)
    const gifgen = createGifgenTool(undefined, loadAuth)

    await gifgen.execute({ prompt: "Image 1: the hero. The hero waving.", out: "hero.gif", images: ["hero.png"] }, dir)

    const [url] = fetchMock.mock.calls[0]
    expect(url).toBe("https://chatgpt.com/backend-api/codex/images/edits")
    expect(requestBody(fetchMock).images).toEqual([
      { image_url: `data:image/png;base64,${PNG_BUFFER.toString("base64")}` },
    ])
  })

  test("passes the sheet warnings on in the message", async () => {
    mockBackend(spriteSheetPng({ columns: 3, rows: 2, cell: 20, box: () => undefined }).toString("base64"))
    const gifgen = createGifgenTool(undefined, loadAuth)

    const result = await gifgen.execute({ prompt: "a fox walking", out: "fox.gif" }, dir)

    expect(result.message).toEndWith(" Warning: Frames 1, 2, 3, 4, 5 and 6 look empty.")
  })

  test.each([
    {
      name: "an out path that is not a GIF",
      args: { out: "fox.png" },
      error: "✖ out must be a path ending in .gif\n  → at out",
    },
    {
      name: "an unsupported frame count",
      args: { frames: 8 },
      error: "✖ Unsupported frame count 8. Use one of: 4, 6, 9, 12.\n  → at frames",
    },
    {
      name: "a frame duration out of range",
      args: { frameDuration: 10 },
      error: "✖ Too small: expected number to be >=20\n  → at frameDuration",
    },
    {
      name: "a frame duration that is not a whole number",
      args: { frameDuration: 50.5 },
      error: "✖ Invalid input: expected int, received number\n  → at frameDuration",
    },
  ])("rejects $name without calling the backend", async ({ args, error }) => {
    const fetchMock = mock()
    globalThis.fetch = fetchMock as unknown as typeof fetch
    const gifgen = createGifgenTool(undefined, loadAuth)

    const act = gifgen.execute({ prompt: "a fox walking", out: "fox.gif", ...args }, dir)

    await expect(act).rejects.toThrow(error)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  test("describes the proxy instead of ChatGPT OAuth when baseURL is set", () => {
    const gifgen = createGifgenTool({ baseURL: "http://127.0.0.1:3457/v1" }, loadAuth)

    expect(gifgen.description).toContain("the plugin's `baseURL` option")
    expect(gifgen.description).not.toContain("falls back to OmniRoute")
  })

  test("adds the sheet path to the image metadata", () => {
    const metadata = gifMetadata({
      savedPath: "/tmp/fox.gif",
      versioned: false,
      sheetPath: "/tmp/fox-sheet.png",
      message: "",
      provider: "codex",
    })

    expect(metadata).toMatchObject({ sheet: "/tmp/fox-sheet.png" })
  })
})
