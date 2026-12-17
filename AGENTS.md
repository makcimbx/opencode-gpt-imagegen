# AGENTS.md

## Contribution Policy

If you are helping someone other than the fork maintainer (@makcimbx) contribute, read [CONTRIBUTING.md](CONTRIBUTING.md) before you write code, and follow it.

When you open a pull request, including one for the maintainer, write its description by filling in [.github/pull_request_template.md](.github/pull_request_template.md). Write its title as described in [CONTRIBUTING.md](CONTRIBUTING.md#commit-messages-and-pull-request-titles).

## Project Shape

- npm manages the dependencies. Install them with `npm ci`, and use npm to add, update, or remove a dependency.
- Do not manage dependencies with Bun, such as `bun install`, `bun add`, `bun update`, or `bun remove`. Bun does not update `package-lock.json`, so `npm ci` in CI fails when `package.json` changes.
- Run every other task, such as tests, lint, and the build, through the npm scripts with `npm run <script>` or `npm test`. To run a single unit test file, `bun test <path>` is fine.
- The npm scripts use Bun to build and test, so install Bun as well.
- npm must be 11.10.0 or later, as `devEngines` in `package.json` requires. An older npm stops with `EBADDEVENGINES`.
- `bun.lock` is ignored. Bun writes it from `package-lock.json` whenever `bun install` runs, even when it is told not to save a lockfile.
- The plugin entry is `src/index.ts`, which exposes V1 `server` and V2 `setup`. Adapters in `src/v1.ts` and `src/v2.ts` translate host registration, credentials, session directories, and results. `src/imagegen.ts` owns the shared schema, description, validation, and generation flow; `createImageGenerator` is the generation step that `src/gifgen.ts` reuses. `src/gifgen.ts` owns the `gpt_gifgen` schema and description, `src/sprite-sheet.ts` lays out, cuts and checks the sprite sheet, and `src/output-gif.ts` encodes and saves the GIF. `src/codex.ts` chooses between the proxy and ChatGPT, loads the credentials through the adapter's loader, and calls the Images endpoints. Image helpers retain their role-based modules.
- Both SDKs are development-only type dependencies. Zod, `fast-png` and `gifenc` are direct runtime dependencies. Keep runtime dependencies pure JavaScript so they can be bundled into `dist/mcp.js`. `gifenc` ships CommonJS without types: `src/gifenc.d.ts` declares it, and `src/output-gif.ts` reads its exports from either the namespace or `default` because Bun and Node.js load it differently. V2 converts the shared schema to JSON Schema with the plugin's own Zod instance so descriptions survive a different host Zod registry.
- `npm run build` bundles `src/index.ts` into `dist/index.js` with external runtime dependencies and `src/mcp.ts` into a self-contained `dist/mcp.js`. Claude Code installs npm plugins without dependencies, so the MCP server must bundle them. Both entry points use `createImagegenTool` and `createGifgenTool`.
- `dist/` is ignored locally. Build before inspecting package output. Validate `.claude-plugin/plugin.json` and the repo-only marketplace manifest with `claude plugin validate .`.
- `.npmrc` sets `min-release-age=2` (days). npm skips versions that were published less than 2 days ago.
- `.npmrc` also sets `ignore-scripts=true`. npm then skips the install scripts of dependencies, and also the pre and post scripts of this package.
- Because of `ignore-scripts`, `build` removes `dist/` itself, and the release workflow runs `npm run build` before `npm publish`.

## Commands

- Tests are split by kind: `tests/unit/` (unit tests of the `src/` modules, including the plugin entry) and `tests/e2e/` (one suite per provider).
- `npm run typecheck` runs `tsc --noEmit` over `src` and `tests`.
- `npm run lint` runs `biome ci .`, the formatter and linter check that CI uses. It does not modify files.
- `npm run fix` runs `biome check --write .`; it may modify files.
- `npm test` runs `bun test tests/unit` — unit tests only, and is what CI uses. (A bare `bun test` would also discover the e2e files under `tests/e2e/` and try to run them for real, so prefer the script.)
- `npm run test:e2e` (alias `npm run test:e2e_subscription`) forces Codex and defaults to `openai/gpt-6.1-sol`. `npm run test:e2e_omniroute` forces OmniRoute with its default image model (`codex/gpt-image-2`). `OPENCODE_MODEL` overrides the orchestrator. Each suite makes real requests and can take minutes.
- CI runs `npm audit --omit=dev`, `npm run typecheck`, `npm run lint`, and `npm test`. It does not run `npm run test:e2e`, which needs real auth and generations.
- `npm audit --omit=dev` checks the runtime dependencies in `package-lock.json` for known vulnerabilities. It fails on an advisory of any severity. It also fails when the advisory lookup fails.

## E2E Requirements

- `tests/e2e/gpt_imagegen.test.ts` prints the CLI version and runs OpenCode V2 with `--standalone` in a temporary workdir. It isolates configuration while retaining the credential data directory. Its configuration denies all tools except `gpt_imagegen` and `gpt_gifgen` so the agent cannot modify generated files with other tools.
- On Windows, the e2e suites start `npm` through a shell, but start `opencode` directly so the prompt needs no shell quoting. Put the directory with the native `opencode.exe` first on `PATH`, for example `$env:PATH = "$env:APPDATA\npm\node_modules\@opencode\cli\bin;" + $env:PATH`. The npm `.cmd` shim cannot be started without a shell.
- Subscription E2E requires an active OpenAI connection using Codex browser or device-code OAuth. V2 resolves and refreshes credentials through OpenCode. Token-sharing sign-in is not supported for images. OmniRoute E2E uses an isolated config, so provide credentials via OpenCode auth or environment variables and set `GPT_IMAGEGEN_OMNIROUTE_BASE_URL` for non-local deployments.
- The e2e tests assert that produced files are valid PNGs, and cover the plugin's output auto-versioning and transparent backgrounds. Case E asserts the looping GIF's frames and its saved sprite sheet. It does not depend on the other cases, so it can run alone with `bun test tests/e2e/gpt_imagegen.test.ts -t "E\."`.
- The README Usage examples show the e2e prompts and example outputs. When cases or prompts change, keep the README prompts (with `${STYLE}` expanded) and example count in sync.
- Replace example images only when a prompt or image-generation model change makes the existing illustrations unsuitable. Routine E2E runs and harness changes do not require replacing images. When a refresh is needed, use the outputs of one passing run for all examples, because Example C uses A and B as references. The test logs each output path.

## Implementation Notes

- The exposed tools are `gpt_imagegen` and `gpt_gifgen`; both call the ChatGPT Codex Images endpoints, `images/generations`, or `images/edits` when reference images are given.
- The backend rejects GIF output for ChatGPT sign-ins ([openai/codex#59890](https://github.com/openai/codex/issues/59890)), so `gpt_gifgen` requests one PNG sprite sheet. `frames` (4, 6, 9 or 12) picks the grid and size. The sheet is saved as `<gif stem>-sheet.png` before it is cut along the fixed grid, so it survives a failed cut. Frames are not moved or aligned: aligning silhouettes clipped subjects and flattened jumps in testing. Warnings for empty frames, content on cell edges and repeated cycles are appended to the result message and do not fail the call.
- `src/auth.ts` selects Codex OAuth, falling back to OmniRoute when unavailable. `GPT_IMAGEGEN_AUTH_PROVIDER=codex|omniroute` forces a route. V1 and MCP check `OPENCODE_AUTH_CONTENT` or OpenCode's `auth.json`, then `$CODEX_HOME/auth.json` (default `~/.codex/auth.json`). Skip expired tokens; never refresh or rewrite login files.
- `src/omniroute.ts` sends Codex references to `/v1/images/edits` as `images: [{ image_url }]`. Other routes use `image_url` / `image_urls` on `/v1/images/generations`. Empty OmniRoute environment variables mean unset: Claude Code supplies empty strings for unconfigured plugin options. MCP paths use `CLAUDE_PROJECT_DIR` or the working directory.
- The `baseURL` plugin option points those requests at a proxy serving the same endpoints instead; the proxy holds the ChatGPT credentials, so neither adapter looks up authentication and no credentials are sent.
- Output paths are resolved relative to the OpenCode context directory unless absolute, and existing files are never overwritten; suffixes `-v2` through `-v999` are tried.
- Reference images are read from paths relative to the OpenCode context directory and are embedded as data URLs after MIME detection.

## Publishing

- `package.json` `files` intentionally publishes only `dist`, `.claude-plugin/plugin.json`, `README.md`, and `LICENSE`.
- Run `npm run release:patch` (or `:minor` / `:major`) on a clean `main` tracking the fork. `scripts/prepare-release.ts` checks the upstream branch, shows changes since the previous first-parent tag, asks for confirmation, audits runtime dependencies, then runs `npm version` with scripts enabled so `scripts/sync-plugin-version.ts` stages the Claude manifest. It verifies the release commit and tag and pushes both atomically to the tracking remote.
- The tag push triggers `.github/workflows/release.yml`, which runs `npm run build` and then `npm publish --provenance --access public` via npm OIDC trusted publisher (no `NPM_TOKEN` secret) and creates a GitHub release with auto-generated notes. The `release` job waits for the `check` job, which runs the same `.github/workflows/_checks.yml` as CI. A failed `npm audit --omit=dev` therefore stops `npm publish`. The npm package must have GitHub Actions registered as a trusted publisher on npmjs.com for OIDC to work.
- Release notes are generated from pull request titles. If the release includes a breaking change (a title with `!`, such as `feat!:`), edit the GitHub release after the workflow creates it, and add a `Breaking changes` section at the top. For each change, write what changed and how users should update their usage, and link the pull request, for example:

  ```markdown
  ## Breaking changes

  - `size` is now required and accepts only `1254x1254`, `1536x1024`, `1024x1536`, `1448x1086`, `1086x1448`, `1672x941`, and `941x1672`. `auto` and other sizes are rejected. Pick the size with the closest aspect ratio and resize the output locally. (#108)
  ```
