# @makcimbx/opencode-gpt-imagegen

Generate PNGs and looping GIFs in [OpenCode](https://opencode.ai) and [Claude Code](https://claude.com/claude-code) with Codex OAuth or OmniRoute. This fork of [opencode-gpt-imagegen](https://github.com/yuji-hatakeyama/opencode-gpt-imagegen) adds OmniRoute fallback, a bundled MCP server and the `gpt_gifgen` tool.

> **Migrating from 0.3.1:** `size` is required. Choose one of [seven sizes](#sizes). Remove `quality` and `GPT_IMAGEGEN_CODEX_MODEL`: the Codex Images backend selects the model and quality. You can now set `background: "transparent"`.

<p align="center"><img src="./ogp.png" alt="opencode-gpt-imagegen" /></p>

[![OpenCode plugin](https://img.shields.io/badge/OpenCode-plugin-blue.svg)](https://opencode.ai/docs/plugins/)
[![npm version](https://img.shields.io/npm/v/@makcimbx/opencode-gpt-imagegen.svg)](https://www.npmjs.com/package/@makcimbx/opencode-gpt-imagegen)
[![CI](https://github.com/makcimbx/opencode-gpt-imagegen/actions/workflows/ci.yml/badge.svg)](https://github.com/makcimbx/opencode-gpt-imagegen/actions/workflows/ci.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

## Highlights

- **Subscription-friendly.** Generations ride on the same Codex backend channel OpenCode already uses for ChatGPT subscription chat — billed against your existing ChatGPT Plus, Pro, or Business plan, not your API credits.
- **OmniRoute fallback.** When Codex OAuth is unavailable, the configured OmniRoute provider handles generation and billing. See [Auth selection](#auth-selection).
- **Reference images.** Pass up to five input images alongside the prompt for style guidance, edit targets, or compositing inputs.
- **Transparent backgrounds.** Ask for a transparent background, a cutout, or background removal, and the agent passes `background: "transparent"` to get an RGBA PNG. The cutout edges can be rough, with a faint semi-transparent halo. For a clean cutout, generate the image on a plain background and remove the background yourself.
- **Animated GIFs.** `gpt_gifgen` asks for a sprite sheet of 4 to 12 frames, cuts it into frames and saves a looping GIF, all from one image generation. See [Animated GIFs](#animated-gifs).

## Installation

### OpenCode

The same package supports OpenCode V1 (1.18.29 or newer) and V2 (2.0.0 or newer).

For V2, install this plugin with the [OpenCode CLI](https://opencode.ai/v2/docs/plugins/#manage):

```sh
opencode plugin add @makcimbx/opencode-gpt-imagegen
```

For V1, add this plugin to your [OpenCode config](https://opencode.ai/docs/plugins/) with the singular `plugin` field:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": ["@makcimbx/opencode-gpt-imagegen"]
}
```

OpenCode installs the package automatically. For Codex OAuth on V2, run `/connect`, select OpenAI, and choose **Codex browser (legacy)** or **Codex device code (legacy)**. The **Sign in with ChatGPT** option uses token sharing, which [does not support image generation](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations).

### Claude Code

Inside Claude Code run:

```
/plugin marketplace add makcimbx/opencode-gpt-imagegen
/plugin install gpt-imagegen@makcimbx
```

Claude Code starts the bundled `dist/mcp.js` server with Node.js. Paths are relative to the project directory. Other MCP clients can start the same stdio server with `npx -y @makcimbx/opencode-gpt-imagegen`.

Use `/plugin configure gpt-imagegen@makcimbx` to set the optional OmniRoute base URL and API key. Claude Code passes these settings to the server even when empty, so configure them here rather than in your shell. Blank values fall back to OpenCode configuration.

### Auth selection

With `GPT_IMAGEGEN_AUTH_PROVIDER=auto` (default), the plugin tries Codex OAuth first:

- OpenCode V2 resolves the active OpenAI connection on each invocation. OpenCode handles refresh. Output and reference paths follow the current session directory.
- OpenCode V1 and MCP check `OPENCODE_AUTH_CONTENT` or OpenCode's `auth.json`, then the Codex CLI login (`$CODEX_HOME/auth.json`, default `~/.codex/auth.json`). They skip expired tokens. Start OpenCode or Codex CLI to refresh them.

If no supported credentials are available, the plugin tries OmniRoute. It does not retry failed generation requests on a different provider. Set `GPT_IMAGEGEN_AUTH_PROVIDER=codex` or `omniroute` to force a provider. The OpenCode `baseURL` proxy option below takes precedence over both.

| OmniRoute setting                 | Purpose                                                                             |
| --------------------------------- | ----------------------------------------------------------------------------------- |
| `GPT_IMAGEGEN_OMNIROUTE_API_KEY`  | Overrides the active `omniroute` integration, OpenCode auth and configured API keys |
| `GPT_IMAGEGEN_OMNIROUTE_BASE_URL` | Overrides the configured endpoint; default `http://localhost:20128/v1`              |
| `GPT_IMAGEGEN_OMNIROUTE_MODEL`    | Image model route; default `codex/gpt-image-2`                                      |

The plugin reads `baseURL` and `apiKey` from V2 `providers.omniroute.settings`, V1 `provider.omniroute.options`, or OmniRoute wrapper plugin options. File-based lookups use the global OpenCode config. Codex requests with references use `POST /v1/images/edits`. Other requests use `POST /v1/images/generations` with `image_url` / `image_urls` for references.

OmniRoute's `codex/gpt-image-*` routes use the same size and aspect ratio instructions as direct Codex. The plugin reports `usage.output_tokens` and `quality` when returned. Other routes receive the requested size directly. If your OmniRoute version lacks the dedicated Images routes, set `GPT_IMAGEGEN_OMNIROUTE_MODEL=codex/gpt-6.1-sol` to use the previous route.

### Sending requests through a proxy

Set `baseURL` if you reach ChatGPT through a gateway rather than signing OpenCode in to ChatGPT yourself, for example a local proxy that holds one or more ChatGPT sign-ins and spreads requests across them. In that setup OpenCode's `auth.json` usually has no ChatGPT sign-in, and calling chatgpt.com directly would bypass the gateway.

On V2, pass options with the package object in your [OpenCode config](https://opencode.ai/v2/docs/plugins/#configure):

```json
{
  "plugins": [{ "package": "@makcimbx/opencode-gpt-imagegen", "options": { "baseURL": "http://127.0.0.1:3457/v1" } }]
}
```

On V1, use the package-and-options tuple:

```json
{
  "plugin": [["@makcimbx/opencode-gpt-imagegen", { "baseURL": "http://127.0.0.1:3457/v1" }]]
}
```

With `baseURL` set, the plugin skips authentication lookup and sends the proxy no credentials on both versions. It sends the same requests it would send to ChatGPT, to `<baseURL>/images/generations`, or to `<baseURL>/images/edits` when reference images are given. Your proxy works with this option if it:

- accepts those two `POST` routes without an `Authorization` header;
- forwards the JSON body unchanged to the Codex images endpoints (`https://chatgpt.com/backend-api/codex/images/generations` and `/edits`), signed in with a ChatGPT account. The body has `prompt`, `model`, `quality`, `size` and `background`, plus `images` (a list of `{ "image_url": "data:..." }`) for edits;
- answers with the backend's JSON, in which `data[0].b64_json` holds the PNG. Any non-2xx status is reported as an error together with the start of the response body.

The request takes as long as the backend needs to draw the image, often 30 seconds or more, so the proxy must not time it out early.

### Updating the plugin

On V2, update this plugin with the OpenCode CLI:

```sh
opencode plugin update @makcimbx/opencode-gpt-imagegen
```

See [OpenCode's plugin management guide](https://opencode.ai/v2/docs/plugins/#manage).

On V1, OpenCode caches npm plugins, so restarting it may keep an older version. To update this plugin:

1. Check the `plugin` entry in your OpenCode config. Use `"@makcimbx/opencode-gpt-imagegen"` or `"@makcimbx/opencode-gpt-imagegen@latest"` to request the latest version. If you pinned a version, remove the version suffix or change it to the version you want to install.
2. Quit OpenCode completely.
3. If your entry is unversioned or uses `@latest`, delete the cached directory `~/.cache/opencode/packages/@makcimbx/opencode-gpt-imagegen@latest/`.
4. Restart OpenCode to install the requested version.

If you use an unversioned entry or `@latest` but do not have that directory, see [OpenCode's cache-clearing instructions](https://opencode.ai/docs/troubleshooting/#clear-the-cache) for other cache layouts.

## Usage

Just ask your agent in natural language and `gpt_imagegen` will be picked up. Ask for an animation or a GIF, and the agent uses `gpt_gifgen`.

The five examples below are the **actual prompts and outputs of this repo's e2e test suite** — see [`tests/e2e/gpt_imagegen.test.ts`](./tests/e2e/gpt_imagegen.test.ts) for the assertions. The e2e prompts name the tool and the output path explicitly to keep the test runs predictable. In normal use, you can just describe the image you want.

### Example A — generate

> Use the gpt_imagegen tool to generate an image at character.png. Content: a man wearing a navy-blue samue and a red hachimaki headband, standing in a garden of cherry blossoms in full bloom. Style: hand-drawn 90s Japanese animation style. Size: 1024x1536 (portrait).

<p align="center"><img src="./assets/character.png" alt="Example A output: man in samue, portrait" width="320" /></p>

### Example B — auto-versioning

`gpt_imagegen` never overwrites an existing file: when the `out` path is already taken, it picks `-v2`, `-v3`, … instead.

> Use the gpt_imagegen tool to generate an image at character.png. Content: a woman wearing a yellow yukata and holding a red wagasa parasol, standing in a garden at night with fireflies dancing around her. Style: hand-drawn 90s Japanese animation style. Size: 1536x1024 (landscape).

The previous `character.png` is left untouched; the new image lands at `character-v2.png`.

<p align="center"><img src="./assets/character-v2.png" alt="Example B output: woman in yukata, landscape (auto-versioned)" width="480" /></p>

### Example C — feed existing image files as input

Pass up to five image paths via the `images` argument and the model uses them as references for the next generation — for style guidance, characters to keep, scenes to extend, and so on.

> Use the gpt_imagegen tool to generate an image at together.png. Pass ./character.png and ./character-v2.png in the images argument. Content: the man from Image 1 (navy samue + red hachimaki) and the woman from Image 2 (yellow yukata + red wagasa) standing side by side on the engawa veranda of an old Japanese house, smiling at the viewer. Preserve each character's outfit, hairstyle, and props exactly. Style: hand-drawn 90s Japanese animation style. Size: 1672x941.

<p align="center"><img src="./assets/together.png" alt="Example C output: both characters composed onto an engawa" width="640" /></p>

### Example D — transparent background

Ask for a transparent background, and the agent passes `background: "transparent"` to get an RGBA PNG.

> Use the gpt_imagegen tool to generate an image at sticker.png. Content: a sticker of a red paper lantern with a transparent background. Style: hand-drawn 90s Japanese animation style. Size: 1254x1254.

<p align="center"><img src="./assets/sticker.png" alt="Example D output: red paper lantern sticker with a transparent background" width="320" /></p>

### Example E — looping GIF

`gpt_gifgen` generates a sprite sheet, cuts it into frames and saves a looping GIF. The sheet is kept next to the GIF as `<name>-sheet.png`.

> Use the gpt_gifgen tool to generate an animated GIF at shiba.gif. Content: a small shiba inu dog with a red bandana trotting to the right, side view, full body. Style: hand-drawn 90s Japanese animation style. Frames: 6.

<p align="center"><img src="./assets/shiba.gif" alt="Example E output: a shiba inu with a red bandana trotting in a loop" width="320" /></p>

### Sizes

`gpt_imagegen` accepts these seven sizes:

- `1254x1254` (1:1)
- `1536x1024` (3:2)
- `1024x1536` (2:3)
- `1448x1086` (4:3)
- `1086x1448` (3:4)
- `1672x941` (16:9)
- `941x1672` (9:16)

The tool adds the requested dimensions and aspect ratio to the prompt. In our tests with newly generated images ([#107](https://github.com/yuji-hatakeyama/opencode-gpt-imagegen/issues/107#issuecomment-6020015062)), the output closely matched the requested aspect ratio and was about 1.57 megapixels. For example, asking for `2048x1152` in the prompt produced a `1672x941` image at roughly 16:9.

The tool reports the dimensions of the saved image and, when available, the backend quality and output token count. If you need exact dimensions, generate at the closest aspect ratio, then resize or crop the image with a tool such as ImageMagick.

### Animated GIFs

`gpt_gifgen` suits short loops of one subject: a character walking, running or idling, a bouncing object, a spinning icon, a loading animation. It does not suit long scenes, camera moves, animated text or exact timing. The model draws every frame, so details can vary between frames.

| Argument        | Default  | Values                                                                                                |
| --------------- | -------- | ----------------------------------------------------------------------------------------------------- |
| `frames`        | `6`      | `4` (2x2 grid, 627px frames), `6` (3x2, 512px), `9` (3x3, 418px), `12` (4x3, 362px)                   |
| `frameDuration` | `120`    | Milliseconds per frame, from 20 to 2000, rounded to 10 ms                                             |
| `background`    | `opaque` | `opaque` for a flat color, white unless the prompt names one; `transparent` for a GIF with hard edges |
| `images`        |          | Up to five reference images, for example the character to animate                                     |

The tool picks the grid and the sheet size from `frames`, so the prompt only needs the subject, its motion and the style. It saves the sheet next to the GIF as `<name>-sheet.png`, even when the GIF cannot be made. It also checks the frames and reports a warning when a frame looks empty, touches the edge of its cell (the subject may be cut off), or when the sheet repeats a shorter cycle. Regenerate the GIF when you get a warning.

## How it works

This plugin calls the image generation endpoints of the OpenAI Codex backend (`images/generations`, or `images/edits` when reference images are given), the same endpoints the Codex CLI uses, and writes the returned PNG to disk. V1 reads `OPENCODE_AUTH_CONTENT` first, then OpenCode's `auth.json`. V2 resolves the active OpenAI connection through OpenCode's integration API.

With Codex OAuth, this plugin has the same limits as the Codex CLI's built-in image generation. The backend chooses the model and quality, so the request's `model` and `quality` fields cannot override them. The request's `size` field does not let you set exact pixel dimensions either.

The Codex CLI can also ask the backend for GIF output, but the backend rejects it for ChatGPT sign-ins ([openai/codex#59890](https://github.com/openai/codex/issues/59890)). `gpt_gifgen` therefore requests one PNG sprite sheet through the same endpoints, cuts it along a fixed grid, and encodes the frames with one shared 256-color palette using [gifenc](https://github.com/mattdesl/gifenc). It does not move or align the frames, so the motion is exactly what the model drew.

## Contributing

Small bug fixes are welcome as direct pull requests. For features, refactors, or behavior changes, please open an issue first. See [CONTRIBUTING.md](CONTRIBUTING.md) for details.

## Disclaimer

This is an **unofficial, third-party** plugin, not affiliated with or endorsed by OpenAI or OpenCode.

It calls the same Codex backend that OpenCode itself uses for ChatGPT subscription chat, through the image generation endpoints that the Codex CLI uses. Use must comply with OpenAI's [Terms of Use](https://openai.com/policies/row-terms-of-use/) and [Usage Policies](https://openai.com/policies/usage-policies/).
