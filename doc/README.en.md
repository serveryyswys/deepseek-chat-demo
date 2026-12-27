# DeepSeek Chat Demo

[中文](../README.md) · [English](README.en.md)

<div align="center">

**A self-hosted fork of DeepSeek's official chat-demo, with a whole set of extensions the official build doesn't have.**

The UI comes straight from the official project: identical colours, layout and components — nothing was redesigned.

[Live demo](https://deepseek.xclcs.top/) · [Prebuilt release](https://github.com/serveryyswys/deepseek-chat-demo/releases/latest) · [Changelog](#changelog) · [Build it yourself](#build-it-yourself)

<img src="https://visitor.serveryyswys.top/cnt/dschat-demo" height="22" alt="visitors" />

</div>

![Home screen](images/01-home.png)

---

## What this is

This repository is a fork of the official DeepSeek [chat-demo](https://github.com/deepseek-ai/chat-demo) v0.1.4, sharing the same code base. The whole app is **a pure static page**: it has no backend of its own — the browser talks directly to whichever API service you configure — and you can also just double-click `index.html` to use it offline.

Two things changed: **details restored to match the official website**, and **extensions the official build doesn't have**. Current version: **1.3.0**.

- The model spectrum was reorganised into two levels: "provider source → model"; search sources, speech entries and auxiliary models each got their own page.
- Added image generation, a gallery, service cards, a text shutter, balance queries and "configure search providers".
- Usage templates support flat, time-window and peak / off-peak pricing, and the turn cost overlay marks which basis applied.
- The model picker groups by provider and has a search box; added Rainyun and coding-plan presets.
- Read-aloud now strips markup before synthesising speech.

## Quick start

### Use the prebuilt release

Download the archive from [Releases](https://github.com/serveryyswys/deepseek-chat-demo/releases/latest), unzip it and double-click `index.html`. On first use, enter your API Key in Settings.

### Build it yourself

Node.js 22.12 or newer is required; pnpm is not needed:

```sh
npm install
npm run dev     # http://localhost:8090
```

Produce the static bundle:

```sh
npm run build   # outputs to dist/
```

You can serve `dist/` from any static server, or open `dist/index.html` directly (in that case both the browser and the API service must allow storage and cross-origin requests from `file://` pages).

`rspack.config.ts` points at `https://api.deepseek.com` by default. `createConfig({ apiOrigin, devServer })` lets you override the API origin and the dev-server proxy.

The commit hash shown on the About page is resolved in this order, so a build from your own clone always reports your local commit:

1. the `SOURCE_COMMIT` / `SOURCE_DATE` environment variables;
2. the git HEAD of the current directory;
3. the optional `commit` / `commitDate` fields in `package.json`.

Source archives have no `.git`. To embed an accurate commit hash:

```sh
SOURCE_COMMIT=$(git rev-parse --short HEAD) npm run build
```

Other commands:

| Command          | Purpose               |
| ---------------- | --------------------- |
| `npm run type`   | TypeScript type check |
| `npm run lint`   | oxlint                |
| `npm run format` | oxfmt formatting      |

Chat uses `deepseek-flash` by default and talks to the Anthropic-compatible Messages / Files API; speech uses the ASR / TTS endpoints. Requests rely on the search, link-reading, title and `latest_reminder` extensions, so a self-hosted service must support the corresponding capabilities. The formats an attachment can actually use are validated on the server side.

## Features

### Inherited from the official chat-demo

Multiple sessions with time grouping, rename and delete, edit a prompt, regenerate, version switching, deep thinking and smart search (with collapsible thinking titles and search / browse / find step rows), web search with source citations (collapsible thinking block, superscript citations in the answer, a "N pages" chip that opens the source list — see below), Markdown with syntax highlighting, KaTeX, Mermaid, attachments and voice input, read-aloud, Chinese/English and light/dark themes, history import and export. All of it is kept as-is.

### Restored from the official website

![Session list](images/04-sessions.png)

- **Session search**: searches titles and bodies of every session, shows a matching snippet, and jumps to the message on click.
- **Multi-select and batch actions**: an entry at the top-right of the list enters selection mode for batch pin, unpin and delete.
- **Context menu**: right-click a session to rename, pin, unpin, multi-select or delete it.
- **Pinned group**: pinned sessions form their own group at the top of the list.
- **Turn cost**: expand the button under an answer to see input/output tokens, cache hits, unit prices, cost and context usage. Prices follow the official Model & Pricing page: DeepSeek Flash charges 0.02 per million cached input tokens, 1 per million uncached input tokens and 4 per million output tokens (CNY, doubled during peak hours), and DeepSeek V4 Pro charges 0.15 / 4.5 / 13.5. Beijing time Monday to Friday 9:00–12:00 and 14:00–18:00 counts as peak, everything else as off-peak. With the model spectrum on, the per-model usage template wins instead.
- **Message navigator**: shows your reading position on the right and jumps to any message.
- **Back to bottom**: appears after scrolling up; jumps to the latest message.
- **Image lightbox**: images in the body and in messages open as a large preview with left/right switching.
- **Text attachment preview**: code and text attachments open in the right panel instead of forcing a download.
- **Long paste**: very long pastes are turned into a text attachment automatically, and can be restored to the input box later.
- **Attachments when editing**: editing a sent prompt carries its attachments into the editor so you can add or remove them.

None of the above exist in the original chat-demo; they were restored to match the official site. What a real conversation looks like (expand the thinking block to see the fetched pages and the reasoning; open the source panel and the turn cost under an answer):

![Deep thinking and web search](images/10-chat.png)

![Search source panel](images/11-search-sources.png)

![Turn cost](images/13-turn-cost.png)

## Extensions

This group is entirely additional, **off by default**, and each switch is independent: the first one only controls the model picker in the composer and does not affect the others. Turn on whichever you need under **Settings → Extensions**.

![Extension switches](images/02-extensions.png)

Scrolling further reveals the rest of the list (sub-agent dispatch, AI cursor, branch button, text shutter, service cards, balance query, image generation, gallery, better web search, collaborative storage), each with its own switch:

![Extension switches (second half)](images/12-extensions.png)

| Feature                 | Description                                                                                                            |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Model & reasoning level | Shows the current model and reasoning level at the bottom-right of the composer; switch models and drag the slider     |
| Model spectrum          | Replaces the built-in models with a multi-provider list: Anthropic / OpenAI Chat / OpenAI Responses / Gemini           |
| Model parameters        | Adds a "Model parameters" page for sampling, output, stop sequences and prompts                                        |
| Thinking translation    | Machine-translates expanded thinking into the UI language via Google or Bing, and can switch back to the original      |
| Suggested follow-ups    | Generates three plausible follow-up questions from the last few turns; costs one extra model call                      |
| Deep reading            | Gives the model `read_file` and `grep` tools, and lets it page through long files by itself                            |
| Sub-agent dispatch      | The main agent can dispatch sub-agents for parallel research, independent verification and bounded-scope subtasks      |
| AI cursor               | Lets the model revise its own sentences and move the cursor back to continue an earlier paragraph                      |
| Branch button           | "Branch into a new chat" in the answer toolbar, copying all versions into a new session titled " -branch"              |
| Text shutter            | Content wrapped in `!like this!` is masked by default and revealed on click                                            |
| Service cards           | The model returns `<card>{json}</card>`, rendered as time / location / balance cards                                   |
| Balance query           | The model can call `query_balance` for the current provider and report it as a card or in prose                        |
| Image generation        | The model can generate or edit images, stored in a local gallery; web images can be pulled into context                |
| Gallery                 | A "Gallery" settings page to browse, filter, bulk-download and delete local images                                     |
| Better web search       | Search has four modes (off / smart / standard / strict); strict requires at least one retrieval per turn               |
| Collaborative storage   | Syncs sessions and attachments to S3-compatible storage with per-device merge, concurrency, recovery and settings sync |

---

## Model spectrum

![Model spectrum](images/05-spectrum.png)

The screenshot shows a real setup: one DeepSeek provider with `deepseek-flash` and `deepseek-pro`, plus a SiliconFlow provider for comparison.

Turning on **Settings → Extensions → Model spectrum** adds a "Model spectrum" page and hides the API Key entry under Data management.

- **Provider** = protocol + endpoint + your own key. Built-ins include DeepSeek, OpenAI, Anthropic and Gemini, aggregators such as OpenRouter, SiliconFlow, 302.AI and AiHubMix, and regional platforms such as Kimi, Zhipu, Qwen, Doubao, MiniMax, Hunyuan, Baichuan and Rainyun. Rainyun has one preset per protocol: OpenAI-compatible calls `https://ai.rainyun.com/v1/chat/completions`, Responses calls `https://ai.rainyun.com/v1/responses`, and Anthropic calls `https://ai.rainyun.com/v1/messages` (the endpoint field is `https://ai.rainyun.com/v1` for all three). Package presets such as Zhipu GLM Coding Plan, MiniMax M Plan, OpenCode Go and OpenCode (usage) are kept separate from usage billing and skip the balance query.
- **Protocols**: `anthropic` (DeepSeek's native one), `openai-chat`, `openai-responses` and `gemini`. A conversation works the same way under all four; only the endpoint behind it differs.
- **Models** are referenced as `provider/modelId` and can be enabled or disabled individually, with their own context size and maximum thinking level. Known models get their context and thinking level filled in; unknown ones default to **8K context and level 3**, and every value stays editable.
- **First activation**: if a DeepSeek API Key was already entered, one DeepSeek provider and two models (both enabled) are created automatically; otherwise the table stays empty.
- **Keys**: each provider's key is stored locally only and never enters settings sync; the spectrum itself (providers and models) does sync.
- **Model picker**: grouped by provider name with a search box on top, matching model names or IDs.
- **Usage template**: opt-in per model. Enter input/output prices, tick "supports cache pricing" to also enter cache input/output prices; the unit can be per million or per thousand tokens, with CNY (or USD) as the conversion currency. When enabled, the "turn cost" overlay uses these prices; without the spectrum everything is priced with the built-in CNY table.
- **Time windows**: pick "Flat", "Time windows" or "Peak / off-peak" as the pricing mode. Time windows let you add several windows, each with its own prices and weekdays; matching uses local time and the weekday (start inclusive, end exclusive; equal start and end means the whole day; an end earlier than the start crosses midnight). Saving requires every day to be covered end to end from 00:00 to 24:00 with no gaps or overlaps.
- **Peak / off-peak**: enter a peak price and an off-peak price; add any number of peak weekday + time windows; matching any peak window uses the peak price and everything else falls back to the off-peak price. Each peak window must select at least one weekday.
- **Turn cost overlay**: with the usage template enabled, the overlay states which basis applied — flat, time window, peak or off-peak; without the spectrum it keeps showing the built-in peak / off-peak table.
- **Billing mode**: a provider can be marked "usage" or "package". Package plans have no balance to query, so the balance query is skipped and a daily quota applies instead.
- **TTS / ASR**: speech entries are added separately, each either DeepSeek native or an OpenAI-compatible `audio` endpoint; choose which TTS and which ASR are active. On first activation two DeepSeek speech entries are created from the DeepSeek API Key. OpenAI-compatible synthesis streams `response_format: pcm` (24 kHz, 16-bit, mono) to match the player.
- **The `read` tool**: `read_image` was folded into `read`, which dispatches by attachment type — images enter the context, audio goes through ASR, text returns its body, video is left to auxiliary models. `read` also accepts image URLs (see "Image generation"). Old `read_image` calls still work.
- **Auxiliary models**: image reading and audio listening can each be assigned a model; for now the configuration is only stored and does not yet route requests.
- **Capabilities**: `text` / `image` / `audio` / `video` / `tools`. Images and files still only enter the context under the native DeepSeek protocol; text, thinking and tool calls already work on the other protocols.

## Model parameters

![Model parameters](images/08-model-params.png)

Turning on **Settings → Extensions → Model parameters** adds a "Model parameters" page; turning it off hides the page and its parameters.

- **Independent of the master switch**: custom prompt (appended after the default system prompt, main chat only) and content safety checking.
- - **Behind the master switch**: when "Enable custom model parameters" is off, the following fields are greyed out and not sent; the server defaults apply.
    The table below is the sample-output field, shared by every protocol:
- **Fields depend on the protocol**: while configuring a single model in the model spectrum, only the parameters that protocol actually understands are shown. Anthropic exposes `temperature`, `top_p`, `top_k` and `stop_sequences`, plus `reasoning_effort` (low / high / max) and `thinking.budget_tokens` (1024–65536) when the model supports thinking; OpenAI Chat exposes `temperature`, `top_p`, `top_k`, `stop`, `seed` and `reasoning_effort`; OpenAI Responses uses `reasoning.effort` (low / medium / high); Gemini uses `thinkingConfig.thinkingBudget` (0–65536).

| Parameter   | Field            | Range                         |
| ----------- | ---------------- | ----------------------------- |
| Temperature | `temperature`    | 0–2, ignored in thinking mode |
| Nucleus     | `top_p`          | 0–1, usually tune only one    |
| Max output  | `max_tokens`     | 1–393216 tokens               |
| Stop words  | `stop_sequences` | One per line                  |

- **Extra reminders**: the same page toggles "current time, region, model name, user name, birthday"; disabled items are not included in the reminder line sent with requests. The user name and birthday must be filled in yourself — left empty, nothing is provided. Time comes from the local clock and can be "date / rough time (to the hour) / exact time (to the second)", defaulting to date.
- **Pretend to be Claude**: a gimmick. For a DeepSeek model under the Anthropic protocol it can be enabled per model; without the spectrum the same switch stays on this page. When on, the system prompt says "developed by Anthropic" while the custom prompt is still appended. It only changes the wording, not the model or endpoint requested.

Every item has its own switch: disabling one simply omits that field. Requests still go to `POST /anthropic/v1/messages` and are always streamed, with field names following that endpoint (not Chat Completions).

## Service cards and the text shutter

Two independent switches that only affect how the body is rendered and how the prompt is built.

### Service cards

With **Extensions → Service cards** on, just ask "what time is it", "what's the weather like today" or "how much balance is left"; the model puts the answer in a card inside the reply instead of a plain paragraph:

![Time card](images/19-card-time.png)

The card layout depends on the content:

- **Time**: a large clock, the place and time zone, the date, and a dial on the right. For an accurate clock, turn on **Provide current time** under Model parameters and pick _approximate_ or _precise_; then choose a province and city in General settings so the card can show the region and time zone.
- **Location**: label, place, address and coordinates as text only — no map.
- **Balance**: account, amount and currency, turning red when the balance is low.
- **Generic**: anything else is shown as a title plus a few key/value rows, e.g. weather (today, tomorrow, temperature, tips, what to wear) or notes about a place.

![Weather card](images/20-card-weather.png)

When a lookup fails the card still appears and states the reason, so the model never invents numbers:

![Card when a lookup fails](images/21-card-weather-fail.png)

These Model parameters decide what the model knows and therefore what a card can say:

![Time and location under Model parameters](images/18-card-context-settings.png)

### Text shutter

Content wrapped in `!like this!` is rendered as a masked block: hidden by default, expanded on click; Markdown images are never treated as a shutter.

With both switches off the prompt never mentions this syntax, so the model never uses it.

## Balance query

Turning on **Settings → Extensions → Balance query** gives the model a parameterless `query_balance` tool:

- DeepSeek returns the total and currency of `balance_infos[0]`; Moonshot and SiliconFlow return the available balance; OpenRouter returns the smaller of remaining limit and budget, marked USD.
- The result can be spoken or shown as a balance card; the amount is copied verbatim from the tool result with no conversion.
- Package providers have no balance, so the tool explains that a daily quota applies.

## Image generation

![Image generation settings](images/09-image-generation.png)

Turning on **Settings → Extensions → Image generation** adds an "Image generation" page: enter the service URL (OpenAI-compatible, e.g. `https://api.openai.com/v1`), the API Key and the image model (e.g. `gpt-image-1`), then set the default size, images per request and whether the edit endpoint is supported. The image key syncs with "Sync local settings" (written in plain text into the cloud `settings.json`); without settings sync it stays on this device.

- **Two tools, chosen by the model**: `generate_image` creates from scratch via `POST {base}/images/generations`; `edit_image` edits or image-to-images from images already in the conversation via a multipart `POST {base}/images/edits`. The model uses the former for a new image and the latter to modify an existing one; they never substitute for each other.
- **Edit endpoint**: `edit_image` is only declared when "supports edit endpoint" is on, so models that lack it never see the tool. Reference images come from the local attachment store, capped at 20 MB each and 4 images; `images` is required.
- **Viewing images**: with image generation on, an extra `read` tool is provided; `file` takes a filename or an attachment id from the previous turn's Markdown. It uploads the image to the Files API and returns it as an image block in the tool result, so the model can recognise or continue editing it next turn.
- **Reading web images**: `read` also accepts an image URL. It checks `content-type` (or the extension) to decide whether the URL is an image; if so it downloads into the local gallery, marks it "downloaded from web" and puts it into context the same way; if not it falls back to reading the page. Sites without CORS fall back to page reading.
- **Parameters**: both tools accept `prompt`, `size` and `count` (edit also requires `images`). The model chooses the size it needs (any `WxH`, or `auto`); without one the configured default is used.
- **Results**: the returned `b64_json` or image URL is downloaded into the local attachment store, and the tool only hands the model a Markdown line such as `![生成图片 1](attachment:<id>)`; the body renders it inline and clicking opens the lightbox.
- **Sync**: generated images are attached to the current answer and stored under `files/<id>` with the session, so other devices download the originals after pulling the session.
- **Requirements**: the image service must allow browser CORS; DeepSeek's chat API has no image generation, so a compatible service is required.
- **Gallery**: turning on **Settings → Extensions → Gallery** adds a "Gallery" page listing every local image original, newest first, filterable by "user upload / model generated / downloaded from web". "Select multiple" enters a mode where you can download a ZIP or bulk delete; "Cancel" returns to browsing; right-click also offers copy as base64, download, view or delete. Uploads are blue, generated images purple and web downloads orange. Deleting only removes the local original and references in messages; cloud `files/<id>` objects are never physically deleted.

## Better web search

![Search mode: strict](images/14-search-mode-strict.png)

Turning on **Settings → Extensions → Better web search** turns the composer's search button into a four-state picker. Each click moves to the next mode, and the button's label and icon show the current one:

| Mode         | Behaviour                                                                                          |
| ------------ | -------------------------------------------------------------------------------------------------- |
| Off          | No search tool is declared; the model cannot go online                                             |
| Smart search | Original semantics: the search tool is handed to the model, which decides                          |
| Standard     | Search becomes a function tool `web_search` the model calls; the client runs it                    |
| Strict       | Unless a retrieval or visit happens in the turn, the client clears the answer and forces one retry |

![Search mode: standard](images/15-search-mode-standard.png)

Each mode has its own icon, so the current one stays recognisable when the composer collapses to icons only. The search sources described below are a different thing: they decide **which service runs searches** and **how each purpose is routed**, while these modes decide **whether and how this turn searches**.

## Search sources

![Search sources](images/17-search-sources.png)

The "Search" page under Model spectrum holds the global search setup: where searches run and which source serves which purpose. It is independent of the modes above — the mode decides whether and how a turn searches, the source decides which service goes out and fetches.

- **Add a source**: pick a service from the list, one entry per source, with an optional key and instance URL. A source can be added only once.
- **Configure search providers**: the section at the top assigns sources per purpose — keyword retrieval, web fetching and image search can each use a different source; unassigned purposes use the current search source. Deleting a source clears the assignments pointing at it.
- **Image search**: once assigned to a source with an image API, the model gets an `image_search` tool returning image URLs and source pages by keyword; call `read` on an image URL to actually look at it. Only SearXNG (`categories=images`), Brave (`/images/search`) and Tavily (`include_images`) provide image APIs; DeepSeek only supports reverse image search when you attach an image, not keyword image search.
- **Local search**: the "Local search" source needs no key — the client fetches Bing's RSS results and can still use `webfetch` for the body. The request order is "relay address → same-origin `/localsearch` → `r.jina.ai`". The default relay is `https://apifetch.xclcs.top`; it is a zero-dependency Cloudflare Worker, with source and deployment in [chat-demo-relay](https://github.com/serveryyswys/chat-demo-relay). When the relay is unavailable, same-origin forwarding is tried next:

  ```nginx
  location = /localsearch {
      proxy_pass https://www.bing.com/search;
      proxy_set_header Host www.bing.com;
      proxy_set_header User-Agent "Mozilla/5.0";
      proxy_ssl_server_name on;
      proxy_ssl_name www.bing.com;
  }
  ```

## Collaborative storage

Turning on **Settings → Extensions → Collaborative storage** adds a "Collaborative storage" page for the endpoint, region, bucket and Access Key / Secret Key (plus path prefix and path style). It syncs once immediately after saving, once at browser start and then every N minutes; "Sync now" is always available.

- **Order**: merge and push first, then pull — so local sessions are never overwritten by the remote side before merging.
- **Progress**: the status line shows the current stage and counts (scanning the cloud, uploading changes, uploading attachments, pulling the cloud, downloading content) with a progress bar; when done it shows the last sync time, on failure the reason.
- **Cloud layout**: `devices/<device>/manifest.json` is the manifest (id, update time, which device holds the content); each session is stored separately as `devices/<device>/sessions/<id>.json`, attachment originals as `files/<attachment id>` and deletion commands as `ops/<device>/<time>.json`.
- **When it syncs**: one round when the page opens, then polling per "sync interval"; local changes (new session, retitled session…) sync automatically about 4 s later, and returning to the page, refocusing the window or regaining the network also triggers a sync (two passive syncs are at least 20 s apart; a throttled one is retried when the interval ends). While syncing, "Syncing…" appears to the right of the settings entry at the bottom of the sidebar, turning into "Synced" (green) or "Sync failed" (yellow) for 3 s afterwards.
- **Settings sync**: "Sync local settings" is per device, off by default. When on, every user setting except the collaborative connection / transport config (`chat-demo:sync-*`) syncs, including the chat and image generation API keys (encrypted with AES-256-GCM and a key derived from local storage credentials before being written): the cloud holds a single `settings.json` and the newer update wins. Local changes push after about 4 s, cloud updates apply automatically. Turning it on the first time only establishes a baseline — if the cloud already has settings, the cloud wins, so flipping the switch does not wipe other devices. In recovery mode settings likewise come only from the cloud and are never written back.
- **Encrypted upload**: session objects are sealed into a `{ sealed, cipher }` envelope (AES-256-GCM, key derived from local storage credentials) so the cloud only holds ciphertext; legacy plaintext objects are still readable and are rewritten in place into ciphertext when downloaded. Attachment images and manifests are uploaded as-is and not encrypted — the bucket may serve other purposes, so files stay directly usable.
- **Device audit**: each device posts its identity under `audit/devices/` (browser name from Client Hints, OS, IP, first and last seen) and a protocol file under `audit/protocol/`. The "Device audit" section lists every device; "kick" requires the device management key (only ciphertext is stored in the cloud). A kicked device that reads `kicked` on its next sync immediately wipes its local keys, sessions and images. Joining does not need the management key — only operating devices does.
- **Only changes are transferred**: before uploading it scans the cloud once (a single listing yields manifests, commands and existing attachments), uploads only changed sessions and manifests, skips attachments already listed instead of HEAD-ing each one, reuses unchanged manifests while pulling and skips downloads. With no changes a round writes nothing. Listings paginate with `continuation-token`; when a compatible implementation only reports truncation without a token, `start-after` continues from the end of the previous page, so even thousands of objects never hide another device's manifests and sessions.
- **Pull verification**: after a round, sessions are checked against manifests and cloud objects; anything missing is re-pulled immediately, and if it still fails the status says "N sessions could not be pulled, will retry next sync" instead of silently reporting success.
- **Concurrent transfer**: "Concurrent transfer" has a switch and a count (1–8, default 4) controlling how many objects and parts upload and download at once; with the switch off everything is sequential. Attachments over 8 MiB are split dynamically (5–64 MiB depending on size), uploaded in parallel and merged; if the server lacks multipart support or CORS doesn't expose ETag, multipart is aborted and falls back to a single PUT.
- **Turbo transfer**: the same page has "Turbo transfer", a switch plus a concurrency (16/32/64/128, default 32). When on, this larger value replaces the normal concurrency and the real speed only depends on the storage service; the normal input is greyed out. Turning off "Concurrent transfer" disables the whole item.
- **Recovery mode**: with "Recovery mode" on, sync only downloads: every round re-downloads all cloud session objects and overwrites local ones regardless of timestamps; local changes are no longer uploaded and neither manifests nor deletion commands are written. Sessions that exist only locally are kept. Deletion records are ignored, so a session being recovered cannot be blocked by an old tombstone.
- **Rebuildable manifest**: if a manifest is lost or corrupted (e.g. written as 0 bytes), sessions are recovered from `devices/<device>/sessions/<id>.json` and the manifest is rewritten with the real update times; existing local sessions are not overwritten and deleted ones do not come back.
- **No cache reads**: storage requests always use `cache: no-store` so a 304 never yields a stale or empty copy.
- **Missing attachments**: only attachments actually present in the scan are requested; references with neither a local original nor a bucket object trigger no request at all, and a real 404 is remembered for 7 days.
- **Deletion is a command**: deletion is not a snapshot overwrite but a separate command object `ops/<device>/<time>.json`. Commands land in a local IndexedDB outbox first and are removed only once uploaded or once the target session no longer exists; failures retry forever, and other devices delete when they read the command.
- **Recovered sessions are never deleted by mistake**: when a session reappears locally (pulled from another device, imported or recovered), its old tombstones and outbox commands are dropped and never uploaded. After an accidental delete, run `chatDemoDebug()` in the console to enable debug mode, then "Recover cloud sessions" under Collaborative storage to clear local deletion records and ignore old commands.
- **Session times**: sessions also store an `activityAt` used for display, so recovering an old session restores its list time from the last message; `updatedAt` is only used for sync comparison and recovery no longer pushes every list time to today.
- **Sync only writes**: a round only adds or overwrites objects in its own namespace; it never deletes or rewrites another device's data. Deletion only happens in the "read deletion commands and clean up locally" step — cloud objects are never physically removed.
- **Tombstones**: kept forever and removed only when the tombstone is not older than the session's update time, so edits after a delete are never swallowed; only "Recover cloud sessions" in debug mode can undo a deletion.
- **Error messages**: S3 error codes (`AccessDenied`, `NoSuchBucket`, `SignatureDoesNotMatch`… ) are translated into actionable Chinese instead of relying on each implementation's own message text.
- **Config change stops the round**: write operations compare connection parameters first; if bucket, keys or prefix change, the round stops and the status names the changed field, so writes for the old config never mix into the new target. Read-only pulls and downloads keep working and finish. A new round with the new parameters starts right after the current one, without waiting for the next interval.
- **Bucket requirements**: CORS for the page origin (GET / PUT / HEAD / POST / DELETE / OPTIONS) with `ETag` exposed (needed for multipart uploads). Keys are only stored in the local browser; a dedicated key limited to that prefix is recommended.
- **Scope**: S3-compatible object storage only; browsers cannot talk to databases such as MySQL directly — that would need a server-side API.

## Other additions

- **Balance warning**: polls `GET /user/balance` every 20 s; when the balance is low it is shown above the composer and the welcome text is replaced.
- **Clean-up before read-aloud**: before synthesis it strips tool tags, card JSON, code blocks, images and URLs locally, and keeps only the text of headings, lists, quotes, emphasis and table pipes; when nothing is left it says so and makes no request.
- **Content safety check**: a switch that sends `safety_check: { level: 'high' }` when on and omits the field when off; it lives in General settings when model parameters are off and moves to the "Model parameters" page when they are on.
- **Tool and attachment status**: file reads, retrievals and sub-agents triggered by extensions appear on their own line; while waiting for the first event it shows "reading text / analysing image".
- **About section**: shows version, build commit and date, read from git at build time.
- **Site title**: `SITE_TITLE` is read at build time into the page `<title>`.

## Official limits made configurable

The official site enforces these on the server; this project turns them into local settings under **Settings → General**:

- Output speed: limits how fast the answer is rendered; the model still generates at full speed.
- Regenerate limit: the official `regenerate_quota`, 5 by default.
- Edit rate limit: how many edits or regenerations are allowed per time window.
- Anti-addiction: a daily spending cap; once reached no requests are made for the rest of the day, resetting at 01:00 the next day.

They only take effect in the frontend and do not change any server-side policy.

## Data

API keys and settings live in browser localStorage; sessions and attachment originals live in IndexedDB, isolated by browser profile and by site origin. When you send messages, upload attachments or use speech, the corresponding content is submitted to the configured API service.

History import/export in settings uses ZIP. Import replaces all local sessions and attachments after confirmation and validation; export contains sessions and locally available image originals, but no API keys, settings or non-image attachment originals.

**Settings → Data management → Delete all conversations** clears every local session, attachment original and unsent draft after confirmation; API keys and other settings are kept, and files already uploaded to the API service are unaffected.

**Settings → Data management → Reset all settings and sessions** clears local IndexedDB and every local setting (including API keys, collaborative storage config and deletion records) and reloads the page. Unlike "Delete all conversations" it also clears settings and tombstones, so re-entering the connection details is enough to pull cloud sessions back.

![About](images/03-about.png)

## Changelog

### 1.3.0

- Usage templates gained a pricing mode: flat, time windows or peak / off-peak.
- Time windows allow several windows, each with its own prices and weekdays; matching uses local time and the weekday, equal start and end means the whole day, and saving requires each day to be covered end to end without overlaps.
- Peak / off-peak takes a peak price and an off-peak price, with any number of peak weekday + time windows; matching any peak window uses the peak price and everything else falls back to the off-peak price.
- The turn cost overlay marks the applied basis: flat, time window, peak or off-peak.
- The model picker groups by provider and has a search box.
- Added Rainyun (OpenAI Chat, Responses and Anthropic presets) and coding-plan presets: Zhipu GLM Coding Plan, MiniMax M Plan, OpenCode Go, OpenCode (usage) and a generic package preset; package billing is separate from usage and skips the balance query.
- The add-provider dialog no longer shows the leftover billing selector; billing follows the chosen preset. Rainyun calls `/v1/chat/completions`, `/v1/responses` and `/v1/messages` for the three protocols.

### 1.2.0

- The model spectrum became a two-level "provider source → model" UI; the provider picker lists rows with icons, models are shown as a card grid, and known models inherit context and thinking level while unknown ones default to 8K context without forced thinking.
- Four new spectrum pages: search sources, speech (TTS / ASR separately), auxiliary models and usage templates; providers can be "usage" or "package".
- Search sources expanded to local, DeepSeek, Zhipu, Alibaba Bailian, Tavily, Exa, Brave and SearXNG, each with an icon and its own key.
- Added "Configure search providers": keyword retrieval, web fetching and image search each get their own source; image search supports SearXNG, Brave and Tavily.
- The four search modes each have their own icon, recognisable even when the composer collapses to icons only.
- Added image generation and editing tools storing results in the local attachment store; the gallery supports filtering, sorting, multi-select ZIP download and deletion (uploads blue, generated purple, web downloads orange).
- `read` accepts image URLs: it checks whether the URL is an image, downloads it into the gallery and puts it into context, or falls back to reading the page.
- Added two extensions: service cards (time, location, balance, Material 3 style) and the text shutter.
- Added the `query_balance` tool and balance cards; without the spectrum the turn cost always uses the built-in CNY price table.
- The system prompt now starts with identity, time and location; the time can be date / rough time (to the hour) / exact time (to the second).
- Gimmick: a DeepSeek model under the Anthropic protocol can pretend to be Claude.
- Read-aloud strips tool tags, card JSON, code blocks and Markdown symbols locally first.
- Collaborative storage: session bodies are uploaded encrypted, plus device audit, a management key and self-wipe for kicked devices; settings sync was split into receive-only and configured sources.
- The request path was consolidated into `replyPlan` and `toolDispatch`, deciding model, thinking, search, tools and prompt in one place.

### 1.1.0

- Every answer ends with a generated-content notice.
- Collaborative storage: the sync notice moved to the right of the sidebar settings entry, showing "Syncing…", then briefly "Synced" (green) or "Sync failed" (yellow) for 3 s.
- Collaborative storage: a per-device "Sync local settings" switch; apart from API keys and the collaborative connection / transport config, settings sync across devices, with a single cloud `settings.json` where the newer update wins; recovery mode applies the cloud only and never writes back.
- Collaborative storage: a 20 s passive sync interval; a throttled sync retries when the interval ends, avoiding a full rescan when switching back to the window.
- Interrupted answers: a stream silent for 60 s ends with "answer interrupted, please retry"; background tabs write at a 100 ms throttle and realign to the latest body when you return.

### 1.0.0 (first release)

- First stable release, continuing from the official chat-demo v0.1.4.
- Added session search, multi-select batch actions, context menus, pinned groups, turn cost, the message navigator and the image lightbox to match the official site.
- Extensions: model & reasoning level, thinking translation, suggested follow-ups, deep reading, sub-agent dispatch, AI cursor, branching and model parameters.
- Collaborative storage: S3-compatible merge-based sync with concurrent and turbo transfer, recovery mode, pagination fallback, pull verification and immediate sync.

## Repository layout

```text
src/
  app/                 app layout, theme and global styles
  components/          chat, settings, Markdown and other UI components
  i18n/                Chinese and English strings
  services/
    api/               API requests, SSE and protocol types
    chat/              sessions, message branches, local storage, tool execution, cursor, import/export
    markdown/          Markdown parsing, syntax highlighting and diagrams
    spectrum/          model spectrum: providers, models, search sources, speech and pricing
    speech/            recording and read-aloud
    sync/              collaborative storage and settings sync
  utils/               shared helpers
doc/
  README.en.md         English documentation (this file)
  images/              screenshots used by the READMEs
```

## Credits and license

The project builds on the following MIT projects, whose copyright notices are preserved; see [NOTICE](../NOTICE) and the About page for the full text:

- [deepseek-ai/chat-demo](https://github.com/deepseek-ai/chat-demo): the base project, modified here since v0.1.4.
- [Microqian2th/dsh-codex-effort-slider](https://github.com/Microqian2th/dsh-codex-effort-slider): geometry, colours and stardust effect of the reasoning slider.
- [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness): the anonymous translation protocol and segmentation strategy of thinking translation, based on `dsh-experimental-translator` and `dsh-experimental-client-ui-cot-translation` (v0.2.1-alpha.2).

Released under [MIT](../LICENSE), `Copyright (c) 2026 serveryyswys`. The license and NOTICE are copied into `dist/LICENSE`, `dist/NOTICE` and `dist/static/license.txt` at build time — keep them when redistributing; third-party dependencies follow their own licenses.
