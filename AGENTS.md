# bookmark-search AGENTS.md

## Build pipeline (two phases)

1. `node build.js` — reads `bookmarks.html`, parses `<a>` links, fetches URLs concurrently (5 at a time, 20s timeout, 1MB limit), extracts readable content via `@mozilla/readability`, generates tags via `tagger.js`, writes `docs/index.json`; also produces `docs/failures.json` if any URLs failed
2. `vite build` — bundles `src/main.js` + `src/style.css` into `docs/` with `base: "./"` for relative asset paths

`npm run build` runs both phases in sequence.

## Required before any build

`bookmarks.html` must exist at project root. It's in `.gitignore` — do not commit personal bookmarks.

## Dev server quirks

- `npm run dev` runs data generation then Vite on **port 8001** (not default 5173), `host: true`
- Custom middleware in `vite.config.js` intercepts `/index.json` and reads from `docs/index.json`
- `npm run dev:ui` starts Vite only (skip data gen), useful when iterating on frontend after data exists

## Vite config gotchas

- `emptyOutDir: false` — preserves `docs/index.json` during Vite builds (data is generated separately)
- `base: "./"` — ensures built asset paths work from subdirectories and file://

## Incremental builds

`build.js` reads existing `docs/index.json` (if present) and skips re-fetching URLs that already have entries. Only new URLs are fetched. Entries removed from `bookmarks.html` are cleaned out of the index. Existing entries have their titles updated from the bookmarks file.

## Failure reporting

When a URL fails to fetch (timeout, HTTP error, network error, invalid URL, etc.), the error is collected. After the build completes, a summary of all failures is printed to the console and written to `docs/failures.json` for manual review.

## Testing

- `npm test` — vitest, runs all 6 test files (53 build tests, 9 stars tests, 20 tagger tests, 4 functional tests). Functional tests start a real Vite dev server.
- `npm run test:coverage` — covers only `build.js` and `tagger.js` (excludes built assets and src/)
- Functional tests (`functional.test.js`) use 30s hook timeout — Vite `createServer` startup is slow
- Unit tests mock `fs`, `node-fetch`, `cheerio`, `jsdom`, `@mozilla/readability` via `vi.mock`
- `stars.test.js` uses dependency injection (passes mock `fetch` as parameter) to avoid global fetch stubbing issues in vitest fork pool

## Key project files

| File | Role |
|------|------|
| `build.js` | Data pipeline: parse bookmarks.html, fetch URLs (5 concurrent), extract content, incremental builds, write index.json + failures.json |
| `tagger.js` | Frequency-based keyword extraction (top 10 terms, filters stopwords + words <4 chars) |
| `src/main.js` | Frontend entry: fetches index.json, 150ms debounced search against title/url/tags/content |
| `src/style.css` | Dark theme (#1a1a2e bg, #16213e cards, #e94560 accent) |
| `index.html` | Vite entry HTML template |
| `vite.config.js` | Vite config: port 8001, host: true, base: ./, output to docs/, custom index.json middleware |
| `vitest.config.js` | Vitest: 30s test/hook timeout |
| `stars.js` | CLI tool to export GitHub starred repos to stars.txt using GitHub API |
| `stars.test.js` | 9 tests: validates CLI args, token, pagination, HTTP errors, network errors |

## CI / GitHub Pages

- `.github/workflows/build.yml` triggers on pushes to `main` touching: `bookmarks.html`, `urls.txt`, `src/**`, `build.js`, `tagger.js`, `vite.config.js`, `index.html`, `stars.js`
- CI runs `npm run test:coverage` first, then generates a test `bookmarks.html` via `./generate_bookmarks.sh`, then runs the full `npm run build`
- CI uses `node-version: 24` (the minimum supported is 18, but CI runs a newer version)
- After build, artifacts are uploaded: `docs/failures.json` (90-day retention) and `coverage/` report
- Deploy via `actions/upload-pages-artifact` + `actions/deploy-pages`
- Repo Settings → Pages → Source must be set to **GitHub Actions**

## Security (build.js)

URL validation (`validateUrl` + `isPrivateIP`) enforces:
- Only `http:` / `https:` protocols
- No embedded credentials
- Private/internal IP blocks (10.x, 172.16-31.x, 192.168.x, 127.x, 169.254.x, localhost, IPv6 fc/fd/fe80)
- Redirect targets re-validated before following
- Non-HTML content types skipped
- Responses >1MB truncated

## Node version

Node 22+. CI runs on node-version: 24.

## LLM Tagging

`llm-tagger.js` provides optional LLM-based tagging when the `LLM_TAGGING=true` environment variable is set. It calls an **OpenAI-compatible** `/v1/chat/completions` endpoint (supported by both llama.cpp and Ollama).

### Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `LLM_TAGGING` | *(unset)* | Set to `true` to enable LLM tagging |
| `LLM_BASE_URL` | `OLLAMA_BASE_URL` or `http://localhost:11434` | OpenAI-compatible server base URL (no `/v1` suffix) |
| `LLM_MODEL` | `OLLAMA_MODEL` or `gemma4` | Model/preset name for tag generation |
| `LLM_TIMEOUT_MS` | `120000` | Per-request timeout in milliseconds |

`OLLAMA_BASE_URL` / `OLLAMA_MODEL` are still honored as fallbacks for backwards compatibility.

### Response handling

The model is asked for `{"tags": [...], "category": "..."}`. `llm-tagger.js` accepts the content from either `choices[0].message.content` (OpenAI) or `message.content` (legacy Ollama) and extracts the JSON object even when wrapped in a markdown code fence.

### Fallback

On any failure (network error, timeout, invalid response), `llm-tagger.js` silently falls back to the basic frequency-based tagger from `tagger.js`.

### CI split

- GitHub-hosted runner (`ubuntu-latest`): tests and UI-only validation (`npm run test:coverage`, `npm run build:ui`); no llama.cpp access
- Self-hosted runner (`[self-hosted, linux]`): full data build with LLM tagging against the in-cluster llama.cpp service, then publishes the `ghcr.io/<owner>/bookmarks` image

The self-hosted runner receives `LLM_BASE_URL` / `LLM_MODEL` from its Deployment in the homelab repo. `LLM_MODEL` must match a llama.cpp model preset name (e.g. `Qwen3.8-27B`), not the GGUF filename.

## Container image CI

- `.github/workflows/docker.yml` builds `docs/` on the self-hosted runner (`runs-on: [self-hosted, linux]`) with `LLM_TAGGING=true`, then packages it into a `scratch` OCI image with `crane` and pushes `main` + `sha-<commit>` tags to GHCR.
- No Docker daemon is used: the runner runs in-cluster with a read-only root filesystem and no container runtime, so `crane append` replaces `FROM scratch; COPY docs/ /`.
- `pull_request` runs stay on `ubuntu-latest` and only validate the Vite build — untrusted PR code never runs on the self-hosted runner.
- `crane` is downloaded at a pinned version and verified against a SHA-256 checksum.
