# Livelyrics — Architecture & Module Contracts

Livelyrics is a **local web app** a band's visual operator runs on their own laptop:

1. **Upload** an audio file → the browser analyses it (tempo, beats, energy, sections, waveform).
2. The server **researches** the song & band with Claude (web search) acting as the band's
   dedicated stage-visual designer, then **designs** a `DesignPlan`: key visual (主視覺), palette,
   motif, typography, per-section scene + lyric presentation, cue notes. Without an API key the
   research is **免費研究** (MusicBrainz + Wikipedia + a local lyric / audio analysis) and the offline
   designer follows its findings; **用 claude.ai 研究** hands the whole job to the user's own
   claude.ai chat by copy and paste (see "免費研究與手動 Claude 模式" below).
3. The **operator console** (`/p/[id]`) shows everything (lyrics, timeline, design rationale, research,
   cue notes, controls, live preview) and lets the operator play/seek/jump lyrics/override.
4. The **projection output** (`/p/[id]/output`, a second browser window on the projector) shows
   **only animation + lyrics**, driven by the console over a `BroadcastChannel`.

The same app also runs on Vercel in **cloud mode** (Postgres documents, Vercel Blob files, one pipeline
step per request, optional password gate); see "Cloud mode (Vercel)" below. Local mode is the default and
unchanged.

Research basis: `reports/音樂祭大螢幕歌詞與視覺設計.md` (industry practice). Key principles that must
show up in the product:

- 視覺是配角、托起樂團：visuals support the band; lyrics are shown **selectively and styled as part of
  the artwork**, not as a karaoke subtitle for the whole song. Each section decides the screen's role
  (imagery / lyrics / light).
- A show "world" (世界觀) first: key visual → palette & motifs → per-section imagery from lyrics.
- Readability on big screens: bold weights (600+), contrast ≥ 4.5:1, ≤ 2 lines, ~16 CJK chars/line,
  avoid clutter; keep lyrics out of the singer's IMAG zone; safe area ~90%.
- Sync is layered: timecode-like track playback **+ always a manual fallback** (live cueing), a one-key
  blackout, and nothing that can crash the output. Real-time AI is not used during the show; all
  generation happens before the show, playback is deterministic.

## Tech

- Next.js 16 App Router (webpack: `npm run dev` / `npm run build` use `--webpack`), React 19, TypeScript
  strict, Tailwind v4 (design tokens in `src/app/globals.css`, see "Design system" below), `motion` v13
  (springs, `src/lib/motion.ts`), `@phosphor-icons/react` (icons).
- Read `node_modules/next/dist/docs/` before using Next APIs — this Next version differs from older
  ones (e.g. route `params` is a Promise; `PageProps<'/p/[id]'>` / `RouteContext` global helpers).
- `@anthropic-ai/sdk` (server only), `zod` v4, `music-metadata` (browser tag reading), `react-markdown`
  + `remark-gfm` (via `src/components/ui/Markdown.tsx`), `vitest` for unit tests (`src/**/*.test.ts`).
- **Do not add dependencies** (package.json is frozen during parallel work). WebGL is hand-written GLSL.
  Exception agreed for phase 1b: `mediabunny` (MP4 / WebM muxing for the video export, browser only).
  Cloud mode: `@vercel/blob` (server: head / del; browser: `@vercel/blob/client` upload), `@neondatabase/serverless`
  (server, SQL over HTTP), dev only `@electric-sql/pglite` (Postgres in WASM for the tests). Round 15:
  `@huggingface/transformers` (pinned 4.3.1; browser worker only, plus the local evaluation in Node) for
  「AI 自動對時」 — `.npmrc` skips its `onnxruntime-node` CUDA download.
- UI language: **Traditional Chinese (繁體中文)** for all user-facing text.

## Shared contracts (already written — do not change without coordination)

| File | What |
|---|---|
| `src/lib/types.ts` | `Project`, `SongMeta`, `AudioAnalysis`, `Lyrics`/`LyricLine` (round 14 `estimated`, round 15 `aligned`), `Research`, `PipelineEvent` (incl. `attached`), `ProjectSummary` (accent, palette, error), phase 4 `MoodImage` / `DesignDirection` / `DirectionSet`, phase 4b `DesignEngine` (`claude` / `offline` / `free` / `manual-claude`), `PublicInfo`, `PlanSource`, phase 5a `SongTimecode` (`Project.timecode`, song `SetItem.timecode`) |
| `src/lib/schema.ts` | zod `DesignPlanSchema` + closed vocabularies `SCENE_IDS`, `LYRIC_STYLE_IDS`, `LYRIC_PLACEMENTS`, `SECTION_KINDS`, `FONT_IDS`; phase 7 `SceneProgramSchema` (`DesignPlan.sceneProgram`), `TYPE_RELATIONS`, `ZoneSchema` |
| `src/lib/stage/program/contract.ts` | phase 7: the scene program uniform contract (`PROGRAM_UNIFORMS`, the prelude / epilogue, `PROGRAM_CONTRACT_DOC`); `validate.ts` the program validator |
| `src/lib/stage/protocol.ts` | `StageState`, `StageOverrides`, `StageMessage`, `channelName()`, `showChannelName()`, `StageTransition`, `LimiterReport` (phase 3), `LiveAudioFeatures.clock` (phase 5a), `parseStageMessage()`, `StageStore`, `createStageStore()`, `stageTime()` |
| `src/lib/stage/safety.ts` | LED 安全模式 (phase 3): settings, cap / soften maths, source-level rules, `FlashDetector`, `FlashLimiter` |
| `src/lib/visuals.ts` | phase 8 (研究找到的素材): limits, kind labels, coercion of `Project.collected` / Claude's candidate list, `stageCollected`, `mergeCollection`, the authorization note, the log line (`collectedSummary`) |
| `src/lib/moodboard.ts`, `src/lib/directions.ts` | phase 4: mood board limits, colour extraction, coercion, summary; directions coercion, select / undo / comment transforms, style-frame moments, the sign-off sheet data |
| `src/lib/timeline.ts` | `lineIndexAt`, `lineSpan`, `lineProgress`, `sectionIndexAt`, `envelopeAt`, `beatPhaseAt`, `formatTime` (rounds to 1/100 s) |
| `src/lib/fonts.ts` | next/font loading (`fontVariables`); re-exports `src/lib/font-meta.ts` |
| `src/lib/font-meta.ts` | `FONTS` registry + `fontStack(cjkFont, latinFont)` without next/font, so server code and tests can import it |
| `src/lib/api-client.ts` | typed browser fetchers for every API route (routes must match exactly) |
| `src/components/ui/*` | the component kit (see "Component kit" below); `Button`, `Panel`, `Badge`, `Kbd`, `cx`, `Markdown` keep their old signatures |

Cross-module stubs (owner replaces the implementation, **keeps the exported signatures**):
`src/lib/audio/{analyze,metadata,live}.ts` (AUDIO), `src/components/stage/StageView.tsx` (STAGE),
`src/lib/lyrics/lrc.ts` (SERVER), `src/lib/server/designer/index.ts` (DESIGNER).

## Routes

| Route | Owner | Purpose |
|---|---|---|
| `/` | HOME | upload dropzone + server status, 樂團 (band shelf), 作品庫 (project library); `?band=<id>` preselects the band of a new song |
| `/b/[id]` | HOME | 樂團: visual bible summary + 「從作品產生視覺聖經」, shows, the band's songs, the shared 樂團素材 library |
| `/b/[id]/bible` | HOME | 視覺聖經 editor (every field, live stage preview) |
| `/s/[id]` | HOME | 演出: setlist editor (songs + walk-in / interlude / standby / walk-out looks, reorder, running time, readiness, show canvas, 整場弧線); 「開始演出」 |
| `/s/[id]/live` | CONSOLE | 演出控制台: setlist rail with GO / standby, and the console of the item on air (song console or look console) |
| `/s/[id]/output` | STAGE | the show's one projection window (show channel; performs the take transitions itself) |
| `/p/[id]/process` | HOME | runs/observes the pipeline with live progress, then hands off to the console |
| `/p/[id]/lyrics` | HOME | lyrics editor: import/paste/LRCLIB pick, 「AI 自動對時」 (in-browser Whisper), tap-sync, nudge, auto-distribute, 確認全部時間 |
| `/p/[id]` | CONSOLE | operator console |
| `/p/[id]/output` | STAGE | projection window — animation + lyrics only |
| `/p/[id]/export` | STAGE + HOME | pre-rendered video export for media servers (`?t=` = 單格預覽 time; the console passes its playhead) |
| `/p/[id]/venue` | STAGE | 場地模擬 (round 34): the song's live stage on the screen of a 3D model of the hall, seen from any seat (`?venue=` picks the hall; 臺大一活怡仁堂 is the only one so far) |
| `/p/[id]/proposal` | HOME | 一頁提案 (phase 4): the band sign-off sheet of the design directions, A4 landscape print layout, 「列印／存成 PDF」 |
| `/p/[id]/type` | HOME | 排版 (phase 6): the song's 字體語言 and every line's composition, desktop and phone (edits live on the projection) |
| `/stage-lab` | STAGE | dev gallery of every scene × lyric style with a demo plan (`?voice=&aspect=&project=`: 字體藝術 in a voice on a canvas; `?program=`: 專屬畫面) |
| `/login` | HOME | password page (only with `LIVELYRICS_PASSWORD`; `?next=` = where to go after signing in) |
| `/api/status` | SERVER | `{ claude, model, dataDir, storage: { mode, cloudConfigured, missing, onVercel }, auth, keySource, keyEditable }` (never touches storage; never the key, not even masked) |
| `/api/settings/api-key` GET/PUT/DELETE | SERVER | round 13 「設定」: `KeyStatus { configured, source: env \| settings \| null, masked, editable }` / PUT `{ key }` (sk-ant-…, same-origin only) / DELETE 移除金鑰 (local mode; 409 on Vercel) |
| `/api/auth/login` POST, `/api/auth/logout` POST | SERVER | password gate: JSON `{ password, next? }` or a plain form post → session cookie / clear it |
| `/api/blob/upload` POST | SERVER | cloud: signs one browser upload to Vercel Blob (`@vercel/blob/client` `handleUpload`, see "Cloud mode") |
| `/api/projects` GET/POST | SERVER | list summaries / create (local: multipart `audio`, `meta` JSON, `analysis` JSON; cloud: JSON `{ blob, fileName, meta, analysis, bandId? }` after the browser uploaded to Blob) |
| `/api/projects/[id]` GET/PATCH/DELETE | SERVER | project JSON / patch `{meta?, lyrics?, plan?}` / delete |
| `/api/projects/[id]/audio` GET | SERVER | stored audio with **HTTP Range** support (seeking); cloud: 307 to the blob |
| `/api/projects/[id]/assets` GET/POST | SERVER | band media list / upload (multipart `file` + `meta` JSON `{width,height,duration?,name?,kind?,note?,tags?}` measured in the browser; magic-byte sniffed PNG/JPG/WebP/GIF/MP4/MOV/WebM, SVG rejected, 500 MB) → `{asset, assets}` |
| `/api/projects/[id]/assets/[assetId]` GET/HEAD/PATCH/DELETE | SERVER | file with HTTP Range / edit `{name?,note?,tags?,kind?,stageOff?}` (`stageOff` only for AI 背景圖; `origin` is never read from a body) → `{asset, assets}` / delete (also clears plan sections that showed it) |
| `/api/projects/[id]/visual-review` GET/POST | SERVER | 看成品 (round 31): `VisualReviewStatus` (whether a look at the real frames is due, and the moments to render) / `{ stamp, manual?, frames }` → the saved project once Claude kept or corrected the program; 202 `{ running: true }` while another request reviews the song, 409 not eligible / already looked at / the program changed, 403 cross-site (`maxDuration` 300) |
| `/api/projects/[id]/ai-backgrounds` GET/POST | SERVER | AI 背景圖 (round 30): `AiBackgroundResponse` (200 for every existing project, also with the feature off) / `{ expectCalls, references? }` → one still (round 32: `references` = ids of the pictures to send along, Gemini only), the same shape plus `created` and `referencesSent`; 409 for a stale count, a running request or a limit, 403 off or cross-site, provider failures 502 / 422 / 429 / 503 / 504 (`maxDuration` 150) |
| `/api/projects/[id]/title-card` POST | SERVER | 字卡質感 (round 39): `{ glyphs (base64 PNG of the card's glyphs), layout, material, expectCalls }` → `AiBackgroundResponse`; one image call on the AI 背景圖 counter, the answer stored as the song's title material (`Asset.titleCard`) |
| `/api/projects/[id]/ai-motion` GET/POST | SERVER | AI 背景圖's motion clip (round 33): `AiMotionResponse` (the song's motion state: `supported`, `calls`, `pending`, `failed`, `blocked`) / `{ still, expectCalls }` → starts the clip of one generated still; answers with `pending` once the provider accepted the job, or with `created` when the provider had to be waited for inside the request; 409 stale count / a clip already pending / a limit / a square canvas, 403 off, not Gemini or cross-site, provider failures as above (`maxDuration` 300) |
| `/api/projects/[id]/ai-motion/check` POST | SERVER | Round 33: asks whether the pending clip has arrived and stores it (`created`); nothing pending, or another request fetching, answers the current state. The page calls it every 8 s while a clip is pending (`maxDuration` 150) |
| `/api/projects/[id]/process` POST | SERVER | SSE stream of `PipelineEvent`, body `ProcessRequest` (steps lyrics / research / design / scene; cloud: one step per request with `run`, `maxDuration` 300) |
| `/api/projects/[id]/moodboard` GET/POST, `/api/projects/[id]/moodboard/[imageId]` GET/HEAD/PATCH/DELETE | SERVER | 參考圖 (phase 4): `{ images }` / upload (the media-library contract, images only, ≤ 12, 8 MB, `meta.stats` = the colours measured in the browser) → `{ image, images }` / file / `{ note?, name? }` / delete |
| `/api/projects/[id]/collected` GET/POST, `/api/projects/[id]/collected/[itemId]` GET/HEAD/PATCH/DELETE | SERVER | 研究找到的素材 (phase 8): `{ items, authorization }` / `{ action: "authorize", note? }` (the band's one-time acknowledgement) → `{ items, authorization, project }` / file with Range / `{ use?: "stage" \| "reference", stats? }` → `{ item, items, plan }` / 移除 → `{ ok, items, plan }`. An item with `use: "stage"` is also served by the project's asset route |
| `/api/bands/[id]/moodboard` GET/POST, `/api/bands/[id]/moodboard/[imageId]` GET/HEAD/PATCH/DELETE | SERVER | the band's mood board, same contract (applies to all its songs) |
| `/api/projects/[id]/directions` POST | SERVER | 設計方向 (phase 4) `{ action: generate \| revise \| select \| undo \| status \| comment \| uncomment \| clear, … }` → `{ project, engine?, logs? }` (`maxDuration` 300; cloud: `directionsJob`, 409 while one runs) |
| `/api/projects/[id]/manual` POST | SERVER | 用 claude.ai 研究 (phase 4b) `{ action: "prompt", target: plan \| directions, compact?, instruction? }` → `ManualPromptResult`; `{ action: "apply", target, reply, brief? }` → `{ ok: true, project, notes, safety, research, collected }` or 422 `{ ok: false, error, issues, fixPrompt, brief? }` (no LLM call; `maxDuration` 60: applying downloads the reply's ```visuals list into 研究找到的素材 within 25 s via `collect-visuals.ts`) |
| `/api/lyrics/search` GET | SERVER | LRCLIB proxy → `{ results: LyricsSearchResult[] }` |
| `/api/bands` GET/POST | SERVER | `BandSummary[]` / create `{ name }` → `Band` |
| `/api/bands/[id]` GET/PATCH/DELETE | SERVER | band / patch `{ name?, bible? (partial, marks source manual) }` / delete (library + shows go, songs stay unassigned) |
| `/api/bands/[id]/assets` GET/POST, `/api/bands/[id]/assets/[assetId]` GET/HEAD/PATCH/DELETE | SERVER | the band library, same contract as the project library (shared handlers in `src/lib/server/asset-routes.ts`); delete also clears every band song section and show look that used it |
| `/api/bands/[id]/bible` POST | SERVER | 從作品產生視覺聖經 (Claude or offline) and save → `{ band, engine, logs }` |
| `/api/shows` GET (`?bandId=`) / POST | SERVER | `ShowSummary[]` / create `{ bandId, name, date?, venue? }` → `Show` |
| `/api/shows/[id]` GET/PATCH/DELETE | SERVER | show / patch `{ name?, date?, venue?, notes?, items?, output?, arc? }` (items only the band's songs, looks only the band's library) / delete |
| `/api/shows/[id]/arc` POST | SERVER | 整場弧線 (Claude or offline) saved on the show → `{ show, engine, logs }` |
| `/api/shows/[id]/apply-output` POST | SERVER | copy the show's canvas onto every song of its setlist → `{ updated, show }` |

Local data lives in `process.env.LIVELYRICS_DATA_DIR ?? <cwd>/data/`: `projects/<id>/{project.json,audio.<ext>,assets/<assetId>.<ext>}` (mood board images too),
`bands/<id>/{band.json,assets/<assetId>.<ext>}`, `shows/<id>/show.json` (all atomic writes, tolerant readers, per-key locks).
Cloud data lives in one Postgres table and a Vercel Blob store (see "Cloud mode (Vercel)"). No route sets
`maxDuration` above 300 (a higher value fails the Vercel deploy).

### Bands, the visual bible and shows (phase 2a)

A band plays a 40-minute set, and every song should live in the same band world. Types in `src/lib/types.ts`
(`Band`, `BandBible`, `BandSummary`, `Show`, `SetItem`, `SetLook`, `ShowArc`, `SongArcNote`, `SongArcDirective`);
pure helpers in `src/lib/band.ts` (vocabularies, `defaultBible`, `coerceBible` / `coerceBand`, `applyBiblePatch`) and
`src/lib/show.ts` (`coerceShow`, `applyShowPatch`, `paletteRoles`, `colorwayFor`, `defaultLook`, **`lookToPlan(look, bible)`**,
`lookToProject(item, { band, output })`, `songStatus`, `setlistTotals`, `moveItem`, `arcDirectiveFor`); storage in
`src/lib/server/band-storage.ts`.

- `Project.bandId?` (old files load without it) and `Project.bandAssets?` (the band library with `scope: "band"`,
  attached on read by `withBandAssets`, never stored). `Asset.scope?: "project" | "band"`; ids are unique across both
  scopes (new ids avoid the other scope's). `src/lib/asset-scope.ts`: `stageAssets(project)` (own first, then band),
  `resolveAsset`, `assetFileUrl(project, asset)` (band assets are served from `/api/bands/<bandId>/assets/<id>`). The
  stage (`StageEngine` / `MediaSources`), the export (`OfflineStage` / `ExactMedia`), the console media picker and the
  designer input all use the merged list.
- Visual bible: summary (繁中 Markdown), palette (4 to 8, `[]` = undecided), fonts, motifs, preferred treatments,
  scene affinity / avoid, lyric policy (`chorus-only` / `full` / `minimal` + note), dos / donts, source. When a project has
  a band, research and design prompts include it as a hard constraint (`bibleBlock` in `prompts.ts`, "stay in this world;
  deviate only with a reason in rationale"); the offline designer uses its palette (roles by lightness / contrast), fonts,
  scene affinity / avoid, lyric policy and treatments (`designer/bible-style.ts`); `normalizePlan` still validates.
  「從作品產生視覺聖經」: `designer/bible.ts` (Claude structured output `BibleDraftSchema`; offline `offlineBible` reads the
  recurring palette families, fonts, scene stage time, treatments and lyric share of the band's plans).
- Show: `items` are songs (`projectId`) and looks (`walk-in | walk-out | interlude | standby` with `{ scene, colorway, media,
  text?, durationHint? }`). A look renders through the existing StageView as a synthetic single-section plan
  (`lookToPlan` / `lookToProject`: the bible's palette and fonts, the look's text as the only lyric line, the band library as
  `bandAssets`, the show's canvas). The show console (phase 2b, below) runs a show with these helpers.
- 整場弧線: `designer/arc.ts`. `planShowArc` (Claude structured output or `offlineArc`: confident opener, build, a breather
  past the middle, the peak, the biggest looks held for the finale) gives each song a role, target energy, palette emphasis
  and note. `ProcessRequest.arc` (`SongArcDirective`) re-designs one song to follow it: Claude reads it in the design prompt,
  the offline path applies `applyArc` (intensity by energy, tunnel only for the finale, colorway emphasis from the palette).

### Live show mode (phase 2b)

The show console runs a whole set with one projection window: `/s/[id]` 「開始演出」 (readiness summary from
`readinessIssues`; an Alert lists the songs that are not ready, 「仍要開始」 goes ahead) → `/s/[id]/live`, whose
「開啟投影視窗」 / O opens `/s/[id]/output`. `/p/[id]` and `/p/[id]/output` work exactly as before.

- **Show channel.** `showChannelName(showId)` = `livelyrics:show:<id>`. Only the item on air talks on it: each
  take sends `project` with a `transition`, then that item's states; the armed item is announced with
  `preload`. Protocol additions (all optional, so older windows and consoles keep working): `transition?:
  StageTransition` (`{ kind: "fade" | "cut"; ms }`, `DEFAULT_TAKE_TRANSITION` = fade 800 ms, at most 3000) on
  `project`; `{ type: "preload"; project }`; `sender?` (the console window's id) on `project` / `state` /
  `preload` / `ping`; `StageState.sectionHeld?`. `parseStageMessage` (with `sanitizeStageState`,
  `sanitizeTransition`) checks every incoming message field by field; both projection windows use it.
- **Projection** (`src/components/stage/ProjectionOutput.tsx`, the one projection component). `/p/[id]/output`
  renders it with `channelName(id)` and a fixed `projectId` (only that project, API fallback before the
  console connects, the "not found" state: the old behaviour); `/s/[id]/output` with the show channel and no
  fixed project. A `project` with a fade (also for the same item again) dims an overlay to black over ms / 2
  (`--ease-in-out`), swaps the StageView's project under black, waits for the new project's lyric fonts
  (`warmFonts`, bounded) and three frames, then fades back in over ms / 2; states of the incoming project wait
  until it is committed, and a take during a fade retargets it. A cut swaps at once. `preload` goes to
  `ProjectWarmer` (`src/components/stage/warm.ts`): FontFaceSet loads of the characters the project can show
  with next/font's family names, band media through a `MediaSources` of its own (`crossOrigin="anonymous"`
  kept). `StageEngine.setProject` restarts its director (section transition, media, freeze, lyric state) when
  the project id changes. Both windows hold a screen wake lock (`src/lib/use-wake-lock.ts`, re-acquired on
  `visibilitychange`).
- **Controllers.** `new ConsoleController(id, { channel?, consoleId?, output?, resume? })`: `channel` defaults
  to `channelName(id)`; `null` is silent (no channel, no pings, no session writes: the armed, preloaded song,
  whose `<audio preload="auto">` loads without playing); `setChannel(channel, { transition })` puts it on air
  (project and state at once) or takes it off (`null`); `setPreload(project)`; `detach()` stops its audio.
  `output` (`OutputTarget`) is where 「開啟投影視窗」 goes (`openProjectionWindow` keeps an already open window).
  `resume: false` (a fresh take) skips the tab-session restore, so a song taken again starts clean. The link
  itself is `src/lib/console/link.ts` (`ProjectionLink`: heartbeat, output status, other-console detection):
  every controller of one console window shares its `consoleId` and stamps it as `sender`, so the short
  overlap of two controllers during a take never reads as another console, while a second show console tab
  does. `LookController` (`look-controller.ts`) is a look on air: `lookToProject(item, { band, output,
  showId })`, a clock from the take (`takenAt`) that never ends, the `durationHint` countdown, the overrides,
  no audio. `ShowLiveController` (`show-controller.ts`) owns the item controllers: before the first GO an idle
  `ProjectionLink` answers the output (「投影已連線」) and warms the first item; GO / S / a re-take reuse the
  preloaded controller (or make one), carry the blackout across (the show's master: GO under black stays
  black), detach the old item before the new one goes on air, arm the following item and preload it. GO is
  ignored for `GO_LOCK_MS` (800) after a take; S never is. 「GO 後自動播放」 plays TRACK as soon as the song can.
- **Show state** (`src/lib/console/show-live.ts`, pure): `LiveState { current, armed, takenAt }` with
  `initialLive`, `arm`, `take`, `go`, `takeStandby`, `reconcileLive`; `railItems`, `readinessIssues`,
  `arcRoleLabel`; `standbyItem` (the show's first standby look, else `defaultLook("standby", bible)` under
  `AUTO_STANDBY_ID`). `sessionStorage["livelyrics:show-live:<id>"]` keeps current, armed, take time and the
  toggles for a reload of the console tab (it comes back to the item on air without a transition; the song
  restores its overrides, position and hold / loop through `session.ts`, a look its overrides under
  `show-<showId>-<itemId>`; the output resyncs through `hello`). `localStorage["livelyrics:show-live-prefs:<id>"]`
  remembers 淡出淡入 / 直接切換 and 「GO 後自動播放」 per show.
- **UI** (`src/app/s/[id]/live/page.tsx` → `src/components/show-live/`). `ShowLiveApp` binds the controller,
  holds a wake lock and shows `SetlistRail` (the GO block naming the armed item, the take transition, the
  autoplay switch, the rows: kind swatch, title, length, readiness, arc role; on air red with its progress,
  armed with the tint ring, played rows dimmed, the arc directive of the song on air; the standby key) beside
  the console of the item on air: `SongConsole` from `ConsoleApp.tsx` (the `/p/[id]` console itself, given
  `show` slots: the G / S keys, the help group, the shared stage; no back link, a compact top bar), or
  `LookConsole` (preview, elapsed / countdown, text, next item, `ControlTab` safety controls), or `PreShow`.
  The whole show has one preview StageView (`src/components/console/SharedStage.tsx`: rendered through a
  portal into a detached host that each view's preview frame adopts), so a take never builds a WebGL context
  or compiles shaders again on the main thread the popup projection shares. `useConsoleHotkeys` is the song
  console's key handling, shared by every view.
- **Section strip** (段落列, `src/components/console/SectionStrip.tsx`, in both consoles between the preview
  and the readout). A section button jumps there (TRACK seeks to its start; LIVE cues its first line and pins
  the section, so a pickup line that starts before the section still shows it). 保持段落 (H): the controller
  publishes the held `sectionIndex` with `sectionHeld`, and every layer takes scene, colours, media and lyric
  style from that section (`lyricLookAt`, the LyricLayer stack) while the lyrics follow time and cues; the
  release returns to the section at the current time or cue. 循環段落 (R): TRACK seeks back to the section's
  start at its end (`loopSeekTarget`, 20 ms ahead in the tick, also on `ended`) and the timeline tints the
  region; LIVE `next()` after the section's last line cues its first (`loopNextLine`) and the clock parks 50 ms
  before the section's end (`LiveClock.capHold`). The same key turns it off; jumping to another section ends a
  hold or loop elsewhere. Both persist in the tab session. The 「保持中」 / 「循環」 capsules, the strip and the
  timeline tags are console chrome only.

### LED 安全模式 (phase 3)

Festival LED walls are bright enough that full-field flashes, bloom peaks, beat strobes and large
dark / bright flips blind the front rows and carry a photosensitive-seizure risk. Safe mode is **on
by default** and works on three layers: a brightness cap, source-level softening and a flash limiter.
All of it is pure logic in `src/lib/stage/safety.ts` (tests: `safety.test.ts`) plus GL passes in
`src/lib/stage/scenes/safety.ts`.

- **Settings.** `ProjectOutput.safety: OutputSafety` `{ enabled, preset, brightness, flashLimit,
  redProtect, soften }` (types in `src/lib/types.ts`). Presets `SAFETY_PRESETS`: 室內投影 100 %,
  LED 牆 70 %, 戶外強光 LED 55 %, or custom 20..100 %. `normalizeOutput` fills it (`normalizeSafety`:
  a file or wire value without it = safe mode on, LED 牆, flash limit and red protection on, soften
  25 %); `patchOutput(…, { safety })` / `patchSafety` (a preset sets the brightness, a brightness
  becomes custom, turning safe mode on turns the flash limit on). PATCH `output.safety` on projects
  (`validate.ts` `SafetyPatchSchema`) and shows (`show.ts`); `apply-output` copies it with the canvas,
  so the show page's 輸出畫面 is the venue setting. `activeSafety` / `projectSafety(project)` (cached
  per output object) give what a frame applies (`SAFETY_OFF` when disabled).
- **Brightness cap and soften (exact on every layer).** The cap is a linear-light fraction of full
  white; the renderer multiplies encoded values by `gain = brightness^(1/2.2)`. `softenChannel` is a
  shoulder on the brightest encoded values (knee `1 − 0.55 s`, top `1 − 0.25 s`). The GL safety pass
  applies soften then gain per pixel to scene + media; the lyric layer gets the same transform per
  colour (`transformHex` on text, fill, accent, glow, shadow and scrim colours in `LyricLayer`), so
  the DOM lyrics are capped exactly without a full-frame overlay, and the export (which paints the
  DOM's computed colours through `LyricPainter`) matches. The CSS fallback background, the test
  pattern and — if the safety shaders fail to compile — the scene canvas get `filter: brightness()`.
- **Source-level safety** (the director and resolve stop asking for the dangerous things):
  `resolveLook` turns `flash` and `bloom` into `fade` (`safeTransition`) and clamps audio
  reactivity to 0.5 (0.25 for a look whose background or primary is a WCAG saturated red,
  `safeReactivity`); `StageLook.safe` says so. `AudioFeatureMixer.update(…, { safe, hold })`: slower
  attacks, the beat pulse capped at 1 and rate-limited by `PulseGate` to ≤ 3 rises a second (`hold`
  forces it down while the limiter damps). The lyric layer in safe mode (`LyricFrame.safety`) swaps
  impact chunks slower (320 / 300 ms) without the beat scale or overshoot. `safetyReport(plan,
  safety, { bpm })` lists the sections these rules change (the design tab's 「LED 安全檢查」 and the
  export page), with the same rules.
- **Flash limiter.** Thresholds (`FLASH`, WCAG 2.3.1 / ITU-R BT.1702 / Harding-style): a transition is
  a change of ≥ 0.1 relative luminance where the darker state is below 0.8; a flash is a pair of
  opposing transitions; ≤ 3 flashes (6 transitions) in any 1 s. Red: `(R − G − B) × 320` changes by
  more than 20 with `R / (R + G + B) ≥ 0.8` in either state (linear RGB); every red transition counts
  as a red flash, ≤ 3 a second. Area: the frame is a luminance grid (`gridSize`: 32 cells on the long
  side, 32 × 18 for 16:9); a transition counts when cells covering ≥ 25 % of any 1/3 × 1/3 window (the
  WCAG 10° field, 341 × 256 on 1024 × 768) complete it in the same direction within 0.1 s (summed-area
  table). `FlashDetector` runs a hysteresis extreme tracker per cell (general and red). `FlashLimiter`
  keeps a model of the displayed grid (`displayed = mix(displayed, source, α)`, what the GPU does per
  pixel) and counts transitions on both the source and the displayed grid; it engages when the
  displayed count reaches 4 (2 flashes; margin for the readback lag) or the source would exceed 6, or
  2 displayed / > 3 source red transitions. Damping sets α = 1 − e^(−dt / τ) with τ = 1 s (a temporal
  low-pass: a 10 Hz full-field strobe becomes a steady grey with < 0.08 ripple), holds 0.3 s after the
  last trigger and releases over 0.6 s. A slow fade or a 1 Hz pulse is never touched (tests). The lyric
  layer's share is estimated (`LyricEstimate`: its measured text box 5 × a second, its displayed colour,
  35 % ink × visibility) and blended into the grid; it is counted but not low-passed.
- **GL pipeline** (`StageRenderer`, `RenderRequest.safety`): with safe mode on, scene + transition +
  media render into target S (black until the four safety programs are compiled; they are prewarmed
  first). `down1` S → (cols·8 × rows·8) with soften per tap, `down2` → the cols × rows grid; `lowpass`
  F = mix(F_prev, soften(S) × gain, α) into a ping-pong pair (8-bit feedback moves at least one code
  value so it always converges; a static dither under the cap); present = `blitFramebuffer` (WebGL2) or
  a copy shader (WebGL1). Readback: WebGL2 reads the tiny grid into a pixel-pack buffer with a fence and
  collects it 1–2 frames later (`takeGrids`, a ring of 8 — `READ_RING` —, no GPU stall); WebGL1 and the export read it
  synchronously (a stall on a 32 × 18 target). `StageEngine` asks `limiter.alphaFor(dt)` before
  rendering, records α per render serial and feeds each grid to `limiter.observe` with the combined α of
  the frames since the last observed one. Off = the old path (scene straight to the screen). Cost: two
  full-frame passes (low-pass, blit) plus two tiny ones and ~0.1 ms of CPU per frame; on a laptop GPU
  well under 1 ms (not measured on real hardware here: the container has only SwiftShader, where a
  640 × 360 stage goes from 60 to ~48 fps).
- **Determinism.** The limiter is a pure function of the frame sequence (grids + frame times): the
  same frames give the same α sequence (tested). Live, α is chosen one to two frames before that
  frame's grid is known; the offline export (`OfflineStage.renderScene`) uses the zero-lag `step()`
  (render S, read the grid synchronously, choose α, `composeSafety(α)`), so its result depends only
  on song time and the frame rate. A jump pre-rolls the last `LIMITER_PREROLL_SECONDS` (1.5 s) through
  the limiter as well; a frame is therefore identical for the same range start, and independent of
  where the export started except while a damping episode spans that start.
- **Protocol** (backward compatible). The settings travel inside `project.output.safety` with every
  `project` / `preload` message; `parseStageMessage` repairs a project's output with `normalizeOutput`
  (a project without an output is left alone: the renderer's default is safe mode on). `pong` may carry
  `limiter: LimiterReport { on, damping, engaged }` (`sanitizeLimiter`), which the console link keeps
  in `OutputStatus.limiter`. The projection windows (`/p/[id]/output`, `/s/[id]/output`) apply whatever
  project they show; older consoles (no field) therefore get safe mode on.
- **Console** (`src/components/console/SafetyControls.tsx`): `SafetyTile` in the control tab's sticky
  安全控制 block (next to 黑場), `SafetySettings` below it (presets, 最高亮度, 柔化亮部, 閃爍限制, 紅閃保護,
  「已抑制閃爍 n 次」 per section), `SafetyCapsule` in the top bars of the song console, the look console
  and the show console's pre-show header (orange when off, 「已抑制閃爍」 while damping). Turning safe
  mode off always goes through `SafetyOffAlert` (the risk in Traditional Chinese); on never asks.
  `ConsoleController.updateSafety` / `LookController.updateSafety` (the show's venue setting: saved
  on the show through `onSafety`). The preview reports its engine's `StageStats.safety` to
  `src/lib/console/limiter-status.ts`; `limiterView` prefers the projection's pong report for "damping
  now". `StageReadout` names a softened transition. The export page (`ExportClient`) applies the
  project's settings by default, shows the check, asks before an unprotected export, and the cue sheet
  (first row, `type = note`) and README state the settings (`safetySummary`) and the damping count.
- **LED 模擬** (`src/components/console/LedSim.tsx`, console preview only): pitch P2.6 / P3.9 / P4.8 /
  P6 and wall width → LEDs across (`ledGrid`), zoom 1× / 2× / 4× by layout (the stage renders at the
  magnified size); an SVG filter samples the stage once per LED cell (feFlood + feTile + feComposite,
  dilated), adds a bloom (blur + screen), and a CSS radial-gradient overlay draws the dark gaps. Cells
  below 2 preview px are enlarged (the label says so). Remembered per browser (`localStorage`), never
  sent to the output.
- **Stage lab**: `?safe=0` shows the designed flash / bloom at full brightness.
- **E2E**: `scripts/e2e-led.cjs` (strobe designs: flash transitions and hard cuts at 4 flashes a second;
  the projection canvas sampled every frame; the confirm dialogs; the presets' luminance; LED 模擬 only
  in the console; the pre-show check; the export default). Round 15 removed a flake in 「已抑制閃爍」. The status was
  never lost: the console preview's limiter had measured too few frames. A readback is collected when its
  fence signals; on the container's software GPU, with the console and the projection window both
  drawing, that takes several frames, the preview dropped to 7–34 frames a second, and with 3 readback
  slots the limiter saw only every third frame — 3.5–8 measured frames a second (the failing runs: 3.5
  and 4.4), too few to see a 4 Hz strobe reliably. The ring now holds 8 (each slot is a 32 × 18 RGBA buffer); the
  preview measures 7–15 frames a second there. The suite parks the projection window while it checks the
  console's own limiter (the detail reports the preview's measured rate) and checks the projection's
  damping report (pong) on a fresh console separately. `StageEngine` exposes `data-limiter-measured` /
  `data-limiter-lost` (grid readbacks used / dropped) and `data-fps`, and keeps a late readback's α for
  30 frames (was 12).
- **Known limits.** Not a certified PSE test: the grid is 32 × 18 (small patterns and thin lines
  average out), the DOM lyric layer is estimated rather than measured, luminance is relative (the
  wall's nits, gamma and processor brightness are unknown to the app), and the live limiter reacts
  after a lag of 1–2 frames (the engage margin covers strobes up to the frame rate; the first
  transitions of a sudden strobe still show). A section that changes faster than its transition
  restarts the transition from the outgoing look (the limiter, not the source, then smooths it). The
  blackout and the show's take fades are operator-driven and not limited. Recommend a Harding-style
  analysis of exported video for broadcast.

### 設計方向提案與樂團確認 (phase 4)

A designer pitches before producing: 2–3 clearly different directions, each with style frames,
the band picks one or comments, then production starts. Directions are opt-in; the single-plan
pipeline and 「重新設計」 are unchanged. Types in `src/lib/types.ts` (`MoodImage`, `MoodStats`,
`DesignDirection`, `DirectionSet`, `DirectionComment`, `DirectionReference`, `PlanSnapshot`).

- **Mood board (參考圖).** `Project.moodboard?: MoodImage[]` and `Band.moodboard?: MoodImage[]` (a
  sibling list, never `assets`, so nothing on stage, in the export or in the media picker can show
  them); `Project.bandMoodboard?` is the band's list attached on read by `withBandAssets` (scope
  "band", never stored). `MoodImage` is an `Asset` (kind image) plus `stats?: MoodStats` (`palette`,
  `weights`, `luma`, `saturation`, `warmth`) and the operator's `note`. Files sit next to the assets
  (`<project>/assets/<id>.<ext>`, `bands/<id>/assets/…`, cloud: the same Blob prefixes, so the upload
  token route is unchanged); ids are unique across assets and mood boards (`takenAssetIds` covers
  both). Limits: 12 per scope, 8 MB, PNG / JPG / WebP / GIF (`src/lib/moodboard.ts`). Upload: the
  routes reuse `receiveAssetUpload` / `receiveAssetRegistration` with `images` (image-only rules and
  an `extend` hook for the stats). The browser (`src/lib/moodboard-client.ts`) decodes each image,
  downscales it to ≤ 1024 px on the long edge, re-encodes WebP (JPEG where WebP encoding is missing),
  and measures a 96 px copy with `extractMoodStats` (5-bit binning, deterministic farthest-point
  k-means with k = 5, merge closer than 28, drop < 3 %). Deleting an image drops the direction
  references to it; deleting a project / band removes the files. UI:
  `src/components/moodboard/MoodBoard.tsx` (design overview, band page; the band's images read-only
  on a song, numbered first).
- **The designer sees them.** `DesignerInput.moodboard` (band first, then the song's:
  `mergedMoodboard`) and `DesignerInput.moodboardImages` (`VisionImage { id, mediaType, data }`):
  the server reads the files through `FileStore.read` (new: local disk / Blob GET, size-capped) in
  `loadVisionImages` (≤ 3.5 MB each, ≤ 18 MB in all, other types skipped and logged), so the images
  never pass through a function request body. Claude: `userContent` puts `visionContent` first — per
  image a text block 「圖 n（樂團參考／這首歌的參考）：「note」」 then a base64 `image` block — and the
  prompt text last; `moodboardBlock` lists the notes and measured colours and asks to extract
  palette, texture, composition and typography cues and to cite 「圖 n」 in the rationale. Both the
  design step of the pipeline (when Claude is configured) and the directions call use it. Offline:
  `moodSummary` merges the images' palettes (a note about colour counts double; `vivid` = the most
  saturated colour with real weight); `moodPalette` makes a stage palette from it (vivid = primary,
  kept exactly when bright enough; a clearly different accent; the darkest hue as a 6 % background;
  a ≥ 4.5:1 lyric colour) and `moodScenes` biases scene choice by tone. `offlineDesign` uses them
  after the bible palette.
- **Directions** (`src/lib/server/designer/directions.ts`). A compact `DirectionSpec` (name, pitch,
  rationale, references, palette, typography, emblem, scene families and lyric style / placement
  per section kind, treatments, energy, motion soft / punchy) is expanded by `expandDirection` into a
  full plan on the song's real structure: the offline plan's timing, media, lines and cues, then the
  direction's scenes (choruses climb the family, neighbours differ), colourways from `paletteRoles`,
  lyric styles (vertical only for CJK; the bible's lyric policy), soft transitions for soft looks,
  scaled intensity / speed / reactivity; `normalizePlan` last. Claude: `proposeDirections` makes one
  structured-output call (`DirectionDraftSchema` via `jsonOutputFormat`, effort medium, 16 k tokens,
  adaptive thinking, `fallbacks: "default"`, the mood board images before the prompt) under the
  budget (`CLOUD_DESIGNER_BUDGET_MS` in both modes); `normalizeDirectionDrafts` checks everything
  against the vocabularies (CJK / Latin fonts, scenes minus the bible's avoided ones, image numbers →
  ids), repairs palettes (darkest first, a lyric colour; outside the bible's hues → the bible
  palette), forces the bible fonts, drops duplicates and tops up with offline specs to ≥ 2. Any
  failure or timeout → the offline directions. Offline: `offlineDirectionSpecs` — film (cool, or warm
  after a warm mood board; desaturated; nebula / rain / waves / bokeh; line-fade, karaoke choruses,
  vertical bridge; serif), collage (saturated complementary from the mood board's vivid hue; shards /
  grid / tunnel; word-pop and impact; heavy sans), minimal (black and white with one accent, the
  vivid colour; gradient / ink / motif; subtitle, stack, vertical; wide tracking). With a bible all
  three use its palette (a different role leads) and fonts, never its avoided scenes. Stored as
  `Project.directions: DirectionSet { engine, model?, createdAt, directions }`; each
  `DesignDirection { id, letter A–C, name, pitch, rationale, references, sceneTendency,
  lyricTreatment, plan, status proposed | selected | rejected, comments, engine, … }`.
- **Actions** (`src/lib/server/directions.ts`, pure transforms in `src/lib/directions.ts`):
  generate (replaces the set; the plan is untouched), revise (the redesign-with-instruction path:
  `designSong` with `previous` = the direction's plan and the note as the instruction — Claude, or
  the offline `applyInstruction`; the note becomes a `revision` comment; a selected direction goes
  back to 提案中), select (`normalizePlan` against the current song, then `applySelection`: the plan is
  replaced, the old one kept in `Project.previousPlan: PlanSnapshot`, one direction 已選定), undo
  (`applyUndo`), status (退回 / 重新提案; the selected one cannot be rejected), comment / uncomment,
  clear. Cloud: generate and revise record `Project.directionsJob` (`JobState`, 409 while fresh, a
  stale one reads as failed via `withLiveProjectJob`), finish under `after()`; the page polls.
- **Style frames** (`src/components/directions/style-frames.ts`). `styleFrameMoments(plan, lyrics)`
  picks 3–4 moments (intro, the first chorus 60 % into its second line, the bridge or the quietest
  section after the first chorus, the final chorus; filled up by energy). The browser renders them
  with `OfflineStage` (the export renderer: real shaders, media, lyric layer and next/font faces;
  the project's LED 安全模式 applied) on a copy of the project with the direction's plan at 960 px on
  the long edge (the output canvas' aspect), 12 fps pre-roll, composited to JPEG object URLs. They
  are cached client-side only: an in-memory LRU (12 directions) keyed by the plan, lyrics, canvas and
  safety, shared across client navigations (design overview → 一頁提案), renders queued one at a time
  (one WebGL context). Nothing is uploaded, so local and cloud mode behave the same; a reload renders
  again (a few seconds a direction).
- **UI.** `src/components/directions/DirectionsPanel.tsx` on the design overview: before any
  direction a compact block (mood board, an optional brief, 「提出設計方向」); afterwards 「方向比較」 spans
  the page above the step list: cards side by side (letter, name, status tag, the frame carousel —
  opens on the first chorus, ← / →, thumbnails, 「放大檢視」 sheet — palette chips, a typography
  specimen on the direction's background, the rationale, cited mood board images, scene and lyric
  tendencies, comments, 「採用這個方向」 / 「修改」 (sheet with a note) / 「退回」), 「復原」 and 「一頁提案」. The
  header gets 「設計方向」 (anchor) or 「一頁提案」.
- **一頁提案** (`/p/[id]/proposal`, `src/components/proposal/ProposalClient.tsx`, data from
  `proposalSheet`): one A4 landscape paper laid out in millimetres (297 × 210, 10 mm padding, always
  light), so the screen preview is the page; `@page proposal { size: A4 landscape; margin: 0 }` and
  `.proposal-paper { page: proposal; print-color-adjust: exact }` in `globals.css`, `.print-hide` for
  the chrome. Columns per direction (hero frame, the other frames, palette with hex, specimen, pitch,
  clipped rationale, tendencies, references), then the mood board strip and the sign-off box
  (選擇方向 A／B／C with the selected one ticked, 意見, 簽名／日期). 「列印／存成 PDF」 = `window.print()`,
  enabled once the frames are ready. Not built: 下載 PNG (rasterising the DOM needs a dependency) and
  a public band share link (the cloud password gate covers every page; a safe link needs an HMAC-
  signed, expiring, read-only token scoped to one project: future work).
- **E2E**: `scripts/e2e-directions.cjs` (generated PNG mood board, note, the band board, offline
  directions reflecting the mood board, non-blank style frames, select → console, undo, the proposal
  in print emulation and `page.pdf` = one A4 landscape page, revise, reject).

### 免費研究與手動 Claude 模式 (phase 4b)

For bands that do not pay for API tokens. Without `ANTHROPIC_API_KEY` the research step is **免費研究**
(the default; also after a Claude failure, and for a run with `ProcessRequest.free`, the
「這次用免費研究」 switch of 重新設計 when a key is set). **用 claude.ai 研究** is a copy-and-paste round
trip through the user's own claude.ai account. With a key the Claude API path keeps priority; both
remain available.

- **Public sources** (`src/lib/server/research/`). `http.ts`: `getJson` never throws (繁中 errors),
  `User-Agent: Livelyrics/0.1 (contact: https://github.com/alanwu14832-bit/Livelyrics-)`, 6 s per
  request, the platform `fetch` (so `NODE_USE_ENV_PROXY` applies), `RateGate` (MusicBrainz ≥ 1.1 s
  apart, shared per process), `sourceConfig`: `LIVELYRICS_FREE_SOURCES=off` disables the lookups,
  `LIVELYRICS_MUSICBRAINZ_URL` / `LIVELYRICS_WIKIPEDIA_URL` (with `{lang}`) point them elsewhere (the
  e2e stub). `musicbrainz.ts`: `/ws/2/recording?query=` (title + artist credit, Lucene-escaped) →
  the best studio take whose credit / sort name / alias matches (names compared with `nameKey`:
  NFKC, lowercase, simplified → traditional via `src/lib/zh-variants.ts`) → `/artist/<id>?inc=
  genres+tags+url-rels` (type, country, area, begin year, disambiguation, genres, tags, ≤ 6 useful
  links); else an artist search. `wikipedia.ts`: REST `/w/rest.php/v1/search/page` + `/api/rest_v1/
  page/summary` on zh (`Accept-Language: zh-TW`) then en; the artist page must look musical, a song
  page must name the artist; 429 stops that language. `public-info.ts`: `lookupPublicInfo` runs both
  in parallel inside a 15 s budget (far inside the cloud step's 300 s) and returns `PublicInfo`
  (`status` per source: ok / none / failed / skipped, `notes`); it is cached as
  `Project.research.publicInfo` and reused while fresh (same names, no failed source, < 30 days).
- **Local analysis** (deterministic, `designer/`). `lexicon/imagery.ts` (56 image families: words,
  scene family, hues, saturation, light, temperature, motion, emblem, a 繁中 colour phrase, how visual
  the family is, optional 專屬畫面 `forms` — 牆 is its own family (水泥灰、裂縫, pillars / strata) apart
  from 窗 and 門; stop words such as 上海 / 花錢), `lexicon/sentiment.ts` (≈ 270 zh / en words with
  valence and arousal, negators, intensifiers, chants), `lexicon/genres.ts` (20 genre rules: MusicBrainz
  tags and 繁中 keywords → palette tendency, scene family and avoided scenes, lyric density and verse /
  chorus styles, motion energy, typography, motifs, the live habit and a one-line why),
  `lexicon/moods.ts` (per audio mood: fallback motifs, scenes, keywords and titles, so a song without
  imagery or genre never gets an empty 母題 / 場景 row or a fixed filler).
  `lyric-analysis.ts`: forward-maximum-matching tokenizer over the lexicons (code-point offsets,
  simplified lyrics matched through the traditional map), imagery (the title counts double), emotion
  (negation, intensifiers, chants, `!`, the hook weighted 40 %; labels 明亮激昂 / 溫柔明亮 / 痛苦掙扎 /
  憂傷低迴 / 矛盾拉扯 / 平靜內斂, named only from ≥ 2 distinct sentiment words, else 情緒不明顯), point of
  view (我們 / 我–你 / 你 / 我 / 他), sing-along phrases snapped to phrase boundaries (punctuation and
  spaces, the particles 了著嗎呢 end a phrase, grams start or end only on a lexicon word — never
  「掉這面牆」; Latin phrases are whole words that neither start nor end on a stop word; a short line
  sung more than once is quoted whole, `whole: true`, a line over 12 units never is). `audio-mood.ts`:
  BPM, energy, section contrast, brightness, bass, onset → 爆發釋放 / 冷冽推進 / 溫暖律動 / 陰鬱緩慢 /
  溫柔漂浮, the energy shape and the peak. `genre.ts`: tag / Wikipedia matches, general words ("rock",
  搖滾) weighted down. `research/musicbrainz.ts` `artistKind` / `artistKindLabel`: the artist `type`
  decides 樂團 / 歌手 / 管弦樂團 / 合唱團 (音樂人 when unknown) everywhere the brief or the concept names
  the act.
  `findings.ts`: `analyzeFindings` → `Findings` + `DesignHints` (hue, accent hues with the genre
  leading and the strongest image as the accent, saturation, scheme, temperature, scene family minus
  the genre's avoided scenes, motifs, typography, lyric density and styles, motion, sing-along, a
  世界觀 sentence).
- **Synthesis.** `free-research.ts`: `freeResearch` streams 「查詢 MusicBrainz…」「讀取維基百科…」「分析歌詞
  意象…」 (and `onSearch` per source) and returns a `Research` (`engine: "free"`, the five research
  headings, sources = the MusicBrainz / Wikipedia pages and official links, `publicInfo`), labelled
  「免費研究（公開資料＋歌詞與音訊分析）」 (`src/lib/research-labels.ts`). Every source may fail: the brief then
  says so and stands on the lyrics and the audio; a clip under 20 s (`SHORT_SONG_SECONDS`) gets a
  「音檔太短，分析不可靠」 warning at the top, and no row is ever empty (`lexicon/moods.ts` fills 母題 /
  場景). `DesignerInput.publicInfo` carries the facts into the design step and the directions:
  `offlineDesign` takes palette, scheme, saturation, fonts, scene family, lyric styles, transitions
  (soft genres and calm songs — `isCalmSong`: soft motion, a genre that says 不要閃爍, a slow / floating
  audio mood, a 平靜內斂 / 憂傷低迴 lyric — never flash), motifs, the 「免費研究的發現」 notes, the sing-along
  emphasis and cues from the findings (the bible and the mood board still come first). **Built-in
  scenes rotate per song** (round 12): the last chorus climaxes on a scene drawn per song
  (`chooseClimax`: the chorus candidates the genre allows, the genre's own family counting three
  times, a calm song never on 隧道 or 碎片 — 波形 joins its pool —, three or more choruses only on the
  bigger scenes so there is room to climb, never the band's previous song's climax from
  `bandSongs[0].chorusScene`); the choruses climb a ladder of the smaller scenes (`CHORUS_RANK`:
  particles < waves < grid < shards < tunnel) up to it. The intro opens on the motif only when the
  brief calls for it (the band has motifs, or one recurring image weighs ≥ 4), else on one of the
  song's quiet scenes; the outro closes one of three ways by the seed — the motif (when called for),
  a return to the opening scene, or the climax scene dying down (its rationale says 「慢慢暗下去收尾」);
  nothing is 主視覺符號 by default any more.
  `offlineDirectionSpecs` keeps film / collage / minimal but takes each direction's colours, scenes,
  motifs and wording from the song, and the genre's native axis takes the genre's colours and lyric
  habit (folk → a warm earth-toned film, punk → the collage).
- **The designer's words** (`designer/concept.ts`, round 11). The key-visual concept is built from one
  of nine skeletons chosen by the findings (`chooseSkeleton`: fragment for a clip under 20 s,
  instrumental, chant — a chant genre with a hook sung ≥ 3 times or any short hook sung ≥ 4 times —,
  ballad — a slow / floating audio mood or a calm emotion on a soft / pop genre —, story — folk /
  jazz, a 他 or a long 我–你 point of view —, groove — city pop / R&B / electronic / dance imagery —,
  two peaks — ≥ 2 choruses, a bright emotion and real contrast —, slow build — 爆發釋放 or a rising
  shape —, steady), each an opening sentence with slots from the findings (imagery families, the
  emotion adjective, the sing-along phrase, the point of view, the peak time), one of three fact
  phrasings (artist, place, 樂團 / 歌手, genre palette note or why), a palette sentence in the
  skeleton's voice (colour names never collide: `color.ts` `colorNames` lists alternatives, nearest
  first, and `palette.ts` `nameEntries` takes the first free one), a role sentence (what the verses
  and the choruses do; never a singer for an instrumental) and the BPM / arc sentence only when the
  tempo is confident (`bpmConfidence` ≥ 0.5) and the song ≥ 60 s. No fixed coda. Titles
  (`titleCandidates` / `makeTitle`) come from the imagery pair, the emotion, a chant hook, the genre
  motif and the mood lexicon, and are kept unique in the library: `storage.ts` `listKeyVisualTitles`
  (from `ProjectSummary.keyVisualTitle`) feeds `DesignerInput.takenTitles` in the pipeline's design
  step. Motifs are the findings' (imagery families, genre) topped up from the mood lexicon
  (`conceptMotifs`); keywords dedupe near-duplicates. A clip under 20 s collapses to one section with
  the warning in the concept and the notes.
- **Cues** (`designer/cues.ts`). Every cue is gated on evidence: 爆點 needs an energy rise ≥ 0.25
  (`DROP_RISE`), 合唱 needs ≥ 2 choruses and lyrics, 開場 / 中段檢查 (the `normalizePlan` top-up,
  `genericCues`) a song ≥ 60 s, 結束 ≥ 20 s, the genre's 「X 的現場」 cue lyrics when its text mentions a
  singer; nothing mentions a singer for an instrumental. A calm song's drop is 「X 亮起」 (no 閃白, no
  推到 1.2); the wording says how the wall goes into the section through `transitionWording` — 「第一拍切進…」,
  「從第一拍展開，進…」, 「閃白進…」 only with LED 安全模式 off (round 46, `stage/change.ts`).
- **Labels and 強調** (round 11). `src/lib/stage/scenes/labels.ts` is the one scene-name source: the
  console (`src/lib/console/labels.ts`), the design summary (`src/components/process/labels.ts`), the
  stage lab and the designer's catalogue (`SCENES[id].label`, so the rationale sentences and the Claude
  prompts use the same names) all re-export it. The 強調 chips in the console lyric list and the
  design summary come from `src/lib/type/resolve.ts` `shownEmphasis` — the type system's resolved hint
  (editor edits included; only the first run for a giant-word / bleed / window line), the plan's line
  design only without a type system.
- **用 claude.ai 研究** (`designer/manual.ts`, `designer/manual-reply.ts`, `src/lib/server/manual.ts`,
  `src/components/manual/ManualClaudeSheet.tsx`). `buildManualPrompt` (plan or directions; 精簡版
  abbreviates the lyrics, the findings and the catalogue and asks for shorter answers): the task
  (research on the web first, the brief with the five headings, then exactly one ```json block), the
  song, the lyrics marked by section 【a1 主歌一 0:08–0:24｜能量 0.43】 with line ids, the audio summary
  and energy curve, the free findings, the bible, the mood board (the user attaches the images; notes
  and measured colours listed), 研究找到的素材 (`manualCollectedBlock`: attached after the mood board
  as 素材 1…, kind, source, colours, 可以上台 or not), the ```visuals list the API research asks for
  (`manualVisualsRules`, off with `LIVELYRICS_VISUALS=off`; `ManualPromptResult.visuals` /
  `.collected` tell the sheet), the band's material, the canvas, the lyric safe area and LED 安全模式,
  `DESIGN_SYSTEM` / `DIRECTIONS_SYSTEM` (the API's own rules), a field reference generated from the
  structured-output schema (`designPlanJsonSchema()` / `jsonOutputFormat(DirectionDraftSchema)`) and
  a JSON template on the song's real section timings (valid against the zod schemas; （…） marks what
  to write). `readManualReply` (never evaluates; ≤ 200 KB UTF-8): the best ```json / ~~~ fence or a
  bare balanced object; `JSON.parse`, else `repairJson` (smart / single quotes as delimiters, stray
  quotes inside strings, trailing commas, comments, fullwidth punctuation, unquoted keys, raw line
  breaks, True / False / None, missing commas) and parse again; truncation vs unbalanced brackets;
  errors with line, column and a snippet. Plans: `DesignPlanSchema` issues in 繁中 (auto-repaired and
  listed when the plan is usable), refused when unusable, a directions JSON, ≥ 3 template
  placeholders left, ≤ 2 sections for a song of ≥ 5, or > 15 schema problems; then
  `normalizePlanWithReport` (repairs as notes) and `safetyReport` (what LED 安全模式 changes).
  Directions: ≥ 2 distinct usable drafts via `normalizeDirectionDrafts` (no offline top-up) →
  `buildDirections(engine "manual-claude")`. The brief is the text before the JSON (a JSON-first reply:
  after it), tidied like Claude's, sources from its links (http(s) only, claude.ai skipped); a failed
  reply returns it so a JSON-only fix still saves it. `fixPrompt` lists the problems for the same
  chat. Applying saves `plan` (old one in `previousPlan` with its `source`, for 復原), `planSource
  { engine: "manual-claude" }` and `research { engine: "manual-claude", publicInfo kept, visualCandidates
  from the ```visuals block }`, then downloads that list (and the cover when `publicInfo` knows the
  release group) with `collectForProject` (`collect-visuals.ts`, 25 s budget, log lines returned as
  `collected`), or the
  direction set.
- **Who made the plan.** `Project.planSource` (`PlanSource`): the pipeline's design step (Claude with
  its model, else `free` / `offline`), 用 claude.ai 研究, or 採用這個方向 (the direction's engine);
  `PlanSnapshot.source` brings it back on 復原. The console top bar shows it (`designStatusLabel`).
- **UI.** Home: 「免費研究模式」 (status button, line, connect sheet explaining the free mode, the
  claude.ai option, then the API key steps). Design overview: a 「用 claude.ai 研究」 card under 重新設計,
  the free-mode placeholders while the stream runs, the research panel / console tab labels and
  footnotes per engine; 設計方向: 「用 claude.ai 提案」. The sheet: 完整版／精簡版, 「複製提示詞」, 「打開 claude.ai」
  (https://claude.ai/new), the mood board images to attach (each opens in a tab), the paste area with
  a byte counter, 「套用」, the error list with 「複製修正提示詞」, the success notes, 「進入控制台」 and 「復原」.
- **Tests** never reach the network: `src/test-setup.ts` makes `fetch` to MusicBrainz / Wikipedia /
  Wikidata throw; the lookups take a fake `fetch` serving the real responses saved in
  `fixtures/research/` (`designer/testing/public-sources.ts`). `research/research.test.ts`,
  `designer/analysis.test.ts`, `designer/free-research.test.ts`, `designer/manual.test.ts`,
  `server/manual.test.ts`; E2E `scripts/e2e-free-research.cjs` (a local stub serving the fixtures,
  then unreachable sources; the manual round trip with a good reply in prose and a broken one).

### 同步與控制器 (phase 5a)

MIDI controllers, the MIDI beat clock and timecode chase (MTC, LTC) for the per-song console (`/p/[id]`) and
the show console (`/s/[id]/live`). Everything is opt-in: the default source is 手動, and neither MIDI nor
audio permission is asked for until the operator picks a source or turns MIDI on, so manual operation and
every existing path are unchanged. The projection windows never see any of it except the beat phase.

- **Pure cores** (no DOM, all unit-tested). `src/lib/midi/parser.ts`: `MidiParser.feed(bytes, emit)` — running
  status, realtime bytes (F8 FA FB FC FF; FE active sensing dropped) anywhere, also inside SysEx, note on with
  velocity 0 = note off, CC, program change, pitch bend, pressure, SPP (F2), MTC quarter frames (F1), song
  select, SysEx (bounded, `MAX_SYSEX_BYTES`); `describeMidi` for the readouts (`noteName`: middle C = C3).
  `src/lib/midi/clock.ts`: `MidiClock` — 24 ppqn; a least-squares line through (tick number, time) of the last
  4 beats; every tick is judged against the line (not the previous tick), so bunched / late ticks and coarse
  timestamps are jitter; three ticks one period off = a lost or doubled tick (counted back in or out), three
  drifting further = a tempo change (the line restarts); BPM display with 0.2 BPM hysteresis; Start / Stop /
  Continue / SPP give the beat phase (`aligned` once a Start or SPP was seen); lock = a tick in the last
  `CLOCK_LOCK_TIMEOUT_MS` (500). `src/lib/midi/mtc.ts`: `MtcAssembler` — eight consecutive quarter frames make a
  timecode (24 / 25 / 29.97 DF / 30; a piece out of order or more than `MTC_MAX_PIECE_GAP_MS` after the last
  starts over), the direction from the piece order (a turn restarts the run); the position at the completing
  piece is the label + 1.75 frames forward (+0 backwards), i.e. the two-frame MTC latency is compensated; full-frame SysEx `F0 7F <dev> 01 01 hh mm ss ff
  F7` locates. `src/lib/sync/timecode.ts`: rates, DF frame counting, `formatTc` / `parseTc` (full-width
  separators, `HH`, `HH:MM`…), `TimecodeStringSchema` (zod), `DEFAULT_START_TC` 01:00:00:00.
  `src/lib/sync/ltc.ts`: `LtcDecoder(sampleRate).process(samples)` — DC blocker, peak envelope with a release
  and 30 % hysteresis (any level), interpolated zero crossings, biphase-mark bit timing with an adaptive
  period (bootstrap, then α = 0.08 tracking: ±1 % speed and more), sync word 0x3FFD forward / 0xBFFC
  backwards, 24 / 25 / 30 fps from the frame length, the DF flag (29.97), user bits ignored, the bit clock
  forgotten after 1 s of silence. `src/lib/sync/chase.ts`: `TimecodeChase` — the playback rig's position as
  a phase-locked estimate (pull 0.3 per frame, tolerance max(80 ms, 2 frames)); a jump relocates only after
  `confirmFrames` (3) consistent frames more than that away, so one stray frame never moves the song; no
  frame for `gapMs` → 自由運轉 (the clock runs on) for `freewheelMs` (default 2 s, settable 0.5–10 s) → 中斷
  (the position freezes where the freewheel ended); a locate (MTC full frame) is 已定位 / stopped. Mapping:
  `startSeconds`, `songTimeAt(position, start, rate)` (song time = timecode − the song's start),
  `setlistSlots(items)` (a song's own `timecode`, else its position among the songs: song n at n:00:00:00,
  none past 23 h), `slotStart`, `slotAt(position, slots, rate)` (from a start until the next start or one
  hour later).
- **Mapping** (`src/lib/midi/mapping.ts`). `MidiMapper.handle(msg, at)` → `{ commands, learned? }`; targets:
  every hotkey action (`BUTTON_TARGETS`, incl. `go` / `standby`, `testPattern`, `scene1…9`, `manual`) and
  the faders `intensity`, `lyricScale`, `ledCap` (`VALUE_TARGETS`). Bindings are a note or a CC with a
  channel (or any channel). Safety: note off never fires; a CC used as a button fires rising through 64 and
  re-arms below 40; buttons ignore repeats within 60 ms, GO / standby within 150 ms (tap never); explicit
  bindings win over the presets; learning a trigger moves it away from the action that had it
  (`replaced`). Presets: ProPresenter 式 `lineNotes { enabled, channel, offset }` (note n → lyric line
  n + offset, 0-based) and 段落音符 `sectionNotes { enabled, channel, base }` (note base + k → section k).
  `conflicts`, `conflictText`, `triggerLabel`, `exportMidiMap` / `importMidiMap` (JSON with `kind:
  "midi-map"`, Chinese errors). `src/lib/midi/actions.ts` turns commands into `ConsoleAction`s
  (`HotkeyAction` plus `testPattern`, `cueLine`, `jumpSection`, `control`); `src/lib/midi/controls.ts`:
  `intensityFromControl` (0–150 %), `lyricScaleFromControl` (×0.5–2), `LedCapFader` (最高亮度 between 20 %
  and the ceiling the safety settings had when the fader took over — the preset's brightness — so a
  controller can dim the wall, never make it brighter; nothing when safe mode is off; forgotten when the
  operator changes the safety settings).
- **Browser side.** `src/lib/midi/access.ts` `MidiHub`: `navigator.requestMIDIAccess({ sysex })` (SysEx only
  when MTC 定位 is on; denied SysEx retries without it), hot-plug through `onstatechange`, one input or all,
  `port.open()`, event timestamps moved onto `Date.now()`. `MIDI_UNSUPPORTED` 「這個瀏覽器不支援 MIDI（Safari／
  iPhone 不支援），請改用 Chrome 或 Edge」; the MIDI sources are disabled there, LTC still works.
  `src/lib/sync/ltc-input.ts` `LtcInput`: `getUserMedia({ audio: { deviceId, echoCancellation: false,
  noiseSuppression: false, autoGainControl: false, channelCount: 2 } })` into the shared AudioContext and the
  AudioWorklet `public/worklets/ltc-decoder.js` (processor `livelyrics-ltc`, decoders on the first two
  channels; the active one switches after 0.5 s of silence; frames and a 10 Hz level come back with their
  sample positions). `ContextClock` maps sample positions to `Date.now()` from the least-delayed message of
  the last 5 s minus the capture latency (`track.getSettings().latency`, default 10 ms), and each frame's
  position gets its one frame of decode latency back (`framePosition`). The worklet is generated from the TS
  core: `node scripts/build-worklets.mjs` (`--check` fails when it is stale; a unit test runs the generated
  file in `node:vm` and decodes with it), so `ltc.ts` stays the one implementation.
- **SyncEngine** (`src/lib/sync/engine.ts`, framework-agnostic, `subscribe` / `getSnapshot`). One per console
  window: the per-song console's controller makes its own (settings from its `ConsoleSettings.sync`), the
  show makes one for the whole show and hands it to every song it takes (`ConsoleControllerOptions.sync`,
  plus `timecodeStart` from `slotStart`). It owns the hub, a parser per port, the mapper, the clock, the MTC
  assembler, the chase and the LTC input. `SyncSnapshot { settings, lock, rate, midi, map, learning,
  learned, ltc }`, `LockState` off / waiting / locked / stopped / freewheel / lost (a 100 ms poll). Live
  readings for the frame loops, never through React: `timecode(now)` (the chased position and its label:
  MTC / LTC sources only) and `beat(now)` (`ClockStatus`). Quarter frames and SysEx only count with MTC as the
  source; clocks always (the readout shows any clock's tempo). `onCommand` delivers mapped commands to the
  view on screen; `handle(msg, at)` is the entry every port uses (and the tests). `SyncSettings { source:
  manual | clock | mtc | ltc, ltcDeviceId, freewheelSeconds }` (`src/lib/sync/settings.ts`): per project in
  `ConsoleSettings.sync` (`livelyrics:console:<id>`), per show in `ShowLivePrefs.sync`
  (`livelyrics:show-live-prefs:<id>`, with `followTimecode`). `MidiPrefs { enabled, input, sysex, map }` in
  `localStorage["livelyrics:midi"]` (`src/lib/midi/prefs.ts`, best effort): one mapping per computer, shared
  by every song and show, moved between computers as the exported JSON.
- **Console clock** (the controller's one clock model, extended — no second clock). While the source is MTC
  or LTC and the chase is locked, stopped at a locate or freewheeling, the controller *follows*: `songTime` =
  the timecode's song time (`songTimeAt` with the song's start: the setlist's slot in the show, else
  `Project.timecode.start`, else 01:00:00:00; in TRACK 歌詞偏移 moves the words on it, round 46), clamped to the song. TRACK: the
  monitor audio chases it (seek when it drifts more than 80 ms, 300 ms grace after a seek; play / pause with
  the timecode's motion; a blocked autoplay posts one notice and the timecode keeps driving). LIVE: the
  timecode is the time; with timed lyrics it cues the lines, with untimed lyrics the operator still cues them
  by hand. Manual transport, seek, sections, loop and line cues answer 「正在跟隨時間碼…請先按 X 回到手動」
  (a notice, and the HUD 「跟隨時間碼中」) instead of fighting the timecode; hold (H) still works; a loop
  is switched off when following starts. Lost → 「時間碼中斷，已切回手動」: LIVE keeps the line on screen and
  holds at the next line's start, TRACK pauses where it is (no auto-advance without the timecode); the same
  source locking again → 「時間碼恢復，已重新鎖定」. `backToManual()` (X) sets the source to 手動. A silent
  (preloaded) show song never follows: its audio would play unseen. MIDI clock (節拍模式): a locked, running
  clock is the beat phase in both modes (even TRACK paused), before the microphone and tap tempo; the state
  says so with `LiveAudioFeatures.clock: true` (`sanitizeStageState` keeps only `true`), and the stage's
  TRACK features take the clock's phase instead of the analysis grid (`src/lib/stage/features.ts`).
- **Timecode per song and setlist.** `Project.timecode?: { start: "HH:MM:SS:FF" }` (absent = 01:00:00:00):
  PATCH `/api/projects/[id]` `{ timecode: { start } | null }` (`parseTimecodePatch`, zod, stored with ":";
  `coerceProject` repairs it), set in the 同步 tab's 起點時間碼 (`setTimecodeStart`). A song setlist item's
  `timecode?: string` (absent = its position among the songs; `coerceSetItems` validates it), set on the show
  page (the row's ⋯ → 「設定時間碼…」, `src/components/show/TimecodeSheet.tsx`: 依歌單順序 or a custom start,
  a warning when two songs start at the same timecode; the row shows a custom start as a tag). 「跟隨時間碼換歌」
  (the rail's switch, `ShowLiveController.setFollowTimecode`): every 100 ms, a locked, running, forward
  timecode that enters a song's range whose song is not on air takes it with the show's take transition;
  edge-triggered (a song the operator left is not taken back until the timecode enters another song or
  stops), looks stay GO / manual. While it is on, the rail shows each song's start (`TC 01`).
- **UI** (`src/components/console/sync/`, console chrome only). `SyncPanel.tsx`: 同步來源 (手動 / Clock /
  MTC / LTC with captions; MIDI sources disabled without Web MIDI), the lock tile (`SyncStatus.tsx`
  `LockTile`: green 鎖定 / 已定位, yellow 自由運轉 with the seconds, red 中斷, grey 等待訊號; the timecode
  HH:MM:SS:FF with its rate, song position and offset, or the clock's BPM with a beat dot; readouts written
  per frame through refs), the source's settings (MTC 定位 (SysEx); the LTC input, its level and the channel
  it decodes; 起點時間碼 — read-only 「在演出頁設定」 in the show; 自由運轉 seconds), 回到手動 with its key,
  and the MIDI section (on / off, input, activity light, the mapping summary, 「控制器…」). It heads the song
  console's 同步 tab (whose tab carries the lock colour as a dot); the show's look and pre-show views open it
  as the 「同步與控制器」 sheet (`SyncSheet.tsx`). `ControllerSheet.tsx` (控制器): the live last-message
  readout and learn banner (學習中 / 已對應 …, what it replaced), MIDI on / input, the two presets with channel
  and offset / base and what they map, every target by group with its key, its binding or 未對應, conflicts,
  學習 / 取消 / 清除 (GO and standby only in the show console), JSON 匯出 / 匯入, 全部清除; Esc cancels a
  learn before it closes the sheet, B still blacks out. `SyncCapsule` on the top bar (song, look and
  pre-show views, never the output): 「MTC 鎖定」, 「LTC 自由運轉」, 「時間碼中斷」, 「MIDI clock 128 BPM」;
  nothing while manual. MIDI commands reach whichever view is on screen (`useMidiCommands`), through the
  same dispatch as its keys and the same HUD (faders answer 「畫面強度 85%」…), also while a sheet is open;
  before a show song has loaded only GO / standby do.
- **Tests.** Unit: parser (running status, interleaved realtime, SysEx), mapping (learn, conflicts, presets,
  CC hysteresis, debounce, files), clock (jitter, bunching, quantized timestamps, tempo changes, lost /
  doubled ticks, phase), MTC (every rate, direction, dropped pieces, locate), LTC (24 / 25 / 30 and 29.97 DF
  at 44.1 and 48 kHz with noise, level changes, ±1 % speed, dropouts, user bits, reverse, block sizes; the
  generated worklet in `node:vm`), chase (relocate, glitch rejection, freewheel → lost, setlist slots),
  engine, the console controller with MTC / clock (follow, freewheel → manual, relock, LIVE, start
  timecode, silent show songs), the show's 跟隨時間碼換歌, schema and storage fields. End to end:
  `scripts/e2e-sync.cjs` (a fake MIDIAccess from an init script whose `window.__midi` sends stamped
  messages through the real code; an LTC WAV as Chromium's fake microphone).
- **Limits.** No real MIDI device, LTC hardware or Safari was tested. 29.97 fps non-drop LTC reads as 30
  (the frame length cannot tell them apart; DF is flagged); the LTC position carries the capture latency the
  browser reports (default 10 ms when it reports none); MTC direction is taken from the piece order and the
  reverse position assumes the mirror of the forward latency.

### 字體藝術 (phase 6)

Every sung line appears, and every line is a designed typographic composition, never a karaoke
subtitle. A plan with `typeSystem` renders its lyrics through the type engine; a plan without one
(every plan made before this phase) keeps the DOM lyric styles exactly as before, and so does a
plan whose operator forces a lyric style in the console (`typeModeActive`).

- **Data** (`src/lib/schema.ts`, re-exported in `types.ts`). `DesignPlan.typeSystem` (nullable,
  optional): `voice` (`mv-card` 日系 MV 字卡, `title-sequence` 電影片頭／動態海報, `ink` 書法與水墨,
  `glitch` 實驗／故障感), `params` (0–1: `scaleContrast`, `density`, `verticalRatio`, `gridMargin`,
  `motionSpeed`, `motionIntensity`, `texture`, `ornament`; `gridColumns` 2–12), `color` (`solid` /
  `knockout` / `overprint`), `fonts { cjk, latin }` (the font catalogue; the CJK one must be CJK),
  `weight` 600–900, `ornaments` (rule, number, section, title, seal, bracket), `seal` (1–4
  characters), `rationale`, and `lines`: one `TypeLine` per sung line — `recipe`, `emphasis` (exact
  substrings), `orientation` h / v / mixed, `energy`, `motionWord` (an exact word of the line), `seed`
  — plus the editor's fields: `locked`, `edit` (`TypeLineEdit`: recipe, emphasis, orientation,
  motionWord, seed, `dx` / `dy` fractions of the canvas, `scale` 0.5–2, `rotate` ±30°, `enter`, `exit`,
  `color` ink / accent / invert / window; no colour = 自動, what the song's colour treatment gives
  the line). `typeSystem.sections` (the editor's per-section recipe /
  orientation / scale / motion overrides) and `generation` (the salt of 「重新生成全部構圖」).
  `DesignPlanDraftSchema` is what an automatic designer writes: the same plan with the type system
  required, no editor fields, and `AUTO_LYRIC_STYLE_IDS` (no `karaoke`, no `subtitle`) for the legacy
  section and line styles. `karaoke` and `subtitle` stay valid ids for old plans and the operator.
- **Engine** (`src/lib/type/`, pure, deterministic, tested in Node). `vocab.ts` (the voices: their
  recipe palettes with weights, default parameters, colour treatment, fonts and the faces that speak
  them, weight, ornaments, entrance / exit, beat snap, motion and speed scale; the 13 recipes; the 繁中
  labels), `motion-words.ts` (風 drifts, 雨 falls, 火 flickers, 心跳 pulses on the beat, 海 / 浪 wave,
  夜 rises from the dark, 光 blooms, 碎 shatters, 奔跑 rushes, 轉 spins; stop compounds such as 開心),
  `text.ts` (the line as units with 禁則 atoms, vertical forms: brackets, dashes and Latin rotated,
  1–2 digit numbers upright; the row breaker balances rows, avoids orphans, never opens a row with a
  soft mark or a particle (的了著…), breaks at the word timing's words or, without it, never inside a
  small lexicon of lyric words (城市, 方向, 交給…) and willingly before 這 / 那 / 每; the featured
  word of a display recipe: an emphasis run, the motion word, else the best pair of the line (a
  lexicon word, a phrase-final noun) or one strong character when every pair leans on a function
  word (跟著我「唱」)), `frame.ts` (the canvas in output pixels: the lyric safe area minus a bottom
  band (10 % of the height, at most 20 % of the safe height), the column grid, the minimum readable
  size = `STYLE_METRICS.subtitle.size` % of the short side, ≥ 22 px; the size reference is the
  height of a 16:9 canvas of the width, leaning towards the width on a tall canvas so 9:16 type is
  set for its width, not for a letterbox), `set.ts` (rows and columns of glyph boxes), `recipes.ts`
  (the recipes; a tall canvas stands a composition around its optical centre), `compose.ts`
  (`composeLine`: sizes from scale contrast, density and energy, the last chorus ×1.08;
  `effectiveOrientation`: on a tall canvas an automatic orientation stands a display word up (巨字 a
  column beside horizontal small text, 出血 and 鏤空窗 vertical; an orientation set in the editor
  stays); an ultra-wide canvas (> 2.4 : 1, a 32:9 LED wall) composes each line in a 16:9-and-a-bit
  view that slides to the side its seed leans to (a bled word's view on the edge it bleeds from); the
  colour roles: 反白 cuts the display text out of blocks of the ink colour, 鏤空 makes it a window
  that fills the frame, 自動 under the knockout treatment opens the display word of strong lines
  (energy ≥ 0.6) with the frame only partly filled (0.52–0.84, the stage stays half seen); the
  ornaments: numbers, the section label and a rule once per section, the song title on the first and
  last line, 「」 hung outside an MV card's block (the block steps in from the frame edge to make
  room), the seal at the end of the text;
  `placeTranslation`: the translation never sits on the composition (a seal, an echo trail, the small
  text): the recipe's place when free, else under the block, beside its foot, under everything, over
  it, re-set in two balanced rows for the measure, then the block moves up, then it shrinks (never
  below the minimum); the editor's scale, rotation and nudge (fractions of the whole canvas) applied
  after the layout and fitted back into the canvas; entrance / exit timing — the entrance follows
  the recipe (round 12, `autoEnter`): a giant word cuts on the beat in MV cards and swells in
  elsewhere, a vertical column and a cross take a mask wipe (the ink voice writes them), posters,
  title cards and bled words wipe in, a grid poem rises, a window blooms, a scatter falls, the glitch
  voice tears everything in; only a whisper fades), `animate.ts`
  (per-glyph and per-piece frames: entrances, exits, the motion word's motion, the glitch stutter on
  beats — at most 3 a second with LED 安全模式 on, a shake while the line holds (the entrance and
  the exit may tear it apart), a torn row of 撕裂 keeps its tear — and the type-pass uniforms),
  `resolve.ts` (`resolveLine`: the line's hint, a repeat's first occurrence (base and edit) unless it
  was edited itself, the section override, the editor's edit, the last chorus's escalation;
  `autoHint` for lines added after the design), `sequence.ts` (`sequenceTypeLines`: one coherent
  system, consecutive lines vary (recipe, side of the frame), repeats reuse the first composition,
  verses calm, choruses loud, the bridge brings recipes the song has not used, quiet lines whisper;
  the band's lyric policy as typographic intensity: chorus-only keeps the verses small, minimal lets
  only the hook be big), `normalize.ts` (`normalizeTypeSystem`: clamps, enums, fonts in the right
  script, exact-substring emphasis and motion words, unknown ids and recipes dropped, the missing
  hints drawn by the sequencer, editor fields kept when asked), `prepare.ts` (`composeProjectLine`),
  `edit.ts` (the editor's operations and its undo history).
- **Rendering.** `src/components/stage/type/TypePainter.ts` rasterizes glyphs once into a sprite
  cache (per face, weight snapped to the faces' real weights, size step and plate) and composites the
  compositions of the moment into one canvas: red = the ink plate, green = the accent plate, blue = the
  spot plate (a knockout window or the seal), alpha = the plates plus a soft legibility halo. `TypeLayer`
  decides what is on screen (the current line entering or holding, up to three leaving: a brief
  overlap), caches compositions by layout key, clocks the entrance from the line start (snapped to
  the beat grid for MV cards and glitch; live-cued lines from the cue) and exits on wall time, skips
  repainting a static frame, and hands a `TypeDraw` to the renderer. `src/lib/stage/scenes/type.ts` is
  the type pass: scene (+ media) and the plates → ink wobble, glitch slices, RGB split, ink bleed (blur
  and a noisy threshold), dry-brush 飛白, characters eaten by bright scene areas, grain, the halo,
  glow, knockout (the frame filled, the scene seen through the glyphs; where the picture is as dark
  as the fill the ink colour comes through the letters so they keep their contrast), the halo
  stronger over a bright picture, overprint (a misregistered
  screened accent plate). In `StageRenderer` it runs after the media pass and before the LED safety
  pass, so the brightness cap, the soften shoulder and the flash limiter measure the type too
  (`renderTypeLayer` renders it alone over transparent for the export's lyric layer). Without WebGL the
  painter draws real colours into a DOM canvas (the safety cap as a CSS filter). The current line's
  text is also in a visually hidden element (`[data-type-layer]`, with `data-recipe` / `data-voice`).
  One path everywhere: the projection, the console preview, the stage lab, the style frames, the
  proposal and the export (`OfflineStage` runs `TypeLayer` on song time; the full frame is chain 0 of
  the safety pass, the background variant a second picture on chain 1, the lyric layer the type pass
  alone; `drawFull` composes the full variant).
- **Designers.** Claude: `DESIGN_SYSTEM` rule 3 (every line a composition, the voices, the recipes,
  emphasis, motion words, repeats may be left out) and `typeCatalogBlock()`; the prompt names how many
  distinct lines to compose (`typeReminder`); the structured output is `designPlanJsonSchema()` from
  `DesignPlanDraftSchema` (request shape unchanged: adaptive thinking with `drop_block`, the betas,
  effort high, `DESIGN_MAX_TOKENS`). Free / offline: `designer/type-design.ts` (`chooseVoice`: the
  genre rule's `type` (punk / metal / math rock / electronic / psychedelic → glitch, folk / ambient →
  ink, city pop / indie pop / post-punk / hip hop / jazz → title-sequence, post-rock / shoegaze /
  dream pop → MV cards with big whitespace, indie / alt rock / emo / pop / R&B → MV cards), else the
  audio mood and the lyric emotion; `lineEmphasis` (chant, sing-along phrase, imagery), `lineMotion`,
  `designTypeSystem` (the bible's fonts are kept whatever the voice)). No automatic designer picks
  karaoke or subtitle; no section with sung lines is hidden (the genre rules and the lyric policy
  make verses quiet instead). Directions: every direction speaks another voice (`directionVoices`:
  the song's own voice on the look that suits it; `distinctVoices` for Claude's), `DirectionDraftSchema
  .typeVoice`, and each plan carries its type system. The claude.ai prompt: the same rules and schema,
  a `typeSystem` in the template, the compact catalogue in 精簡版; the reply checks the type system
  apart (its problems are repaired and listed, never a refusal). `normalizePlan` (`typeSystem:
  "fill"`, the default for design outputs) repairs and completes the type system, or designs one by
  the rules when the engine wrote none, and replaces karaoke / subtitle; `"keep"` (the show arc, an
  offline instruction, the previous plan) leaves an old plan old. Lyric edits re-point the hints
  (`remapPlanLines`).
- **排版 editor** (`/p/[id]/type`, `src/components/type-editor/`), linked from the design overview's
  header, the console's top bar (a new tab) and its design tab. Song: the voice (a switch redraws the
  unlocked lines in the new voice), every parameter, fonts, weight, colour treatment, ornaments and
  seal, 「重新生成全部構圖」; section: recipe / orientation / size / motion overrides; line: recipe
  thumbnails (the real engine in colour mode), 「換一個構圖」 (the next seed of a fixed sequence),
  emphasis by tapping characters (adjacent ones join into a word), orientation, motion word, entrance
  and exit, position by dragging the preview (fine pointers) or the arrow pad, size and rotation,
  colour role, 鎖定, 「重設為生成的」. The preview is `<StageView>` at the output aspect, paused at the line
  settled or playing from it, with an A/B against the generated version (no edits, no overrides).
  Every change is an undo step (drags and slider moves merge), posted on the song's channel as a
  `plan` message (a console adopts the type system and re-broadcasts, a per-song output without a
  console shows it) and saved through `PATCH /api/projects/[id] { plan }` after 700 ms (last write
  wins, like the console); a console's `project` messages come in when nothing here is unsaved. A
  legacy plan offers 「建立字體語言」 in each voice. Phone: the preview sticks under the header, 44 px
  targets, 「這一句／段落／整首」 tabs and a line sheet.
- **Stage lab**: `?voice=<voice>&aspect=16:9|32:9|9:16&project=<id>&gen=<n>` shows a song in a voice
  on a canvas (screenshots).
- **Tests**: `src/lib/type/type.test.ts` (determinism, every recipe on 16:9 / 32:9 / 9:16 inside the
  readable area at or above the minimum size, reading order, vertical forms, 禁則, orphans, Latin never
  vertical), `src/lib/type/sequence.test.ts` (sequencing, the editor's operations, old plans),
  `designer/type-design.test.ts` (every engine without karaoke / subtitle, the voice choice,
  normalizePlan on the new fields, the output schema accepting a full plan, the manual reply), plus
  protocol, remap and console adoption tests; E2E `scripts/e2e-type.cjs`.

### 專屬畫面與字的構圖 (phase 7)

Every song gets its own generative scene program — one GLSL fragment program written for that song
(by Claude, or by the offline composer) — and its typography is composed *with* the image: the words
sit in the image's negative space and meet it (cut out of it, behind a foreground shape, lit by it).
Plans without a program (every plan before this phase, and any plan whose operator switched it off)
render exactly as before: the built-in scene of each section and the whole readable area for type.

- **Data** (`src/lib/schema.ts`, re-exported in `types.ts`). `DesignPlan.sceneProgram` (nullable,
  optional): `SceneProgram { version 1, engine claude | offline | example | manual, model?, title,
  concept, source, sections, keyMoment?, enabled, createdAt?, instruction?, recipe? }`. `source` is a
  GLSL function body (helpers + `vec3 scene(vec2 fc)`). `sections[]` = `{ sectionId, mode 0–3, params
  [4 × 0–1], zone { x, y, w, h } (fractions, y down), relation plain | knockout | behind | lit, note }`.
  `enabled: false` = 「改用內建場景」 (the program is kept). The 排版 editor's per-section override
  `TypeSection.zone / .relation` (in the type system, so it rides the editor's undo, save and channel)
  wins over the program's; `TypeLineEdit.key` marks / unmarks a 重點句. `DesignPlanDraftSchema` (the
  design call's output) does not contain the program: it has its own step.
- **Model** (`src/lib/stage/program/model.ts`, pure, server and browser): `normalizeSceneProgram`
  (validator first; unknown sections dropped, missing ones filled from `KIND_DEFAULTS` by kind —
  verse sparse, chorus open, bridge mode 3 —, values clamped, zones ≥ 30 % × 24 % inside the frame),
  `activeProgram`, `programSection` / `planSection` (the section's state, a section the program does
  not know takes its kind's defaults, so a re-designed plan keeps working), `canvasZone` (zones are
  written for a landscape frame; on a tall canvas a left zone becomes the upper band and a right zone
  the lower band, so the words alternate top / bottom across the song and the program's focal form
  takes the other half), `sectionComposition` (what the type engine reads), `programCode` (validated
  code + a cache key), `keyMomentOf` (the key still: the program's moment, else 60 % into the first
  chorus), `programModeKey`.
- **Uniform contract** (`src/lib/stage/program/contract.ts`): the renderer wraps the body between its
  own prelude — version / precision header, every uniform below, a helper library, the type-mask and
  emblem samplers only behind helper functions, `#line 1` so logs point at the program's lines — and
  epilogue (`main()`: the operator's master intensity, dither, clamp; alpha = 1 − `gFront`, the
  foreground mask the type pass reads). `PROGRAM_UNIFORMS` lists the names; the same text is given to
  Claude verbatim (`PROGRAM_CONTRACT_DOC`):

```text
你寫的是一段 GLSL 函式本體（GLSL ES 1.00 與 3.00 的共同子集），必須定義：

  vec3 scene(vec2 fc)   // fc = gl_FragCoord.xy（像素，左下為原點），回傳 0–1 的顯示色（sRGB）

可以另外寫輔助函式與 const 常數。系統會在前面加上版本、精度、下列所有 uniform 與輔助函式，在後面加上 main()（總亮度、抖色、限制在 0–1），之後畫面還會經過素材層、歌詞排版層與 LED 安全模式（亮度上限、柔化、閃爍限制器、紅閃保護），所以你不需要、也不能自己處理安全。

uniform（全部由系統提供，不能自己宣告）：
  vec2  uRes              畫布像素（寬, 高）
  float uTime             場景時鐘（秒，依段落速度與能量累積，凍結時停止）；每一下鼓點把它往前推一步、兩下之間放慢，所以主角與場景的動作都跟著 uTime 走，就會踩在拍子上
  float uClock            牆上時鐘（秒，給顆粒用）
  float uSongTime         歌曲時間（秒）
  float uSongProgress     整首歌進度 0–1
  float uSeed             這首歌固定的種子 0–1000
  float uBeat             拍內相位 0–1（拍點時歸零）
  float uBeatN            拍數計數（每拍 +1）
  float uBar              小節內相位 0–1（四拍一小節）
  float uTempo            每秒幾拍（BPM / 60；未知時 2.0）
  float uPulse            拍點衝擊 0–1（已經過 LED 安全的速率限制）
  float uEnergy           分析出的此刻能量 0–1
  float uLevel, uBass, uOnset   即時音訊：音量、低頻、起音 0–1
  float uIntensity        段落強度 × 操作員總強度（0–1.5，供參考；總強度會在 main() 再乘一次 uMaster）
  float uMaster           操作員總強度（0–1.5）
  float uReact            音樂反應程度 0–1（安全模式會壓低）
  float uSection          目前段落索引（0, 1, 2…）
  float uSectionKind      段落種類：0 intro 1 verse 2 pre-chorus 3 chorus 4 bridge 5 solo 6 breakdown 7 outro 8 interlude
  float uSectionEnergy    段落能量 0–1
  float uSectionProgress  段落內進度 0–1
  float uMode             這一段的模式（整數 0–3，由你在 sections 裡指定）；換段時會經過中間值：進 2（副歌）從第一拍起由 1.5 走到 2，主角用 smoothstep(1.5, 2.0, uMode) 打開，不要用 == 判斷
  vec4  uParams           這一段的四個參數 0–1（由你在 sections 裡指定）
  vec3  uBg, uPri, uAcc   這一段的配色：背景、主色、點綴
  vec3  uInk              這一段的歌詞色
  vec3  uPal0, uPal1, uPal2, uPal3, uPal4, uPal5   整首歌的色票（uPal0 最深；不足六色時重複）
  vec4  uZone             這一段的文字區（uv：x0, y0, x1, y1，y 向上，0–1）；換段時文字換到另一側的話，和 uMode 同一格整個換過去，不會停在中間，所以主角站哪一側直接用 zoneCenter() 判斷就好
  float uRelation         字與畫面的關係：0 plain 1 knockout 2 behind 3 lit
  vec4  uTypeBox          目前歌詞實際的範圍（uv：x0, y0, x1, y1；沒有歌詞時全為 0）
  float uTypeAmt          歌詞可見程度 0–1
  sampler2D uType, uMotif 歌詞字形與主視覺符號的貼圖：只能透過下面的 typeMask／typeGlow／motifMask 讀

輔助（已定義，直接用，不能重新定義）：
  PI, TAU; sat(x); rot(a) → mat2; hash11(p), hash12(p), hash22(p); vnoise(p); fbm(p)（5 階）; fbm3(p)（3 階）
  centered(fc) → 以短邊為 1、中心為原點的座標; aspect() → 寬/高; luma(c); ramp(t) → uBg→uPri→uAcc
  palette(t) → 沿 uPal0…uPal5 的漸層; px() → 一個像素在 centered 座標裡的大小（抗鋸齒）
  fill(d) / stroke(d, w) → 由距離場得到覆蓋率; sdCircle(p, r), sdBox(p, b), sdSegment(p, a, b)
  grain(fc, amount) → 顆粒; kick() → uPulse × uReact; isSection(k) → 目前段落種類是否為 k（1 或 0）
  zoneMask(uv, soft) → 文字區的柔和遮罩 0–1（只拿來決定形狀站哪裡、密度往哪邊變稀；不要用它把畫面乘暗：沒有歌詞時那會是一塊黑方塊）
  zoneCenter() → 文字區中心（uv）
  wordsMask(uv, soft) → 此刻螢幕上那一句字塊周圍的柔和遮罩 0–1，隨歌詞淡入淡出、沒有歌詞時為 0（要讓位給字就用這個）
  typeMask(uv) → 此刻歌詞字形的覆蓋率 0–1（字的形狀）; typeGlow(uv, r) → 字形周圍 r（uv）內的柔光 0–1
  motifMask(uv, bias) → 主視覺符號（白底透明）的覆蓋率

全域變數：
  float gFront            前景遮擋 0–1：你在 scene() 裡把它設成前景形狀的覆蓋率，
                          關係是 behind 的段落，字會從這個形狀後面經過（其他關係不影響）

規則（驗證器會拒絕違反的程式）：
  - 不能有 # 開頭的任何前處理指令（#extension、#define、#version…）
  - 不能宣告 uniform / attribute / varying / in / out / precision / sampler，不能用 texture 系列函式（只能用上面的輔助）
  - 不能定義 main，不能用 gl_ 開頭的名稱、discard、while、do、switch
  - 只能用 for 迴圈，而且必須是 for (int i = 常數; i < 常數; i++) 的形式，每個迴圈最多 48 次、巢狀相乘最多 256 次
  - 不能用 ES 3.00 才有的函式（round、trunc、tanh、sinh、cosh、inverse、transpose、determinant、isnan、isinf…）、uint、位元運算或 %
  - 整段程式不超過 16000 字元（不含註解），註解以外只能有 ASCII
  - 每個畫素的成本要合理：避免在迴圈裡再疊 fbm，5 階 fbm 一個畫面最多用六、七次
```

- **Validator** (`src/lib/stage/program/validate.ts`, run on the server before a program is stored —
  `normalizePlan`, PATCH `/api/projects/[id]` (400 in 繁中), the scene step — and again in the browser
  before it is compiled, because a program also arrives over the BroadcastChannel): source ≤ 24 000
  characters, code ≤ 16 000 after comments are stripped (comments are removed before compiling; GLSL
  ES 1.00 allows only ASCII), no `#` at all, no backslashes, a tokenizer with an allowed operator set
  (no bit operations, no `%`), forbidden identifiers (uniform / attribute / varying / precision
  qualifiers / sampler types / every texture function / `main` / `discard` / `while` / `do` /
  `switch` / ES 3.00-only builtins such as round, tanh, inverse, isnan / uint / derivatives /
  reserved words), reserved prefixes (`gl_`, `webgl_`, `__`, `ll_`), `in` / `out` only inside
  parameter lists, no redefinition of a prelude name, exactly one `vec3 scene(vec2 …)`, balanced
  braces, and loops only as `for (int i = A; i < B; i++ | i += k)` with integer literals: at most
  48 iterations each, 3 levels, 256 nested iterations. What it cannot know (a type error, a slow
  program) the renderer handles.
- **Rendering** (`src/lib/stage/gl/renderer.ts`, `src/lib/stage/program/runtime.ts`). `SceneDraw.program`
  (`ProgramDraw`: the validated code and this frame's contract values) is drawn instead of the
  section's built-in scene once compiled (`prewarmProgram` puts it first in the compile queue; while
  it compiles, or when it failed, the built-in scene is drawn). This frame's type plates are uploaded
  before the scene when a program reads them (`typeMask` / `typeGlow`); otherwise an empty 1 × 1
  texture is bound. The director carries the outgoing slot's last program values through a section
  transition; the offline frame (`offlineSceneFrame`) transitions when the program's mode changes too.
  **Transitions follow the song clock** (round 12): in track playback `StageEngine` hands the
  director `anchor` (seconds since the section boundary), so a section change starts its transition
  that far in — and while the anchor is given the progress follows the song clock (never behind the
  wall clock live, so a console paused on a seek to a section start still settles within the
  transition's length; the stage lab sets `inspect`, and a paused lab holds the anchored moment, so
  a frame capture (`stage-lab?t=`) and the export show the same moment of it; `data-transition` on
  the stage root reports `kind:progress`); a stage that opens inside the window gets the previous
  section's look as `previousTarget` and the director synthesizes the outgoing slot. Cues and live
  mode (no anchor) stay on the wall clock. The compositor's wipe is a visible event — a soft diagonal
  edge (`WIPE_GLSL` `wipeFront`), a leading line of the accent and a breath of light on the incoming
  side — and the **type pass takes the same transition** (`TypeDraw.transition`, `uTransition` /
  `uTransitionP`): the words that enter with the section (`entersWithSection`: a timed line starting
  at the boundary, a cue inside the transition; a pickup from the previous section is left alone) are
  revealed along the wipe's edge, come in with a fade, or flare their halo and settle on a flash or
  bloom. LED 安全模式 converts flash and bloom to fades upstream (`safeTransition`), so the fade branch
  adds no light; the pass still runs before the safety chain.
  The media pass and the transition compositor pass the foreground alpha through. `programFrame`
  builds the values from the project, the look and the clock (section index / kind / energy /
  progress, bar phase, tempo, palette ×6, the section colourway and lyric colour, the zone in GL uv,
  the lyric's measured box); an operator scene override (1–9) or a blackout scene shows the built-in
  scene. Everywhere the stage renders: the projection, the console preview, the stage lab, the style
  frames and 一頁提案 (directions carry programs), the key still and the video export (`OfflineStage`:
  `ensureReady(…, program)`, a warning when it does not compile, the background variant gets no type
  mask).
- **Fallback and budget** (`StageEngine`). A program that fails to link is switched off on that stage
  (the section's built-in scene; `console.warn`); a program still over `PROGRAM_SLOW_DT` (1/18 s) per
  frame for `PROGRAM_SLOW_SECONDS` (5 s) after the adaptive resolution has reached its floor gets a
  probe: the built-in scene draws for `PROGRAM_PROBE_MS` (2.5 s); only when that is clearly faster
  (< 0.5 × the program's frame time; logged with console.info, the preview shows the notice) is the program switched off, otherwise the machine itself is
  slow, the program comes back and no probe runs for 30 s. `StageStats.program` (`pending | ready | failed | slow | override`, the title, the
  compiler's log) and `data-scene-program` on the stage root report it; the console preview shows
  「專屬畫面無法編譯／太耗效能，已改用內建場景」 (`[data-program-notice]`). The export and the key still
  report `OfflineStage.program`.
- **LED 安全模式: no bypass.** A program only produces the scene layer: its output goes through the
  media pass, the type pass and then the same safety chain as every built-in scene (soften, the
  brightness cap, the flash limiter's measured grid and low-pass, red protection); the audio
  uniforms it receives are the safe ones (`uPulse` rate-limited, `uReact` clamped). `e2e-scene`
  measures a program that strobes the whole field 4 × a second: > 3 flashes / s with safe mode off,
  ≤ 3 and the limiter engaged with it on.
- **Type composed with the scene** (`src/lib/type/`). `LineContext.zone` (from `sectionComposition`)
  narrows the readable area to the zone (`makeFrame(canvas, params, zone)`: the grid, margins and the
  recipes' sides / bands then live inside it; the size reference stays the canvas', so a small zone
  means smaller type, not a new scale; the ultra-wide view is not used with a zone); `fitInto` keeps
  readable text inside it. The type pass (`scenes/type.ts`, `uRelation`): knockout = the words cut a
  clean window out of the image's shapes: under the dilated glyph mask the picture gives way to the
  background tone (a printed knockout) and the letters keep the lyric colour (an earlier version
  flipped the letters to the background tone over bright shapes; over busy stripes that left words
  half dark, half light and unreadable); behind = the program's `gFront` hides the words where the
  foreground covers them; lit = the letters take the hue and light of the image behind them, with a
  little glow; plain = as before. The program can react to the words through `typeMask` /
  `typeGlow` / `uTypeBox`.
- **Legibility guarantee** (`scenes/legibility.ts`, in the type pass for every relation and every
  scene, built-in or program). A dilated mask of the readable glyphs (two rings of ink / accent taps
  at 0.6 % and 1.4 % of the output's shorter side, plus the painter's halo) marks the picture around
  the letters; there the picture is attenuated in linear light until the lyric colour meets
  `LEGIBLE_TARGET` (5.4 : 1 WCAG, margin over the required 4.5 for the mask's soft edge and grain) as
  it leaves the wall — the LED safety pass that follows (soften shoulder, brightness cap) is part of
  the computation (`uSoften` / `uGain` in the type pass): light ink darkens it, dark ink lifts it; an
  ink that could reach the target over neither black nor the capped white (a mid-grey, a mid pink) is
  lifted first (`legibleInk`). The RGB
  split stays a fringe: the base glyph keeps ≥ 88 % of the ink in every channel. The TypeScript
  mirror is unit-tested over a colour grid; `e2e-scene` measures rendered frames of a hostile
  full-bleed stripe program (`scripts/legibility.cjs`: with vs without the lyrics, the median glyph
  against the 90th-percentile picture pixel in a ring around the glyphs; light the type itself adds —
  glow, echo, fringe — is not counted as picture). **Display words** (round 10, B3): the giant /
  bled / window word is set in the full ink colour and aims at `DISPLAY_TARGET` (7.4 : 1, the check
  asks ≥ 7). `TypeLayer` hands the type pass the display words' box (`TypeDraw.display` →
  `uDisplayBox`): inside it the ink is `uInk` (no hue from a lit picture) and the attenuation uses
  `uDisplayTarget` instead of `uTarget` (`legibleBgT` / `legibleInkT`); the window letters of a
  knockout are `displayInk(uInk, fill)` — the ink pushed in linear light until it meets the display
  target against the fill, with only a faint texture of the picture — never the dimmed scene seen
  through them; a display word never carries alpha, and under the overprint treatment it stays ink
  (the accent appears as the misregistered ghost — `plates(offset).r` joins the accent plate — not
  as the fill). `scripts/legibility.cjs` run as a script checks every sung line of the given projects
  (every project without ids): ≥ 4.5 : 1 for every line and ≥ 7 : 1 inside the display box the
  type layer reports on `[data-type-layer][data-display]`.
  **The zone is an attractor, not a mask** (round 10, B2). The composer's forms read the zone only
  to place themselves (`focalUv`, `horizonY`, the brush circle) and to thin towards it: the bars'
  segments are kept with a probability that falls from one well outside the zone to none deep inside
  it (`smoothstep(-0.35, 0.25, gap)`, a density gradient along the bars; the chorus runs them
  through). Whatever gives way to the words follows the line actually on screen, through the
  prelude's `wordsMask(uv, soft)` (a soft box around `uTypeBox` × `uTypeAmt`: zero when no lyric is
  shown, fading with the line) or `uTypeBox` directly (bars drop the segments under the line whole,
  one by one as `uTypeAmt` rises). Orbits, the brush stroke, ribbons and threads dim under
  `wordsMask`; the circle still closes around the words only when its inner edge clears the block's
  corners, the slab stands clear of the words. An empty zone therefore shows the picture, never a
  soft black rectangle; `scene-program.test.ts` asserts no form multiplies by `zoneMask(uv…)`.
- **Line length** (round 10, B4; `type/text.ts`, `recipes.ts`, `compose.ts`). A line over
  `LONG_LINE_CJK` (14 CJK characters) or `LONG_LINE_LATIN` (40 letters) — `isLongUnits` /
  `isLongLine` — is set by `longLine` whatever its recipe: `splitLongLine` cuts it into two phrases
  at the punctuation or space nearest the middle, else after a particle (的了著) or before 這 / 那 /
  每, else between words (never inside a compound, never a one-character fragment, both halves at
  least two characters), and each phrase is set in at most two rows (or two columns), the second
  stepped across and down from the first; a long line has no display word. No column stands taller
  than `MAX_COLUMN_FRACTION` (70 %) of the frame (`fitColumns`). After every layout `clampToSafe`
  keeps every glyph box and ornament inside the lyric safe area (a bled word excepted): it moves
  the composition in, drops ornaments that still fall outside, and shrinks as a last resort (below
  the readable minimum if it must — a clipped line is worse than a small one). The lyrics editor
  flags such lines (`[data-long-line]`, 「這句太長，建議拆成兩句」). `longline.test.ts`.
- **One line at a time** (round 10, M6; `TypeLayer`). When a new line's drawn bounds overlap the
  line it replaces while that one is still leaving, the entrance waits for the rest of the exit
  (`entranceDelay`, at most 0.6 s; nothing for a cut exit or lines on different parts of the frame),
  so no incoming line is drawn over an outgoing one. Section labels are the plan's own Chinese names
  (「02 — 副歌一」, set in the CJK face); the English chrome ("02 — CHORUS") is off by default and only
  stands in for a plan whose section has no label.
- **Line breaking between words** (`type/text.ts`). Rows never break inside a known compound or next
  to a bound character (`splitsWord`: the lexicon, now with 之間 / 時間 / 開往 / 前往 … and 之 bound to
  both sides) and never leave a one-character fragment of a phrase (`leavesFragment`): such a split
  only wins when nothing else fits, and a slightly overflowing row (the type set a little smaller)
  beats it. The featured word (`keySpan`) is a whole word: an emphasized run one character over the
  limit stays whole (潮汐之間), otherwise it is cut between words; pair windows that halve a compound
  lose. `linebreak.test.ts` checks the fixture lines on both canvases.
- **Restraint.** `key-lines.ts`: a small budget of 重點句 per song (≈ one in ten distinct lines, 1–3),
  chosen for meaning — the line that names the song, the chorus hook (repeated in the choruses, the
  first line of the first chorus), then very strong lines —; `ResolvedHint.key`. Every other line is
  small-to-medium: the body size is 5.2–7.8 % of the size reference (was 6.8–11 %), the display word
  of 巨字＋小字 at most 1.6–2.3 × the body, poster / 撕裂 / grid sizes capped at 1.7 × the body; 出血 and
  鏤空窗 (large only) become 巨字＋小字 unless the editor chose them. Key lines keep the full display
  scale. Lines keep the grid, the sequencer's alternation of sides and recipes, and the reading order.
- **Pipeline** (`src/lib/server/pipeline.ts`): the steps are `lyrics → research → design → scene`
  (`ProcessStepId`, `ALL_STEPS`, the process page's steps). The scene step has its own request in cloud
  mode (its own 300 s, the Claude budget `CLOUD_DESIGNER_BUDGET_MS`), so the design step stays inside
  its budget. With Claude it calls `designSceneProgram`; without Claude a run that designed skips it
  (the design step already composed one), and a run of only this step (「重新產生畫面」) draws the
  composer's next composition (`recipe` ends in `#<salt>`). Every designed plan carries a program:
  `ensureSceneProgram` (design step, claude.ai apply) keeps the plan's own Claude / claude.ai program,
  else the previous plan's (it adapts to new sections by kind), else composes one; the operator's
  switch-off is kept.
- **Claude** (`src/lib/server/designer/scene-program.ts`, `designSceneProgram` in `index.ts`): one
  `claudeStructured` call (`SceneProgramDraftSchema` via `jsonOutputFormat`, effort high, 32 k tokens,
  adaptive thinking with `drop_block`, `fallbacks: "default"`, continuations, the deadline) with
  `SCENE_SYSTEM` (a designed image, not effects: composition before effect, one focal form, clear
  negative space, restraint on an LED wall, a reason rooted in this song and band, one world evolving
  with `uMode` / `uParams`, type and image composed together, the tall canvas, palette uniforms only,
  cost) and `buildScenePrompt` (song, research brief, the plan's key visual, palette, sections with
  times / energy / colourways, lyrics by section, the energy curve, the bible, mood board notes, the
  arc, the contract verbatim, one complete example with its section states plus the other examples'
  concepts, the current program when an instruction edits it, the instruction). A program the
  validator refuses gets one repair turn with the errors; then (or on any failure / timeout) the
  offline composer.
- **Offline composer** (`src/lib/stage/program/composer.ts`). A layered generative composer: form ×
  texture × composition × motion. Forms are hand-written GLSL modules with their own parameter spaces
  — `horizon` (a disc over a horizon: size, banding, a city line, a reflection), `pillars` (1–3 back-lit
  slabs in fog, the foreground for "behind"), `orbits` (tilted rings, a planet, moons), `strata`
  (receding ridges, roughness, a low sun, a mirror in the bridge), `bars` (printed diagonal bars that
  jump on the beat by position only), `brush` (a dry-brush circle or sweep drawn across the section),
  `ribbons` (silk bands), `threads` (falling light threads with ripples, a clear window for the words);
  textures `film` / `halftone` / `paper` / `scan` (by the type voice); motions `drift` / `breathe` /
  `rise` / `orbit` / `sweep`; the composition puts the form at least a fifth of the frame away from the
  words, on the other side (or half, on a tall canvas), and alternates the words' side when the song
  turns a page (verse after chorus, pre-chorus, bridge). **The form is a weighted draw** (round 12,
  `designer/scene-program.ts` `formWeights`): the genre family sets a base over all eight forms
  (`FORM_WEIGHTS_BY_GENRE`: every form keeps a small weight — the ones that look worse than the
  genre's own stay low rather than forbidden), the imagery families add theirs (the lexicon's own
  `forms`, else `FORMS_BY_IMAGERY`: 雨／淚／雪 → threads, 河／路／風／夢 → ribbons, 牆／門 → pillars /
  strata, 光／月／星 → orbits / horizon, 筆墨／時光／花 → brush, 城市／霓虹／列車 → bars…), the energy
  shape bends it (driving → bars / pillars, bright → horizon / ribbons, slow → strata / brush) and an
  instrumental leans to shapes that hold a frame without words (the strongest image adds
  `IMAGERY_LEAD` 3.0 / `IMAGERY_SECOND` 1.5 × its share, so 雨 beats a pop genre's horizon).
  `chooseComposition` takes the best-fitting form; when the top two are within `TIE_BAND` (20 %) the
  song's seed settles it (`songSeed`: title | artist mixed with the project id, so two indie-rock
  songs — or two songs with one title — can differ, but only between forms the evidence rates
  alike), and the rest follow in a weighted order the salt (「重新產生畫面」) walks, so a regenerate
  never repeats the form. The draw is deterministic and explainable: evidence first, then what the
  band and the library just wore. The texture is the
  voice's surfaces weighted by the genre's (`surfaceWeights`: punk → halftone, electronic / city pop →
  scan, folk → paper) and the imagery's; the motion is the form's own ways of moving bent by the
  strongest image (`motionBias`: rain falls → drift, a river flows → drift / sweep, a planet → orbit).
  **Per band**: `DesignerInput.bandSongs` (the band's other songs, most recently updated first, from
  `storage.ts` `listBandSongs` over `ProjectSummary.sceneRecipe` / `chorusScene`) gives
  `ComposerInput.avoid`: the previous song's form + texture pair is never worn again (another texture,
  or the next form when it wore them all). **Across the library** (any band) the forms the last songs
  wear weigh less by recency (`RECENT_FORM_FACTORS` 0.55, 0.55, 0.8, 0.8; a form worn twice among the
  last five `RECENT_REPEAT_FACTOR` 0.5 more) — a nudge, never a ban — through
  `DesignerInput.recentForms` (`storage.ts` `listRecentForms`), so a catalogue of different bands does
  not come out as one picture three times in a row (the seven audit songs, designed in order, wear
  五 forms with none more than twice; `round12.test.ts`). The chorus takes the form's relation (horizon / orbits /
  ribbons lit, pillars behind, bars / brush knockout). **An instrumental** (`lyrics: false`) gets the
  `quiet()` layer: slow motes rising through the frame in every mode but the open chorus and, every
  8 s, a soft band of light crossing the frame as strong as `uEnergy` — the energy curve drives
  something visible, and a verse is never a black screen; the `pillars` form (the audit's white-out)
  now lights its slabs with the accent (`mix(uAcc, uPri, 0.2)`, never white), a short halo and a fan
  of rays that reaches a third of the frame at most, over a sky that is dark but never black, with a
  line of light at the slabs' feet. Why this and not templates with colour swaps: the old
  problem was "the same effect in another colour"; here the structure of the picture (what stands
  where, what surface, how it moves, how the words meet it) changes with the song, while each module
  is still hand-designed and safe. Directions get one per direction (`directionSceneProgram`: forms
  from the direction's scene families, seeded by its letter), so the three style-frame sets show three
  worlds.
- **Luminance probe** (`src/lib/stage/program/probe.ts` over `glsl-eval.ts`, round 12). The server
  has no GL, so a program is rendered on the CPU: `glsl-eval.ts` compiles the scene-program subset of
  GLSL ES 1.00 (scalars, vec2–4, mat2–4, functions with in / out / inout, if / for / break / return,
  swizzles read and write, constructors, the common built-ins) to closures and implements the prelude
  natively (hash, noise, fbm, sdf, zone and type masks; the samplers read as empty, like a frame with
  no lyric). `probeSceneProgram` evaluates a 32 × 18 grid for every section state (the plan's palette
  and colourways, the mode and parameters, no words) and measures the mean sRGB luma and the lit-area
  fraction (luma > 0.5): a state over `PROBE_LIT_MAX` (35 %) or `PROBE_MEAN_MAX` (0.42) fails with
  the section and the numbers in 繁中; a near-black state is a warning. Calibrated against the audit's
  rendered frames (the instrumental's chorus: probe mean 0.23 / lit 6.5 %, frame 0.21 / 7.5 %). It
  runs in `programFromDraft` (a white-out goes back to Claude for its repair turn like a validator
  error) and in `ensureSceneProgram` (a Claude / pasted program kept across a re-design that fails it
  is replaced by the composer, with a repair note); never in PATCH or `normalizeSceneProgram` (the
  legibility scripts PATCH deliberately flat or hostile programs). A program the evaluator cannot run
  (a struct) is reported as 「無法評估」 and passes. Every composer form × state and every example
  passes (`probe.test.ts`).
- **Examples** (`src/lib/stage/program/examples/`): five hand-written programs of the quality the
  prompt asks for — 夜航 (city pop: a setting sun, a city line, its reflection; the bridge an eclipse),
  潮間帶 (folk: a tidal flat under a low moon; the chorus floods it; the bridge a mirror), 碑 (post-rock:
  a slab in fog beside the words, light leaking, rays that light them; the bridge splits it), 圓相 (ink ballad:
  a dry-brush circle drawn across each section; the chorus closes it around the words and cuts them
  out), 訊號 (post-punk / electronic: printed bars that jump on the beat; the chorus runs them through
  the words). `instantiateExample` lays one onto a plan by section kind. They are the prompt's
  few-shot example, test fixtures and the visual check (`/stage-lab?program=<id>`).
- **UI.** Design overview (`src/components/process/SceneProgramPanel.tsx` in `KeyVisualSummary`):
  「專屬畫面「title」」 with who wrote it, the concept, the **key still** (`key-still.ts`: `OfflineStage` at
  `keyMomentOf`, the output aspect at 960 px, queued with the style frames, cached), what each section
  does, 「使用專屬畫面」 (PATCH `plan.sceneProgram.enabled`), 「重新產生畫面…」 (a sheet with an optional
  繁中 instruction and suggestions → the process page runs `steps: ["scene"]`), and when this computer
  cannot compile it the log with 「請 Claude 修正」. The process page's step list has 專屬畫面; 重新設計
  runs design + scene. 排版 editor: the section panel's 「和畫面一起構圖」 (the text zone presets 左 / 右 /
  中 / 橫幅, its height, the relation, 「回到畫面設計的構圖」). Console: the preview's notice (the only
  console change besides a label map and two dedupe comparisons). Stage lab: `?program=plan | off |
  <example id> | composer:<form>[:<salt>]`.
- **Tests**: `src/lib/stage/program/program.test.ts` (validator: preprocessor, interface, texture,
  main, loops, WebGL1 subset, ASCII, sizes; the contract and prelude; the examples; normalization,
  zones, the key moment, `programFrame`), `designer/scene-program.test.ts` (every form × voice × seed
  validates, determinism, salt, zones alternate; five contrasting fixtures `testing/songs.ts` get ≥ 4
  forms and 5 different programs; the Claude step: the output schema, the prompt with the contract,
  a kept program, one repair turn, the offline fallback), `src/lib/type/zone.test.ts` (every recipe
  inside the zone on 16:9 and in the band on 9:16, restraint, the key-line budget, the editor's key
  mark, the example's zones across the demo song). E2E `scripts/e2e-scene.cjs`.
- **Known limits.** GLSL type errors are only found by compiling in a browser (the server has no GL);
  the console notice reflects the preview's own compile (the projection window reports its state on its
  stage root, not over the channel). The frame-time watchdog is a heuristic on the page's frame
  interval (it cannot separate the program's cost from the rest of the frame) and only acts at the
  adaptive-resolution floor. Programs have no access to the band's media textures. The composer's
  forms are eight hand-written families; the weighted draw spreads a catalogue over them, but a
  form that fits a song badly can still be drawn when its weight is low and the seed lands there.
  The luminance probe measures a program without words on screen and without the LED safety pass
  (which only darkens), on doubles rather than the GPU's floats: a program that is bright only
  under the lyric mask or only at one moment can pass it.

### 研究找到的素材 (phase 8)

The research collects the band's real visual material for the song — album / single cover, official
MV stills, key visual / tour poster, logo, past live photos — and the design is built from it: every
item is a design reference, and an item the operator lets on stage (可以上台) may be a section's
`media` with the existing treatments. The owner has the bands' authorization; the app still records a
one-time acknowledgement before anything goes on stage.

- **Data** (`src/lib/types.ts`, pure helpers in `src/lib/visuals.ts`). `Project.collected?:
  CollectedVisual[]` — a `MoodImage` (Asset + measured `stats`) plus `provenance { kind cover | mv |
  keyvisual | logo | live, sourceUrl?, imageUrl, foundBy cover-art-archive | claude | youtube | page,
  fetchedAt, why?, title?, authorization }` (the 繁中 authorization text at download time), `use stage |
  reference`, `useSetBy auto | user`, `hash` (sha256, 16 hex). `Project.collectedDismissed` (hashes and
  image URLs of removed items), `Band.materialAuthorization` / `Project.materialAuthorization` (a
  band-less song) `{ at, note }`. `Research.visualCandidates?` (Claude's list). ≤ 8 items a song, 8 MB
  each. Files sit next to the assets (`<project>/assets/<id>.<ext>`; cloud: a public blob
  `projects/<id>/collected-<suffix>.<ext>` written by the server through the new `FileStore.write`
  (local: atomic write; Blob: `put` with a random suffix, `BlobApi.upload`); ids unique across assets,
  mood board and this list (`takenAssetIds`).
- **Collection** (`src/lib/server/research/visuals.ts`, run at the end of the pipeline's research step,
  `collectStep` in `pipeline.ts` → `collectForProject` in `src/lib/server/collect-visuals.ts`, which the
  manual apply shares). The cover: the release group of 免費研究's MusicBrainz lookup, or —
  for a Claude research, which has none — `findReleaseGroup` (the recording search through the shared
  MusicBrainz gate, started in parallel with Claude) → `GET <coverart>/release-group/<mbid>` →
  `parseCoverArt` (the front image's 1200 px thumbnail, then large / 500, else the original; http links
  of the archive hosts upgraded to https). Claude: `RESEARCH_VISUALS_RULES` (appended to the research
  system prompt only; the brief is unchanged) asks for a fenced ```` ```visuals ```` JSON list after the
  brief (kind, pageUrl, imageUrl when actually seen, title, why); the research request also offers
  `web_fetch_20260209` (max 5) so Claude can open official pages; `splitVisuals` strips and parses the
  list (tolerant; a cut-off or broken list yields nothing), `visualsStreamFilter` keeps it out of the
  streamed brief, `coerceCandidates` validates it. `planJobs`: YouTube links → `i.ytimg.com/vi/<id>/
  maxresdefault.jpg`, then `hqdefault.jpg` (`youtubeId`: watch, youtu.be, embed, shorts, live, m.,
  music., nocookie); a page without an image → its og:image (`pageImage`, ≤ 4 pages, 1.5 MB of HTML);
  direct image URLs as given. Priority cover → key visual → MV → logo → live; 3 downloads at a time;
  dedupe by URL before and by content hash after the download; the stored and removed items are
  skipped; min edge per kind (icons and placeholders dropped). Budget `VISUALS_BUDGET_MS` (30 s); cloud:
  also ≤ the step's hard stop minus 15 s (the research step stays within its 300 s). Nothing throws:
  failures are 繁中 log lines, the research is saved either way. Log / step message:
  「找到專輯封面、2 張 MV 畫面、1 張主視覺」 (`collectedSummary`).
- **Safety** (`src/lib/server/research/safe-fetch.ts`, `safeGet`, never throws). https on 443 only, no
  credentials in the URL; host names `localhost`, `*.local`, `*.internal`, `*.localdomain`, `*.lan`,
  `*.home`, `*.corp`, `*.arpa`, `*.test`, `*.invalid`, `*.example`, `metadata(.google.internal)` and
  single-label names refused before any lookup; IP literals (the WHATWG parser normalizes decimal /
  hex / short forms first) and every DNS answer (`dns.lookup` all, verbatim) must be public:
  `isPrivateV4` (0/8, 10/8, 100.64/10, 127/8, 169.254/16, 172.16/12, 192.0.0/24, 192.0.2/24,
  192.88.99/24, 192.168/16, 198.18/15, 198.51.100/24, 203.0.113/24, ≥ 224), `isPrivateV6` (::, ::1,
  IPv4-mapped / -compatible / NAT64 / 6to4 with the embedded IPv4 checked, Teredo, 2001:db8::/32,
  100::/64, fc00::/7, fe80::/10, fec0::/10, ff00::/8, anything outside 2000::/3); one private answer
  refuses the name. The connection (`node:http(s)` with a pinned `lookup`) only uses the checked
  addresses, so a DNS answer that changes after the check (rebinding) cannot reach inside. Redirects are
  followed by hand, ≤ 3, every hop checked again. 8 s per request, Content-Length and the streamed size
  capped, the content type must match (an image type, never SVG; HTML for pages; JSON for the archive),
  and the bytes must sniff as JPEG / PNG / WebP / GIF (`sniffImage` on `sniffMedia`); SVG and HTML are
  never stored, rendered or executed. The origin of a configured `LIVELYRICS_COVERART_URL` is the only
  place http and loopback are allowed (the e2e stub). `LIVELYRICS_VISUALS=off` disables collection;
  `LIVELYRICS_FREE_SOURCES=off` also skips MusicBrainz / the Cover Art Archive.
- **Colours on the server** (`src/lib/server/research/image-decode.ts`, no dependency): `imageSize`
  (PNG IHDR, GIF, JPEG SOF, WebP VP8 / VP8L / VP8X) and `decodeSample` → an RGBA sample (≤ 96 × 96)
  for `extractMoodStats` (the browser's mood board palette code): JPEG from the DC coefficients only
  (baseline and progressive first DC scans, a 1/8-scale picture, YCbCr / Adobe RGB / grey), PNG through
  node:zlib and the row filters (1–16 bit, grey / RGB / palette / alpha; not interlaced), GIF's first
  frame (LZW). WebP is sized but not decoded: the UI measures it in the browser once and PATCHes
  `stats`. Bounded pixel counts and inflate output; any surprise returns null.
- **Storage** (`src/lib/server/collected-storage.ts`): `storeCollected` (writes only new items; a
  refresh merges by hash / image URL, keeps ids, files and the operator's choice, may add a missing
  `why` / palette; removed items stay out), `setCollectedUse` (只當參考 also clears the sections that
  showed it), `setCollectedStats`, `removeCollected` (file + entry + sections, remembered in
  `collectedDismissed`), `authorizationFor` (the band's, else the song's), `acknowledgeAuthorization`
  (stored on the band or the band-less song; items still on their automatic default go on stage).
  Deleting a project removes the files (local folder; cloud blobs via `projectFiles`).
- **Stage.** `stageAssets(project)` = own uploads, then collected items with `use: "stage"` (served
  like project assets: the project asset route falls back to them), then the band library — so the
  stage, the export, the console media picker, the directions and the designer's `assets` see them
  with no other change. `ConsoleController.applyCollected(items, plan)` re-broadcasts after a toggle
  in the console.
- **Design.** `DesignerInput.collected` / `collectedImages` (loaded with `loadVisionImages`, sharing
  the mood board's size budget). Claude (design, directions, scene program): `collectedVisionContent`
  puts each image after the mood board's with 「素材 n：研究找到的專輯封面「…」（Cover Art Archive，
  host）｜可以上台（素材 id …）／只當參考」; `collectedBlock` tells the designer to derive palette, motifs,
  composition and texture from this real material, cite 「素材 n」, and (design only) that 可以上台 items
  may be a section's media with a suitable treatment in one or two sections, with restraint; the scene
  program prompt adds the lead image's measured palette (`leadPalette`) and that colours stay palette
  uniforms (programs cannot sample images). Offline: `combinedMood` (mood board + collected, the cover
  weighted 3, key visual 2, MV 1.5, live 1, logo 0.5; `moodSummary`'s new `weight`) feeds
  `moodPalette` after the bible; the concept says the colours come from the band's material;
  `placeCollected` (uploads keep `assignMedia`) puts the cover in the opening (duotone) and the
  bridge / breakdown (halftone), a key visual / MV still in a quiet verse (grain-film), a logo at the
  end — at most three sections, only where nothing is placed; the offline composer takes the lead
  image's temperature. Directions: the same palette reading and the block (no media rule).
- **UI** (`src/components/process/CollectedVisuals.tsx`): 「研究找到的素材」 on the design overview (after
  the key visual) and, compact, in the console's 研究 tab: per item the picture, kind, name, why,
  measured colours, a source link (who found it, host), 「可以上台／只當參考」 and 移除 (an Alert says
  both uses go and a refresh will not bring it back). The authorization strip: 「還沒確認樂團授權：素材先
  只當設計參考，不會上台。」 + 「確認樂團授權…」 (an Alert with the note; choosing 可以上台 before it asks
  for it too), afterwards 「樂團已授權使用自己的素材（date 確認）」. Phone: one row per item.
- **Tests**: `research/visuals.test.ts` (IPv4 / IPv6 ranges, mapped / NAT64 / 6to4, URL rules, pinned
  addresses, a name answering public + private, redirects to the metadata service and to an internal
  name, ≤ 3 redirects, content types, declared and streamed size caps, timeouts; magic bytes and sizes;
  the palette of the fixture cover from JPEG and PNG; the archive listing, YouTube ids, og:image, job
  planning; the collection with a fake network: provenance, measured stats, the hqdefault fallback, an
  SVG served as PNG refused, duplicates, the skip list, room, the switches; merge / coercion),
  `designer/collected.test.ts` (the list split and the stream filter, `researchSong` with a mocked
  transport: candidates, web fetch offered; the vision blocks and prompt; reference-only items never as
  media; the scene prompt's palette; the offline designer's cover palette and 1–3 cover sections),
  `collected-storage.test.ts` (local round trip, refresh dedupe, toggles clearing sections, removal and
  its dismissal, the band's authorization, the routes, cloud Blob writes / deletes). E2E: section 2b of
  `scripts/e2e-free-research.cjs` (a Cover Art Archive stub and `fixtures/visuals/cover.jpg`).
- **Known limits.** Only the cover works without a Claude key (MV stills, key visuals, logos and live
  photos come from Claude's list, which needs the API research; the claude.ai round trip does not
  collect). Claude's image URLs can be stale or hotlink-protected (then only the og:image path or
  nothing); YouTube stills are the video's thumbnail, not a chosen frame. WebP colours need the
  browser once. Items are per song (a band-level library of collected material is future work); the
  acknowledgement is recorded, not verified.

### Band media and the output canvas (phase 1a)

- `Project.assets: Asset[]` (image / video / logo; size and video length measured in the browser by
  `src/lib/media-probe.ts`, validated in `src/lib/assets.ts`, sniffed in `src/lib/server/asset-files.ts`).
  `Project.output: { width, height, preset, lyricSafe }` (`src/lib/output.ts`: presets, `normalizeOutput`,
  `patchOutput`, `fitCanvas` letterbox, `safeRectPercent`, `renderSize`). Old project files load with
  `assets: []`, a 1920 × 1080 canvas with 5 % lyric margins, and `media: null` on every section.
- `SectionDesign.media: { assetId, treatment, fit, opacity, blend } | null` (required + nullable; a missing
  key preprocesses to null). Treatments: full, duotone, grain-film, blur-glow, halftone, mask-lyrics,
  slow-drift, beat-cut. `normalizePlan` drops media whose asset is not in `DesignerInput.assets`.
- Stage: `src/lib/stage/media/model.ts` (pure: beat grid, framing / Ken Burns / beat-cut crops, video
  position, cross-fade by song time) + `src/components/stage/MediaSources.ts` (image / muted video
  elements, seek when drift > 80 ms) + `src/lib/stage/scenes/media.ts` (GLSL compositor between the scene
  and the DOM lyrics). The media layer is a function of (project, song time, beat grid); cross-fades run
  only during continuous playback. mask-lyrics dims the measured lyric text area.
- The StageView keeps `output.width / output.height` as its aspect; the projection window letterboxes it
  (pixel exact when the window is the canvas size) and renders at most the canvas size; the console
  preview uses the same aspect. Lyric boxes are mapped into `lyricSafe`, and `adaptMetrics` re-fits the
  style metrics outside 1.5 to 2.05:1 (strips: longer rows, size capped by the box height; portrait:
  shorter rows, up to 4).

### Pre-rendered video export (phase 1b)

- Offline, deterministic rendering: `src/components/stage/export/OfflineStage.ts` renders song time t into
  `output.width × output.height` canvases without rAF or the wall clock. Scene: the live `StageRenderer`
  (`preserveDrawingBuffer`, `ensureReady()` compiles the plan's shaders first) fed by
  `src/lib/stage/offline.ts` (`trackStateAt`, `buildSceneClock`: the director's speed × smoothed-energy
  integral precomputed on a 20 Hz grid so frame t is the same from any range start; `offlineSceneFrame`:
  section transitions by song time, handed to the type layer too so the words that enter with a
  section take its transition in the video; beat index from the analysis grid). Audio uniforms: the live
  `AudioFeatureMixer` over the analysis envelopes, stepped at the export frame rate. Media: the shared
  `src/lib/stage/media/draw.ts` (also used by StageEngine) with `ExactMedia` (images decoded up front, videos
  seeked to the exact frame and used after `seeked`). Lyrics: the live `LyricLayer` in a hidden host at the
  export size, stepped with now = song time, painted into a canvas by `LyricPainter` (layout boxes, computed
  transforms, opacity, blur, colours, text shadows, karaoke insets, caret; vertical-rl placement as Blink;
  `matte` = white text at its alpha, no scrim or shadows). Pure helpers: `src/lib/stage/lyrics/paint-math.ts`.
  A jump (first frame, preview, going back) replays the preceding 3 s at the frame rate first.
- Encoding: `src/lib/export/encode.ts` (WebCodecs checks, H.264 level from frame size and macroblock rate, then
  higher levels, Main, VP9 fallback; AAC else Opus; one mediabunny `Output` per clip, `StreamTarget` into a
  folder from `showDirectoryPicker`, else `BufferTarget` downloads). `src/lib/export/{frames,settings,cuesheet}.ts`
  are pure: exact rational frame rates (29.97 = 30000/1001, drop-frame timecode), bitrate presets, ranges,
  file names, the cue sheet CSV and the README. `src/components/export/ExportClient.tsx` + `runExport.ts` run it:
  every frame is rendered once and composed into each variant (完整, 背景, 歌詞層 as luma matte or VP9 alpha).
- Entry points: console top bar 「匯出」 and 控制 › 輸出畫面 open the page in a new tab at the playhead; the
  design overview header has 「匯出影片」. Dev builds expose `window.__livelyricsExport` (`debugStage`,
  `exportToOpfs`) for the render checks.

### Round 13: 設定, estimated lyric timing, honest copy

- **API key settings** (`src/lib/server/api-key.ts`, route `/api/settings/api-key`). Local mode only (not on
  Vercel / cloud: the sheet explains the project's Environment Variables in two sentences instead). The key
  pasted into the home page's 「設定」 sheet is validated (`KEY_PATTERN`), written atomically to
  `<data dir>/settings/anthropic-key.json` with mode 0600 (no route serves that folder) and cached in memory.
  `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN` in the environment always win (`storedApiKey()` is then null and
  the SDK reads the environment). `isClaudeConfigured()` = `hasApiKey()`; the designer's SDK client passes the
  stored key as `apiKey` and is rebuilt when it changes (`defaultTransport`). No route returns the key: the
  settings route a masked form (`sk-ant-…` + last 4), `/api/status` only `claude` / `keySource`; nothing logs it;
  writes need the page's own origin. Only `api-key.ts` and `designer/index.ts` read it (tested). The header
  badge is 「基本模式」 (tooltip: what it does and what a key adds); 「免費研究」 stays the research engine label.
- **Estimated lyric timing** (`Lyrics.timing?: "estimated"`; per line since round 14, see below). `distributeLines`
  (untimed lyrics pasted at upload, an LRCLIB plain result, the editor's 自動分配) sets it; `normalizeLyrics`
  reports `synced: false` while it is set (`allLinesTimed`, `timingEstimated` in `lrc.ts`); the PATCH validator
  accepts it. The pipeline's lyric step treats an estimated song like a timed one (no LRCLIB search over the user's
  lyrics). The console starts such a song in 手動切換, the top bar subtitle links 「歌詞時間是估的・去對拍」 and
  the 歌詞 pane shows the banner 「歌詞時間是估的，先到歌詞編輯器對拍」. The lyric editor carries the flag in its
  undoable state, its drafts and its dirty key; a 對拍 mark clears it, so the save is synced. (Round 14 made the
  flag per line: a tap makes only that line real.)
- **Console preview diagnostics**: the resolution, renderer / fps readout and the 歌詞安全區 guides show only
  with 測試圖 on (a lost / fallback renderer and the window-mismatch warning always show); the badges share one
  bottom row with LED 模擬 so nothing clips on a phone.
- **Projection waiting pill** (`src/lib/stage/waiting-hint.ts`): 「等待控制台連線…」 is on the wall for at most
  `WAITING_HINT_MS` (5 s) after the window opens and never comes back (the console says 投影未連線 itself).
- **Export**: the 單格預覽 cannot leave the main thread (the OfflineStage needs the page's DOM lyric layer,
  next/font faces and media), so it runs through `PreviewRunner` (one at a time, cancellable: the pre-roll
  yields between frames and checks the signal), with 「正在算這一格…」 and 取消 over the frame; an export
  estimated above 2 GB (`exportNeedsSizeConfirm`) asks first; the hints are plain language (MP4 / WebM,
  黑底白字 for the VJ) with the technical term once in parentheses.
- **Honesty on the process page**: `Research.truncated` (Claude's brief cut by max_tokens / pause_turn) shows
  「Claude 的研究簡報沒有寫完」; a clip under 20 s shows 「音檔太短，分析不可靠」; the 專屬畫面 panel names who
  wrote the program (`Claude（model）` or 離線作曲器); the home library backfills missing key-still thumbnails
  (`thumb-backfill.ts`, a few per visit), lists the songs before the bands, and an empty 樂團 is one quiet row.
- **Chorus floor in the luminance probe** (`probe.ts`): every state is also measured with the words on screen
  (the type box over its zone) around the words (`ProbeSample.around`); a chorus below `PROBE_CHORUS_FLOOR`
  (0.08) or darker than the song's brightest verse fails. The composer's orbits (ring halos, a wider core),
  threads (brighter rain, light from the floor), brush and ribbons open up in the chorus to pass on every
  audit song (`chorus-floor.test.ts`). The demo chorus was in fact hidden by the type engine: the knockout
  treatment's automatic window filled the frame (`windowFill` 0.52–0.84) over the program; under a 專屬畫面 zone
  (`LineContext.zone`) the automatic knockout no longer opens the display word (an explicit 鏤空 still does).

### Round 14: lyrics that land on the singing

The ideas come from two MIT-licensed lyric-video tools (read, not copied): **tuidra-musicvideo-maker**
(`lyrics_matcher.py` fixes the high-confidence matches of the user's lines to recognised speech first, keeps
their order, and interpolates the lines in between) and **chrimage/ai-lyric-video-generator** (instrumental
intros, breaks and outros are their own segments; prompts turn sensitive lyrics into symbolic imagery). We ship
no speech recogniser: a 人聲 curve says where the voice is, an order-preserving aligner lays the lines over it,
and the operator's taps are the high-confidence anchors.

- **人聲 curve** (`AudioAnalysis.vocal?: number[]`, 0..1 per envelope frame, rounded like the other
  envelopes; `src/lib/audio/vocal.ts`). `analyzeFile` passes the analysis worker the side signal
  (L − R) / 2 of a stereo file as well as the mono mix (`sideOf`; decimated to 11 025 Hz, `VOCAL_RATE`; none
  past 20 minutes, `MAX_SIDE_SECONDS`, so memory stays bounded). Per STFT frame (512 / hop 256 at 11 025 Hz)
  of mid M and side S: the vocal band's (200–4000 Hz) centre excess Σ max(0, |M|² − |S|²), its share of the
  mid, the spectral flatness of the centre spectrum (tonality) and twelve log-spaced sub-band levels; at the
  envelope rate these are taken against the song's own level (90th percentile), a ±3 s sliding median (a loud
  chorus does not read as "all vocals") and ±0.5 / ±1.5 s averages, plus the syllabic modulation (std of the
  centre level over ±0.3 s) and the analysis's loudness, onset, brightness and bass. A logistic model whose
  weights were fitted on the dev half of the evaluation set (below) turns them into a probability. A
  **centre-share gate** then cuts what cannot be a lead voice: uncorrelated (wide) material has a centre
  share of about 0.5, so the share — median-filtered over ±0.15 s (a centred drum hit is not a voice), with
  dips shorter than 1.2 s filled (a voice does not leave the centre for a breath) — maps 0.5 → 0 and 0.7 → 1;
  a mix whose share never reaches 0.7 (95th percentile) has nothing centred and reads as no voice at all. A
  mono or dual-mono file uses a mono model (no centre features). `analyzeSamples(mono, rate)` without a side
  channel keeps working (tests, old callers). `validate.ts` keeps the optional array (`sanitizeAnalysis`);
  analyses from before round 14 stay valid without it.
- **Phrase-aligned estimation** (`src/lib/lyrics/align.ts`, pure). `detectPhrases`: hysteresis 0.5 / 0.32,
  phrases under 0.3 s dropped, gaps under 0.25 s merged. `alignRun` lays one untimed run over the phrases
  between its timed neighbours, in order, by dynamic programming: a line starts at a phrase onset (free), at a
  clear dip inside a long phrase or on a 0.5 s grid inside it (both cost); its sung time follows `lineWeight`
  at the song's sung rate (`sungSeconds` / all line weights), σ = 0.6 + 0.35 × expected; a vocal gap of more
  than 1.2 s inside a line costs; a line may stop at a phrase end and leave a solo / ad-libs unassigned (cheap
  for 8 sung seconds, steep beyond, never 25 between two lines); an open run (no timed line on one side) stays
  near today's proportional spread (beyond 10 s). A line ends with its sung part (+ 0.4 s) when a real gap of
  2 s or more follows, so the stage clears the words over an interlude. Bounded: a 60-line song aligns in about
  0.1 s. `distributeLines` (`lrc.ts`) uses it when the analysis has a curve and falls back, per run, to the old
  loudness spread (`vocalRegions` + `placeRun`) when the curve has no phrase there or too few starts.
- **Per-line provenance** (`LyricLine.estimated?: true`; `Lyrics.timing: "estimated"` = at least one line is
  estimated, cleared only when none is). `distributeLines` flags only the lines it places; `normalizeLyrics`
  keeps the flags on timed lines and derives `timing` and `synced` from them; the PATCH validator accepts
  `estimated` per line. Round-13 data (the song flag without line flags) counts every timed line as estimated
  (`estimatedFlags`, `estimatedCount`, `timingEstimated`). `placeUntimed` is the placement without
  normalizing (the editor lays its rows out in place); `reestimateLines` re-lays the estimated lines between
  the real ones.
- **Lyric editor**: the flags live on the rows (`EditorLine.estimated`), so undo / redo, drafts (round-13
  drafts read as before) and the dirty key carry them. Tapping, dragging, nudging or typing a start makes that
  line real (`retimeLine`; Enter on an unchanged estimated time confirms it; focus + blur changes nothing);
  inserting a line between two timed ones or a proportional split gives an estimated start. When a tap
  session ends (Esc / 結束 / 完成) the still-estimated lines are re-estimated between the taps in the same undo
  step, with the toast 「已標記 2 句；其餘 4 句依人聲重新估算（仍是估的）」; a typed, dragged or nudged time
  does the same (toast 「其餘 N 句依人聲重新估算（仍是估的）」). Estimated rows carry a subtle 「估」 tag, the
  header says 「還有 N 句時間是估的」, estimated markers on the timelines are fainter. 自動分配 offers
  分配 N 行未定時的 / 重新估算『估的』行（保留已對好的） / 全部重新分配 (`reestimate` modes). For a song
  analysed before round 14 it first computes the 人聲 curve from the project's audio in the browser (the same
  `analyzeFile`, in its worker) and saves it with PATCH `vocal` (`parseVocalPatch`: a number array on the
  stored analysis's envelope grid, ± 2 frames; nothing else in the analysis changes); a curve off the grid, or
  a song without an analysis, uses it for the session only.
- **人聲 lane** (`Timeline` `vocal` / `vocalRate`): a faint band under the waveform of both editor timelines —
  the curve as an area, the detected phrases as a line — so the operator sees where singing is while dragging.
- **Console and process copy** count: 「還有 N 句時間是估的，先到歌詞編輯器對拍」 (歌詞 pane banner, top bar link
  「N 句時間是估的・去對拍」, process page banner and lyric step message). The console still starts a song in
  手動切換 while any line is estimated (`timingEstimated` in the controller).
- **Sensitive lyrics → symbolic visuals** (`SENSITIVE_LYRICS_RULE` in `designer/prompts.ts`, in the design,
  directions and scene-program system prompts and, with a self-check line, the claude.ai manual prompt):
  violence, self-harm, drugs or sex are shown through metaphor, colour, light and symbolic objects, never gore,
  blood, wounds, corpses, skulls, weapons aimed at the audience or depicted self-harm (the wall is seen by
  everyone in the room, minors included). The offline designer's lexicon maps such words to symbolic families
  (凋零 withered petals, 斷裂的鎖鏈, 燭光, storm, broken glass, smoke); they are never emphasis words and get no
  motion (`sensitiveWords`, `sensitive.test.ts`).

#### Lyric timing evaluation (local only)

How the curve and the aligner were chosen, and how to check a change. The data is JamendoLyrics MultiLang
(79 CC-licensed songs in English, French, German and Spanish with human line annotations; download it
yourself — its audio is CC BY-ND / BY-NC-ND, so **nothing of it goes into the repo or test fixtures**; unit
tests use synthetic signals).

1. `node scripts/timing-eval/decode.cjs <dataset dir> <cache dir>` decodes every mp3 with WebAudio in headless
   Chromium (Playwright) into a 16-bit stereo 22 050 Hz WAV in the cache (skips cached files).
2. `LIVELYRICS_TIMING_EVAL_DIR=<dataset dir> LIVELYRICS_TIMING_EVAL_CACHE=<cache dir> npx vitest run
   src/lib/lyrics/timing-eval.test.ts` (skipped without the variable) runs the real `analyzeSamples` + vocal
   pass on each song (analyses are cached per hash of `src/lib/audio/*.ts`) and the estimators: uniform (no
   audio), the old loudness `distributeLines`, the new one, the new one with the mono model, and an oracle that
   feeds the annotated sung spans as the curve (the upper bound of the approach: what a speech recogniser could
   add). Metrics per song and pooled: median / mean |Δstart|, lines within 0.5 / 1 / 2 s, and "right line on
   screen" (share of annotated sung time the stage's `lineIndexAt` shows the annotated line), by language and
   Polyphonic; the partial-對拍 simulation anchors the first line of every paragraph and scores the others.
   Songs are split into a dev half (tuning) and a held-out half by an FNV-1a hash of the file name. The report
   goes to `scratch/round14/timing-eval.md` (`LIVELYRICS_TIMING_EVAL_OUT`), with the songs catastrophically
   worse than the old method (median grown by more than max(5 s, old) untimed, max(1 s, old) with anchors).
3. Round 14's numbers on the held-out half (44 songs): untimed median |Δstart| 6.99 s → 5.05 s, within 1 s
   10.0 % → 17.4 %, right line on screen 25.2 % → 30.1 %; with paragraph anchors 0.86 s → 0.56 s,
   55.0 % → 64.6 %, 61.0 % → 71.0 %; no song catastrophically worse. The oracle reaches 2.31 s / 44.1 %
   untimed and 0.05 s / 93.5 % anchored: a better voice detector (or a recogniser) is where the rest is.

### Round 15: 「AI 自動對時」 (speech recognition in the browser)

Round 14 laid untimed lyrics over the 人聲 curve; without taps that stays weak (held-out: 18 % of lines within 1 s).
The lyric editor's **「AI 自動對時」** runs OpenAI's Whisper (MIT) in the browser with transformers.js (Apache-2.0)
and ONNX Runtime Web (MIT), aligns what it heard to the user's lyric words in order, keeps the confident lines as
anchors and lets round 14's aligner fill the rest. Everything happens on the operator's computer: **the song is
never uploaded** (the only network traffic is the one-time model download).

- **Models** (`src/lib/asr/models.json`, read by the worker and by the evaluation, so both run the same files):

  | choice | model (revision) | WebAssembly (default) | WebGPU (an adapter with `shader-f16`) |
  |---|---|---|---|
  | 準確 (default) | `onnx-community/whisper-small_timestamped` @ `65caa70f294b46e1c33ff820aae6b16d048ab818` | encoder + merged decoder q8: 251.8 MB | encoder fp16 on WebGPU, decoder q8 on WASM: 336.0 MB |
  | 快速 | `onnx-community/whisper-base_timestamped` @ `608c49e61301901684bc36cac8f74b95ff6b5a8e` | q8 + q8: 79.6 MB | fp16 + q8: 97.8 MB |

  The sizes count every file the pipeline fetches (the ONNX files, `tokenizer.json`, `tokenizer_config.json`,
  `config.json`, `generation_config.json`, `preprocessor_config.json`); the sheet rounds them (約 250 / 80 MB, or
  約 340 / 100 MB where WebGPU runs). The `_timestamped` exports carry the cross-attentions that word timestamps
  need. Pipeline options: `return_timestamps: "word"`, `chunk_length_s: 30`, `stride_length_s: 5`,
  `task: "transcribe"`, `language` from `asrLanguage(lyrics)` (below). The repos hold no `encoder_model_q4f16`,
  and transformers.js' own WebGPU Whisper examples avoid the fp16 decoder, so WebGPU runs only the encoder (fp16,
  float32 in and out — checked) and the measured q8 decoder stays on WASM; without `shader-f16` everything runs
  on WASM.
- **Engine** (`src/lib/asr/engine.ts`, main thread): `transcribeSong` fetches the project's audio
  (`api.audioUrl`, the same file the editor plays), `decodeForAsr` decodes it at 16 kHz (`OfflineAudioContext`,
  the browser's resampler) and averages the channels, and transfers the samples to the worker. One run at a time
  (`asrBusy`); cancel terminates the worker (the next run starts a new one; the model files stay in the browser's
  cache). `detectAsrDevice` picks WebGPU for an adapter with `shader-f16` (asked only when the sheet opens or a run
  starts, never when the editor loads); a WebGPU failure starts the run again
  on WASM and is remembered (`livelyrics:asr:webgpu-failed`). Errors carry a code the UI turns into plain Chinese:
  `download` (重試), `offline` (first use needs the network), `memory` (改用快速), `decode`, `unknown`.
- **Worker** (`src/lib/asr/asr.worker.ts`, `new Worker(new URL("./asr.worker.ts", import.meta.url))`): imports
  `@huggingface/transformers` lazily, so transformers.js and ONNX Runtime live only in the worker's chunks
  (never in the server bundle, never on another page). `env.allowLocalModels = false`, browser cache on. Progress:
  the download (`progress_total` bytes over the known total), the model load, and the listening position — the
  pipeline calls `model.generate` once per 30 s window (wrapped to count the windows) and Whisper's timestamp
  tokens (a duck-typed `streamer`) move the position inside a window. The e2e hook `window.__livelyricsFakeAsr`
  (`FakeAsr`: a canned transcript, simulated progress, an optional failure) swaps the transcriber, so
  `scripts/e2e-asr.cjs` never downloads a model.
- **Hosting** (`next.config.ts`): ONNX Runtime's WebAssembly (`ort-wasm-simd-threaded.asyncify.{mjs,wasm}`,
  27 MB) is self-hosted, not fetched from a CDN: copied from `node_modules/onnxruntime-web/dist` into the
  git-ignored `public/ort/<version>/` whenever Next loads the config (dev, `next build` — Vercel's too — and
  `next start`), served `Cache-Control: immutable`; the build passes its path to the worker
  (`LIVELYRICS_ORT_WASM_BASE`), which sets `env.backends.onnx.wasm.wasmPaths`. Webpack aliases
  `onnxruntime-web/webgpu` to `dist/ort.webgpu.min.mjs` (the build without the bundled wasm, so webpack emits no
  second copy) and `onnxruntime-node` / `sharp` to nothing in client chunks; the server compilation swaps the
  worker for `asr.worker.server.ts` (`NormalModuleReplacementPlugin`: the lyric page's SSR pass would otherwise
  compile the worker and reference transformers.js), and `outputFileTracingExcludes` keeps `@huggingface/*`,
  `onnxruntime-*` and `public/ort` out of the functions. `.npmrc` sets `onnxruntime-node-install=skip`
  (`onnxruntime-node`, a dependency of transformers.js used only by the local evaluation, would otherwise try to
  download CUDA binaries on every install). No COOP / COEP headers: the page is not cross-origin isolated, so the
  WASM path runs single-threaded (a possible speed-up later, if the other pages' cross-origin loads allow it).
- **Hosts the browser contacts**: `huggingface.co` (the pinned `resolve/<revision>/…` files, its
  `api/resolve-cache/…` redirects for the small JSON files, and one-byte Range probes for sizes) and its file CDN
  (`*.hf.co`, e.g. `us.aws.cdn.hf.co`), only until the model is cached; everything else is the app's own origin.
  transformers.js 4.3.1 sends a few helper requests (the pipeline's file list and progress totals, the
  tokenizer's `tokenizer_config.json` probe) to `resolve/main/…` whatever revision it is given, and never caches
  them, so the worker sets `env.fetch` to `pinnedFetch` (`src/lib/asr/hub-fetch.ts`): our models' requests are
  pinned to their revision and a file already in transformers.js' browser cache (`transformers-cache`, keyed by
  the pinned URL) is answered from it. Measured in headless Chromium: the first run fetches only pinned URLs;
  with the model cached a run makes no request off the app's origin and completes with https routed to a dead
  proxy (offline at the venue works once the model has been downloaded). With the password gate on, the
  worker's requests for `/ort/…` carry the session cookie (same origin). The Node evaluation does not use the
  wrapper (its helper probes ask `main` for the file list; the files it loads are pinned).
- **Alignment** (`src/lib/lyrics/asr-align.ts`, pure, unit-tested in `asr-align.test.ts`):
  - tokens: Latin-like scripts → words (NFKC, then NFKD with the marks stripped, lowercase, punctuation and
    apostrophes dropped, ß → ss …); Han, kana (katakana folded to hiragana) and hangul → one token per character;
    a recognised word's characters share its time span.
  - Chinese: both sides go through the Traditional → Simplified table, and a different character with the same
    toneless pinyin scores 0.7 (a homophone), a near reading (zh~z, ch~c, sh~s, n~l, -ng~-n) 0.5; Latin words by
    edit distance; hangul with the same initial and vowel 0.6.
  - the recognised text is cleaned first: a token repeated more than 4 times in a row, or a 2–8-token phrase more
    than 3 times, keeps only its first repeats (Whisper's "oh, oh, oh…" / "de la ville de la ville…" loops); with
    an informative 人聲 curve, words where the curve stays under 0.05 within ±1.5 s are dropped (text in an
    instrumental stretch).
  - a semi-global, order-preserving alignment (free leading / trailing recogniser tokens; a match scores 2 × s at
    s ≥ 0.8, s at s ≥ 0.5, else −1; gaps −0.6 / −0.4; one byte per cell, at most 24 M cells).
  - a line is anchored at its first matched token among its first one to three (minus 0.06 s × (length + 1) per
    skipped word or 0.25 s per skipped character) when at least half of its tokens matched; with `ends` its end is
    the last matched token's end + 0.3 s. Anchors that contradict a real (tapped, typed, LRC) line by less than
    0.3 s are dropped, then the longest increasing subsequence keeps them in order and ≥ 0.3 s apart.
  - `applyAnchors`: real lines never move; anchored lines take the AI's start (and end, kept only before a real
    gap of 2 s or more, so the stage never flickers), stay `estimated` and are flagged `aligned`; every other line
    is laid out by `placeUntimed` (round 14's 人聲 aligner) between them.
  - `asrLanguage(lyrics)` tells Whisper the language: zh / ja / ko by script, a Latin-script language by its most
    common function words (en, es, fr, de, it, pt, nl), ru / th by script, else null (Whisper detects). It agrees
    with JamendoLyrics' language on all 79 songs. `detectLanguage` (the lyrics' own label) is unchanged.
- **Han data** (`src/lib/lyrics/han-data.json`, 55 KB, a lazy chunk loaded only for lyrics with Han
  characters): 2 861 Traditional → Simplified pairs and 407 toneless syllables over 11 221 characters — the
  8 105 of the 通用规范汉字表 (`kTGH`), Big5 level 1 (`kBigFive` A440–C67E) and their variants — generated by
  `scripts/build-han-data.mjs` from Unicode's Unihan database 18.0.0 (`Unihan_Variants.txt`
  kSimplifiedVariant / kTraditionalVariant; `Unihan_Readings.txt` kMandarin and the kHanyuPinlu readings with at
  least 5 % of the character's most frequent one). Unihan data © Unicode, Inc., Unicode License v3
  (<https://www.unicode.org/license.txt>); the file says so. Regenerate: download
  `https://www.unicode.org/Public/UCD/latest/ucd/Unihan.zip` (`NODE_USE_ENV_PROXY=1` behind the proxy), unzip it,
  `node scripts/build-han-data.mjs <dir>`.
- **Lyric editor** (`src/components/lyrics-editor/AsrTiming.tsx`): the toolbar button 「AI 自動對時」 (disabled
  when every line is already real) and an entry in the 自動分配 dialog. The first use opens a sheet: what it does,
  that it runs on this computer and the song is not uploaded, the one-time download per choice
  (「準確（約 250 MB，建議）」 / 「快速（約 80 MB）」, the WebGPU sizes where WebGPU runs), that the results are
  suggestions to check, the credits. The choice is remembered (`livelyrics:asr:choice`, `livelyrics:asr:intro-done`;
  later clicks start straight away, the 自動分配 entry reopens the choice); `navigator.deviceMemory` < 4 GB
  preselects 快速 and says why. A progress card (讀取音檔 → 下載模型 nn %（loaded / total MB） → 載入模型 →
  聽歌中 m:ss / m:ss → 對齊歌詞, 取消) sits above the table; the editor stays usable and the words are aligned to
  the rows as they are when the run ends (taps made meanwhile count as real). The result is one undo step and a
  toast: 「AI 對上 52 句（共 60 句），其餘 8 句依人聲估算；已對好的 N 句沒動；都還是『估』，播放檢查後可按
  『確認全部時間』」 (no match: nothing changes and a warning says why). Every placed line stays 「估」; the AI's
  lines carry a fainter one. **確認全部時間** (in the header, a confirm dialog) turns every estimated line real
  (undoable), so a reviewed song runs in 跟音檔 and the console stops warning. For a song analysed before round 14
  the 人聲 curve is computed first, as for 自動分配.
- **Provenance** (`LyricLine.aligned?: true`, only with `estimated`): saved, validated (`parseLyricsPatch`),
  drafted, part of the dirty key, kept by `normalizeLyrics`; `distributeLines` / `reestimateLines` never set it.
  When the editor re-estimates around a tap, a drag or a typed time (`reestimate(…, "estimated")`), the aligned
  lines stay where the AI put them unless they now contradict a real line by less than 0.3 s (those are re-laid
  with the others); 重新估算『估的』行 / 全部重新分配 re-lay them too. Merging and splitting keep the flag of the
  start they keep.
- **Copy**: the console badge 「N 句時間是估的・去對時」, the 歌詞 pane, the process page and the lyric step point
  at 「到歌詞編輯器用「AI 自動對時」或對拍」; the editor header says 「時間都是估的」 / 「都有時間；其中 N 句是估的」.

#### 「AI 自動對時」 evaluation (local only)

Same data and rules as round 14's harness (JamendoLyrics MultiLang, CC BY-ND / BY-NC-ND: **no audio, lyrics,
annotations or transcripts in the repo**; dev / held-out split by file-name hash; parameters tuned on dev only).

1. `node scripts/timing-eval/decode.cjs <dataset> <wav16k dir> --asr` decodes every mp3 the way the editor does
   (16 kHz, channels averaged, 32-bit float WAV).
2. `node scripts/timing-eval/transcribe.mjs <wav16k dir> <dataset> <out dir> --model=accurate|fast
   [--variant=wasm|webgpu] [--split=…] [--cache=<model dir>]` runs the pinned model and options of `models.json` in
   Node (onnxruntime-node, CPU, 4 cores) and caches the words per song (median 0.56 s per second of audio for
   small, 0.27 s for base; measured while other work shared the machine).
3. `LIVELYRICS_TIMING_EVAL_ASR="small=<dir>,base=<dir>"` (plus the round-14 variables) adds the `whisper`
   estimators to `src/lib/lyrics/timing-eval.test.ts`: `alignTranscript` + `applyAnchors` untimed and with one tap
   per paragraph, scored next to round 14 on the same songs; `LIVELYRICS_TIMING_EVAL_ASR_VARIANTS` scores parameter
   variants on the dev half, `LIVELYRICS_TIMING_EVAL_SUBSET` a named subset.

Held-out half (44 songs, 1 738 lines, never used for tuning; Node transcripts of the WASM dtypes):

| held-out, 44 songs | lines | median \|Δstart\| | mean | ≤ 0.5 s | ≤ 1 s | ≤ 2 s | right line on screen |
|---|---:|---:|---:|---:|---:|---:|---:|
| round 14 (人聲 + alignment), untimed | 1 738 | 5.05 s | 7.36 s | 11.0 % | 17.4 % | 26.2 % | 30.1 % |
| round 14 + one tap per paragraph (taps not scored) | 1 377 | 0.56 s | 1.78 s | 46.6 % | 64.6 % | 78.9 % | 71.0 % |
| whisper-base (快速) anchors + aligner, no taps | 1 738 | 0.11 s | 1.88 s | 74.1 % | 78.9 % | 83.0 % | 80.3 % |
| whisper-base + one tap per paragraph | 1 377 | 0.10 s | 0.63 s | 80.6 % | 87.4 % | 92.4 % | 86.1 % |
| **whisper-small (準確) anchors + aligner, no taps** | 1 738 | **0.08 s** | 0.81 s | 87.1 % | **90.0 %** | 92.8 % | **88.1 %** |
| whisper-small + one tap per paragraph | 1 377 | 0.08 s | 0.43 s | 88.8 % | 92.1 % | 94.6 % | 89.6 % |

On the experiment's 8 held-out songs (median / ≤ 1 s / right line, no taps): small 0.08 s / 91.3 % / 88.5 %
(experiment 0.20 s / 88.2 % / 82.8 %), base 0.12 s / 79.8 % / 81.2 % (experiment 0.26 s / 70.8 % / 73.0 %).
Small anchors 86.6 % of all 3 383 lines (79 songs), base 74.2 % of the held-out lines. Tuning (dev half only,
35 songs, small): line ends from the last matched word (+ 0.3 s) and starts 0.15 s before Whisper's word (its
word starts run late on singing) moved dev from 0.17 s / 87.0 % / 83.0 % to 0.07 s / 87.9 % / 86.4 %; the
silence guard, the confidence threshold (0.4–0.6), the loop limit and the end pad were within noise and kept.
Weak spots: mumbled or heavily produced vocals (Avercage – Embers: 18 of 42 lines anchored), where the anchors
stay sparse and round 14 fills the gaps. `asrLanguage` agrees with the dataset on 79 / 79 songs. Chinese is not
measured (no annotated data); the unit tests cover Simplified-for-Traditional and homophones.

One real run in headless Chromium (production build, WASM, single-threaded — no cross-origin isolation —,
4-core container, no GPU) on Quentin Hannappe – Keep On (3:09, 27 lines), 準確 with an empty browser profile:
fetching and decoding the song, the 252 MB download and the model load took 12 s on this fast link, listening
262 s (≈ 1.4 × the song; Node with 4 threads takes 0.27 ×), 274 s wall in all; the renderer process peaked at
1.40 GB (VmHWM). The AI matched 24 of 27 lines; scored like the harness: median 0.06 s, 100 % within 1 s, 97.0 %
right line (round 14: 4.90 s / 14.8 % / 44.1 %), the same as the Node transcript of the song. Again with the model
cached and https routed to a dead proxy: 275 s, no request off the app's origin, the same result. Cross-origin
isolation (COOP / COEP) would let ONNX Runtime use threads: the obvious next speed-up.

### Round 17: nothing embarrassing on the wall

- **鏤空窗 never blacks out the stage.** The type pass (`stage/scenes/type.ts`) fills only a feathered plate
  around the window word (`uDisplayBox`, padded), in the composite and the export's lyric layer; the letters
  are windows onto the picture, lifted toward the full ink colour so they still meet the display target.
  `TypeLayer` scales the window fill by the words' visibility (a hidden line used to leave an invisible
  full-frame fill: the demo's chorus entry was near-black even with `lyrics=0`). Over a 專屬畫面 zone
  `compose.restrain` turns an automatic 鏤空窗 into 巨字＋小字 (an editor's recipe is kept), and the sequencer
  never picks it when `program` is set (the offline designer and the directions always make a program).
  `scripts/legibility.cjs` also grabs every line with `lyrics=0` and fails when the mean luma outside the
  type's box (`data-bounds` on the type layer's text element) falls below half of that frame's.
- **Dark lyrics are never emphasis** (`src/lib/type/sensitive.ts`: the shared word list and matcher,
  client-safe, everyday compounds such as 熱血 / 血拼 left alone; the lexicon re-exports the list). At render
  time (`resolve.ts`, any plan, old or Claude's): a line with a dark word takes a quiet recipe (whisper /
  title-card, unless the editor chose one), energy ≤ 0.4, no motion word, no emphasis touching a dark word,
  never a key line or escalated; `keySpan` never features a dark unit (`LineText.dark`); `Composition.dark`
  zeroes ink bleed and dry brush. The sequencer does the same up front. `singalongPhrases` drops phrases with
  a dark word (so the findings, the notes and the claude.ai prompt never call one the 大合唱重點); imagery
  words quoted to Claude skip dark ones (`quotableWords`); a dark chorus's cue never says 「帶全場一起喊」;
  `keyMomentOf(plan, duration, lines)` skips moments sung with a dark word (key still, library card).
  殺 / 刀 / 槍 / kill / knife / gun read as broken glass (`glass`), no longer the storm.
- **Breaks never split words.** `text.ts icuWords()` uses `Intl.Segmenter("zh-Hant", { granularity:
  "word" })` (built into Node and Chromium; a no-op without it) inside `splitsWord`, so rows, long-line cuts,
  scatter's split and the featured word respect 睡著了 / 其實 / 血滴 / 醒來 (ICU pairs ending on a leaning
  adverb — 我不｜想再 — are not trusted). An emphasis or motion word grows to the word it cuts into (醒 →
  醒來); a line repeating one phrase features it whole (我不要 我不要 → 我不要). Latin rows and phrases never
  end on a / an / the / and / or / of / to / it / in / on / at / for / with / my / your / our.
- **Chants are display type** (`key-lines.ts chantLineKeys`): a short hook sung ≥ 4 times (and lines that
  are mostly it), or a chant line in a shouting voice (glitch), is a key line outside the budget with
  `hint.chant`: never whispered, a Latin chant set whole as a poster, its largest glyph at least
  `CHANT_DISPLAY` (14 %) of the frame's short side every time it comes back.

### Round 18: motion and variety that look designed

- **One render for one program** (`gl/renderer.ts drawSceneLayer`, `program/runtime.ts blendProgramDraw`):
  a section transition between two states of the same 專屬畫面 (same code key) draws the program once, its
  zone, parameters, section energy, ink, palette and scene colours tweened (smoothstep) from the outgoing
  state to the incoming one; the mode tweens within 0–2 and otherwise switches at `MODE_CUT` (behind the
  flash's peak, else mid-sweep). The compositor still runs with both inputs bound to that one render, so the
  wipe's accent line and the bloom's breath stay. Different programs (or a built-in scene) still cross-fade.
  `program/transition.test.ts` renders the composer's disc and planet on the CPU: the old cross-fade shows
  two bright subjects, the merged render never more than its end states.
- **Library recency** (`designer/recent.ts`): every project summary carries `look` (`lookOfPlan`: form,
  texture, type voice, font pair, palette hue family of the primary, last-chorus scene;
  `SUMMARY_VERSION` 5); `listRecentLooks` → `DesignerInput.recentLooks`. Each choice the last
  `RECENT_WINDOW` (7) songs used weighs `RECENT_USE_FACTORS` [1, 0.45, 0.04] by its count — forms (the
  latest once more × 0.6), textures (`surfaceWeights`), the climax scene (`chooseClimax`), the voice
  (`chooseVoice`: the genre's voice scores 3, its `ALTERNATE_VOICE` grammars and the audio mood's voice
  less), the font pair (`freshFonts`: another pair the voice speaks once a pair was worn twice; the key
  visual's typography follows) and the hue (`freshHue`: a family worn twice moves to the nearest family
  worn fewer times).
- **Forms that fit the genre**: punk prints bars and a brush stroke, hardcore / screamo (`isShout`) adds
  `SHOUT_BRUSH` to the brush, a ballad (`isBallad`: 抒情 / ballad evidence) lays a horizon or strata; an
  image adds to a form scaled by `sqrt` of the genre's own weight for it (floored at 0.4), so a wall in a
  punk song is not a monument.
- **Choruses climb**: the built-in ladder never makes the smallest scene the climax of two choruses
  (unless the library already ended twice on every bigger one), keeps the climax for the last chorus and
  never repeats the previous chorus's scene; the composer's chorus states grow denser and livelier
  (`CHORUS_CLIMB`, uParams.y / .w) chorus to chorus.
- **Instrumentals use the whole frame** (`composer.ts INSTRUMENTAL_COMMON`): no text zone is avoided (the
  forms read `zc()` / `zn()`, a centred anchor and an off-frame zone), every section names the same caption
  band (`INSTRUMENTAL_ZONE`), and the focal form crosses the frame with `uSongProgress` (continuous, so a
  section change never jumps it).
- **The 主視覺符號 comes from the song** (`svg.ts EMBLEM_FOR_IMAGERY`, `offline.ts imageryEmblem`): the
  strongest image draws its own symbol (a crescent for the night, slanted rain, a cracked brick course, a
  road to the horizon, a meander, a lamp, a flame); `orbit` is one planet and one ring (no atom). The
  built-in 「主視覺符號」 scene is a candidate only when `symbolOnWall` (the bible's motifs, or an image
  sung ≥ 4 times) and never when the band has a logo asset.
- **Glitch type keeps the legibility guarantee** (`stage/scenes/type.ts`; variety now gives the glitch
  voice to songs that never wore it): `uEat` never eats the readable letters (only ornaments outside the
  readable area and the accent layers), glitch slices hold still in the readable area over a bright picture
  (a sliced band broke its neighbours' plate), and the contrast target rises by up to 35 % under an RGB
  split / glitch.

### Round 19: real songs, real structure

- **Section labels follow the singing** (`designer/structure.ts analyzeStructure`, which every designer path
  labels sections with): the audio spans are split where the lines switch between repeated and unique runs
  (`splitByRuns`, a one-line flip does not count), a sung span over `MAX_CHORUS_SECONDS` (45 s) is cut at a
  lyric boundary (`capLong`; a chorus still longer is relabelled verse), and the time before the first sung
  line (≥ 3 s, snapped to a beat) is its own intro (`splitIntro`) unless the 人聲 curve says the voice is
  already in (mean ≥ 0.4 and ≥ 0.8 × the 20 s after it). An intro needs no line and a low curve
  (`quietVoice`); the first section is never a chorus when its first line is only estimated (`openTimed`:
  a real or 「AI 自動對時」 start). **Absolute energy floor**: `SongStructure.flat` when the loudest section
  is less than `RISE_MIN` (0.12) above the median section or no section's waveform peaks (90th percentile)
  reach `LOUD_PEAK_FLOOR` (≈ −30 dBFS); then energy alone makes no chorus / solo, `audio-mood` reports no
  `peakAt` and no 爆發釋放, the concept has no two-peaks / slow-build skeleton and no 「最高點」.
- **Near silence** (`src/lib/silence.ts isNearlySilent`: ≥ 85 % of the analysis's absolute waveform peaks under
  0.004 ≈ RMS −60 dBFS; works on analyses from any round): `SongStructure.silent` — one quiet section with
  every line; `designSong` does not call Claude (offline, one picture); the concept, designer notes and the
  research briefs say 「這個音檔幾乎沒有聲音」; the process page shows the same banner as soon as the analysis says so.
- **M6 — timing moved since the design** (`src/lib/lyrics/timing-change.ts`, `Project.timingChange`): every
  lyrics PATCH on a project with a plan measures the line starts against the timing the plan was designed
  with (`baseline`; for a plan from before round 19 the lyrics before that save), matched by text in order,
  so inserted / removed lines are not moves. `lines` > 0 (a start moved by more than 2 s, or got its first
  time) makes the lyric editor and the console's 歌詞 pane show 「歌詞時間改了，建議重新設計段落與提示」 with
  重新設計 (editor: the process page's design run; console: `controller.redesign("")`). Any new plan (the
  design step, claude.ai import, 採用這個方向) clears it; `storage.ts` keeps it.
- **Evaluation** (local only, `designer/structure-eval.test.ts`, same data and env as the timing eval, plus
  `LIVELYRICS_STRUCTURE_EVAL_ASR=<whisper transcripts>`; report `scratch/round19/structure-eval.md`): the
  reference intro ends at the first sung line, paragraphs are the lyrics file's blank-line blocks, a chorus
  is a paragraph whose normalised text repeats (Dice ≥ 0.8). Held-out, timed lyrics: intro-end error
  5.0 → 0.3 s, chorus precision 63 → 73 %, recall 91 → 96 %, songs with a chorus over 45 s 55 → 0 %;
  「AI 自動對時」: 7.4 → 0.6 s, 65 → 76 %, 89 → 94 %; estimated (upload) lyrics: first section a wrong chorus
  20 → 0 %, precision 58 → 66 %. Eval I/O shared with the timing eval lives in `src/lib/lyrics/eval-io.ts`.

### Round 20: sound like a designer, feel like a product

- **Prose from the song** (offline designer): `offline.ts sectionRationale` writes each section's reason from
  what it does (its lines, the first one quoted — never a chant-only or dark line —, the energy move from the
  previous section, the phrase the crowd sings in it, whether a chorus repeats or climbs past the previous
  one, a last chorus that is really the top or sung softer, how the outro ends); `arcStory` writes the 敘事弧線
  from the plan (the chorus scenes and whether they really get brighter / faster, the true ending: the symbol,
  the opening scene, fading after the last line, or cut on a chorus). `findings.ts songMood` reconciles the
  lyric emotion with the audio mood (agreement → the words; disagreement → the audio: the energy decides);
  `Findings.mood` feeds `conceptKeywords` (the 「情緒」 row: the mood and the sound's mood words, never images
  or the genre), the concept's adjective, `chooseSkeleton` (a ballad on a loud track is a 抒情歌 whose chorus
  lifts, never 「一首安靜的歌」) and the findings notes (「情緒：爆發釋放（歌詞讀起來平靜內斂，但音訊爆發釋放，
  以能量為準）」). The palette sentence calls a background that is the primary's darkest shade 「近乎全黑的底」.
  The genre's live cue lands one bar before the first chorus (`「副歌一前：…的現場」`). `singalongPhrases` keeps
  only `substantialPhrase`s (≥ 3 CJK characters or ≥ 2 Latin words that are not filler, no chant, never cut on a
  count such as 「等一句」). `designer/prose.test.ts` fails on any sentence two of the audit songs share.
- **Paced offline renders** (M7): `OfflineStage.renderFrame(…, { signal })` (the 單格預覽, the key still, the
  style frames) runs under a `Pacer`: the signal is checked before every pre-roll frame, the limiter's grid
  comes back through the fenced PBO read and `StageRenderer.settle()` waits for the GPU off the main thread
  (a fence polled every 4 ms), the type layer is read after a fence (`renderTypeLayerAsync`) and converted in
  row bands, and the page gets the main thread back at least every `PACE_MS` (40 ms). `renderPreview` encodes
  its PNGs with `toBlob` (still data URLs: deterministic). `ensureReady` yields between programs. SwiftShader,
  1080p: long tasks 50 → 13, the longest 3.2 s → 0.4 s, blocked 73 s → 1.4 s, 「取消」 lands in 0.1 s (was 12.7 s).
- **Minors**: network failures in plain Chinese (`src/lib/server/net-error.ts`: research, safe fetch, LRCLIB,
  the process log); `LONG_LINE_LATIN` 56 (the mixed rule scales with it); the AI's estimate is its own
  「AI 估」 tag; `keyMomentOf` waits `KEY_SETTLE_SECONDS` (0.8 s) after a line starts; the projection window
  shows a quiet boot screen (`data-boot-screen`) while it has nothing to draw, within the waiting-hint
  window; `detectAsrDevice` asks for a WebGPU adapter once per page and never again once there was none.
- **Keep the world** (`designer/keep-world.ts`): 「重新研究並設計」 without an instruction (`DesignRequest.keepWorld`,
  set by the pipeline when the run re-researches a song that has a plan) keeps the key visual, the 字體語言 and
  the 專屬畫面 (the scene step skips a written program) and maps the fresh sections' colours onto the kept
  palette; 「換一個新方向」 (`asksNewDirection`) asks for a new world (offline: the current look counts as the
  library's latest twice, its title is taken; Claude: told not to reuse it). The 重新設計 box says so.
- **LRCLIB in tests**: `LIVELYRICS_LRCLIB_URL` (`lrclibBase()`, read per request) points the client at the e2e
  stub (`/lrclib/api/search` → `[]`, `/get` → 404; `scripts/lrclib-stub.cjs` standalone for every e2e script,
  the same paths in `e2e-free-research.cjs`'s stub), so the home page's automatic search never reaches the internet.

### Round 22: nothing amateur on the wall

- **No operator labels** (`type/compose.ts ornaments`): `number` is a graphic index — a row of short bars, the
  section's own lit in the accent, staggered like a list — on a section's first line only, never a numeral;
  `section` is an editor opt-in that prints the section's ordinal (「02」), never its name. Designed plans never
  carry it: `type/normalize.ts` drops it without `keepEdits`, `designer/normalize.ts` drops it from a design
  output (`fill`), the voices no longer list it, and `typeCatalogBlock` tells Claude it is not for live shows.
- **Ideation is dark** (`type/sensitive.ts IDEATION_PATTERNS`): phrases with no dark word that speak of ending
  one's life (不想再醒來, 不想活, 活不下去, 把藥…吞下去, want to die…) are dark ranges, so every round-17 rule
  applies (quiet recipe, no key still, no crowd phrase); 「不想醒來 這個夢太美」, 「吞下去的話」, 「要死不活」 are not.
  A dark line emphasises nothing (`resolve.ts`, `sequence.ts`, `lineEmphasis`) and carries no seal, title or
  「」 (`compose.ts`); a seal never stamps a dark character (`DARK_SEAL`). `singalongPhrases` and
  `sectionRationale` never quote a piece of a dark line (「染紅這面牆」); a dark chorus gets a quiet cue
  (「副歌一：安靜呈現」, no crowd invitation, no intensity push) and a calm rationale; `titleCandidates` only names
  images the song also sings in plain words (no 「把凋零留在碎片」).
- **Transitions from the song** (`DesignPlan.transitionCharacter`: swell / cut / scan / tide / sweep; offline and
  `fill` normalisation from `transitionCharacterOf(findings)` — a ballad swells, a shouted song cuts, else the
  genre's; older plans read it from the type system in `stage/transition-look.ts songCharacter`). The engines
  pass `transitionLook(plan, section, colorway)` with every transition; the compositor (`scenes/composite.ts
  character()`) draws it instead of the kind's legacy look: a falling change (≤ −0.12) always dissolves and
  dims, light is added only when the energy rises, the angle follows the primary's hue (mirrored section to
  section), the width the section density, the tint the incoming accent toward the primary (never white).
  The kind still sets the duration; no full-field flash is added; the LED limiter runs after. A `flash`
  (only possible with LED 安全模式 off) keeps its designed look.
- **Echo trails** (`scenes/type.ts uEat`): the erosion of accent layers / ornaments is two octaves of value
  noise with a feathered threshold at full resolution (was 16 px hashed blocks: a mosaic behind the echoes).
- **Phrases stay whole** (`type/text.ts`): no row or long-line cut starts with 上／裡／的／了／著／過 leaning left
  (`startsOnLeaner`; 過去 / 上車 may), a numeral + measure word keeps its head (`cutsMeasureFromHead`: 那一年夏天);
  Latin breaks cost by phrase (`latinBreakCost`: free after a comma, good before a preposition, held between
  content words, more inside a capitalised name); a Latin featured word is its phrase (river → river stones,
  a multi-word emphasis across its spaces).

### Round 23: the chorus opens the wall

- **Section grammar in every composer program** (`stage/program/composer.ts stageGrammar`): `OPEN()` (mode 2),
  `BUILD()` (mode 1, rising with `uSectionProgress`), `ESC()` (which chorus: 0 the first … 1 the last, an
  if-chain on `uSection` generated from the composer's sections; past the list, the song's progress), `SC()`
  = `K_SCALE` × `CHORUS_GROW[form]` in a chorus (+ `CHORUS_ESCALATE` by the last, half of it by the end of a
  build). The chorus no longer only brightens: the subject passes the frame's edge and gains a second layer —
  a setting sun low on the horizon with rings of its light, two (then three) more slabs in a symmetric row
  against an opened wall of light, ring bands, a second (third) brush ring or stroke, more ribbons spread over
  the frame, thick pouring threads. Mode 1 is used: a verse (or interlude) that leads straight into a chorus
  is a build (`isBuildSection`). The words — so the form, which stands opposite them — change sides at every
  section (an intro shares the first verse's side, an outro the last section's); strata and ribbons lean to
  the form's side outside the chorus. Notes say 「放大到越出畫面」, a later chorus 「比上一次更大」.
- **Coverage** (`probe.ts`): `ProbeSample.cover` (fraction above `PROBE_COVER` = sRGB luma 0.2) and `cx` (the
  lit area's horizontal centre). Measured on the audit songs: verse 1–10 %, first chorus 19–39 %, last chorus
  27–49 %, lit (> 0.5) never above 31 % (the cap stays 35 %). `stage-grammar.test.ts`: for every form a chorus
  covers ≥ 2 × its verse, a verse < 12 %, the last chorus never smaller than the first, the subject moves
  ≥ 0.15 of the width across the song.
- **Chorus type floor** (`type/key-lines.ts CHORUS_FLOOR` 0.09, `LAST_CHORUS_FLOOR` 0.12, `REPEAT_GROWTH`
  0.1; `resolve.ts` → `ResolvedHint.floor / repeat / ceiling`; `compose.ts`): a chorus line's largest glyph
  reaches its floor of the size reference (never a dark line); verse, pre-chorus and intro lines (not the
  crowd's line) keep under 0.09 (`ceiling`: the recipes' giant / cap / cross halves). The line is set again
  with every size × `sizeK` so the recipe breaks its rows for the new size (`recipeCtx(…, sizeK)`); a line
  that cannot reach the floor in its zone — a long line, a long Latin line — is a poster across the readable
  width at the zone's height (`composeLine` → `composeIn` with the zone widened to x 0.06–0.94; `longLine`,
  `mainBlock` and `titleCard` use the whole width and one more row under a floor). A lyric that comes back
  grows 10 % a time up to the fourth (from the floor or its own size below a fifth of the frame, the chant
  display floor too), and where its zone holds it changes treatment (one phrase in the accent plate,
  alternating). `chorus-size.test.ts` (16:9 and 9:16; a long line on a 9:16 band reaches ≥ 90 % of the floor).
- **Instrumentals build up** (`INSTRUMENTAL_COMMON SONG()` = smoothstep of `uSongProgress`; `WORDS()` 0):
  ribbons / ridges / slabs fade in one by one, the horizon and range rise, rings fill in and widen, threads
  lengthen, the light behind the slabs opens — over the song, not one shape sliding side to side (the focal
  drift is now ± 0.12). `formWeights` with `lyrics: false` adds ribbons 1.4, strata 1.2, horizon 0.9,
  threads 0.9 and multiplies pillars 0.3, bars 0.5. Pillars (every song) stand in a mirror-symmetric row
  with varied heights. The program title and the key visual title are `INSTRUMENTAL_TITLES[form]`
  (「一層層亮起的山」…) instead of the mood pool's 「暗處的一道光」.

### Round 24: say what the wall shows

- **The wall's name** (`stage/program/wall.ts sectionWall`): with an active scene program a section is named by
  the program's form and its role there (`programRole`: 退後 / 長大 / 打開 / 變形 / 留白 / 微光 / 收光 / 展開) plus
  the program section's `note`; without one, the built-in scene's label. The console readout (「畫面」), the lyric
  list headers, the timeline and the design tab's sections use it; the design tab shows the built-in scene as
  「備用內建場景」 (it only appears on a number key or with the program off).
- **Every scene key changes the wall**: `StageLook.sceneForced` (any valid `overrides.scene`) makes
  `programFrame` step aside, so key N shows its built-in scene even when it is the section's own planned scene
  (that key used to keep drawing the program: a no-op). The control tab shows the program as the key-0 tile
  (「專屬畫面：…」, marked 目前段落); the bank tiles carry no plan mark while a program draws.
- **The designer's copy from the program** (`offline.ts sayWhatTheWallShows`): once the offline program exists
  the section rationales (keeping what media placement appended), the cues (`CueContext.wall`: 「進副歌一：軌道
  放大到越出畫面」) and the notes are rewritten in its vocabulary; no built-in scene label is named.
- **Titles and concept** (`concept.ts lyricTitleCandidates`, `TEMPLATE_TITLE_PATTERNS`, `wallSentence`): a title
  is a concrete phrase the song sings (3–8 characters / 2–5 Latin words, scored by plain-word imagery, the hook,
  the chorus; never a dark line, never the song's own title unless nothing else is usable); the old pair
  templates (「穿過X的Y」「X之後的Y」…) and numbered repeats are banned. The concept leads with one sentence:
  「title」：牆上只有 + the program's form, how it behaves in the verses and how the chorus opens it, tied to the
  crowd's phrase; then one fact sentence, one colour sentence and the confident arc sentence.
- **Section names** (`section-names.ts`): one Chinese vocabulary; `readableLabels` replaces raw labels (「Verse 1」)
  in `normalizePlan` and `sectionName`; a line or two after the last chorus is the 尾奏 (`structure.ts`); a silent
  or too-short file is one section 「全曲」.
- **Copy said once**: the microphone / 手動 cue advice only on the first chorus / quiet cue, the genre's live habit
  drops a repeat of it; `briefForPanel` hides a free brief's leading disclaimer and its 參考來源 section where the
  panel already shows both; the cue panel and the design tab explain 「cue」 and 「IMAG」 where they appear.
- **Silent file, untimed lyrics** (m10): the upload card warns before the run, the done banner says 「設計完成，但
  音檔幾乎沒有聲音」 / that the sections follow estimated times, the lyric banner no longer claims a voice for a silent
  file, and the plan carries a 0 s warning cue (「手動送出歌詞」 / 「歌詞時間是估的」, `honestTimingCues`).
- **Skills baked into the designers** (digest of the vendored MIT skills `kinetic-type`, `kinetic-type-director`
  — dricosnyman/kinetic-type-skills — and `motion-art-direction`, `animation-principles` —
  iart-ai/motion-design-skills; see `.claude/skills/SOURCES.md`): `type/technique.ts lineMeaning` reads what a
  line does (斷裂 / 口號 / 消失 / 寫下 / 遼闊 / 並列 / 低語) and maps it onto rendered recipes; `sequence.ts
  meaningRecipe` applies it deterministically inside the voice's palette (not the previous recipe, energy fit,
  never a calm recipe in a chorus, never a loud meaning on a quiet line, bridge avoids used recipes). The design
  prompt's `typeCatalogBlock` lists the same table and `DESIGN_SYSTEM` adds: few accents, one motion language with
  easing by energy, one hero per frame, verse restraint vs chorus release with a held bar before the chorus, and the
  concrete-title / one-sentence-concept rule (≈ +590 tokens estimated; no verbatim skill text).

### Round 25: the picture fits the genre, and Claude checks its own render

- **Genre fit beats rotation** (`designer/scene-program.ts`): `genreFormWeights` (the genre family or the ballad
  table, a shouted song's brush, an instrumental's build-up shapes) and `genreFitForms` — the genre's favourite
  and every form it weighs ≥ `GENRE_FIT_SHARE` (0.5) of it, at least two. `formWeights` keeps a form outside that
  set below every form in it (`OFF_GENRE_SHARE`); images and the energy shape reorder inside the set, and with a
  genre the library's rotation is soft (`GENRE_RECENT_FACTORS` 0.55 / 0.3, the latest × 0.6) — without a genre it
  stays round 18's nudge / near-ban. The composer (`ComposerInput.fit`) walks fitting forms first for a salt or a
  band's worn pair. The genre's motion (`MOTION_BY_GENRE`: punk sweeps, folk drifts and breathes, post-rock
  rises), its own surfaces (rotated among themselves; `SURFACE_SHARPEN` 1.5 lets the song's surface outweigh the
  voice's habit) and its hue (`freshHue` moves a genre hue ≤ `GENRE_HUE_REACH` 40°) survive the rotation.
  `round25.test.ts`: the eight audit songs wear a form from their genre's set in either library order.
- **The scene prompt**: a `# 曲風的畫面語言` block (the genre's fitting forms, surfaces, motion, transition), two
  few-shot examples chosen by genre (`examplesForSong`: punk → 訊號 + 碑, folk → 潮間帶 + 圓相, city pop → 夜航…;
  comment-free source and verse / chorus / bridge states) instead of always the monolith, and `SCENE_SYSTEM`
  items 10–11: a digest of `shader-art-coding` (2D distance fields, fbm / domain warp, the WebGL1/2 pre-flight:
  constant loop bounds, guarded division / pow / sqrt / atan / normalize, bounded brightness) and of
  `shot-composition` / `color-motion` (one focal subject on a third, opposite the words; safe areas; verse < 10 %,
  chorus 25–45 % and ≥ 2 × verse; palette moves in perceptual space, never through grey or to white). Estimated
  +453 tokens on the system prompt; no verbatim skill text.
- **Render → metrics → one critique turn** (`stage/program/critique.ts`, `designer/index.ts critiqueAndFix`):
  Claude's validated program is rendered by the CPU probe in the song's arc states (a verse, the build, the first
  and last chorus; `critiqueStates`). `ProbeSample` gained `cy`, `max`, `white` (area above luma 0.95), `nan` and
  the squint-test lit shapes (`litShapes`: cells one apart group; `subjects`, `focus` = the largest shape's share).
  The checks (`CRITIQUE_TARGETS`): verse quiet, chorus open, chorus ≥ 2 × verse, one focal subject (≥ 50 %),
  subject in the safe area, last chorus ≥ first, build not darker than the verse, nothing white, no NaN / blank.
  A miss sends ONE follow-up turn (the numbers per state, the failed checks with what to change, the first program
  as the one to correct) when ≥ `CRITIQUE_MIN_REMAINING_MS` (75 s) of the step's budget is left; the answer is
  validated and kept only when it scores higher (passed × 10 − distance). A refused / failed / worse fix keeps the
  first program; only cancellation propagates. `SceneProgram.check` (`SceneProgramCheckSchema`) records the
  states, checks, `fixTurn`, `kept`, `firstPassed`, `fixFailed` and a one-line `summary` (`checkLine`:
  「畫面自我檢查：第一版只通過 6／8 項，Claude 修正一次 → 通過 8／8 項（主歌亮 6%、副歌 28%）」), shown under the key
  visual in the console's design tab and on the process page.
- **m1** (`console/Preview.tsx PreviewPoster`, `console/format.ts stageLive`): the preview shows the song's still
  (its library picture of the current plan) or its palette artwork, labelled 「正在載入畫面…」, and fades to the
  live stage once the program compiled (or failed / is off / the GPU path gave up); 20 s at most.
- **m2** (`server/thumb.ts frameThumb`): when a pipeline step saves a plan, one frame of its program at the key
  moment is rendered on the CPU (128 px wide, a PNG written with `node:zlib`) as `Project.thumb` (`kind: "frame"`);
  the design overview's full key still (JPEG, lyrics composed) replaces it.
- **m3** (lyrics editor): one redesign banner — after a save that moved the timing, the saved banner carries the
  timing advice and its single 「重新設計」; the timing banner shows only once it is closed.
- **m8** (`console/plan-edit.ts offeredLyricStyles`): 卡拉 OK 填色 is offered (control-tab override, design-tab
  section style) only where every timed line has a real start, never for a show look's free text; the style in
  use stays listed.
- **Skill credits** (MIT, see `.claude/skills/SOURCES.md`): the digest and the critique targets draw on
  `shader-art-coding` (gokayfem/shader-skills) and `shot-composition` / `color-motion` (iart-ai/motion-design-skills);
  the library / process copy followed `taste-skill` (Leonxlnx/taste-skill: every visual renders, never an empty
  ground) and the console changes `frontend-ui-engineering` (loading states instead of a blank box).

### Round 27: nothing fights the words

- **What the eye sees behind the words** (`probe.ts`, `critique.ts`, `scripts/legibility.cjs`): the probe renders
  each state again with the words on screen (`uTypeBox` over the text box, `uTypeAmt` 1) and samples the padded box
  (`PROBE_BOX_PAD` 0.02) on a finer grid (`PROBE_BOX_GRID` 28 × 16): `boxLit` (fraction above `PROBE_BOX_LIT`
  0.4 — light ink loses its 4.5 : 1 there) and `boxEdge` (fraction of neighbouring samples stepping more than
  `PROBE_EDGE` 0.12: stripes, rings, a disc's rim). The boxes (`textBoxes`) are the section's zone and, in a
  chorus, the poster band x 0.06–0.94 at the zone's height (a line that cannot reach its floor spans the readable
  width). Two critique checks (`words-dark` ≤ 6 %, `words-calm` ≤ 6 %; the check is now 10–11 items), calibrated
  on the audit: threads 11–22 % / 0.20–0.26, pillars 15–21 %, the folk moon in the poster band 10–16 %, demo's
  last-chorus rings 7 % / 0.12 fail; city pop's sun 0 % / 0.01 passes. `SCENE_SYSTEM` item 11 asks for the
  feathered `wordsMask` knockout. `legibility.cjs` measures the same in the real frame: inside the glyphs' own
  bounding box from the grey probe (+ 2 %), not glyphs / their edge / the type's decoration: lit against the
  ink ≤ `BOX_LIT_MAX` 5 %, cells of 1 % of the short side stepping > 0.12 ≤ `BOX_EDGE_MAX` 5 %
  (audit frames: emo chorus 13.8 % / 19 %, demo last chorus 6.8 %, folk 「Oh,」 7.2 % fail; city pop passes).
  `LEGIBILITY_LINES=3,@28.1` measures chosen lines; the swapped program is restored on an error, SIGINT or
  SIGTERM (one restore request, awaited before exit).
- **Every form knocks itself out under the line** (`composer.ts koMask`, `scene()`): the colour is bounded at 1.0
  (a chorus' rings run far past it before the display clips), then over the type's read box (+ a small pad,
  feathered 0.1 outward) its light is capped at luma 0.16 and drawn 20 % toward `uBg` — 72 % in a verse,
  96 % + `ESC()` where the chorus or the build's end opens it — so the dim air keeps its tone (no dark plate)
  while rings, the moon disc, slabs and strokes grown past the frame's edge sink under the words; an
  instrumental (`WORDS()` 0) has none. The type layer exposes the read box as `data-read` (what `uTypeBox` is).
- **Threads** (N1): mixed to palette levels (`atL`: the hue kept, the brightest channel ≤ 0.9), never added
  toward white; the chorus pours in one band on the form's side (`hw` 0.33 + 0.04 `ESC()`), its air takes the
  primary at luma ≈ 0.29, the words' side keeps a verse's rain; a pool of light where the threads land is the
  verse's subject (it changes sides with the words). A dark song (`isDarkSong`: ≥ 2 lyric lines with a dark
  word → `ComposerInput.dark`, `K_DARK`) keeps its chorus light near the verse's. threads passes the whole
  critique on every audit song, dark or not (`round27.test.ts`).
- **m1**: outside the chorus the brush's stroke is clamped inside the safe area; the stray accent dot is gone.
  The genre's motion leads (`genreMotion` → `ComposerInput.motionLead`: punk sweeps whatever the form or salt).
- **m9**: the scan transition is one soft beam travelling down (up when mirrored) with a fading raster behind it,
  not row-staggered hard steps (the diagonal staircase of grey blocks).
- **N4 / m6 (process page)**: `KeyVisualSummary` names sections with `sectionWall()` (strip, detail, rows) and shows
  the built-in scene only as 「備用內建場景」; `SectionPreview` carries the console's poster
  (`components/stage/PreviewPoster.tsx`, shared) until the stage draws. **m10**: the library search field has a
  label, the LED preset reads 「戶外」, the first-lyric cue is a 重點 (highlight), not a 轉場.
  m8 (2× library thumbs) is not done: the CPU frame costs ~18× at 546 px on every saved plan.

### Round 28: colour comes from the song, and the app's own pictures pass its own checks

- **N2 · palette targets** (`designer/palette-targets.ts`, `stage/oklch.ts`): ten colour families (punk, city pop,
  folk, emo, pastel, steel, neon, indie, forge, velvet), each with a lightness / chroma range per role (primary =
  the subject, accent = what moves, highlight = the third colour), a ground (L 0.10–0.20, C ≤ 0.07) and 2–3 hue
  relationships in OKLCH (punk: red 27° / yellow 95° / blue 262°; city pop: pink 355° + cyan 205° + amber 75°;
  folk: ochre / moss / wheat, C 0.08–0.12; emo: slate 255° at C 0.04 + one hot 25° at C 0.2; pastel: L 0.72–0.84 at
  C 0.08–0.13…). `familyFor` takes the genre rule's family, else the lyric emotion (痛苦掙扎 → emo, 溫柔明亮 →
  pastel, 平靜內斂 → steel), else the sound's quadrant; the song's energy walks each range, its seed picks the
  relationship (and the library's recent looks move it off a primary family worn twice), and a strong lyric image
  nudges the hue ≤ 12° (with no genre or emotion naming the family the image leads it). `buildTargetPalette`
  returns the six role entries (`[背景, 主色, 點綴, 歌詞, 高光, 對比背景]`, chroma reduced to fit sRGB) and
  `paletteWords` — colour words derived from the built OKLCH values (「鮮紅、亮黃、藍」). `PALETTE_TEACHING` is the
  same table in ≈ 330 tokens for `DESIGN_SYSTEM` (and two lines in `SCENE_SYSTEM`: the subject keeps one hue, highlights
  are the same pigment at full value, never `mix(c, vec3(1.0), k)`).
- **Subject, not white** (`composer.ts`, examples): `inkOf(c)` = `c / max(rgb) * 0.92` replaces every mix toward
  `vec3(1.0)` (sun, rings, moon, brush stroke, ridge glow, ribbons…); the brush stroke is the palette's (it was the
  lyric ink, near-white). `colorwayFor` keeps `uPri` = the primary in every section; the ground and the accent move
  (chorus: ground / primary / accent; verse, intro, outro, bridge: ground / primary / highlight; solo: accent) — the
  folk moon no longer turns green, blue and tan. The probe measures `subjectL` / `subjectC` (mean OKLCH of the
  lit samples): a subject above L 0.9 or under C 0.03 has lost the palette (`PROBE_SUBJECT_*`).
- **The concept says what was built**: the genre sentence quotes `paletteWords(palette)` and says 「取這個曲風的慣例，
  不是 X 自己的視覺語法」 (the false 「沿用這個樂團的視覺語法」 is gone); the verse / chorus phrasing varies with the song
  (three each) instead of 「…放大到越出畫面，一次比一次大」 in every concept (m2).
- **N3 · the offline composer checks its own picture** (`stage/program/self-check.ts`): `selfCheck(make, plan)`
  renders the program with `critiqueProgram` and walks the composer's knobs (`ComposerInput.tune`: `scale`, `verse`,
  `chorus`, `cap`, and `reroll`, another draw of the form's own parameters) by which checks failed — verse-quiet
  → `verse` ↓ (`K_QUIET`: everything outside a chorus or build sinks toward the ground), chorus-open → `chorus` ↑
  (`K_GROW` and a soft field `K_WASH` in the subject's colour), no-white → `cap` ↓ (`K_CAP`), words-* → `scale` ↓,
  subject count / safe area → reroll — for at most `MAX_TRIES` (7) renders, keeping the best score. Deterministic, no
  LLM. One exposure normalisation (`clamp(0.5 / luma(mix(uPri, uAcc, .5)), 0.8, 1.8)`) keeps a lit area from depending
  on how bright the palette is. `offlineSceneProgram` runs it by default in production (`selfCheckConfig.enabled`; the
  vitest setup switches it off, tests ask with `{ check: true }`), memoises the result per input, and records
  `program.check` with `rerolls` (the console's 「畫面自我檢查」 line: 「第一版就過」 / 「第一版只通過 8／10 項，自動調整形狀 3 次
  → …」 / 「…仍有 1 項沒達標（…），保留最接近的一版」). The instrumental composer lacked `inkOf` (its programs were never
  measured: probe `unsupported`) — fixed. Every composer form × the 8 audit songs passes ≥ 10 of 11 checks after
  the self-check; the five few-shot examples (retuned: `inkOf`, the `koMask` knockout, one exposure, a flood / a wash /
  fewer bars in a verse) pass on every audit song with at most one miss (`round28.test.ts`).
- **m3** Latin rows: a particle (「down」「up」「out」) never starts a row away from its verb, and a row never ends on
  「where」「when」「that」「from」… (「Oh, lay me down / where the water's slow」). **m4** a song with no singing calls its
  high sections 「高潮／展開」 (labels, notes, arc text; `section-names.ts`); no raw 「crescendo」. **m5** when nothing
  repeats, the middle sung section with the most intense line (`estimateEmotion` per line) becomes the peak
  (`StructSection.climax`, labelled 「高潮」; the concept says 「整首沒有重複的副歌，唱到最強烈的那一句…」). **m7** a silent
  file's mood has no audio reasoning, and its concept names the form on the wall. m8 (2× thumbs) is not done: the
  CPU frame costs ~18× at 546 px on every saved plan.

### Round 29: a bigger picture library

- **Thirteen forms** (`stage/program/composer.ts`, `FORM_IDS`): the eight of rounds 12–27 plus five new families —
  `beams` 探照燈的光束 (searchlights from a corner, the top edge or across the bottom; two thin beams in a verse, the rig
  lights up in a chorus, beams joined with `max`), `crowd` 人群的剪影 (the audience seen from the stage: heads, shoulders,
  raised arms inside their own cells, dark against the stage light behind them; the chorus stands everyone up),
  `skyline` 城市的天際線 (blocks in columns with a lit window grid; the chorus raises every block and lights the sky behind),
  `dust` 漂浮的塵 (a domain-warped cloud with motes; a swarm that swells past the edge), `burst` 放射的光芒 (rays of unequal
  width and length from one point, a haze binding them). Each follows the grammar (`OPEN/BUILD/ESC/SC`), draws its colour
  from `uPri` / `uAcc` and `inkOf`, fades under the words with `wordsMask` (and the scene's `koMask`), and has a wall name
  (`FORM_LABELS`), an instrumental title, a concept noun (`concept.ts FORM_THING`), a relation (`RELATION_FOR_FORM`), a
  motion table and a chorus growth. A typographic-pattern form was not built: the program can only read the line on
  screen (`typeMask`), not a word texture, so a repeating lyric pattern could not be drawn without fighting the words.
- **Genre fit** (`designer/scene-program.ts`): every genre's `FORM_WEIGHTS_BY_GENRE` row and the ballad table weigh the
  new forms (punk → crowd / beams, city pop → skyline, shoegaze / ambient → dust, psychedelic → burst, metal → beams /
  crowd …), the imagery table points 城市／霓虹／夜 → skyline, 舞／聲音／青春 → crowd, 光／訊號 → beams, 星／煙／夢 → dust,
  火／天堂／戰 → burst, and the energy shape leans on them. `SCENE_SYSTEM` item 12 offers them to Claude (≈ 130 tokens).
- **Verse composition** (`ComposerChoice.layout`, `LAYOUTS` 4, chosen by the song's seed, `ComposerInput.layout` forces
  one): 0 opposite the words (as before), 1 anchored to the far bottom edge, 2 high in a corner (hanging lights for
  `beams`), 3 a wide band / close to the middle line (a low row of heads, a thin cloud band, a fan from below the frame).
  The generic ones live in `focalUv()` / `horizonY()` (blended to the chorus' grand layout by `layT()`), so the eight old
  forms vary too; the new forms read `K_LAY` for their own variants. The chorus opens every layout to the same picture.
- **Set rotation** (`scene-program.ts formWeights`, `palette-targets.ts`, `concept.ts`): over the library's last
  `SET_WINDOW` (12) songs no form is used more than `formCap` = ceil((songs + 1) / forms) + 1 times, and never the latest
  song's again; such a form sits at the weight floor (0.02) and the composer lists it last whatever the fit; a genre set
  that is used up widens to the genre's next-best forms. A palette relationship avoids the previous song's primary hue
  family when another is free; the palette sentence has five phrasings picked by the seed. `testing/set-variety.ts`
  seeds twelve songs of one band (mixed genres, each its own tempo) one after another with the library the pipeline would
  hand each, `set-variety.test.ts` asserts: no form twice in a row, none more than twice, no two similar consecutive
  palettes (same hue family and OKLab ΔE < 0.09), no repeated concept sentence — in the running order, reversed and from
  the middle; twelve songs of one genre keep forms and wording varied (a single genre has one colour family).
  `node scripts/set-variety.cjs` prints the form / palette matrix.
- **Leftovers**: a pop live cue says 高潮 where the section is a climax-only 「高潮」 (not 「副歌整行提前出現」); a dark
  song's chorus relation is `plain` (the emo 「鮮血染紅這面牆」 first column was half hidden behind a slab, which is why it
  read faint) and a whisper is never under `WHISPER_FLOOR` (0.62) of the line's body size.
- **What the e2e saw**: an intro frame of the new forms was nearly black (`e2e-scene`: no pixel above sum 90), so the
  quiet states keep a visible floor (skyline's sky glow and floor sheen, the crowd's stage light, the dust cloud), and the
  brightest part of a chorus uses the accent / highlight pigment (`inkOf(uAcc)`, `uPal4`), never white. `e2e-type`'s
  「bright」 block (a 64 × 36 block summing r+g+b > 450 — a near-white highlight) became 330 (≈ luma 0.43): since round 28 the
  wall lights an area in palette colour (~ luma 0.5–0.75), and which form a song gets depends on its project id.
  The verse sentences no longer say 「退到字的另一側」 (a layout may stand at an edge, high up or across the frame).
  Not done: a typographic-pattern form (see above); the concept sentence does not name the verse layout.

### Round 30: AI 背景圖 (optional generated background stills)

The operator can buy up to three background stills per song from an image API. The wall stays the
WebGL scene; a still only fills its dark ground, tinted to the song, dimmed, cleared under the words and
drawn only through the LED safety pass. Without a key nothing changes, and stored stills keep working.

- **Keys and enablement** (`src/lib/server/ai-background-access.ts`): `GEMINI_API_KEY` (preferred) or
  `OPENAI_API_KEY`. Off (`disabledReason`) with no key (`no-key`), and on any public deployment (cloud
  storage, or `VERCEL` set) without `LIVELYRICS_PASSWORD` (`needs-password`). A key with a character a
  header cannot carry keeps the feature on but every press is refused (503, nothing sent).
  `assertSameSite` refuses cross-site POSTs (`sec-fetch-site`, else the Origin host against the first
  `x-forwarded-host` / `Host`).
- **Provider** (`src/lib/server/ai-background-provider.ts`): plain `fetch`, no SDK. Model order:
  `GEMINI_IMAGE_MODEL` / `OPENAI_IMAGE_MODEL` (validated id) first, then `DEFAULT_IMAGE_MODELS`; the next id
  is tried only on model-not-found. Each provider's defaults are two models of one price (Gemini about
  $0.034 per 1K still, OpenAI about $0.004 at low quality), so a fallback hop never costs more; a pricier model
  answers only when the owner names it in the env override (an OpenAI override that takes `complexity` is
  sent "low", and the field is dropped, unbilled, if refused). Errors map to 繁中 sentences (invalid key, permission, no image quota,
  content refused 422, rate limit 429, overloaded 503, timeout 504) that say whether the call was counted.
  A refused description (Gemini `promptFeedback.blockReason`, OpenAI `moderation_blocked` at stage "input") is
  422, not counted, and says that pressing again sends the same description (「重新設計」 changes it); an OpenAI
  refusal of the output, or one with no stage, is 422, not counted, and invites a retry; a Gemini 2xx whose
  image was refused (`IMAGE_SAFETY` …) stays counted, with retry advice.
  A 429 that is a real rate limit, or a 503, is retried once when the stated wait (Retry-After or Gemini's
  RetryInfo) is ≤ 3 s, after 1 s when none is stated. Timeouts: Gemini
  60 s, OpenAI 100 s, all attempts for one still within `PROVIDER_BUDGET_MS` (125 s). The returned image must
  be PNG / JPEG / WebP, 256–2816 px a side, within 12 % of the requested ratio. One log line per failure and
  per billable answer (provider, model, status, code, redacted message); never the key or the prompt.
  `AI_BACKGROUND_TEST_BASE_URL` (loopback only) points both providers at `scripts/image-stub.cjs`.
- **Quota** (`src/lib/ai-background.ts`, `src/lib/server/ai-background-state.ts`): `MAX_AI_BACKGROUNDS` (3)
  stills kept at once, counted from assets with `origin: "ai-background"` (deleting one frees its place);
  `MAX_AI_BACKGROUND_CALLS` (9) billable provider calls per song for its lifetime, stored as the private
  `aiBackgroundGeneration { calls, lease }` on the project (old files load; an older `used` count migrates
  as max(used, calls, kept)). The call is counted in the same atomic write that takes the lease, before the
  request, and given back only when nothing was billed (a non-2xx answer, a fallback hop, a connection that
  never left, a description Gemini blocked before generating anything, which may still bill its input tokens);
  a timeout, a 2xx without a usable image or a failed save keep it. Every failed save answers a 繁中 sentence
  that says the call was counted (an unexpected storage error is 502, its name logged).
- **Job and routes** (`src/lib/server/ai-background-job.ts`, `src/app/api/projects/[id]/ai-backgrounds/route.ts`,
  `maxDuration` 150, lease `LEASE_MS` 165 s): GET always answers `AiBackgroundResponse` for an existing project
  (also with the feature off): `{ enabled, disabledReason?, provider?, kept, maxKept, calls, maxCalls, running,
  blocked?, assets }`. POST `{ expectCalls }` generates exactly one still; a different stored `calls` (stale
  tab, double click, replay), a running lease, no plan, a live pipeline run, 3 kept or 9 calls used answers
  409 and writes nothing. Local mode moves the bytes in under the project lock (a song deleted meanwhile
  stays deleted); cloud mode writes the blob first and removes it if recording fails. The asset is built by
  `buildGeneratedImageAsset` (the only place that sets `origin`; uploads and PATCH bodies never can) and named
  「AI 背景圖 n」 with the display tag 「AI 生成」. Stills are served by the normal asset route, key or not.
  `PATCH /api/projects/[id]/assets/[assetId]` also takes `stageOff: boolean`, for generated stills only
  (`api.setAiBackgroundStage`).
- **Prompt** (`src/lib/server/designer/background-prompt.ts`): English, built offline from the plan, no LLM
  call. Still k (k = stills kept when it is made) is an establishing / building / peak plate shaped by the
  energy of the k-th third of the song; the motif is the wall's composer form (else the strongest imagery
  category, else the genre's palette family); colours are words for that third's colorway by role (ground,
  primary, accent; never the lyric ink, nothing with OKLCH L > 0.85); a near-black ground with a few soft
  shapes and an empty lyric zone; the shape follows the output canvas (`aiBackgroundShape`: 16:9, 9:16 or
  1:1). Only imagery categories, genre, style and colour words leave the server, never lyrics, title or artist.
- **Stage and export** (`src/lib/stage/media/background.ts`, `src/lib/stage/scenes/media.ts` `behindScene`):
  `StageEngine` and `OfflineStage` call the same pure per-frame steps, so live and export match frame for
  frame. Gate: `backgroundsCanShow(safety)` = LED safety on with its flash limiter; closed, the stills are not
  even loaded and the export warns. `stageBackgrounds` = `isStageBackground` (origin set, not `stageOff`,
  image), at most 3. Choice by section: `floor(sectionIndex × n / sectionCount)`. Opacity `uBackgroundAmt`:
  0 for a blackout look (tweened across transitions), × min(1, 畫面強度) live, 1 s fade-in, 0.5 s dip on a
  change, nothing drawn under 0.01. On the live stage a still that leaves (switched off, deleted, the last
  one gone, the gate closing with the limiter still there) dips out over `SWITCH_SECONDS` (0.25 s) through
  `stepLiveBackground` / `heldBackgrounds`, its pixels kept until it is out; with LED safe mode off it goes in
  the same frame, because the renderer refuses any still without the measured pass. Colour: the still's luminance re-tinted with the colorway, capped at luma
  `BACKGROUND_LUMA_CAP` (0.16, under the wall's lit threshold 0.2), added by luma headroom so a lit scene
  pixel is untouched. Clearance: the words' box (type layer readable ∪ display words, or the legacy DOM box
  read at most every 200 ms) eased with 0.05 s attack / 0.25 s release and grown by `BACKGROUND_FEATHER`, so the
  still is fully cleared over the text box ± 0.02. Render caches (`key-still.ts`, `style-frames.ts`) key on
  `backgroundsKey`. The stage root carries `data-stage-background="on" | "off"` ("on" while a leaving still
  is drawn; `legibility.cjs` waits for "on" and warns when it measures without it). The flag reports the
  request: while the safety shaders compile or if the safety pass fails, it can say "on" with no still drawn. `/stage-lab?background=0` hides the stills for comparison. The shader's `WORDS_MASK` moved to
  `stage/scenes/words-mask.ts`, imported by `stage/program/contract.ts` (GLSL unchanged).
- **Operator UI**: `src/components/process/AiBackgrounds.tsx` (+ `ai-backgrounds-model.ts`) on 設計總覽, offered
  when the server has a key and the song a design, or when the song keeps stills. It names the paid service,
  shows 保留 k／3 and 已用 c／9 and the server's `blocked`, says before the press that every press is paid
  (a timeout or an unusable image included), buys one still per POST with `expectCalls` = the last
  answer's `calls` (停止 stops after the current one; plain `fetch` read by `readBackgroundResponse`, so
  `api-client.ts` gains only `setAiBackgroundStage`), polls GET every 3 s while anything runs, treats a dropped
  or non-JSON answer as uncertain and re-reads the status before offering the button again, and has a
  「用在舞台」 switch and delete per still. `src/lib/console/ai-backgrounds.ts` holds the shared copy and
  `stillsCanShow` (= `backgroundsCanShow(projectSafety(project))`); the console's 安全控制 tile, the phone
  console row (`ConsoleController.setAiBackgrounds`: broadcast at once, then one PATCH per still), the LED
  settings note under 閃爍限制, and 素材 (「AI 生成」, 「未上舞台」, 「用在舞台」, AI stills not counted for
  「用素材重新設計」).
- **Tests**: `src/lib/server/ai-background-provider.test.ts`, `src/lib/server/ai-background.test.ts`,
  `src/lib/stage/media/background.test.ts`, `src/lib/stage/scenes/background-words.test.ts`,
  `src/components/process/ai-backgrounds-model.test.ts`, `src/lib/console/ai-backgrounds.test.ts`.
  `node scripts/stage-background-check.cjs` checks the real renderer in headless Chromium (no server);
  `node scripts/stage-background-live-check.cjs` bundles the real `StageEngine` (esbuild, `*.module.css` as
  class-name proxies) and checks that a leaving still ramps out instead of dropping in one frame.
  `scripts/e2e-ai-background.cjs` runs the routes against a production server and the in-process image stub
  (phase 1 with `GEMINI_API_KEY=test`, then `PHASE=nokey` after a restart without the key); its header has the
  commands. `IMAGE_STUB_STILL=busy node scripts/image-stub.cjs` answers a hostile still (fine detail and bright
  shapes over the whole frame) for `scripts/legibility.cjs` runs with a still on stage; its queue also has
  "prompt-blocked" (a refused description).
- **What the integration run saw**: with three busy stills on each of emo, demo, folk and city pop,
  `legibility.cjs` gave the same lines passing as with the stills switched off (46 / 47; the one failure,
  the demo's grid-poem line over the skyline program, fails the same way without stills and on the
  pre-round build); the largest contrast drop was 0.2 : 1, nothing behind the words became lit. A busy
  still reads as a dim texture over every dark pixel, dark silhouettes included, with a soft dark box
  around the words; a still made as the prompt asks (near-black ground) shows far less.
- **Not done**: no live call against the real APIs here (request and response shapes rest on the docs and
  the stub); the operator cannot choose which still covers which part of the song (stored order, by section),
  and after a delete the new still is prompted as the 「peak」 plate but appended last, so the arc can come out
  of order; a job that fails after the page was left shows only as fewer stills and a counted call; the export
  page has no standing banner when the gate is closed (only the message when a preview or export is prepared);
  the server does not reject an over-bright still (the shader's luma cap is the guard).

### Round 31: 看成品 (the designer looks at its own frames)

Since round 25 Claude's scene program is rendered on the server's CPU and measured (areas, brightness, how
many lit shapes). Numbers cannot say whether the picture reads. The server has no GL, the browser does: the
design overview renders a few real frames (WebGL, the lyric of each moment composed in) and sends them back,
and Claude looks at them once.

- **Flow**: the scene panel (`src/components/process/SceneProgramPanel.tsx`, hook `visual-review.ts`
  `useVisualReview`) asks `GET /api/projects/[id]/visual-review` once the key still shows the program compiles
  on this computer. `VisualReviewStatus` (`src/lib/visual-review.ts`): `enabled`, `eligible`, `auto`, `running`,
  `stamp`, `frames`, `blocked`. When `auto`, the page renders the listed moments with one `OfflineStage`
  (`REVIEW_FRAME_LONG_EDGE` 1280 px in the output's aspect, JPEG 0.82, queued with the key still through
  `enqueueRender`) and POSTs `{ stamp, manual?, frames: [{ state, sectionId, t, image }] }`. The answer is the
  saved project, or 202 `{ running: true }` while another request holds the review (the page then polls the
  status and takes the saved project). One automatic try per program per visit (`attempted`).
- **What is rendered** (`src/lib/server/visual-review.ts reviewFrames`): one frame per arc state the song has
  (`critiqueStates`: a verse, the build, the first chorus, the last chorus; at most `REVIEW_MAX_FRAMES` 4), at
  a moment a lyric has settled in that section (the line nearest 55 % in, past the section's own transition);
  the chorus frame is the key still's moment (`keyMomentOf`) when it falls in that section. The labels Claude
  reads (state, section, time) are the server's: a submitted frame that is not in its plan is refused.
- **Who may ask** (`reviewRefusal`, `visualReviewStatus`): Claude connected, `LIVELYRICS_VISUAL_REVIEW` not
  `off`, a program with engine `claude` or `manual`, switched on, no pipeline run. `auto` (`autoRefusal`) only
  for engine `claude` (a free run's composer program is never sent; a pasted program only when the operator
  presses the button), only for a program written within `REVIEW_AUTO_WINDOW_MS` (24 h: opening an older song,
  or a library designed before this round, never starts a paid turn) and only once: every outcome is recorded on the program (`SceneProgram.review`, schema
  `SceneProgramReviewSchema`: `verdict` keep / revised / rejected / failed, `notes`, `frames`, `model`, `at`)
  and the project remembers the looked-at programs (`visualReview.seen`, private like `aiBackgroundGeneration`,
  `visual-review-state.ts`), so a stale tab that writes an older plan back does not buy a second look.
  「請設計師看成品」 (`manual`) may ask again; each press is one Claude turn.
- **One at a time**: every check and the lease (`visualReview.lease`, `REVIEW_LEASE_MS` 330 s in the cloud)
  are one atomic `updateProject`; a second tab or a replay is refused before Claude is called. The route keeps
  the turn alive after a reload (`after`), and `maxDuration` is 300 with Claude's budget inside it
  (`CLOUD_REVIEW_BUDGET_MS` 240 s). The result is saved only while the project still holds the program that
  was looked at (`reviewStamp` = code + `createdAt`); otherwise 409 and nothing is applied.
- **The turn** (`designer/index.ts reviewSceneProgram`, `designer/scene-review.ts`): the same `SCENE_SYSTEM`
  (so the scene step's cached system prompt is reused), the frames as image blocks each under its label before
  the prompt, and `buildScenePrompt(…, { previous: program, review })`: what the frames are, the server's
  numbers for the same program (`critiqueBlock`), five things to look at (protagonist, composition, the words,
  the arc, texture) and the terms. The answer is `SceneReviewDraftSchema`: `seen`, `verdict` keep / revise,
  `notes`, `program` (null for keep). The scene request is shared with the scene step
  (`pipeline.ts sceneDesignRequest`); the mood board and collected images are not sent again.
- **What is kept**: a corrected program replaces the seen one only when it passes the validator and the probe
  (`programFromDraft`) and `reviewRegression` (critique.ts) finds nothing: no guard check lost
  (`REVIEW_GUARD_CHECKS`: no-white, healthy, words-dark, words-calm) and no fewer checks passed. Otherwise the
  verdict is `rejected` and the seen program stays. A failed or refused turn is `failed` (never thrown; only a
  cancellation propagates). A corrected program gets a fresh `check`; the operator's 「使用專屬畫面」 switch
  is kept as it is at save time. The library card follows the plan's hash: a program that was only looked at
  keeps its picture (`thumb.plan` moves with the hash), a corrected one gets the server's CPU frame
  (`frameThumb`, round 25 m2) until the overview saves its key still again.
- **Shown**: one line under the key still and in the console's design tab (`reviewLine`), e.g.
  「看成品：設計師看過 3 張實際畫面後修正了一次。主歌的主角往外移了一點。」; while it works, the phase
  (`reviewPhaseLine`). `keyStillKey` ignores `review`, so a kept program's still is not rendered again.
- **Privacy and cost**: the frames show the lyric of their moment, which the design prompt already carries;
  nothing new leaves the server. About 1,200 input tokens per frame plus the scene prompt, and the answer
  (a short verdict, or a whole program). No frame, prompt or key is logged (one line per review: verdict,
  frames, saved).
- **Tests**: `src/lib/server/visual-review.test.ts` (the turn, the no-regression rule, the frames, the request,
  who may ask and how often, the lease, a program regenerated meanwhile, the route).
  `scripts/e2e-visual-review.cjs` runs it in a real browser against a production server and
  `scripts/claude-stub.cjs` (a stand-in for `POST /v1/messages`, set with `ANTHROPIC_BASE_URL`; it records the
  image blocks it received): the composer's program is never sent, Claude's is looked at once on its own, a
  reload does not pay again, the button asks again and a corrected program replaces the seen one, a refused
  turn is recorded.
- **Not done**: no live call against the real API here (the request rests on the SDK types and the stub); the
  manual claude.ai flow (no API key) has no way to show frames; a stale tab can still write an older program
  over a corrected one (last write wins, as for 「重新產生畫面」) — it is then not looked at again on its own;
  the review looks at stills, so motion (flicker, speed) is still judged only by the LED safety pass.

### Round 32: reference pictures for AI 背景圖

A generated still was made from words alone (genre, imagery, colour words). With Google Gemini the operator
can now send the band's own pictures along as style references, so the plate belongs to the band's world.

- **Which pictures** (`src/lib/ai-background.ts referenceCandidates`, used by the page and the server alike, so
  what the operator is shown is what can be sent): the first album cover (`collected`, `provenance.kind`
  "cover"), the mood board (`mergedMoodboard`: the band's, then the song's), a key visual, further covers; at
  most `MAX_AI_REFERENCES` (3). Left out on purpose: MV stills and live photos (people), logos (lettering),
  GIFs, and files over `MAX_AI_REFERENCE_BYTES` (2.5 MB: the server does not rescale images).
- **Consent**: a switch in the panel (`AiBackgrounds.tsx`, copy in `ai-backgrounds-model.ts`: `sentLine`,
  `referenceNote`, `referenceOutcome`), shown only when the status says `references: true` (the provider is
  Gemini) and there is a picture to offer. Off until the operator turns it on once; the choice is remembered on
  that computer (`localStorage`, `readReferencesPref`). The pictures that would go are shown under it, and the
  line above changes from 「只送出…文字描述」 to 「…以及下面 N 張參考圖」, with the caveat that a name printed
  on a picture goes with it.
- **Request**: POST `{ expectCalls, references?: string[] }` — the ids the page showed. The job
  (`ai-background-job.ts requestedReferences`, `loadReferences`) keeps only ids that are candidates right now,
  in the candidates' order, reads the files from storage (the band's mood board through `withBandAssets`), and
  leaves out any that is missing or unreadable (never a failed generation). The answer carries
  `referencesSent`; a still made with pictures gets the display tag 「參考樂團素材」 (`AI_REFERENCE_TAG`).
- **Provider** (`ai-background-provider.ts`): `GenerateRequest.references` (base64). Gemini's body is the text
  part, then one `inline_data { mime_type, data }` part per picture (the spelling of Google's generateContent
  REST example). With pictures the model order is `REFERENCE_IMAGE_MODELS`: Nano Banana 2.1 first — Google's
  guide calls the Lite model 「not optimized for multiple reference inputs」 — then Lite as the fallback; both
  are in the text-only models' price tier per still, the pictures add input tokens (a fraction of a cent).
  The output config is unchanged (one still, the output's aspect, 1K, thinking MINIMAL). OpenAI's request never
  carries pictures (`BackgroundProvider.references` false; its edit endpoint is not used). Logs count the
  pictures (`references=n`), never their bytes.
- **Prompt** (`designer/background-prompt.ts referenceBrief`): what each attached picture is (an album cover,
  a mood-board picture, a key visual), that only its visual language is taken (shapes, texture and grain,
  light, mood), and what may not be: its composition or subject, any lettering, logo, person or face, its
  brightness or colours — the plate's own tone rules decide those, since the compositor keeps only the still's
  tones and the words must stay readable. The text still names no title, artist or lyric.
- **Tests**: `ai-background-provider.test.ts` (the body, the model order and fallback, OpenAI untouched, logs),
  `ai-background.test.ts` (the candidates, the job, the route), `ai-backgrounds-model.test.ts` (the copy).
  `scripts/e2e-ai-background.cjs` gained the API-level checks (the stub records each request's pictures) and
  `scripts/e2e-ai-references.cjs` runs the panel in a real browser against the image stub.
- **Not done**: no live call against the real API here (the request rests on Google's documented example and
  the stub), so how much the pictures change a still is unmeasured; the operator cannot pick single pictures
  (all shown, or none); OpenAI gets no references; a cover larger than 2.5 MB is not offered.

### Round 33: 動態背景 (a generated still becomes a looping clip)

A generated still is one frame. With Google Gemini (16:9 and 9:16 canvases) the operator can turn each still
into a short clip that plays behind the song in its place: 「讓它動起來」 on the still's card in 設計總覽.

- **Model** (`src/lib/ai-background.ts`, `src/lib/types.ts Asset.motionOf`): the clip is its own asset —
  `kind: "video"`, `origin: "ai-background"`, `motionOf: <still id>` — one per still. `isAiStill` /
  `isAiMotion` tell them apart; `motionClipOf`, `stageMotionOf` (the clip when it is switched on) and
  `withoutMotion` are the lookups. Everything that counted or listed 「AI 背景圖」 now means stills
  (`aiStills`, `keptBackgrounds`, `backgroundsKey`); `stageAssets` leaves clips out, so neither the designer
  nor the section picker ever sees one. `coerceAssets` keeps `motionOf` only on a server-made video.
- **Provider** (`src/lib/server/ai-motion-provider.ts`): Gemini Omni (`gemini-omni-1.2-flash`;
  `GEMINI_VIDEO_MODEL` names another to try first) through the Interactions API over plain fetch.
  `POST /v1beta/interactions` with `input: [{ type "image", data, mime_type }, { type "text" }]`,
  `generation_config.video_config.task: "image_to_video"`, `response_format: { type "video", aspect_ratio,
  resolution, duration "8s" }` and `background: true`; the answer is an interaction id. `GET
  /v1beta/interactions/{id}` later answers `in_progress` or `completed` with the clip inline (base64) or as a
  `uri` (downloaded only from the API's own host, key in the header). Google documents background execution
  without naming the video model: a 400 that mentions `background` makes the provider send the same request
  without it and wait inside the request (the route has 300 s), and it stops asking for it. Resolution is
  720p; `AI_MOTION_RESOLUTION=360p` asks for the cheaper size. `clip-info.ts` reads an MP4's length and frame
  size from its `mvhd` / `tkhd` for the asset record (a WebM, or an unreadable file, falls back to what was
  asked for; the browser measures the real numbers again when it plays the file).
- **Job** (`src/lib/server/ai-motion-job.ts`, state in `ai-motion-state.ts`, stored as the project's private
  `aiMotion { calls, pending?, failed? }`): two requests, because a clip takes minutes.
  `startMotion` — one atomic write checks `expectCalls`, the limits (`MAX_AI_MOTION_CALLS` 4 per song, one
  clip pending at a time, a design, not processing, not a square canvas), counts the call and records
  `pending` with the request's lease; the still's bytes and `designer/motion-prompt.ts` go to the provider;
  the interaction id is recorded. `checkMotion` — takes the pending clip's lease (one fetcher at a time),
  asks the provider, and stores the clip when it is there (`asset-routes.ts buildGeneratedMotionAsset`,
  replacing an older clip of the same still and deleting its file; the same write clears `pending`).
  A start whose request died before the provider answered, and a clip that has not arrived after 30 minutes
  (`MOTION_GIVE_UP_MS`), are given up on the next check.
- **What is counted**: the call is given back only when nothing was produced — a refused start (bad key, no
  quota, rate limit, no such model, a blocked request), an interaction that ended `failed` / `cancelled` /
  `incomplete`, a still whose file could not be read. It stays counted when a clip was made but could not be
  used or stored, and whenever the outcome is unknown (a timeout, a connection that broke after the request
  left, a start that died, a clip that never arrived, an interaction that is gone). Google does not document
  how failed generations are billed; this is the cautious reading, and the page says which case it was.
- **Prompt** (`designer/motion-prompt.ts`): how the picture may move, nothing about the song — keep exactly
  this picture, a locked-off camera, one continuous shot, end near the start, the lyric zone stays dark and
  still, no flashes, no text or people; the pace follows the still's place in the song (calm, building, peak).
- **Stage** (`src/lib/stage/media/background.ts motionTime` / `motionSeam` / `motionDuration`,
  `src/components/stage/MotionBlend.ts`): the clip's pixels take the still's place in the same compositor
  path, so every round-30 rule still holds (luma only, re-tinted, capped, cleared under the words, only
  through the LED safety pass). The clip loops on a clock; a generated clip does not end where it starts, so
  for `MOTION_SEAM_SECONDS` (0.6 s) on each side of the loop point it is dissolved into its still, which is
  the frame it was made from — the loop reads as a breath, not a cut. A clip that is loading, seeking or
  failed is the still. Live (`StageEngine.backgroundPixels`): the scene clock drives it, so 凍結 holds it
  with the scene; only clips of held stills are loaded; `data-stage-motion` on the stage root says "clip" or
  "still" for the frame. Export (`OfflineStage.backgroundPixels`): the exact frame at `motionTime(song time)`
  through `ExactMedia`, so the same time renders the same frame. Single-frame renders (key still, style
  frames, 看成品 frames) ignore clips (`withoutMotion`).
- **Asset rules**: `removeAsset` takes a still's clip with it and abandons a clip being made for it; a PATCH
  keeps a clip a video with its `motionOf` and the labels 「AI 生成」「動態背景」; `stageOff` on the clip is the
  「動態」 switch (the still stays).
- **Operator UI** (`src/components/process/AiBackgrounds.tsx` `StillCard`, `useAiMotion.ts`,
  `ai-motion-model.ts`): the card's third row is the offer, the wait (「製作動態中・已等 1 分 20 秒」), or the
  「動態」 switch with delete; the thumbnail previews the clip (muted, looping, not for
  `prefers-reduced-motion`). The press is confirmed with what it buys (`motionConsent`: length, size, 「大約是
  十幾張背景圖的價錢」, what counts, what is sent). While the status has `pending`, the hook posts
  `/ai-motion/check` every 8 s, also after a reload or from another tab; a failure is told once on the page.
  素材 lists a clip as 「動態背景」.
- **Tests**: `src/lib/server/ai-motion.test.ts` (the model helpers and the seam, `clipInfo`, the prompt, the
  provider's request, fallback, statuses and billing flags, the job's quota, leases, refunds, replace and
  cascade delete, the routes, cloud storage), `src/components/process/ai-motion-model.test.ts` (the card
  states and the copy). `scripts/image-stub.cjs` plays the Interactions API (fixtures
  `fixtures/visuals/motion.webm` / `.mp4`), and `scripts/e2e-ai-motion.cjs` runs the whole flow in a real
  browser: the confirm, the request the stub received, the wait across a reload, the stored clip and its
  preview, the live stage flag and 凍結, the export's clip frame and loop-point frame, a refused generation,
  cascade delete, a 390 px screen.
- **Not done**: no live call against the real API here. The request follows Google's documented Interactions
  shape as read in December 2026; whether Omni accepts `background`, how long a clip takes and how a failed
  generation is billed are not documented and unmeasured. The model always generates sound (the players are
  muted; the file keeps the track). A square canvas gets no clip. Only Gemini; the clip is not conditioned on
  an end frame, the dissolve to the still makes the loop. The LED flash limiter measures the composited
  frame as before, so a clip that flashes despite the prompt is limited like any other content, but it has
  not been tried with a real generated clip.

### Round 34: 場地模擬 (the song in a 3D model of the hall)

`/p/[id]/venue` shows the song's real stage picture on the screen of a 3D model of the venue, from any seat.
The first (and default) hall is 臺大第一學生活動中心 怡仁堂.

- **The picture is the real stage, not a copy.** `src/components/venue/VenueSim.tsx` mounts the same
  `StageView` the projection window uses (scene, lyrics, type layer, LED safety pass) on a local store that
  publishes like the console, and lays that element on the screen's rectangle with a CSS `matrix3d` computed
  from the hall's camera (`src/lib/venue/mat4.ts elementMatrix`: viewport × view-projection × the rectangle's
  model matrix, z dropped). The hall is a WebGL2 canvas on top (`VenueRenderer.ts`): it draws everything
  opaque, then writes alpha 0 where the screen's quad is the nearest surface, so the stage shows through
  exactly there and anything in front (the band, heads, the curtain's edge) covers it by depth. On the
  premultiplied canvas a colour with alpha 0 adds light to what is underneath: room light on a projected
  picture (`uVeil`: house lights squared, plus a share of the stage wash; an LED wall takes 12 % of it) and
  the beams crossing the screen are drawn that way. No new dependency: the hall is raw WebGL2, three programs.
- **Light.** A dim house level, the screen as a soft area light in the picture's own mean colour (the page
  reads the stage's canvas into a 16 × 9 probe a few times a second, in the same animation frame the stage
  drew it), and the stage wash in the current section's `colorway[1]` / `colorway[2]`, as lit surfaces and as
  additive cones. Flat shading, no shadows.
- **The hall** (`src/lib/venue/`): `types.ts VenueSpec` (metres; origin on the front floor at the middle of
  the front wall, +z into the house), `model.ts` (pure: `buildVenue` → triangles, `seatsOf`, `floorAt`,
  `screenRect`, `venueViews`, `eyeAt`, `viewing`, `fixturesOf`), `venues.ts`. `yiren-hall.ts` is 怡仁堂 from
  the venue office's as-built plan (竣工圖 2016/12/06, 1/120), equipment list and briefing deck
  (active.ntu.edu.tw): the stage's plan dimensions (1100 / 842 / 725 cm), every seat (288 = 87 + 121 + 80,
  the short front row on the left, no front row on the right where the wheelchair space is), the control
  desk (380 × 150 cm), the 270-inch 4:3 electric screen and the XGA 8,200 lm projector. No published source
  gives a height: the stage's (≈ 0.68 m, four risers), the opening's (≈ 4.8 m), the ceiling's (≈ 6.2 m) and
  the rake (≈ 17 cm a row) are read off the office's photographs. `VenueSpec.facts` lists every number with
  its source link or `estimated: true`; the panel shows the list and the caveat.
- **What follows from the sourced numbers.** A 16:9 picture on the 4:3 screen is 5.5 × 3.1 m with fabric
  showing above and below (`screenRect` centres it), and the projector gives it 1024 × 576 pixels: in
  projection mode the stage element is exactly that many pixels wide (`rect.pixels`), so the softness on the
  screen is the projector's. An LED wall (the other screen kind) is the picture itself at 1280 px, any width
  up to the opening.
- **Looking.** Seven views (`venueViews`: seats front / middle / back / side, the control desk, the stage
  looking out, an overview); a click on the plan (`VenueMap.tsx`, SVG, arrow keys on the marker) sits the
  viewer in the nearest seat or stands them in an aisle or on the stage; drag turns the head, the wheel zooms.
  The camera eases to its target (a jump for reduced motion). The viewer's own seat is left empty. The
  readout gives the distance to the picture, that distance in picture heights with AV practice's 4 / 6 / 8
  rule of thumb (detail / ordinary text / large type only), and the letter height that subtends 20 minutes of
  arc.
- **Operator's setup** (`VenueSetup`): screen kind, picture width, the screen's height above the boards,
  house lights, stage lights, the band (a five-piece in silhouette: where they stand in front of the screen
  shows what the lyrics lose) and the audience.
- **Playback.** A local clock like the stage lab's, opened two seconds into the first chorus; the song's
  audio follows it and leads while it is really running (a stalled or blocked sound is ignored).
- **Tests**: `src/lib/venue/venue.test.ts` (the camera and the CSS matrix against projected corners, the 288
  seats and their blocks, no overlap, the floor, the letterboxed picture and its pixels, the views, the
  click-to-sit rules, the mesh: finite, inside the building, deterministic). `scripts/e2e-venue.cjs` runs the
  page in a real browser: the link from 設計總覽, the stage on the screen, the seats' distances, the plan,
  house lights washing a projected picture out and an LED wall keeping its blacks, the sourced / estimated
  list, playback, a 390 px screen.
- **Not done**: no site measurement, so every height is an estimate and the drawing itself says the site
  governs; the rear wall's shallow V, the stepped ceiling and the side galleries are simplified; the two
  flat displays beside the opening are drawn dark (what they show is not published); no shadows and no real
  photometry (the wash-out of a projected picture is a model, not a measurement of this projector on this
  screen); frame rate on a real GPU is unmeasured (the test machine renders in software); one hall only,
  chosen by `?venue=`, with no editor for adding another; the view does not follow a running console.

### Cloud mode (Vercel)

Vercel functions have a read-only, ephemeral filesystem (except `/tmp`), no shared memory between
requests, ~4.5 MB request bodies and at most 300 s per request (Hobby + Fluid compute). Cloud mode
keeps every contract above and changes only where things are kept and how long work is driven.

- **Mode** (`src/lib/server/store/mode.ts`, resolved from the environment on every call, never at
  import, so `next build` needs no variables): `cloud` when `BLOB_READ_WRITE_TOKEN` and a database URL
  (`DATABASE_URL`, `POSTGRES_URL`, `DATABASE_URL_UNPOOLED`, `POSTGRES_URL_NON_POOLING`) are set, or
  `LIVELYRICS_STORAGE=cloud`; `unconfigured` on Vercel (`VERCEL=1`) without them: every storage call throws
  `StorageError("unconfigured")` → 503 JSON in Chinese naming what to create, and the home page shows
  `StorageSetupNotice` (server-rendered from `resolveStorageConfig`); otherwise `local`
  (`LIVELYRICS_STORAGE=local` forces it). `isCloudStorage()` / `storageMode()` in `store/index.ts`.
- **Stores** (`src/lib/server/store/types.ts`): `DocumentStore` (projects, bands, shows by kind + id,
  atomic read-modify-write, create with a fresh id, list with a stored summary) and `FileStore` (place,
  remove, serve, inspect). `storage.ts` / `band-storage.ts` keep the domain logic (coercion of old
  documents, summaries, cascades) for both modes on top of `docs()` / `files()`.
  Local: `local-docs.ts` + `local-files.ts` (the previous behaviour, same files and locks). Cloud:
  `sql-docs.ts` on a `{ query(text, params) }` client (`neon.ts` wraps `@neondatabase/serverless`
  `neon(url).query`; tests use PGlite) with one table created on first use:
  `livelyrics_docs(kind, id, data json, summary json, version, created_at, updated_at, PRIMARY KEY (kind, id))`
  (`json`, not `jsonb`: key order and exact text are kept). Updates are optimistic: read `version`,
  `UPDATE ... WHERE version = $n`, retry the mutate on a conflict (the HTTP driver has no interactive
  transactions); `update` never recreates a deleted document. `summary` holds the library record so
  the list does not download every analysis. Files: `blob-files.ts` (Vercel Blob, a **Public** store).
- **Uploads** go browser → Blob, never through a function. `src/lib/upload-policy.ts` (shared): targets
  `audio` / `project-asset` / `band-asset`, pathnames `audio/song.<ext>`, `projects/<id>/asset.<ext>`,
  `bands/<id>/asset.<ext>` (Blob adds a random suffix), types, limits (audio 200 MB, assets 500 MB),
  multipart above 16 MB. `src/lib/cloud-upload.ts` (browser, loaded only in cloud mode) sniffs the type
  from the first bytes with the server's rules, then `upload()` with progress. `/api/blob/upload`
  (`src/lib/server/blob-upload.ts`) re-checks the `clientPayload` (target exists, pathname = prefix + type,
  declared size and sniffed type within the policy) and signs a token bound to that pathname, content
  type and size with `addRandomSuffix`. No upload-completed callback: the browser then registers the
  blob with the existing create / asset routes as JSON; the route `inspect`s it (a blob of this store,
  under the target's prefix, `head` for size and type, the first 64 bytes by a Range GET) and sniffs the
  magic bytes again; a file that fails is deleted. Deleting a project, an asset or a band deletes its
  blobs (failures are logged, never block the document change).
- **Serving**: the audio / asset GET routes answer 307 to the public blob URL (`Cache-Control: private,
  max-age=3600`; blob URLs never change). Blob's CDN answers Range (206) and sends
  `Access-Control-Allow-Origin: *` on GET / 206 / 404; OPTIONS answers 405, so only requests without a
  preflight work cross-origin (media elements, plain `fetch`). Rule: **every `<audio>` / `<video>` /
  `<img>` / `new Image()` that loads a stored file sets `crossOrigin="anonymous"`** (console audio,
  lyrics editor audio, `MediaSources`, `ExactMedia`, asset thumbnails), so WebGL textures, Web Audio and
  the export's canvas readback stay CORS-clean after the redirect. `LIVELYRICS_BLOB_DELIVERY=proxy`
  streams the blob through the function instead (forwards Range / If-Range / If-None-Match).
  Under Next's fetch an awaited `cancel()` of a response body can stay pending; `blob-files.ts` never
  awaits one.
- **Pipeline** (`pipeline.ts`): the in-memory run registry cannot work across instances, so the page
  drives the run: `src/lib/process-runner.ts` `runStepwise` sends one POST per step
  (`ProcessRequest.run = { id, steps }`, `steps` = the one step), each an SSE stream bounded by
  `maxDuration = 300`. `claimCloudRun` records `Project.pipeline` (`PipelineRecord`: run id, steps,
  current step, results, failed step, instruction, arc) atomically and refuses (409
  `PipelineBusyError`) while a fresh step of the run or another fresh run is recorded; `runCloudSteps`
  saves each step's result on the project, then the record. The request keeps running after a client
  disconnect via `after()`. Budgets: Claude gets `CLOUD_DESIGNER_BUDGET_MS` (250 s, then
  `ClaudeTimeoutError` → the offline designer finishes the step), the step stops at 285 s, a record
  untouched for `CLOUD_STALE_MS` (330 s) is stale (`withLiveStatus` reports `CLOUD_STALE_ERROR`). A
  refreshed process page (`attachOnly`) continues between steps, polls a running step
  (`GET /api/projects/<id>` every 3 s) and shows 重試 for a stale or failed one (`retryFrom` the record).
- **Band jobs** (`src/lib/server/jobs.ts`): 從作品產生視覺聖經 and 整場弧線 record `Band.bibleJob` /
  `Show.arcJob` (`JobState`) while they run (409 for a second one, `maxDuration` 300, the same Claude
  budget), clear it with the result, keep `{ status: "error" }` on failure; GET reports a job older than
  `JOB_STALE_MS` as failed. The bible editor and the show page poll while one runs
  (`src/components/band/use-job-polling.ts`).
- **Password gate** (`src/proxy.ts`, Next 16 proxy = middleware, Node runtime; `src/lib/server/auth.ts`):
  only with `LIVELYRICS_PASSWORD`. Cookie `livelyrics_session` = `v1.<issued>.<HMAC-SHA256>` with an
  HKDF-derived key (no password or secret stored, 30 days, httpOnly, SameSite=Lax, Secure on https and
  localhost, constant-time compare). Unauthenticated API → 401 JSON, pages → `/login?next=...`. Public: `/login`,
  `/api/auth/*`, `/_next/static`, `/_next/image`, `/favicon.ico`.
- **Tests**: `store/testing/pglite.ts` (the SQL store on PGlite), `store/testing/fake-blob.ts` (in-memory
  Blob API with Range and the CORS header), `store/neon.test.ts` (the real Neon driver against an emulated
  SQL-over-HTTP endpoint), `cloud-storage.test.ts`, `blob-upload.test.ts`, `pipeline-cloud.test.ts`,
  `jobs.test.ts`, `auth.test.ts`, `src/proxy.test.ts`, `src/lib/process-runner.test.ts`.

### Round 35: 後製 (one finish over every frame)

A flat procedural shape reads as a drawing. The same shape with light spilling off it into the dark beside
it, and one tone curve over the whole frame, reads as something lit and photographed. Round 35 adds that
finish to every frame of the stage, the preview and the export; it costs nothing per song and needs no key.

- **Where it sits.** `StageRenderer.renderLayers` (`src/lib/stage/gl/renderer.ts`): scene, transition,
  media and the AI 背景圖 are drawn into target 10 (the picture), the finish composes it into the target the
  type pass reads, then the type pass (with its legibility guarantee) and the LED safety pass run as before.
  So the words are never blurred or graded, the type pass measures the finished picture, and the flash
  limiter and the brightness cap still have the last word.
- **Passes** (`src/lib/stage/scenes/finish.ts`): `finish-down` (picture → quarter size, keeping light above
  a soft knee `FINISH_KNEE`, linear light stored as a square root), `finish-blur` (separable 9-tap Gaussian
  in 5 bilinear fetches, two rounds at one-texel spacing: the glow), the same on a sixteenth-size copy (the
  mist), then `finish-compose`. Ten small passes and one full-resolution pass per frame.
- **Only light a pixel lacks is added.** Compose adds `max(blur − own, 0)`, as a screen. A halo comes off a
  lit shape into the dark next to it; a flat field (and the flat-grey legibility probe) is left exactly as
  it was. An earlier version added the blurred light everywhere, which lifted every evenly lit area and
  left the lyric box as a visible darker rectangle; `finish.test.ts` pins the flat-field rule.
- **Busy light backs off.** The spread is divided by `1 + FINISH_DENSITY ×` the wide blur's luma, so a
  bright, busy frame is lifted less than a lone shape in the dark (orbits: mean luma 52 → 54 instead of 59).
  Known limit: a field of small lights (city pop's windows) still gets a haze between them, because a glow
  wider than the gaps fills them whatever its strength; the skyline's silhouettes come out softer.
- **Black stays black.** Under `FINISH_FLOOR` (linear luma) the spread fades to nothing. The display is
  gamma-encoded, so the faint tail of the wide blur (0.002 linear) lifted black by about ten levels across
  the frame; `e2e-venue`'s LED-wall check caught it.
- **The grade.** A toe deepens tones below about 0.5, the shadows lean to the look's ground colour, the
  spread light leans to the look's accent (`leanOf`: luma 1, neutral for grey or black, no channel past
  `LEAN_MAX`), saturation +10 %, and a ±0.5/255 dither against banding. The bright end is not touched.
- **The words.** Inside the lyric box (`mediaLyricBox`, feathered by `FINISH_FEATHER`) the added light is
  taken out: all of it for DOM lyrics, 70 % for the type layer, which keeps its own contrast.
- **Per frame** (`src/lib/stage/finish.ts`): `finishFor` builds a `FinishDraw` from the look's colorway and
  the section's energy (a chorus spills a little more light); `finishBetween` blends two looks along a
  section change so the light never steps. The live engine eases the energy (0.6 s); the export uses the
  frame's own look, so it is deterministic.
- **Until it compiles** the frame goes out unfinished (the three programs compile lazily like every other;
  `prewarmFinish`, and `ensureReady` waits for them in the export).
- **Switch.** `ProjectOutput.finish` (`false` = off, absent = on; `normalizeOutput` stores only `false`),
  PATCHed through `output`, 「畫面後製」 in the console's output settings. The console saves its whole
  output, and a patch without `finish` means "keep", so it sends `outputPatchOf(output)` (the on state
  spelled out); without it, turning the finish back on never reached the server. The stage root carries
  `data-stage-finish` = `on` | `pending` | `failed` | `off`. `/stage-lab?finish=0` for before / after frames.
- **Checks.** `src/lib/stage/finish.test.ts` (parameters, lean bounds, section blend, compose invariants,
  flat field, the floor, clearance, shader and mirror constants in step, the output switch and its save
  round trip) and `scripts/e2e-finish.cjs` (the finish changes the frame beyond the frame-to-frame noise,
  an evenly lit frame is not lifted, 全黑 stays black, the console switch stores and applies and survives
  a reload). Legibility on demo, ballad, city pop and folk, the same songs with the finish on and off:
  44 / 45 lines both ways (the one miss is the same line, an `echo` line of the folk song, and reads worse
  with the finish off); over the other 44 the contrast is 0.2 : 1 higher on average with the finish on.
- **Not measured.** Frame-rate cost on a real GPU (the container renders on SwiftShader). The effect is
  deliberately restrained: it does not turn flat vector shapes into textured material by itself.

### Round 36: AI 背景圖 as the main picture (主畫面), and 請設計師挑一張

Round 30 to 35 kept a generated still as a dim texture: only its tones, re-inked in the look's colours,
capped at luma 0.16. That is safe, and it cannot carry a frame. Round 36 lets a song choose the other
role: the still is the main picture outside the words' box, and the procedural scene rides on it.

- **The choice.** `ProjectOutput.backdrop` (`"plate"`; absent = the texture, so nothing changes for an
  existing song). PATCHed through `output` (`backdrop: "texture" | "plate"`), spelled out by
  `outputPatchOf` like `finish`. 「背景圖在舞台上的份量」 in the AI 背景圖 panel
  (`src/components/process/BackdropRole.tsx`). `/stage-lab?plate=1|0` overrides it for frames.
- **Compose** (`behindScene` in `src/lib/stage/scenes/media.ts`, `uBackgroundPlate` 0..1): the still's own
  tones × `PLATE_GAIN`, half its own colour and half the look's (`PLATE_OWN_COLOUR`; primary in the mids,
  accent in the lights), capped at `PLATE_LUMA_CAP` (0.55 before the LED cap). The scene is dimmed to
  `PLATE_SCENE` where the plate shows; a scene pixel darker than the plate is lifted to the plate's luma
  and never past it (the texture's monotonic rule). Known limit: the scene has no alpha, so the dark
  parts of a scene shape let the plate through.
- **The words.** Nothing of the plate inside the words' box (the same box and attack as the texture), then
  back over `PLATE_FEATHER` (0.22 of the frame's height, measured as a rounded distance), so the dark
  around the words is not a rectangle. The type pass's own guarantee and the LED safety pass are unchanged
  and still run after it.
- **Gate, choice by section, fades, motion clip, clearance timing**: the texture's (`background.ts`). The
  live stage eases a change of the setting (`stepPlate`, `PLATE_EASE_SECONDS`); the export uses the stored
  value. `backgroundsKey` carries the choice (and the 後製 switch), so key stills and style frames re-render.
- **What is asked for.** `backgroundPrompt(…, { plate: true })`: a complete low-key picture with depth in the
  look's three colours, and a calm, darker, low-detail place where the words sit (`plateComposition`),
  instead of a near-black ground with a few light shapes. The privacy and safety lines are shared.
- **Who draws it.** For a plate Gemini starts from `PLATE_IMAGE_MODELS`: `gemini-nano-banana-3` (GA
  2026-12-08), then the two same-tier models. Per 1K still the price is the same ($0.0336); its input is
  $1.50 per million tokens instead of $0.25 and its thinking is billed, so it is sent `MINIMAL` like the
  others. Its default output is JPEG (the provider already sniffs the bytes) and thought parts may carry
  images (already skipped). Facts from Google's model, pricing and image-generation pages, read
  2026-12-18; no live call was made. The texture keeps the cheapest model. Quota and the one-image-per-press
  rule are unchanged.
- **Checks.** `background-words.test.ts` runs the plate branch of the real GLSL on the CPU (nothing inside
  the padded box over any still, legibility.cjs's behind-the-words metric over the busiest still, the cap,
  the rounded falloff, monotonic over the scene); `background.test.ts`, `output.test.ts`,
  `ai-background-provider.test.ts`, `ai-background.test.ts` cover the steps, the setting, the model order
  and the prompt; `scripts/e2e-plate.cjs` runs the panel, the two requests and the stage in a browser.
- **請設計師挑一張** (advisory). With two or more kept stills and a Claude key, the panel offers one Claude
  call that looks at the kept stills and answers `{ best, verdicts: [{ id, keep, note }], summary }`
  (`POST /api/projects/[id]/ai-backgrounds/pick`, `maxDuration` 150; job
  `src/lib/server/ai-background-pick.ts`, prompt and strict parser
  `src/lib/server/designer/background-pick.ts`, state `ai-background-pick-state.ts` stored as
  `aiBackgroundPick`, UI `src/components/process/DesignerPick.tsx`).
  - Nothing is switched and no image is generated: it does not touch the image quota. 「只用推薦的這張」 uses
    the existing 用在舞台 switches and is reversible.
  - Gate: 看成品's (a Claude key, `LIVELYRICS_VISUAL_REVIEW` not off), same-site POST, a plan, not
    processing, no still being generated, a self-expiring lease. Refusals are 409; a Claude failure is 502
    and stores nothing.
  - Sent: the stills' stored bytes under their asset ids (a still over 3.5 MB or of another type is skipped
    and named), and a summary of the plan's key visual (concept, mood, motifs, palette, canvas shape) with
    the song's own words taken out (`privateWords`: title, artist, band, album, lyric lines and phrases,
    quoted lyric words). It is told whether the stills are the dim texture or the main picture
    (`PickBrief.plate`). Never the lyrics.
  - The answer is stale once the set of kept stills (ids and files) differs from the one it was about
    (`pickIsCurrent`); a stale answer is not shown as current.
  - `scripts/e2e-designer-pick.cjs` (against `claude-stub.cjs` and `image-stub.cjs`) and
    `ai-background-pick.test.ts`. No real Claude answer has been seen.
- **Not verified.** No real generated picture has been seen in either role: the frames were judged with
  procedural stand-ins and the stub's busy still. The plate's numbers (cap, colour mix, scene dim) are a
  first setting to revisit once real stills exist.

### Round 37: a seamless loop for 動態背景 (the still as the first and the last frame)

Round 33's clip starts on its still and ends wherever the model leaves it; the stage hides the jump by
dissolving to the still for 0.6 s on each side of the loop point, which reads as the picture breathing
out every eight seconds. Round 37 asks the model to come back to the still by itself.

- **The request** (`src/lib/server/ai-motion-provider.ts`): with `loop` the still is in `input` twice.
  Google's reference for `image_to_video`: 「The first image defines the starting frame, and the optional
  second image defines the ending frame」, 3 to 10 seconds (ours: 8). There is no field for the roles; the
  order sets them. Google's own Omni skill passes the same image twice for a loop and adds
  `LOOP_SENTENCE` to the prompt, so the provider does the same. Read on 2026-12-18 from Google's Omni,
  Interactions and pricing pages and its `gemini-skills` repository; no live call was made.
- **Fallback.** A 400 that classifies as a malformed request is answered once with the single first
  frame and the plain prompt (a 4xx is not billed, so nothing is counted for the refusal). The start's
  answer says which request was accepted (`MotionStart.loop`).
- **What is stored.** `MotionPending.loop` while the clip is made, then `Asset.motionLoop` on the clip
  (server-set like `motionOf`: `coerceAssets` keeps it only on a generated clip, a PATCH can neither set
  nor clear it).
- **On stage.** `motionSeam(time, duration, loop)`: a looping clip dissolves through its still for
  `MOTION_LOOP_SEAM_SECONDS` (0.25) instead of `MOTION_SEAM_SECONDS` (0.6). The short dissolve stays:
  a model's "same frame" and a video codec's are not the stored still to the pixel. Live stage and
  export share it; at the loop point the export frame is still exactly the still.
- **The prompt** (`motionPrompt(index, shape, { loop, plate })`): for a loop, cyclic movement that eases
  back to where it began; for a round 36 plate, the words' zone is described as calm rather than as
  near-black and empty. No control strings (Google warns against `<FIRST_FRAME>` and the like).
- **Price.** Unchanged: video is billed by its seconds of output ($0.07 per second at 720p, $0.023 at
  360p, Gemini price list). The second image is a few input tokens.
- **Panel.** The confirmation says the still is both ends of the clip and what happens when the model
  takes one frame only; each clip's row says 「無縫循環」 or 「循環點淡回原圖」
  (`data-ai-motion-loop`). A clip made before this round is the second kind until it is made again.
- **Checks.** `ai-motion.test.ts` (the two-frame body, the one-time fallback and what is not retried, the
  prompt, the pending record, the asset marker and its guards, the seam), `scripts/e2e-ai-motion.cjs`
  (33 checks: the stub receives the same still twice; a refused two-frame request is retried once and
  counted once).
- **Not verified.** Whether a real clip returns to the still cleanly, and how good the movement is with
  both ends pinned. Background execution is still undocumented for this model; the round 33 fallback
  (waiting inside the request) covers it.

### Round 38: 歌名字卡 and five display faces (and why no image model draws the words)

The plan was "title cards from an image model that is good at text, plus licensed display fonts". Both
halves were checked against the vendors' own pages (read 2026-12-19) before anything was built:

- **No image model is trusted with Traditional Chinese.** Ideogram's own guide: 「Non-Latin scripts, such
  as Arabic or Chinese, render less reliably than English… Keep non-Latin text to a word or two」. Recraft
  documents no Chinese support (its V3 `text_layout` takes Latin, Greek and Cyrillic capitals only).
  Nano Banana 3 names no language for its text rendering and lists `zh-CN`, not `zh-TW`. One wrong stroke
  in a song's title on a venue wall is not acceptable, so no model draws the words. (Ideogram's API terms
  would also require a "Powered by Ideogram" credit.)
- **A web-font subscription does not cover this app.** justfont's licence: 「不得將本授權標的用於多人使用之
  軟體服務中」; Arphic's forbids installing on a server; Adobe Fonts bars 「hosting Web Fonts or Web Projects
  for your own customers or clients」. Rendering on behalf of customers needs a negotiated licence with each
  foundry. The SIL Open Font License 1.1 covers web embedding, projection, video and commercial bundling
  with no further permission (OFL FAQ 1.1: 「video titling, signage… No additional license or permission
  is required」), so every face here is an OFL face from Google Fonts, self-hosted by `next/font`.

What was built instead:

- **歌名字卡** (`src/lib/type/title-card.ts`). The song's title, set as a card during the intro. It is one
  synthetic lyric line (`TITLE_CARD_LINE_ID`; the artist rides as its second-language line) composed by the
  song's own type system with the `title-card` recipe, so it is drawn with real fonts in the song's
  typographic voice, through the same painter, legibility guarantee, plate clearance, 後製 and LED safety
  pass as a sung line. Nothing leaves the server and nothing is paid for.
  - When: from `TITLE_CARD_IN` (0.8 s) until `TITLE_CARD_GAP` (1 s) before the first timed line, for at
    most `TITLE_CARD_HOLD` (8 s); none when that is under `TITLE_CARD_MIN` (2.5 s), when there is no
    title, or when the title is over `TITLE_CARD_MAX_CHARS`. A song cued live shows it for its first
    seconds and the first cue replaces it. 歌詞顯示 off hides it like any line.
  - Size: the largest of `TITLE_CARD_SCALES` whose drawing stays inside the lyric safe area (found once
    per layout by `TypeLayer.composeTitleCard`).
  - Wiring: `TypeLayer.frame` takes the card as the current composition when no line is current (index
    `TITLE_CARD_INDEX`); `StageEngine.updatePresence` and `OfflineStage` count it as words on screen, so
    the still, the plate and the finish clear it. The export draws it (same layer, song time).
  - Setting: `ProjectOutput.titleCard` (`true` only; absent = no card, so existing songs do not change),
    patched through `output` and spelled out by `outputPatchOf`. 「歌名字卡」 in the console's output
    settings, with a line that says when the card shows for this song or why it cannot (`titleCardNote`).
    `/stage-lab?titlecard=1|0` for frames.
- **Five display faces** (`src/lib/fonts.ts`, `font-meta.ts`, `schema.ts` `FONT_IDS`): WDXL Lubrifont TC
  (condensed poster), LXGW Marker Gothic (marker pen), Chiron GoRound TC (rounded, 200 to 900), Chocolate
  Classical Sans (classical gothic), UoqMunThenKhung 宇文天穹 (calligraphic Ming). Each covers all 5,401
  Big5 level-1 characters (measured on the repository's font files); a rarer character falls back to
  思源黑體 (`fontStack` now appends it for every other CJK face). Offered to the designers through
  `FONT_CATALOG` and each voice's `fontsOk`; a voice's default pair is unchanged, so existing designs do
  not move. Google Fonts has no brush or pixel face with Traditional Chinese coverage, and its Japanese
  display faces miss 12 to 17 % of common Traditional characters, so none of those was added.
- **Build cost.** Twelve CJK families are about 1,600 font slices (79 MB of static media). Behind this
  container's proxy the build retried several hundred slice downloads and finished; a build that cannot
  reach fonts.gstatic.com fails, as before.
- **Checks.** `src/lib/type/title-card.test.ts` (17: the setting and its save round trip, the text, the
  window, the composition's real glyph boxes at every scale, the faces' registry, fallback and voices);
  `scripts/e2e-title-card.cjs` (23: the console switch, the card inside its window only, the export, each
  of the five faces loaded and drawing the card); `scripts/legibility.cjs` now measures the card as line
  -1 (four songs over the stub's busy still as the main picture: 10.8 : 1 or better).
- **Not done.** A model restyling the app's own correct glyphs (a mask or an edit) could add texture to a
  card without risking the characters; it would be a paid step with a per-card check, and is left for
  later. No calligraphy or pixel face.

### Round 39: 字卡質感 (an image model gives the title card's letters a material; the letters stay the font's)

Round 38 left this open: a model may not draw the words, but it can restyle the app's own correct glyphs.
This round builds that, with the correctness carried by a mask instead of by trust.

- **How the characters stay correct.** The model never draws what the audience reads.
  1. The browser renders the card's real glyphs with the stage's own type layer (`TypeLayer.titleGlyphs`,
     `src/components/process/title-glyphs.ts`): the settled layout, the ink plate only, white on black, in
     the size Gemini answers in for the output's shape (`TITLE_GLYPH_SIZE`: 1376×768, 768×1376, 1024×1024).
  2. The server sends that picture with a restyle prompt (`designer/title-material-prompt.ts`) and stores
     the answer as a generated asset that names the layout it was made for (`Asset.titleCard`, server-set).
  3. The type pass (`src/lib/stage/scenes/type.ts`) samples the picture by frame uv (`uMaterial`,
     `uMaterialK`) and uses it only as **the colour of the ink plate**. Coverage still comes from
     TypePainter's plates, so a stroke the model changed, moved or invented is not drawn; where the model's
     picture is black (its surround, or lettering that drifted off the real glyphs) the plain lyric colour
     shows. `material.test.ts` asserts that the material never enters a coverage value.
- **The legibility guarantee still holds, exactly.** A material has darks. `materialFloor` is the darkest
  fill allowed: the ink at `MATERIAL_FLOOR` (0.55, linear light), brought back towards the ink until it is
  still a light ink and can reach the target over black. While a material is on, the picture under the
  card is attenuated for that floor (`inkRef`) instead of the plain ink, and `materialInk` lifts any fill
  towards white until it **leaves the wall** at least as bright as the floor. Everything is decided after
  the safety pass' shoulder and cap, because a saturated fill loses more there than a grey of the same
  luminance (the first version clamped before the shoulder and a unit test found 4.4 : 1; output luminance
  is concave along a line in linear light, so the chord's fraction always reaches the luminance asked
  for). A dark ink (a light look) is only shaded by the material, never lighter, with no hue. The CPU
  mirrors are in `legibility.ts` (`materialIsLight`, `materialFloor`, `materialInk`).
- **One layout, one material.** The layout key (`titleLayoutKey`, `src/lib/title-material.ts`) is a hash of
  the card's composition key: the text, the font ids, the type system, the canvas, the safe area and the
  chosen scale — not the resolved CSS family names, which change with every build. `TypeLayer` reports it
  as `TypeDraw.card` while the card is all the type on screen; `StageEngine` and `OfflineStage` attach
  `TypeDraw.material` only when the song's material names that key and is switched on. A changed title,
  artist, font or canvas shows the plain card (`data-stage-title-material="stale"`), and the panel says so.
- **Cost and concurrency are the stills'.** `POST /api/projects/[id]/title-card`
  (`src/lib/server/title-material-job.ts`, `maxDuration` 150) takes `{ glyphs, layout, material,
  expectCalls }`, uses the AI 背景圖 lease (one image request per song at a time) and its lifetime call
  counter (`MAX_AI_BACKGROUND_CALLS`), with the same refund rule. A song keeps one material: the new one
  replaces the old in the same write, so it never takes one of the three stills' places (`isAiStill` and
  `isStageBackground` exclude it; `isTitleMaterial`). The picture must be a PNG of exactly the output
  shape's size; a stale count, another size, a JPEG, an unknown material, a malformed key and another site
  are refused before anything is counted. Only a provider that takes a picture can restyle one
  (`AiBackgroundStatus.material.supported`: Google Gemini), and the request goes to the plate models
  (Nano Banana 3 first), the ones that keep a given picture's content.
- **What is sent, and consent.** The prompt holds no title, artist or lyric (tested for the eight audit
  songs × five materials); the glyph picture shows the title and the artist, so the panel's confirmation
  says exactly that, names the service, the price (one image) and the count, and that no lyric is sent.
- **Materials** (`TITLE_MATERIALS`): 金屬箔, 鏡面鉻, 霓虹燈管, 全像虹彩, 石刻. All are light-emitting or
  reflective on purpose: with a floor under the luminance, a material that lives in its darks (ink wash,
  charcoal) would be flattened.
- **Operator UI.** `TitleMaterialPanel` inside the AI 背景圖 panel on 設計總覽 (it shares that panel's
  status, polling and delete dialog): the 歌名字卡 switch (the same `output.titleCard` as the console's),
  the material picker, 「上質感」 / 「重新上質感」 behind the confirmation, the result seen only through the
  letters (a 2D preview: the stage also holds the brightness up, and the panel says so), 「用在舞台」 and
  delete. The library lists it as 「字卡質感」. `/stage-lab?background=0` keeps it.
- **Checks.** `src/lib/stage/scenes/material.test.ts` (8: the shader's use of the material, the floor,
  the fill, and the guarantee over 14,400 random ink × picture × material × safety combinations);
  `src/lib/title-material.test.ts` (10: the marker, the key, what the stage may use);
  `src/lib/server/title-material.test.ts` (18: the request, the refusals, the job, the shared counter and
  lease, the route, the asset PATCH, the prompt); `scripts/e2e-title-material.cjs` (30, in a browser
  against the stub's busy still as a hostile material: the panel, the one request and what it carries, the
  stage and the export, stale / replace / delete, 390 px). `scripts/legibility.cjs` on the card with that
  hostile material, four songs: 9.0 to 11.4 : 1 over the songs' own pictures, 8.3 to 10.7 : 1 over the
  busy still as the main picture.
- **Not verified.** No real Gemini request was made: how closely Nano Banana 3 keeps the lettering in
  place, and how a real material looks once its darks are held at the floor, is unknown until a real key
  is used. If the model's lettering drifts, the letters stay correct and only show less of the material.
- **Not done.** One material per song (not per section); the entrance animation moves the glyphs across a
  still material; `MATERIAL_FLOOR` was tuned on the stub's noise, not on a real material.

### Round 40: 立體空間 (places instead of drawings) and light that behaves like light

Every picture so far was drawn in the plane: shapes with a gradient, no camera, nothing with a lit side and a
dark side; light was a colour turned up. Assessed first: a mesh engine (Three.js) would need a dependency, a
second render path and its own export; depth from the AI still needs another model and key. Closed-form rays in
the existing scene programs need neither, run in the live stage, the export and the server's probe alike, and
Claude can write with them too.

- **The space kit** (`src/lib/stage/program/space.ts`). Fifteen `sp*` helpers: a perspective ray (`spRay`), exact hits for a
  floor, a sphere and a box, the closest approach to a tube of light, light scattered by the air along a ray,
  a specular lobe, Fresnel, soft shadow and contact dark, distance fog, linear light in (`spLin`) and one
  exposure out (`spShow`: the hue is kept, no channel passes 0.92, only a lamp's core pales). No ray marching.
  `withSpaceKit(code)` puts the helpers a program **calls and does not define** in front of it, on its first
  line (compile messages keep their line numbers); it runs in `buildProgramFragment` (GPU) and `compileForCpu`
  (the probe), so a stored program with its own `spFog` keeps it and one that uses none is compiled as before.
  The names are not prelude names on purpose: the validator never refuses an old program because of them.
  `SPACE_KIT_DOC` is part of the scene prompt, and item 12 of `SCENE_SYSTEM` offers places to Claude.
- **Four places** (`spatial-forms.ts`, composer forms 14 to 17): `hall` 燈柱的長廊 (tubes of light receding to a vanishing
  point over a wet floor, walls lit in pools; a tube that would cross the words' zone dims there), `gate` 光之門 (one frame
  of light, a row of them in the chorus, mirrored in the floor), `spheres` 懸浮的球體 (a key light, a strip light in the
  reflection, satellites that pass behind and shade each other), `blocks` 升起的方塊 (a 5 × 5 field walked cell by cell,
  a near lamp with falloff, two shadow rays toward a lamp with a size). They read the same grammar as the other forms
  (`OPEN/BUILD/ESC/SC/SONG`, `focalUv`, `wordsMask`), so the self-check, the layouts and the instrumental variant
  apply unchanged. `FORM_WEIGHTS_BY_GENRE`, the ballad table and eleven imagery entries weigh them.
- **Asking for depth.** `depthWish(instruction)`: 「立體／空間感／3D／縱深」 in 「重新產生畫面」 keeps the offline draw among the four
  places, 「平面／不要立體」 keeps them out (`spatialChoice`); the genre and the rotation order what is left. The sheet offers
  「要有立體空間感」 as its first suggestion. Existing songs do not change until they are regenerated. `redrawSalt`: an
  offline redraw never comes back with the form the song wears (the library's rotation could reorder the draw between two presses).
- **The finish's light** (`scenes/finish.ts`, every song, no setting of its own: it is part of 後製).
  - *Shafts.* `finish-center` finds the light-weighted centre of the mist and how gathered it is (a 2 × 1 target,
    16 bits a coordinate, no readback, no state: the export and the live stage agree); `finish-shaft` walks 24 steps from each
    pixel toward it through the un-blurred quarter-size light, two blurs take the dither out. A dark shape in the way
    cuts its shadow into the light. Nothing when the light is spread over the frame (`FINISH_SHAFT_SPREAD`), nothing at the
    source itself (a lit thing keeps its dark side), and the words' clearance, the density and the floor of round 35 apply.
  - *Hot core.* A thin bright thing (much brighter than its surroundings) goes `FINISH_CORE` of the way to its own
    white; a wide field does not.
- **Cost.** Per pixel under software GL at 960 × 540: hall 87 ms, gate, spheres and blocks about 46 ms, against 51 ms for
  the heaviest older form (strata) and 20 to 41 ms for the rest; the finish adds five quarter-size passes. On the
  CPU probe a place costs what strata does. Frame rate on a real GPU was not measured here.
- **A type fault found on the way.** A chorus line that comes round again and cannot grow takes the accent plate
  (round 23); under 疊影 the trail is the accent too, so the word drowned in it (3.99 : 1 on a real frame, on the old
  horizon as well). The word now stays the lyric colour there (`compose.ts`, `recipes.ts`): 6.27 : 1.
- **Checks.** `space.test.ts` (14), three new finish tests, one type test; every per-form audit of rounds 12 to 28 runs
  for the four places in `spatial-audit-*.test.ts` (one file each, in parallel); `scripts/e2e-space.cjs` (10: the
  suggestion on the design overview, the four places on the GPU, the export twice the same, 「平面」 back).
  `legibility.cjs`: hall 14/14, gate 9/9, spheres 25/25, blocks 11/11 lines.
- **Not done.** No depth for the AI still (a parallax needs a depth map), no reflections between blocks, one shadow lamp.

### Round 41: 立體主角 (a real 3D model stands in the picture)

Round 40 gave the pictures depth, but everything in them was still a formula: tubes, boxes, spheres. A professional
stage visual usually has a **thing** in it, the paper boat or the door the song is about, modelled and lit. This round
adds a small mesh engine for one such object, a library of 25 models built by hand for it, and lets Claude build a
model of a song's own. No dependency: a model is a few kilobytes of data. (Round 47: the library's 25 are drawn from
files made in Blender. What is said here of the format, the mesh and the shader is how Claude's own models are drawn, and
how the library's are where their file cannot be had; rig, framing, sets and choice are the same for both.)

- **Where it is stored.** `plan.sceneProgram.sculpture` is `{ library: id }` or `{ data }`, with an optional `size` (0.6 to 1.3).
  The GLSL program of such a song is only the model's backdrop (`sets.ts`: studio, night, mist, sea, rays, rain, bloom, spots)
  and passes the same validator, probe and self-check as before. `sceneProgram.replaced` keeps the picture a model picked by
  hand took the place of. Everything about models is in `src/lib/stage/sculpture/`.
- **The format** (`spec.ts`). Materials take a palette role (`pri`, `acc`, `ink`, `bg`, `pal0` to `pal5`), never a colour, and one of nine
  kinds (matte, satin, gloss, metal, glass, paper, cloth, stone, glow). Nine shapes (box with a bevel, sphere, cylinder, torus, lathe,
  tube along a path, extruded outline, petal, curved sheet); they repeat (ring, line, scatter, spiral, mirror), belong to
  groups with a pivot, and move (spin, sway, bob, open, song, beat; `begin` / `end` put opening moves in order: the envelope's
  flap, then the page it frees). Two lamps of its own, a camera, a floor (mirror, water, matte or none). `parseSculpture(any)` returns a usable model or the reasons why not (`LIMITS`: 24 000 characters, 48 parts,
  500 copies, 90 000 triangles).
- **Mesh** (`mesh.ts`, pure). Smooth normals, a small rounded bevel on every edge, and how open each vertex is to the light around
  it, measured once in a voxel grid (glass and `aside` parts, the subject's company, leave no stain on it). **Pose** (`pose.ts`, pure): the section state the scene program already gets
  (open, light, turn, song progress, the soft beat) becomes the camera, two lamps and every part's matrix.
- **Framing is automatic.** `stageRoom(zone, aspect)`: the model gets the room beside the words' zone (above or below it when the zone is
  wide or the screen is tall), with 4.5 % of the width clear between them and 7 % above and below; 68 % of its height in a verse, all of
  it in a chorus, a little more in the last one. The whole object is in the frame unless the model asks to run off its far edge
  (`camera.bleed`: the tram): a sliver cut by the frame looks like a mistake. The composer keeps the
  words on one side from a verse through its chorus and changes sides after each chorus; a change of sides is two pictures under the
  section's transition, not a slide. In a chorus with a model, big lines stay in their own zone instead of the whole wall
  (`ctx.solid` in the type engine; `solid-zone.test.ts`), and their quote marks stop in the clear air before the model.
- **Drawing** (`gl.ts`, `shader.ts`). Its own multisampled target: two shadow maps (the key lamp and a wide one from straight above),
  the mirrored model (its nearest surface only, so a shut door does not mirror the room behind it), the floor, the model, and dust in the lamps' light (220 motes with their own places in the room, so the
  slow camera moves past them; points where the lens is focused, soft discs nearer and farther, none over the words); laid over the picture before the finish, so bloom, shafts, grade, type
  and the LED-safety pass treat it like the rest. Linear light, one exposure (no channel reaches white). An AI 背景圖 lies behind the
  model. WebGL1 draws the same without multisampling. The live stage and the export share the pass. A model that cannot be drawn
  leaves the backdrop standing (a fault is caught, reported once, and that model is not tried again); `data-scene-sculpture` on the stage
  root says `none`, `drawn`, `pending` (its file is on the way, round 47) or `failed`.
- **The probe sees it** (`raster.ts`): the server's luminance check and self-check draw the model small on the CPU, so 「is anything lit behind the
  words」 and 「is the chorus brighter」 are measured with the model in.
- **The library** (`library/`, 25): paper boat, peony, umbrella, paper crane, tree, hot-air balloon, lantern, armillary sphere, street lamp, candles,
  crescent moon, door, hourglass, snow globe, letter, tram, padlock, television, microphone, guitar, turntable, mirror ball, heart,
  neon sign, piano keys. Every imagery family of the lyric reader has at least one. Thumbnails are `public/sculptures/<id>.webp`
  (`node scripts/blender/look.cjs thumbs [id …]` takes them again).
- **Which song gets one** (`designer/sculpture-choice.ts`). The lyric's images decide: a song whose strongest image is one of
  a model's first two gets that model. Without such an image, 55 songs in 100 get one that suits the genre and that the library's last
  songs do not wear. Repeated 「重新產生畫面」 goes model, model, drawn. Naming a thing in the instruction gives it (「放一盞燈籠」),
  「平面」 and 「立體空間」 give a drawn wall, a song about death or blood only gets a quiet one. Existing songs do not change.
- **Claude's own models.** `SCULPTURE_DOC` is part of the scene prompt, the answer has a `sculpture` field, and a model with a fault goes back with
  the reasons (the same repair round as a faulty shader). This step and 看成品 use `LIVELYRICS_SCENE_MODEL`, else
  `LIVELYRICS_MODEL`, else `claude-opus-5-6` (this is the hardest thing the site asks of Claude; $4/$20 per million tokens against $2/$10 for the
  model every other step keeps using; Anthropic keeps its requests for 30 days). An account that may not use it (data retention off, a
  key limited to other models) gets the same job on the design model, with a line in the log (`onSceneModel`, `modelRefused`).
  `schema_enforcement_failed` is handled as a failed answer.
- **By hand.** 立體主角 on the design overview (`SculpturePanel.tsx`): 25 thumbnails, 主角大小, 「拿掉立體主角」 (the replaced picture comes back
  unchanged). None of it asks Claude or costs anything.
- **Checks.** `sculpture.test.ts` (58: the format and its limits, meshes, framing, the order of opening, the CPU view, backdrops, stored programs),
  `sculpture-choice.test.ts` (26), `solid-zone.test.ts` (2). The self-check over 25 models × 4 palettes: 95 of 100 pass all 11 checks, the
  rest miss by at most three points, none has anything lit behind the words. `scripts/e2e-sculpture.cjs` (17, against the Claude stub: pick,
  size, remove, WebGL1, export, a model Claude builds and one it gets wrong). `legibility.cjs` with models in four songs: 45/45 lines, the
  lowest 5.3 : 1; 19/19 in three of them after the last layout change.
- **The contrast check.** `legibility.cjs` finds the glyphs in a frame over flat grey; a white letter standing in that frame was taken for
  glyphs (2.4 : 1 on a line that reads perfectly). The probe frame now leaves the model out (`/stage-lab?model=0`: not drawn, the words laid
  out as if it stood there).
- **Not done.** One model per song; the frame rate on a real GPU was not measured (30 000 to
  60 000 triangles, two 1024² shadow maps, 4× multisampling per frame).

### Round 42: 雕塑畫面 (one lit 3D piece is the song's whole picture)

The owner's brief for a festival wall: a monumental ribbon of liquid silver and smoked glass in a black room, moving with
the song's phrases. This round builds that as a kind of picture every song can use, drawn live: seven forms, six materials,
two light tones. It is not a video and not a GLSL scene; `src/lib/stage/monument/` is its own small renderer (no dependency).

- **Where it is stored.** `plan.sceneProgram.monument = { form, material, tone, mirror?, vary }` (`spec.ts`: anything unknown is repaired,
  an unknown form is dropped). The program's `source` is a flat drawing (`FLAT_SOURCE`) for a machine that cannot draw the piece
  (no WebGL2 float targets); `replaced` keeps the picture it took the place of, one deep. A program shows a piece or a 立體主角, never
  both. While a piece is drawn there is no AI 背景圖 behind it, no 後製 over it and no section transition across it (the piece itself moves
  from one section to the next).
- **The forms** (`forms.ts`): 緞帶, 帷幕, 圓環, 海芋, 羽翼, 迴環, 螺旋. A form is one GLSL function, `vec3 mid(float s, float a)`: the middle of a
  sheet along `s` and across `a`, given the slow phase and how open it is. `vary` (four numbers from the song's id) bends each one, so two songs with the
  same form do not match. The sheet gets a thickness, a rounded bead along its edge and, toward the edges, a coating that thins from metal into glass.
- **The song's curve** (`state.ts`, pure). `monumentTrack(sections)` is one continuous function of song time: it rests in a verse, gathers before a
  chorus, opens once in 1.3 to 2.4 s, holds (the last chorus opens furthest), comes down over 2.6 to 6.5 s; a bridge or breakdown is lit from
  behind, the ending goes dark. `surge` is the air: it lights up with the opening and clears in the next seconds, so the words stand on black again.
  The pose of any moment is the same however it is reached (playing, seeking, export; a section that is looped or held comes after itself, round 46); a slow drift under it runs on the scene clock, so a paused
  stage is never a photograph (two exports are the same frame for frame). The music only stirs the reflections; a run of light passes through the
  metal every two bars.
- **One frame** (`gl.ts`, `shader.ts`). Shape as a texture of positions, its normals, how open each patch is to the room; the far piece small and blurred;
  the room's haze; at half size the lit metal, the light it reflects from itself (rays walked over that picture at a quarter of the size, settled twice), the far side
  of the glass, blurred; at full size with 4x multisampling the metal, then the glass that bends what is behind it; a small spill of light; tone,
  vignette, quiet ground under the words. There is no environment map: `light.ts` hangs six lamps (their colours come from the song's palette, held back,
  or 冰藍), and silver is what it reflects beside what is left dark. `camera.ts` keeps a long lens and moves it a little.
- **Edges.** A wall shows a pixel as a dot of light, so nothing may be a pixel wide: normals are interpolated with a cubic (a mirror shows every crease of a
  mesh), a highlight gets rougher where the skin turns fast inside a pixel, a rim or horizon a pixel wide is held back, the last pass smooths along edges, and frames under
  1920 x 1080 (怡仁堂's projector shows 1024 x 576) are drawn finer than they are shown (`FINE_PIXELS`). 帷幕 and 羽翼 do not reflect themselves: their
  sheets lie so close that it is only noise. A sheet has no open end: both ends swell and round off (`shapeFragment`), and the normals run on over them
  to the other skin; left open, one looks in between the two skins (the 海芋 looked cut in two). The far side of the glass fades before it turns over,
  and the far piece is blurred in two steps with its rim melted: each of these showed as beads or a comb of lines on a wall.
- **Words.** The camera composes the piece on one side and the words on the other (`compose.ts`), and the ground under the words is held quiet. A word that
  would run off the wall (`bleed`) stays in its own zone as a `giant-word` beside a piece or a 3D model (`restrain(…, solid)` in `src/lib/type/compose.ts`, `solid-zone.test.ts`):
  letters across a solid object made both unreadable.
- **Opening a song.** A piece is a dozen and a half passes to compile. Until they are ready the live stage shows a dark room, then the piece comes up in 0.9 s;
  the flat stand-in is only for a machine that can never draw it. An export waits for the piece (up to 60 s) before its first frame.
- **Speed.** The live stage first lowers the piece's own size (100 % to 52 %), then the whole frame, then the existing budget probe switches to the
  built-in scene. Previews are drawn no finer than they are shown. Measured only on software GL (one 1280 x 720 frame about 0.46 s, the older 3D models
  about the same); **no figure from a real GPU yet**.
- **Which song gets one.** `designer/piece-choice.ts` ranks the forms by the lyric's images, then the genre, away from what the library's last songs wear;
  the material by temperature, genre and mood. The offline designer leads with a piece when the lyric names no thing the model library has, or when the last
  two songs both showed a model; otherwise it is the second press of 「重新產生畫面」, and every third one after that. An instruction with 「雕塑」 asks for one (「液態銀的
  緞帶雕塑」 names its parts), 「不要雕塑」 refuses. Claude can choose one: `PIECE_DOC` is in the scene prompt and `sculpture: "piece:ribbon/silver"` in the answer;
  the stage then keeps its own composition and Claude's words. A piece is not measured by the flat-picture critique and not sent to 看成品. Existing songs do not change.
- **By hand.** 「雕塑畫面」 on the design overview (`MonumentPanel.tsx`, `piece-model.ts`), also for a song without a picture of its own: form, material, light, side,
  another pose, back to the first picture. The sheet stays open and shows the song's own chorus with every pick. None of it asks Claude or costs anything.
  (The overview used to be rebuilt on every save, which closed the sheet and restarted the stage preview; its key is now the design, not the save.)
- **AI 背景圖 and a piece.** `stillsGate` answers `piece`: the panel, the console tiles and the confirmation before a paid still say that it will not show, and
  what brings it back.
- **循環檔.** The export page writes the piece alone as a seamless loop (完整起伏, 安靜 or 副歌; whole bars, about 5 to 30 s) at the output's size, without words or
  sound. `loopState(kind, u, waves)` is a pure function of u, so the frame after the last one is the first.
- **Checks.** `monument.test.ts` (27: the curve, stored pieces, composition, closed ends, every form evaluated on the CPU for finite values and clear of the words),
  `piece-choice.test.ts` (8), `piece-model.test.ts` (4). `scripts/e2e-piece.cjs` (against the Claude stub: the panel, the song's curve on the real stage, WebGL1, 390 px, a
  switched-off picture, a song without one, the export twice, the loop file's seam, a piece Claude chooses). `scripts/legibility.cjs` with a piece on each of its
  four songs (海芋, 羽翼, 迴環, 帷幕): all 52 lines pass, the worst 5.1:1 (an orange chorus word on black), nothing lit behind the words.
- **Not done.** No imported geometry; one piece per song; no caustics or shadows on a floor (there is no floor); the look on a real LED wall and the frame rate on a real GPU
  have not been seen.

### Round 43: 音樂祭看板 (the flat, printed look a festival screen has now)

The owner found the whole look old-fashioned and asked for more photographs of Taiwanese festivals. About 160 photographs of screens from
大港開唱, 火球祭, 浪人祭, 春天吶喊 / 覺醒, 台客搖滾嘉年華 and headline concerts of 2023 to 2026 were compared with this app's own frames (private reference only; nothing of them
is in the repository). What the site did and those walls do not: a dark ground in every section, one small glowing thing in the middle, a thin caption beside
it, gradients, bloom and slow drift. What they do: a flat bright ground from edge to edge, words as tall as the wall lets them be and set as rows, labels or columns,
a photograph or a thing printed in two inks with coarse dots, torn paper and stickers, hard cuts from sheet to sheet. This round is that look, for every song.

- **A layer, not a design.** `plan.poster = { on, style, inks, subject, glyph, vary }` (`PosterSchema`) lies over the design; the design underneath is never changed.
  `posterProject(project)` (`src/lib/poster/view.ts`) derives what the stage draws: sections in the sheet's inks with plain cuts, the style's faces, a flat program, and the
  `posterView` the renderer and the type engine read. It is cached by the objects it is made of; nothing is written back. `on: false` is 「電影感」.
- **Nine styles** (`spec.ts`): 網點海報, 滿版大字, 標籤貼紙, 撕紙拼貼, 點陣燈牌, 街頭招牌, 波浪字, 水泥直排, 一字頂天, each with its own faces (`posterFaces`; 網點海報 sets a quiet song in a heavy Ming). **Sixteen ink sets**
  (`inks.ts`), chosen by hand, each with four sheets: `calm` (verse), `rise` (pre-chorus, bridge), `loud` (chorus), `flip` (the chorus' other side), every ink at least 4.5 : 1 on its ground, no saturated red ground.
  點陣燈牌 is black on every sheet and takes the set's colours for its lamps (`inksFor`). What is printed: the song's own 立體主角, one of the library's, its AI 背景圖 (`still`), a section's own 素材, or nothing.
  `glyph` is one character set taller than the wall when nobody sings (`glyph.ts` picks it from the title: never a function word, a dark word or a character of few strokes).
- **One sheet per line** (`state.ts`, pure). `posterTable` decides for every line its inks, layout, side of the wall and share of the height; `posterLookAt` says which sheet is up between lines.
  A quiet sheet hangs from the top edge and ends at two thirds of the height, with a flat second colour under it, where the band stands; a chorus goes round three sheets (rows across the wall, one phrase large, words beside the
  picture) and trades its two grounds. A picture is never behind words: it has the other half of the wall, or all of it while nobody sings, larger than the wall. A line about death or blood is set small on the calm ground.
  A long chorus line becomes two sheets, cut where it is sung. `splitOf(lyricSafe)` is where the words' half ends, so a wall whose one side is hidden behind the set keeps words and picture apart; a tall wall stacks the halves.
- **Setting the words** (`src/lib/type/poster-items.ts`, `poster-layouts.ts`, `poster.ts`, on the existing painter): rows as wide as the field, ragged rows, one phrase large, labels, sign boards, lamps, upright columns, a towering character.
  **Letters keep their shape**: a Chinese character is set 0.82 to 1.2 times as wide as it is drawn, a Latin one 0.87 to 1.14 (the first version pulled them to 1.85, which is what made it look cheap); what a row lacks in width it gets in size.
  `breakCost` + `held()` / `heldMixed()` keep phrases whole: a row never starts with 的, 了, 著 or a ！ or ？ (nor after a closing quote: 「愛」的證明), never breaks inside a word or a timed word; a number stays with what it counts (99 朵玫瑰, 第 1 次), a Latin word with the particle it carries (Baby 的眼淚), a letter with the
  word it is written into (K 歌). A phrase of its own after a foreign word, a comma or a countdown starts its row whole (Baby 地老天荒, 3 2 1 天亮了); a function word is never the large one. A second language is set in rows under the first, inside the same limits, its Latin words whole, never larger than the words. Street signs share the wall's height after their margins are taken off, and hang fewer boards
  rather than set a phrase too small to read.
  排版 has seven 構圖 for a poster (滿版, 一大一小, 平排, 標籤, 招牌, 直排, 一字頂天; two of them on 點陣燈牌, which has one size of letter); a pick lays out the whole sheet, ground and picture with it. A moved or enlarged line stays on the wall. A repeat takes over the first one's
  nudge, mirrored where it stands on the other side of the wall (not on a tall wall, whose halves lie over each other), and the editor shows and starts from that one (`drawnHint`); put back by hand, it keeps an edit that says so (`{ dx: 0 }`). A line of two sheets says so and the paused preview shows either.
- **Printing the picture** (`src/lib/stage/poster/shader.ts`, `sculpture/gl.ts` `tone`): the 3D model is drawn once in grey and printed in three flat steps, paper, one tint of round dots, full ink, with clean borders; a part thinner than a dot takes no dots, and
  a thin line of ink stands where one part is in front of another (its depth is in the tone picture's blue channel). Alone, a model stands in the middle of the wall by its outline, a little larger than it (`PoseInput.fill`), so
  whatever it is stays recognizable at every angle; a slender one stands three times side by side.
  A section's 素材 takes the picture's place: a photograph is printed the same way over the half the words leave free, one with a clear ground as a cut-out, the band's logo whole and in flat ink (two inks when it has light and dark parts; the plate it stands on is told from it by its colour, not its lightness, and left out).
  What is black and white in it is asked of the picture that is drawn, in the vertex stage (`posterVertex`), so a clip that cuts from night to day is right in its first frame and the same in the file; a picture of one tone (a fade to white) prints as light as it is. A clip plays on from its section's start, twelve pictures a second, whatever its 處理:
  another shot on every beat would swap half the wall in two hard inks and keep the limiter busy.
  Printed things hold for a twelfth of a second. No 後製, no light in the air, no AI plate behind it. Without WebGL the wall keeps the sheet's flat ground and its words.
- **Which sheet is up** (`sheetLine`, `sheetEnd`, `posterLookAt`): the line's, and it goes as a whole: the words just sung stay on it until the next sheet is up (`posterState` gives the stage and the export that line; what an operator cues by hand is left alone), 2.4 s at most, 0.6 s where nothing is sung for a while. Then the section's
  own picture. No picture comes up for less than 1.2 s (`BREATH`): what is on the wall waits for the next line or section, a section the operator holds does not end, 歌名字卡 stays until the first sheet. **No sheet without its words**: a ♪ line leaves the last words up, and a line set to 不顯示 or cued away by hand leaves the picture.
  One exception, while the song runs by itself: a section whose first line is less than that breath away opens on its sheet, still empty.
  The console reads the line every 33 ms and the stage draws ahead of it, so it asks which sheet is up **at the time the line was read** (`told.t`), never at the time it draws; asked at the latter, the section's picture flashed for a frame or two at most line changes, live only.
  The strips of a new section are drawn only while the song plays into it (`run.ts`), not after a jump, on a loop's next pass or in a song that stands still. The picture's angle and the character's crop follow the song's own beats, so the preview, every window and the file show the same.
  The 背景 file is the sheet its line stands on, without the words: 背景 and 歌詞 laid over each other give the full picture.
- **The operator's overrides** stand over the design: a scene on 1–9 or a forced lyric style takes the poster off the wall (`StageEngine.lay`), and 「跟隨設計」 brings it back. Words of one look on the ground of the other could not be read.
- **Cuts and the flash rules.** Nothing fades: a line uncovers from the left; a chorus' rows trade sizes at once on the first beat of a bar, never within 1.05 s of a sheet's start or end; a song without a beat grid moves on a plain clock.
  At 176 bpm and 30 fps none of the nine styles engages the limiter (at most 3 transitions a second, no red one). This look has far larger and brighter areas than the old one, so the design has to keep the rules by itself; the limiter is only the guard.
- **The meter counted some cuts more than once** (`src/lib/stage/safety.ts`, `FlashDetector`). When part of a window got darker while another part got brighter, the same cut was counted again on every frame for 0.1 s: 3 transitions
  at 24 fps, 7 at 60, and the limiter then blurred an ordinary cut. Each cell's change now counts once. The thresholds are unchanged (≥ 10 % luminance, a quarter of a third of the wall, engage at 2 flashes,
  3 at most); `safety.test.ts` has a strobe, a mixed cut at four frame rates and a red one.
- **Which song gets one** (`designer/poster-choice.ts`, deterministic): style from genre, sound and words, inks from the design's own colour and the song's heat, away from what the library's last songs wear.
  Colours the band itself gave, its visual bible's or its mood board's, are kept: every suggestion, direction and arc stays in the ink sets whose walls stand within 25° of them, the nearest where no set is that colour, two sets at least (`givenInks`; a highlight the design added does not count, a colour asked for in words does). A picture on the mood board whose note likes its colour leads one of the directions, one whose note turns it down gives none (`colourNote`). Black, white and greys are 黑白珊瑚 and 夜行燈牌. A near-black tint is no colour. Every **new** design gets one, switched on;
  Claude proposes one with its design (`poster` in the answer) and is asked for a printed model only for the styles that print one. A design **from before** keeps its look through edits and re-research and gets a poster only from
  「音樂祭看板」, words that name one, or 「換一個新方向」. A song about death or grief never gets 街頭招牌, 標籤貼紙 or the candy colours. `LIVELYRICS_POSTER=off`: new designs start in 電影感 (the poster is kept, switched off).
- **What the operator says** (`designer/poster-words.ts`): without Claude, a redesign's words move the poster by themselves (style and ink names, louder and calmer, colours, a thing to print, 「不要…」). Louder is a hotter set of the band's own, else a louder style in the same inks, and another colour only when neither exists. A show's arc moves the inks only, and never away from the energy it asks for. Whatever changes only the design underneath
  says so in the log (「牆上的看板沒有變」). A run never switches a poster on or off and never takes away a picture the operator picked. `ProcessRequest.keepLook` (the 「歌詞時間改了」 redesign) keeps the poster as it is; `scene: "cinema"` (「重新產生畫面」 under
  「電影感的設定」) draws the design's own picture and leaves the poster alone.
- **By hand.** 「畫面風格」 on the design overview (`PosterPanel.tsx`, `poster-picks.ts`, `poster-model.ts`): both looks, style, inks, 主角, 一個字, 排法. A pick shows at once, is saved alone (PATCH `{ poster }`, the newest pick next, `keepalive` when the page closes),
  costs nothing and never asks Claude. Every other window saves its plan **without** the poster (`withoutPoster`), and a PATCH `{ plan }` that does not mention one leaves the stored one; `poster: null` removes it. An open console, a show's too, hears of a pick on the song's
  channel. The panels of the design underneath move into 「電影感的設定」; stills and clips that are being made go on whichever look is on the wall. Cards, headers, the timeline and the venue's lights show the poster's inks (`colors.ts`); the console's texts and the
  LED 安全檢查 say only what is true of a poster, and its card names the design the poster is printed over.
  The small picture beside a song's title on every page, on the band page and in the setlist is the song's saved wall (`server/song-header.ts`, one read for the five pages; `home/wall-thumb.ts` takes over the still the design overview has just saved); the drawn artwork stands in while there is none, or none in the song's present colours. The library and the band page make the real still for
  a card that only has the server's quick frame (`home/thumb-backfill.ts`; that frame is a sheet without its words, sampled four times a pixel for a poster's hard edges).
- **看成品.** Claude looks at the printed sheets by itself once, when a run has let Claude choose the poster or make what it prints (`visualReview.due`, set by the pipeline alone), and may answer with other picks (`review.poster`), never with code. A pick by hand, an adopted direction or a
  switch of the look starts none; the button always can. A review says which picks it was about (`review.of`), and its line shows only while those are on the wall.
- **Checks.** `src/lib/poster/*.test.ts`, `src/lib/type/poster.test.ts` (every line of the audit songs × nine styles × three walls × three margins), `src/lib/stage/poster/shader.test.ts` (the GLSL read as a strict ES 1.00 compiler would),
  `poster-choice.test.ts`, `poster-words.test.ts`, `poster-designer.test.ts`, `server/poster.test.ts`, `poster-model.test.ts`, `process/overview.test.ts` (the real page on a small DOM). `scripts/e2e-poster.cjs` against the Claude stub. The older browser checks that look for the
  design's own picture run with `LIVELYRICS_POSTER=off`.
- **Not done.** No hand-drawn illustration and no live camera on the wall (many festival screens are mostly IMAG); the styles are nine recipes, not a designer's own artwork. The frame rate on a real GPU, a real LED wall or projector and
  what real Claude answers have not been seen.

### Round 44: 整批換風格 (a whole library goes over to 音樂祭看板, and back)

Round 43 left every existing song as it was: a poster went up one design overview at a time. The library and a band's page now have one button for all of their songs.

- **One song a request.** `POST /api/projects/[id]/poster { look, still?, given? }` (`switchLook` in `server/poster.ts`) changes one song and answers `{ changed, summary, plan }`; the browser goes through the list. No request gets near a function's time limit, the operator sees each card change, can stop, and a refused song does not hold up the others.
  看板 brings back the poster the song had, every pick of it, or chooses its first one (`withPoster`, no Claude); 電影感 only switches it off. The design underneath is not touched. A song that has the look already is not written (`changed: false`), so 復原 does not count it.
- **Neighbours.** The first poster is weighed against the looks of the songs *beside* the song in the library (`looksBeside`: the nearest first, only those with a poster), not against the most recently updated ones as a new design is. The songs before it in the run have theirs by then, so the run is one at a time, in the library's order. What the songs right above and below wear (`next`; for a new design, the very latest song) comes after everything else that fits, in style and in inks, however well it would do (round 46: by weight alone, one library in ten of songs whose words name a thing had the same style twice in a row).
- **Nothing moves.** The change keeps the song's date (`keepDate`, as a saved thumbnail does), so the library keeps its order. It counts as a pick by hand (`settleHandPick`): no paid 看成品 starts afterwards. A song in the middle of a run answers 409 and is listed with that reason.
- **The page** (`home/LookSwitch.tsx`; the pure part is `home/look-switch.ts`). The sheet says how many songs wear what and how many will change, then shows the songs as a contact sheet that turns one by one, 停止 (Esc too), the songs that were refused, 繼續 for the rest, and 復原. Its numbers are read off the list. A song whose answer got lost (no connection, a gateway's page) is asked once more and says what it wears; one the server refused in its own words is not. Three refusals in a row end a run,
  leaving the page ends it after the song it is at. 復原 takes back the songs of the last press (over its goes) that still wear what they were given, so a poster somebody has picked since stays (`lib/poster/worn.ts`: every pick counts, not only style and inks: `look.picks` in the summary); one whose answer never came counts while its date stands. The server has the last word on that (`given`: the page's list may be older than a pick in another window), and the sheet names the songs that were left alone. The way back is kept in this browser (`livelyrics:look-undo`), song by song and with the one that is being asked, so a reload in the middle of a run loses nothing; a press that nobody answered keeps the one before it as well, and the list decides which of them counts (`undoNow`). A step that takes the pressed button away moves the focus to the main one. While a run goes on the page does not read its list again (`useLookRuns`: an answer that was asked for before or during a run is dropped); when it is through every page with a list reads it (`LOOKS_CHANGED`), and so it does when the connection comes back (`online`).
  Every change is told to the windows of this browser that have the song open (`announcePlan` in `console/link.ts`, the message of a pick on the overview), so an open console and its projection follow at once; one on another computer shows it after a reload. The sheet says both.
- **Pictures.** The server's rough frame stands in until the page has made the real still. A run makes stills of the songs it has changed only, all of them; they do not count toward the eight a visit makes. A still belongs to a look now (`thumb-backfill.ts`: the stamp names it, since the date does not change), and PATCH `{ thumb }` keeps only one of the plan that is stored, so a still that was on its way
  when the look changed cannot take the place of the right one. On the way back the page sends the still the card had in that look with the date of the song it is of, and the version of its 立體主角 (`StillMemory`, `still`), so 復原 shows the former pictures at once; a still of an older design is not used. The cards are 16:9 like the wall: a poster's letters reach the edges.
- **Checks.** `look-switch.test.ts`, `look-switch-page.test.ts` (both pages on the small DOM against the real routes), `thumb-backfill.test.ts`, `server/poster.test.ts`, `scripts/e2e-look-switch.cjs`.

### Round 45: the poster wall moves with the song

Measured on the export stage (the real `OfflineStage`, eight songs, six samples a second): a 音樂祭看板 sheet came up in a quarter of a second and then stood. The styles that print words only held one picture for 4–8 s at a time, and a song without words showed one character for all of it, cropped anew every four seconds. Round 43's rule stays — printed things do not glide, nothing fades — so the wall does not get continuous motion. It gets more *events*, each a whole unit, on the song's own clock.

- **The song's bars** (`audio/bars.ts` `barsOf`, `audio/hits.ts` `hitsOf`). The analysis finds the beats, not which of them is the "one". Counted from wherever a section is marked, every section had bars of its own. One count now runs through the whole song: `hitsOf` reads the onset curve into single hits (when, how hard, how much of it low and high); the kick and the bass say where a bar begins, the snare where it does not, a section that starts by a beat speaks for that beat, and the likeliest count is followed through the song (a tracker that drops or adds a beat slips the count once, at a price: `SLIP`). Of the hits near a beat the one with the most bass speaks for it: with a kick on every beat a snare's own low end would otherwise put the "one" on the backbeat. Four beats a bar. A song without a grid has no bars (`null`).
- **Parts come with the voice** (`type/poster.ts` `sheetTimes`, `partsUp`; `PosterMark.arrive`). A sheet's parts are its rows (fill, ragged, hero: the type pass uncovers them; it moves five rows at most, and a sheet of more — a tall wall — stands there at once) or groups of pieces (`Piece.group`: a label with its letters, a board with its line and phrase, a row of lamps, an upright column, a row beside a towering character). Every layout says when the first word of each part is sung (`Laid.sung`); a quiet strip, one row, a turned sheet and the title card have no parts. The second language belongs to no part: it is there from the cut, like the blank boards of a street sign that hang there before their phrase is lit.
  - *What the cut carries* (`leadOf`). The cut is the strongest moment a line has. A small lead-in alone in a corner was a wall with nothing on it at the first beat of a chorus. So all parts up to the first one that is at least half as large as the largest come with the cut, and where the words are the whole picture, a third of everything the sheet will print.
  - *When the others come* (`comesAt`). On the beat before their first word, where that beat is within 0.35 s, else 0.2 s early. Words whose times are only reckoned from the line's length: the beat before 0.6 of the reckoned time — early, never late. A part too near the change before it waits for the first beat that is clear of it, or comes with it where its word is sung sooner. Every part is up 1.05 s before the sheet goes, and no sheet goes within a breath (`BREATH`, 1.2 s) of its own coming unless another line's takes its place (`sheetEnd`): a single word at the very end of a section stays up into the next one. A long line of a loud sheet that turns its page (`partCut`, `turnsPage`) turns it by the same rule, on a beat of the song (`PosterView.beats`).
  - *How near is too near* is the flash limiter's question (`stage/safety.ts`: a change counts when a quarter of a third-by-third window moves 10 % in luminance within a tenth of a second; consecutive changes one way count once; four in a second engage it; a cut may be two). `bothWays` reads the sheet's inks: parts printed all lighter than the ground, or all darker, are one change between them however many come, and may be 0.3 s apart (`ARRIVE_GAP.same`). Where some are lighter and some darker (papers of two colours, ink letters on a paper) each is a change like a cut and keeps 1.05 s clear of the cut and of the others (`mixed`).
- **Only where the song brings the line** (`SheetClock.voice`: the track plays and the line has a time). A line cued by hand and one of a song that stands still are there at once, as before. Whether a sheet's parts come with the voice is decided once, when it comes up (`holdSheet`): a song that is stopped in the middle of a line holds the frame it was stopped on and goes on from there, and a jump inside the sheet (`JUMP`: more than 0.3 s back or ahead) brings it up anew, or whole where the song stands still. The layout editor (排版) shows a line to look at it: its preview is `settled` (`StageView`), so while it does not play every sheet is there with all its parts. A part that is up stays up when the operator moves the sheet's end (保持段落). A still picture — a card, a thumbnail, a style frame, what Claude is shown — is made with `new OfflineStage(project, { whole: true })` and shows every sheet complete; the export page's 單格預覽 shows the true frame.
- **Painting.** Rows are uncovered by the type pass's warp (`open`); the letters of a row that has not begun are not painted yet (`coveredRows`): a tall one reaches over its row's edge, and its tip stood in the row above. Grouped pieces are painted when their part comes (`PaintItem.parts`; the static key names how many are up): one canvas raster and texture upload per arrival, none in between.
- **A chorus' rows trade sizes on the bar.** In a chorus every bar gives one row more of the wall and the others less, now on the bar's own first beat (`SheetClock.grid.one`), and only 1.05 s after the last of them came. A row takes its turn only where it can grow by a tenth or more (`turnsOf`), and by a quarter at most: a few hundredths of a row is a twitch, not a gesture. Letters keep their drawn shape within 0.82–1.2 of it (Latin 0.87–1.14), so rows that trade are set 1.15 wider than the narrowest they may be (`TRADE_ROOM`): there is room to give.
- **Plates while nothing is sung** (`poster/plates.ts` `plateAt`, `posterLookAt().alone`; `poster/frame.ts` `printOf`). The section's own picture is no longer one print that stands. It is a run of plates cut on the song's bars, and it counts as the music does. What is counted lasts 1.5–3 s (`barsPerUnit`: a bar, two or four of a fast song's, half of a slow one's); how a section counts is its own kind's to say (`PosterLook.mood`: an interlude between two choruses is not a chorus). Eight units are a phrase, and a phrase has a shape (`phraseShape`): a loud one takes its first half in twos and its second in ones (2 2 1 1 1 1), one that leads somewhere halves its steps (4 2 1 1), a quiet one turns once. Twelve are four and eight, the long one last; a rest of a bar or two belongs to the phrase before it. Only units that have room to be seen are counted, so a section's last plate is never cut off. A section the operator holds (保持段落) goes on in whole phrases past its planned end, and one held while the song is still on its way there has the time from the song's start.
  - *Home and the turn.* A section opens at home: the wide view in the sheet's own inks. Plate 0 is exactly the sheet as it was, and it is what a still, a paused song before its first plate and a song without bars show. The last plate of a phrase that is not quiet is the turn, the one in the inks of the state beside the sheet's own (calm ↔ rise, loud ↔ flip; where the picture's dark ink is not seen there, ground and ink change places, and where that cannot be either, the ground is parted in two).
  - *The giant character* (`giantDress`). Wide and near views take turns; every crop is cut by two edges of the wall or stands whole. In its second half a phrase turns ground and character over in the song's own inks, so it keeps its colour. The views move on with every phrase: sixteen bars hold no plate twice. On the last plates of a section that is not quiet the wall spells the song's title, in its own order and only where every character of it is seen (`speltTitle`: a part of a title says something else). A character that spells is never wider than the wall: on a tall one it is set smaller.
  - *A model alone.* Every second plate it is printed larger than the wall (`FILL.large`), else whole with the sheet's second colour round it (`FILL.whole`). Its angle turns with the plate: up to ±32° where it is whole, ±13° about its best view where it is larger than the wall (`TURN`, `TURN_NEAR`), because from too near and too far round a tram is one flat side.
  - *街頭招牌* (`showtime`): the boards and the picture change sides on every second plate (`PosterDraw.flip`; beside a sung line the sign stays where the words expect it), and the spare board carries an arrow that points at the picture's.
  - The counting goes on while a line is sung, so the picture that comes back is another plate; no plate is cut within `BREATH` (1.2 s) of the picture's own coming or going. Live and export get the same plate at the same moment: `plateAt` is pure and both read the song's own clock (`songAt` in `program/runtime.ts`).
- **Where a new section comes in strips, and where it is a plain cut.** The printed strips that lay a new section over the old one (`PosterDraw.wipe`) are for a picture that takes over from a picture, and each of them is a change of the wall. They are drawn only where the flash limiter has nothing to say: where the sheet that leaves had no words on it (nor the title card), where no line is sung within a breath, not over street signs (whose bare ground was never on the wall), and only where everything on the new sheet is lighter than the ground it covers, or all of it darker (`oneWay`). Strips that bring both send the wall back and forth with every one of them: six to eight changes in a fifth of a second, in 7 of 72 section changes over the nine styles. Everywhere else the section stands there at once.
- **A model's accompaniment** (`aside` parts: a tram's rails and wire) is not part of what is framed, and beside words it ran on across the words' half. It now ends where the paper under the picture does (`PosterDraw.aside`): on a half, a slant or a torn sheet in that very line — one formula for the sheet's shader and the model's tone pass (`stage/poster/edge.ts`; a sticker's white edge ends in it too), since a wire sawn off a finger's breadth past a torn edge read as a mistake — and on the bare wall with the picture's half (a scissor in `sculpture/gl.ts`), cut square like everything on the sheet. The tram's rails and wire run past what any view of it shows.
- **What was not done.** Continuous motion, word-by-word reveals (one row of a chorus is already past the limiter's area threshold) and a beat counter on the wall (it would show every drift between the band and the grid). A held line still holds: after its parts are up nothing moves until the next sheet, which is what a printed sheet does while it is read.
- **Checks.** `audio/bars.test.ts`, `audio/hits.test.ts` (the count over made songs: whichever beat the tracker began with, a beat dropped or added, a kick alone, half time), `poster/plates.test.ts` (phrases, shapes, home, the turn, spelling, no plate twice in sixteen bars, nothing within `BREATH`), `type/poster.test.ts` ("with the voice…": the schedule, the lead, both gaps, the deadline, never late, the page turn, the row trade, the flash budget over every sheet of the audit songs at two tempi), `poster/state.test.ts` (the picture's stretch), `poster/frame.test.ts` (plates, the accompaniment, near and whole models), `poster/glyph.test.ts`, `poster/view.test.ts`, `stage/sculpture/sculpture.test.ts` (a part of the wall), `stage/media/model.test.ts` (`beatStarts`), `stage/program/program.test.ts`; in a browser the real limiter over whole songs at 30 frames a second and over 72 section changes in all nine styles (see the PR: it never steps in), `scripts/e2e-poster.cjs`. Two lines sung within a second of each other on sheets that turn the wall over can still make four changes in a second (about once in an hour of made songs at random tempi); that is what the limiter is for.

### Round 46: the wall follows the music

"It does not feel like it follows the music." Measured on three real recordings (136, 177 and 130 BPM) through the export stage at 30 frames a second: how much the wall moves in the tenth of a second after a strong hit, against the tenth before it. 電影感 moved ×0.96, ×0.92 and ×0.99 — on a drum it did what it did at any other time — and a 音樂祭看板 ×1.64 (on one hit in twelve), ×1.01 and ×0.71. The words came with the voice and the plates with the bars; nothing answered the drums, a new section was half a second late, and nobody counted what a projector and a loudspeaker take. Now 電影感 moves ×1.82, ×1.85 and ×1.69, a poster ×2.94, ×1.81 and ×1.57, two hits in three visibly, inside the same flash limits.

- **One groove for everything** (`stage/groove.ts` `grooveAt`, `LiveGroove`). The hits of `audio/hits.ts` become the accents of the song (`accentsOf`): what a listener's foot does with them, not what the curves say. In the curves a hat between two beats is as strong as the snare, so where the grid can be trusted (`footOf`) the beat leads, what lies between counts for less, and in loud music a beat that guitars cover is struck all the same. None comes within `ACCENT_GAP` (0.24 s) of another; where a quick song's eighths are nearer than that, the one on the beat is taken. A new pose waits for a bar line somebody plays on, but not for long (`WAITS`): a punk song whose tempo was read as two thirds of itself once stood in one pose for a minute. From them, at any moment of the song's clock: `press` (a low hit) and `knock` (a high one), `sway` (over to the other side with each beat, every second one of a fast song), `drive` (everything struck so far: what turns or runs goes on with it and rests in between), `lift` and `hush` (the bar, and the last beat, before a louder section). It is a pure function of the song's time: a poster shows the same frame of a second live, in the simulator and in the export, and stands still with the music (its bands and prints as the last hits left them, nothing half faded). In 電影感 and 雕塑 the answers fall at the same moment everywhere too, but a scene's own clock counts from when it came up and flows on slowly while the song is paused (「凍結畫面」 holds it), so those are not the same frame for frame. How much of it a section takes is its own (`sectionGain`, `audioReactivity`), and the operator's: 跟著節奏動 標準／輕／關 (`output.groove`, `LEVELS`; absent = all of it). Another setting comes in over 0.3 s in everything that goes by it: the live stage hands the share it has come to (`StageEngine.share`, 0–1) to the camera, the program, the sheet, the piece and the words, and nothing reads the stored setting beside it (`aheadOf`: words that wait slide from 0.6 through 0.78 to full; the export and the simulator have no hand on the control and take the song's). 關 takes the drums out of the picture, the light, the models, the captions, the letters that beat or tear and the flash on a photograph's cuts (`shareOf`, `punchOf`; the cuts themselves are its treatment and stay), and what a scene does by itself goes on. What is counted instead of measured (a poster's rows on the beat, the dashes round a board, the phase of the water) goes to rest in one step then.
- **What the flash limit leaves** (`stage/safety.ts`, untouched). A part of the wall counts as changed when a quarter of its fields go a tenth lighter or darker within a tenth of a second, and four such changes in a second engage the limiter. A kick at 130 BPM is over two a second, there and back is over four: nothing large may go out and come back with every hit, however softly. All the answers below follow from that. What is thrown out stays out, and lies wholly on one side, lighter or darker, of what it covers; what goes back (the bands behind the words, the blocks that count a bar) goes so slowly that no quarter of a part leaves at once; and what does pulse stays under a tenth on every single pixel.
- **On a poster the picture prints again with every hit** (`poster/moves.ts`). Each hit sets one more flat print out behind the subject, in another ink of the song, a step further than the last: one, two, three, four. The next bar strikes a new pose, with a cut: the photograph is cut anew, the character leans the other way, the plates lie another way out of register. Before a louder section the count goes past its end. A section's first words come onto the sheet that has been up since its first beat, so the two are one sheet with one count (`sheetUp`): what the hits have set out there stays out. The print's ink is lighter than all it covers or darker than all of it (`trailOf`), and beside words on their side.
- **Under the words the ground moves, never the letters** (`poster/strips.ts`). Type that bounces is a music player. A low hit throws a flat band in behind a row from the left, a high one from the right; it is there at once and is drawn out again, no faster than the limiter's own grid allows on a wall of this shape (`paceOf`). Columns have theirs from above and below, a label another paper from under it. A quiet sheet keeps its bare ground and counts the bar in four blocks along its lower field; in the bar before a louder section they go up like stairs and stay. The colour is each ink pair's own (`inks.ts` `under`): letters are read on it at 4.5 : 1 (a letter in another colour keeps the bare ground), and it stands on the letters' side of the ground. A row that is still to come gets none before it is up, and with 跟著節奏動 at 關 the rows keep their sizes too (`SheetClock.calm`). Three ink sets changed their two verse sheets for it: in all sixteen the quiet ground is now the darkest one, so the chorus is where the wall opens.
- **街頭招牌** (`poster/signs.ts`): the line round a board is broken into dashes that every hit sends one step on, and a board without words carries a row of chevrons in which each beat of the bar has its own.
- **In 電影感 the scene's own movement is gathered on the hits** (`stage/camera.ts` `surged`). A film is one shot: nothing jumps, shakes or zooms in and out. Every hit pushes the scene's clock on by up to 0.75 s within a third of a second, and until the next it goes slower, so waves run and tunnels come nearer with the drums. A scene that goes slower than `LULL` by itself is pushed and held back less (`takes`): what is calm stays calm, and no clock runs back. What each section takes is added up as the song goes (`driven` on the live stage, `SceneClock.ahead` in the export): with another section, or another setting, the scene goes on from where it is. The model swings over with every beat and what hangs loose on it swings more (`sculpture/pose.ts`). It has weight: the beat pushes it and it is there a third of a second later (`overOf`), and no point of it goes farther than `SWING_MOST` (6 % of the wall's height) from one side to the other. A bright edge relights every field it crosses, so a balloon or a letter that filled half the wall and swung twice as far, three quarters of the way within a tenth of a second, used up the flash limit by itself: with a new line of words in the same second the limiter dimmed the chorus. The camera is up to 3 % nearer in the song's loudest music and up to 2 % more at the end of the bar before a louder section, which it keeps on the first beat and gives back over `LET_GO` (6 s). Where somebody cuts the music's clock (a looped section begins again, M, a jump, 凍結畫面 let go) the music is somewhere else in one frame, and so was the camera; it now goes there from where it is, over `GOES` (0.6 s, `OneShot`), and a jump counts as no hits passed. It goes the same way where the music sets in or stops altogether (the first beat somebody counts, a section it does nothing to), and so does what a song's own picture reads off the song's clock: how far the song and the section have come, how far a piece has opened (`Carried`). A picture that leaves in a change goes as it was at its section's end. A frozen stage stands still in all of it; only another section still shows there, or 凍結畫面 could not be let go into the right one: it shows as it is when nothing has led up to it (a chorus open, a quiet part shut), and as it begins, a section that was over by then too (`begins`); the song's own clock stays where the stage was frozen, or a model would turn with it in one frame. A 雕塑 comes after itself in a loop from the second round on, until the song has left it, and in a held section once the clock has run out of it: the key by itself does not move it (`stands` in the engine). A 雕塑 whose chorus is on before its bar line, because its first line is sung into it, is where the song is all the same (`EARLY` in `monument/state.ts`): it gathers through the pickup and opens with the bar. The export asks for one moment after another and is where each of them is (`at`). A section that goes round (`StageState.looping`) gets ready for no louder one. The words are laid on after it, so what makes way for them in the picture, or takes their shape, does so where the camera will show it (`underLens`, `uTypeZoom`).
- **…and its light answers** (`stage/finish.ts` `litBy`, `scenes/camera.ts`). A kick swells wide through the air, a snare flares at the lit edges; a side light opens on the left with one bar and on the right with the next; where the picture is dark, and half as much again of nearly nothing would be nothing, two lamps above the frame strike down through the air in the song's colour and swing away (as many of them as there is picture: none across a section that is black on purpose, `pictureOf`). In the last beat before a louder section the light sinks and the lamps go out, so the change has somewhere to come from. Every one of these is held under the tenth per pixel: added light is large where it is dark and small where it is bright (`LIGHT_UP`, `LAMPS.most`, `HUSH_MOST`, `LIT_ROOM`). The one that was not at first — a paper lantern a third of the wall wide, burning up by half on every beat, on top of the finish's own hit — engaged the limiter, and is why.
- **A scene key changes the picture and nothing else.** The words come and go with the song's sections, so only a change of section takes them along (`DirectorFrame.entering`); a key pressed under a sung line used to fade that line out and in again. The camera, the lamps and the finish belong to a scene: a 雕塑 and a 看板 are already finished and stand still, so where a key lays a scene over one of them, or takes it off again, all of it comes and goes with the scene (`sharesOf`). It used to be there at once, and moved the edge of a full HD wall by up to 24 px in one frame.
- **雕塑畫面** (`monument/state.ts` `STRUCK`): the piece swings three degrees over and back, the light that runs through its metal goes on with each beat instead of gliding, and its lamps burn up with the hits. Where a section goes round (循環段落) or is held (保持段落) it comes after itself (`MonumentTrack.round`): it begins as it ended, so nothing falls shut at the seam of a loop, and held it stays as the section left it while the song runs on.
- **A section begins on its bar** (`section-starts.ts` `onBars`). Many a section begins where its first line does, and a singer comes in a little after the bar's first beat or a little before it. Everything that goes by the section's start (its picture, its bars, the light that sinks before it) was as far beside the music. Where the count is sure, a section after the first now begins on the bar it belongs to (or on its beat, in the middle of one), unless a line would change sides or a section get shorter than `LEAST` (2.5 s). New designs get it when they are made (`normalize.ts`), saved songs when they are read (`storage.ts`; nothing is written, and the small picture stays valid). Without a sure count nothing is moved.
- **A line belongs to the section it is sung in** (`timeline.ts` `linesOfSection`, `sectionIndexForLine`: by a moment a little into the line, not by its first word). The wall always counted that way; whoever *planned* a section (the designer's prompts and proposals, the normalizer, the cue sheet, the overview's pictures, the styles a console offers) asked for the lines that start inside it. A chorus whose only line begins half a second before its bar line had no words for them, and a proposal hid the words it does have. All of them ask the same function now.
- **Only what is played has its lines on the wall** (`StageState.among`, `lineAmong`). A looped section used to show the first words of the next one at the end of every round, and a section somebody jumped to the last words of the one before. The console now says which sections count: the one that goes round, or the one that was gone to and what follows it, until the song has left it or another moment is asked for. Its own line and the sheets a 看板 keeps up after theirs both keep to it. Pressing 循環段落 changes nothing that is on the wall: in its first round a loop keeps only the next section's early words off, and a line sung over from the section before stays until it is sung; going round counts as going to the section, so from the second round on that line is not there. The poses of a sheet are counted by the line that was to follow it, whether that line comes or not, and so is the bar whose growth its rows leave out because they are about to go. The sheet itself stays until the loop goes round (`sheetEnd`), also one that was sung over from the section before. A loop is left by going to a line of another section, not by when that line is sung.
- **A section arrives on its first beat** (`stage/change.ts`). Every change ran for about a second and began slowly: a chorus was half a second old before the wall showed it. Music that grows, or goes on as loud, now *arrives*: the new picture starts with the first beat and is most of the way there a tenth of a second later. Music that falls by `FALL` (0.12) or more *lets go* over the old time. The hit a section begins on falls with its first frame and is as loud as what it opens (`groove.ts` `LANDS`): the two come from different parts of the analysis and lie two or three milliseconds apart, so the new picture stood there for a frame without the light of its first beat. One rule for the live stage, the export, the media and what the consoles say (`changeName`); the printed poster cuts as before. A song's own picture runs its change also between two sections that look the same (it reads which one it is in), and a scene key laid over it, or let go, fades over 0.6 s.
- **A chorus goes on from its build** (`stage/program/between.ts`). A program knows four states (`uMode`) and how far its section has come. The change used to count `uMode` up between the two and hand over the new section's progress at once, so in a composed picture the subject that had grown for a whole pre-chorus was back at a verse's size on the chorus's first frame, and only then opened. A build now goes *up* into its release: the picture stays as far as it had come and opens from there; every other change closes the old state first and goes on as the new one, on the beat where the music arrives; and no state ever shows another one's progress. The composer's text lives in the plans of all songs since round 23, so what it needs for that is put into the text where it is read for the stage and the export (`programCode` → `composedCode`): between 2.1 and 2.5 `uMode` is a build that opens. At the whole numbers every picture is what it was, and a program somebody else wrote sees 0 to 3 as its contract says. The brush, whose stroke was written across its section, had an empty sheet on that beat: a chorus's stroke is there whole now (in a new design a little thinner for it). Where the words change sides, what stands opposite them goes over with the state, as one cut (`goesOverAt`): a picture asks which half of the wall the words are in, so its subject cannot be halfway across, and while the words' box was moved along with the change a chorus opened on its old side and jumped to the other an eighth of a second after the beat, large and lit by then. Where the music arrives it is there with the first beat now, and whole, in its size, its light and its colours (`cutsOver`): brought over as it had stood and opened there, it went dark on the one side, lit up on the other and swept its edges outward in the tenth of a second after, three changes where the beat is one. Where the music lets go it goes over as a moving lamp does, in the dark (`movesDark`): its light goes out while the old state closes and comes up where it lands. At full light the ring of a chorus drew in, jumped across and lit the other side, five changes in half a second. A box that stays on its side still moves along (`blendProgramDraw`), and a 雕塑 keeps its place for the whole song. What counts as another side is what the picture itself makes of the words' box (`roomOf`): a composed picture asks for its middle, so on a wide wall a band of words across all of it is none, and on a tall one it is over or under; a 3D model makes way for a band on every wall, and a picture Claude wrote may, for its contract says that the box is in one place or the other and never on its way.
- **Two pictures made of bright lines** (`stage/program/steady.ts`). A hit pushes the scene clock on by up to three quarters of a second. Most pictures take that as a step. In the rays (放射的光芒) the fan turned by up to two thirds of the space between two rays, so light and dark changed places over half the wall on every beat; in the archways (光之門) the first gate belonged to the row that comes up to the viewer, and as a chorus opened it had to be in its place there at once, three times as large within a tenth of a second. Both are what a flash is, and the limiter dimmed them in the middle of the chorus. A hit now turns the fan by about a tenth of that space and throws the rays outward, and the first gate stands where it is while the ones behind it light up where they stand and come up to it. The rays that are left when a section is quiet are the same few for the whole song now, so they stand spread round the circle: bunched together, they had all turned below the frame for half of the way round, and a last section stood empty behind its words. Where the point they leave lies below the frame, they reach further into the picture. The composer writes them so; the songs saved before have the old lines in their plan and get these where the text is read (`composedCode` → `steadied`), for the stage, the export and the card in the library (`server/thumb.ts`).
- **電影感's words light up as they are sung** (`type/sung.ts`). A line is there whole from its first moment, or nobody could sing along; what is still to come is printed at `AHEAD` (0.6 of full strength) and each word comes up with the voice, 0.12 s early where the lyric knows the times of its words, on the beats inside the line's time where only the line has one. A few words before a long gap come up at the pace of speech instead of being spread over the silence, and a line on its way out keeps the light it had. This, the light that sinks before a louder section and the blocks that go up like stairs need the song's own clock: a line cued by hand is there whole at once, and nobody can know then when the next section comes. A word that is sung keeps the stage's own floor (`scenes/legibility.ts`); one that is still to come reads at 3 : 1.
- **Picture and sound at the same moment** (`console/lead.ts`). The player's clock says which sample went into the audio engine, not which one leaves the loudspeaker (10–50 ms later on a computer, 100–300 ms over Bluetooth), and a projector or LED processor takes its own time. The wall is now drawn for the moment it is *seen and heard*: song time + the browser's two refreshes + the screen's delay (畫面對時, set once per computer in the 同步 tab) − the engine's delay (`outputDelay`: `baseLatency + outputLatency`). Inside a looped section it goes round with the sound; just after a start or a jump, while a late loudspeaker is silent yet, it waits on the frame that was gone to (`RunsFrom`) instead of blinking back into the section before. That wait, and the one while the player loads the part it was sent to, travel as `StageState.starting`: the clock stands, but it is not a pause, so a sheet keeps the words that are about to come. A song that is stopped stays on the frame that was on the wall (`stood`; a jump while it stands goes exactly where it was sent), and 下一句 and 上一句 count from the line that is seen, not from the one that has just gone to the loudspeaker (`shownTime`). The test pattern has a dot that crosses a mark on every beat to set it by: it runs, it does not flash. Live input cannot be known in advance; a counted beat can (`beatAhead`).
- **歌詞偏移 moves the words, not the music** (`shift.ts` `movedBy`). The offset was added to the song's clock, so an operator who asked for the words 0.3 s earlier also had every drum, bar and step of the wall 0.3 s before it was heard. The clock is now the song's own (`songTime()`), and whoever asks when a line or a section comes asks the project with its words moved (`inTime()` in the controller, `projectInTime` for the console's lists and timeline, `StageEngine.lay()` for a stage). Up to 0.6 s the sections stay where the music changes; a larger offset (another intro) takes them along, onto the bar nearest to where they then belong; no line changes its section either way. On the wire `t` is still the words' clock with `offset` beside it, so a window from before the change reads it as it always did; `songState` takes the two apart. The project itself is never changed: it is what is edited, saved and sent.
- **A timecode in 手動切換** brings the lines by itself, so the wall is the one of 跟音檔 (`StageState.timed`, `isTimed`): the song's own hits, the words lit as they are sung, the light that sinks before a chorus. It used to wait for a microphone and answered nothing.
- **手動切換** gets its wall from what it can hear (`LiveGroove`): hits from the microphone or line in; the bar from Tap tempo, whose first tap is now the "one", or from MIDI clock's Start. While nobody sings a poster goes through its plates there too (`LiveGroove.counts`): on the bars somebody counts, else on the strong hits it strikes its poses on, each taken for a bar of `FREE_BAR` (2 s); when the count or the music stops, the plate stays. There is one count, the console's: the analysers follow it (`TapClock.counted`, `follow`), so a microphone opened after the taps keeps the beat. The beat is sent for the moment it will be seen and the levels are what was just heard; `LiveAudioFeatures.ahead` says how far apart the two are, or every hit would fall beside its own beat. A tapped tempo alone moves the wall; the line in stays open from song to song in a show; a MIDI player that has stopped reads 已停止 and leaves the beat to what else can be heard; an input that is unplugged says so; and the 同步 tab says what the wall is following.
- **Every window hears the same band** (`stage/ear.ts`). Each stage used to listen for itself, by the time of its own frames: two projectors that draw at 60 and at 25 frames a second, or a window opened in the middle of a song, struck other poses, turned other plates and lit from the other side. The ear now belongs to the store and is stepped by the states the console sends, at the time each was sent. A window that opens later gets the console's memory of the band with the project and goes on from there; whoever has listened longer is kept, so a console that is reloaded turns no wall round; and a wall that has heard more than the console answers its project with what it knows (message `ear`), or a window opened after the reload would strike other poses than the one beside it for the rest of the song. Where a beat is told and nothing is heard, `audio.expect` carries how loud the section should be.
- **A room is no band** (`audio/live-features.ts` `Loudest`). An input remembers how loud the band has been and takes what lies far below it for the hall it plays in: the first 22 dB down count in full, from 37 dB nothing does. After a song at −18 dBFS a room at −50 dBFS gave 27 to 29 hits in ten seconds, now none. Before anybody has played, a steady noise has to swell to count (0 to 5 hits in ten seconds, 8 to 31 before). A show keeps the memory from song to song; switching the input off forgets it.
- **A tapped tempo stays with the song** (`TapTempo`, `LiveAudioFeatures`). Eight taps by a hand that wavers by 15 ms, taken as the median gap, were a quarter of a beat off after a quarter of a minute. The tempo is now the line through up to 32 taps (a slip is left out; three in a row beside the beat are another tempo) and the beat is where the last four say. With an input open it is corrected by what is heard, in place and in length, by at most 6 % of what was tapped. On two recordings eight such taps are more than a quarter of a beat off after half a minute in 20 % and 10 % of the runs (35 % and 35 % before), after a minute in 18 % and none.
- **One clearance round the words** (`scenes/words-mask.ts`). Programs, models, stills, the finish and the lamps each kept off the words with a feathered box of their own; on a broad glow that was a dark rectangle with corners. All of them now use one round, wide fall (sigma 0.06–0.2 of the height), so there is no edge to point at and no line where one light ends and the picture under it has already gone dark. A program that was stored with the old one gets the new one when it is compiled (`withWordsMask`).
- **From one line to the next** (`stage/words-place.ts`, `handOver` in the type layer). Every line has a box of its own, and the light left the one place and came back to the other in a single frame: on the beat a line begins on, half the wall blinked, and it was not the music. On the way there are now two boxes: the new place is clear within `MAKE_WAY` (0.08 s), while the old words leave; the old one has its light back after `COME_BACK` (0.45 s), and what stands between them keeps its own. A line in the way of the next one is off the wall in `HURRY` (0.15 s) and the next one comes up a tenth of a second after its time. So all that goes dark goes dark together, and one line taking over from another is two changes of the wall's light. With twice as long it was four, the old words going in two steps with a drum's answer between them, and that is all the flash limit has for a second: a bright model beside the words engaged the limiter at a new line. A line that comes up on a wall without words has its place at once. Where a section arrives, the last line is gone with its first beat, and so is the dark that was kept for it (`stepPlace`'s `arrives`): a chorus used to stand for almost half a second in the shadow of words that were no longer there. A line that the last section's singer holds over the bar is relieved later in the change, off the beat, and hands its place over as any other does (`justArrived`). A photograph in 避開歌詞 makes way by the same two boxes, on the stage and in the file (`scenes/media.ts`); it dissolves over the whole change while everything else is there with the beat, so it keeps the last words' place until it has gone (`stepWords`), or it lit up there as it left. So does a still that makes room for the next section's (`media/background.ts`). On the live stage a picture's values are made before the type layer has run, so it is given this frame's words afterwards (`program/runtime.ts` `wordsOf`); it used to have the frame before's.
- **What was not done.** Letters that bounce or scale; a spectrum or level meter; a strobe; camera shake; a zoom on every beat (1.8 % on every strong hit was tried: the picture answered the three recordings no more with it than without). A subject may still be a quiet one: where a section is quiet its answer is small on purpose (`sectionGain`).
- **Checks.** What counts as a hit, a bar and a tempo, and what a live stage can know of them: `stage/groove`, `audio/bars`, `audio/live`, `midi/clock`, `sync/engine`, `console/tap`, `console/sync`, `console/show-controller` tests. Which section a line belongs to and which lines are played: `timeline`, `console/controller`, `designer/round46`. How a picture goes from one state into the next, and what a hit may do to one made of bright lines: `stage/program/between`, `stage/program/steady`. What a hit prints, how fast it may go back and in which colours, for all sixteen ink sets: `poster/moves`, `poster/strips`, `poster/signs`, `poster/inks`, `poster/frame`, `stage/poster/shader`. The light, held under a tenth on every pixel, and the clearance round the words: `stage/finish`, `stage/camera`, `sculpture/sculpture`, `monument/monument`, `scenes/words-mask`, `stage/words-place`, `scenes/background-words`. When a section arrives and when it lets go: `section-starts`, `stage/change`, `stage/offline`. The words: `type/sung`, `type/type`, `type/poster`, `type-layer`. The wall's own moment: `console/lead`, `console/controller-lead`, `stage/protocol`. What the parts of a stage do together, frame by frame, in the real engine and the real export on a stand-in page (keys, settings, jumps, an offset, a timecode): `components/stage/stage-engine` on `test-stage`; two windows that agree: `stage/ear`, `projection-output`. `scripts/legibility.cjs` now measures a song's 電影感 also where the song wears a 看板 (it takes the poster off for the run and puts it back).

### Round 47: the library's subjects are made in Blender

"Do you use something like Blender?" — until now, no: a 立體主角 was a list of boxes, lathes and petals (round 41), and close up it was plastic. The same peony modelled in Blender beside it (petals with a thickness, light coming through them, creased edges) settled it. All 25 subjects of the library are now modelled there, and both looks draw them: 電影感 lit, 音樂祭看板 in paper, dots and ink. The site itself never runs Blender: a script makes one file per subject, and the file is what ships.

- **The workshop** (`scripts/blender/`, its README is the guide). One Python script a subject (`models/<id>.py`) on top of `kit.py`: any modifier, curve, boolean or simulation Blender has, thin sheets with two sides and a round edge, shapes that change as they open. The rig stays the library entry's (`library/*.ts`: materials by colour role, groups and how they move, lamps, camera, floor), read through `rig.cjs`, so the beat, the opening in a chorus and the colours of the song work as before, and a file made for another rig is refused when it is read. `look.cjs` draws a subject as the stage does, without starting the site.
- **What a file holds** (`public/models/<id>.bin`, `baked/file.ts`). The shape, and for every vertex its *answer to light*, not light: nine numbers that say how much of the light from each direction reaches it, past its neighbours, off them and through a thin petal (precomputed radiance transfer, three bounces, worked out by `light.c`; not Blender's renderer), one set shut and one open, and one number more for each lamp of its own. So the lamps may go on turning round the subject while the song plays and its soft light stays right. Colours are not in it. Whole numbers, each stored as the step from the last, deflated: 15.5 MB for all 25, 1.4 MB for the largest (the peony), at most 60 000 vertices.
- **What the stage does with it** (`baked/shader.ts`, WebGL2). Per part and frame the key, the rim and the air are asked of those nine numbers; over them, per pixel, the key's crisp shadow, a height map for the surface close up (`public/models/skins`: petal veins, paper, cloth, wood, bark, leather, hammered metal …), a photographer's room mirrored in whatever is polished, lacquer, velvet, clear glass with thick edges, flames and neon that are hottest in the middle. What shines throws its light on what stands near it, from its real shape: neon on its board, a flame into its wax. The exposure, the limits on what a hit may add and the shadow maps are the ones of the parts.
- **For print** (`baked/print.ts`). A 看板 has three tones at fixed limits, and how much light reaches the side one sees is each model's own affair. So its light is measured first, where the wall sees it and evenly over its surface, for every way a sheet turns it, with the lamp on the side that sheet has it, shut and open (once each); then it is exposed as a printer would: about a third of it paper and a fifth ink, whatever the model. What is painted dark stays ink. The ink lines are drawn where the depth jumps, finer than before, so a petal over a petal has its line. What shines is paper, but the dark bars of a test card are ink. A subject taller than it is wide, from whichever side, now stands three times on a poster and fills its thirds (`frame.ts` `slender`, `THIRD`): alone it left most of the wall empty. Where a third is too narrow for it (a guitar on a 4:3 wall) there is one. On 街頭招牌 it has the narrow board only if it stands on that whole.
- **In a quiet part** the same lamps left wood, cloth and brass a silhouette, as the parts had been. A Blender subject gets most of that back (`pose.ts` `QUIET_BACK`, a power of the key itself): 1.8 times the light in a verse, the same light in a chorus, and from one to the other it only goes up.
- **Beams come from what shines** (`stage/finish.ts` `streamsFrom`). The shafts of round 40 stream away from whatever is bright, and a white plate on a guitar or a chain's glint is only lit: it dragged pale smears into the dark beside it. A subject without a lamp of its own (its entry's `lights`) now throws none, also one that Claude builds. Lanterns, windows and neon do as before, and so does a scene without a subject.
- **A louder section's first beat** (`program/runtime.ts` `unfolding`). A subject's parts used to open together with its light, within the change itself. With the finer shapes that was too much at once: a padlock's shackle, its chain and the light on all of it passed the flash limits on the very beat they were for. Now the light is there with the first beat, and where the subject opens by more than half (a chorus) its framing, its light and its colours are cut to on that beat, not eased (`cutsOver`: with only the framing cut, a lantern stood there for three frames as large as the chorus and as green as the verse, on its way to a far darker blue, and the flash limiter stepped in); the parts open over the bar that follows (a bar of the song, held to 1.6 to 2 s), which goes by at an even pace because every part already eases its own stretch of it. Sections that let go, 直接切換 and a song's first section are as they were, and what closes goes with the change, also into a section that is hardly quieter. A file works all this out from the song's clock. A live stage goes by its own wall (`StageEngine` `came`: how long the section has been on it, and how far open the subject stood when it came): so it opens as well where the song is paused at the chorus's start, where a window is opened there, and where a band is cued into it; from a chorus back to its own start it stays open; one that was cued too early and is taken back closes from where it stands (`blendProgramDraw`); 凍結畫面 holds it half open and lets it go on from there; and a chorus that comes to a frozen stage stands open, because nothing there would open it. A change that begins while another is still on its way goes on from the picture on the wall (`drawn`), not from that of the section it leaves, which was never up: a wrong section cued for a moment and taken back does not close a chorus and open it again. After a black section, or a scene that was held in its place, the subject is there anew, as in the file; where that one is taken back before the wall is dark, it stays open. A chorus that is jumped to waits until the song has loaded there. And 設計總覽's preview of one section at a time shows every chorus arrive, also after another one (`apart`).
- **Loading** (`baked/store.ts`). `baked/models.json` ships with the site: how large each file and subject is, and the file's fingerprint. A layout therefore gets the same answer on the server and in every window whether or not the file has come, and the address (`?v=`) changes with the file, so it may be cached for good (`next.config.ts`; not the redirect to the sign-in page: `proxy.ts`). A file is fetched once per window, ahead of the first frame that shows it; in a show the next song's comes while this one plays, and is asked for as long as that song is the next one (`warm.ts`). A hall's network drops out or crawls, so nobody waits for good: a first request without an answer in 4 s is sent again, and after 8 s the wall shows the subject built from the entry's parts. The file goes on being asked for, after longer and longer pauses, and after eight tries and a minute's rest from the start again, as long as somebody needs it; at once, with the count begun anew, when the network is back, or a video or a 單格預覽 is made. When it comes it takes over: in 電影感 the parts fade out and the subject comes up over 0.7 s, on a 看板 it is printed with the next sheet, or after a second when the song stands still. Where nobody sees it (黑場, another song, a scene without it) it has changed by the time it is back. Its surfaces (the height maps in `public/models/skins`) are waited for 2.5 s and put on when they come. While a 看板 waits, the song's character has the sheet, once and on one flat ground. A still waits 20 s, a video 60 s, both for the surfaces too; then the export says what is missing, the file or only the surfaces, and 取消 ends the wait. Neither goes from one to the other half way (`steady`). No such file, or one that cannot be read, twice: the parts for good. So on WebGL1, where the shaders do not compile, and on the server's own check of a picture. The stage root says `data-scene-sculpture` = `none`, `drawn`, `pending` or `failed`, and `data-scene-sculpture-from` = `blender` or `parts`.
- **Nothing heavy inside a frame** (`sculpture/gl.ts` `brace`, `gl/renderer.ts` `braceSculpture`). To put a subject together from its parts took a slow computer up to a second, in the middle of the song, just when the network had failed; to load a large mesh or link its shaders is a stop as well. All of that now happens after a frame, one thing at a time: what the wall lacks first, then what it may need next, and the parts in slices of 4 ms (`mesh.ts` `Steps`). Only the subject that is up on the wall is loaded ahead: there is room for four, and with several songs looked into one after another they pushed each other out again and again, and the one on the wall flickered. The light a print needs is measured only for what a 看板 prints, one pose a frame (where its file is late, two frames of 20 to 40 ms on the slow computer this was made on; none in 電影感). The next song's parts are put together while the song before it plays, once the wall would not wait for its file any longer (`warm.ts`); so a song that begins with the network out has its subject from the first frame. A running wall never puts a subject from the workshop together from its parts whole: until they are finished, nothing stands there. A 看板 gets ready the version it prints, which is another shape where a subject has people in it (the tram).
- **A song's small picture** keeps the version of the subject it shows (`ProjectThumb.model`; none where the picture was made from the parts). The list says which subject stands on each song's wall (`ProjectSummary.wallModel`, summary version 6; summaries of an older version are made again once, and kept: `sql-docs.ts`). When the library page finds an older picture it makes it again, quietly, after the songs that have none or have just changed their look: at most eight old ones each time the page is opened, and only where this computer can draw the new one with all of its surface (`thumb-backfill.ts`, `stillHelps`). A still made before the file had come is made again when it has, and goes on asking for it for ten minutes (`key-still.ts`). One that this computer could not draw all of (the subject, the song's 雕塑, the sheet, the words, the finish: `OfflineStage.partial`) is shown there and never kept as the song's picture. One made before the last of the subject's surface had come is kept without a version, so that it is made again; the still in 設計總覽 waits up to 15 s for that once the file is here. A preview of the next version keeps no summaries, because it shares the published site's database. Nothing else about a song changes: it had `{ library: "peony" }` and still has.
- **Claude's own models** are what they were: built from parts, in the browser, because Blender is not there when a song is designed.
- **Not done.** Reflections of the subject in itself are an estimate (what it mirrors is a room, not its own parts). Three subjects are weaker than the rest: the armillary sphere is busy, the umbrella is flat in warm pinks, the tram's roof is nearly black. On a street sign the crescent built from its parts (only where its file cannot be had) loses about a sixth of its outline. Where a file takes longer than 3.5 s, the two shaders its parts need are linked then, one a frame: that is still a longer frame each on a computer that links slowly. The frame rate on a real GPU was not measured (105 000 triangles, at most).
- **Checks.** That every file fits the entry it was made for, stays inside its hull while it opens and is printed a third paper from every side a sheet shows; that one made for another rig is refused; how a file is asked for when the network is slow, gone or back: `sculpture/baked/baked`. The parts that stand in, on a 看板 and in 電影感, live and in a file, and the first bar of a louder section, played, paused, cued, frozen, taken back, taken back at once and after a black section: `components/stage/stage-engine`, `stage/program/program`, `sculpture/sculpture`, `poster/frame`. A file that comes late: that nothing jumps, that no frame loads or compiles anything, that it is asked for until it is here, that the next song's parts are ready where it never comes: `components/stage/late-file`, `components/stage/warm`. Which subjects throw beams: `stage/finish`. The small pictures: `home/thumb-backfill`, `home/thumb-backfill-page` (the page itself against the app's own routes), `process/key-still`, `home/look-switch`, `server/storage`, `server/store/sql-docs`, `server/poster`. In a browser: `scripts/e2e-sculpture.cjs` (a file that comes late, one that never comes, WebGL1), and the real limiter over all 25 subjects in two songs, one of them at 177 beats a minute (see the PR).

## Modules

### SERVER — `src/lib/server/**` (except `designer/`), `src/lib/lyrics/**`, `src/app/api/**`
- Storage with atomic JSON writes, list summaries (accent = plan palette[1] or [0]), delete folder.
- `asr-align.ts` (round 15): the lyric ↔ speech-recogniser alignment of 「AI 自動對時」 and `han-data.json`
  (Traditional → Simplified, toneless pinyin; generated by `scripts/build-han-data.mjs`).
- LRC/plain parsing & serialization, `distributeLines` (the 人聲 curve's phrase alignment, `align.ts`, else
  the loudness spread; flags the lines it places `estimated`), `normalizeLyrics` (ids `l0..`, `synced`, the
  per-line `estimated` flags and `timing`), `estimatedFlags` / `estimatedCount`, `placeUntimed`,
  `reestimateLines`. PATCH `vocal` attaches a 人聲 curve to a stored analysis (round 14).
- LRCLIB client (`https://lrclib.net/api/search`, `/api/get`), `User-Agent: Livelyrics/0.1 (+https://github.com/alanwu14832-bit/Livelyrics-)`,
  prefer synced results whose duration is within ±3 s; timeout + graceful failure.
- Pipeline `lyrics → research → design → scene` (phase 7: the song's scene program), saving the project after each step; status
  `processing` → `ready` | `error`. Local mode: per-project **in-memory run registry** (cloud mode records
  the run on the project instead, see "Cloud mode"): a POST while a run is active
  attaches to it (replays past events, then streams live) — survives page refresh / React StrictMode.
  A run keeps going if the client disconnects. Steps: lyrics uses `lyricsText` if given, else keeps
  existing synced lyrics, else LRCLIB, else plain → `distributeLines`; research/design call DESIGNER.
  An attaching request first receives `{ type: "attached", steps, sameRequest }` (its own settings are
  not applied when `sameRequest` is false). `ProcessRequest.attachOnly` only watches: it attaches to the
  active (or just-finished) run and otherwise ends at once with `done` (ready) or `error` — it never
  starts a run. A failed step ends with `{ type: "error" }` only; earlier steps stay saved, so clients
  re-fetch the project after a rejection.
- Lyrics saves (PATCH `lyrics`, pipeline lyrics step) re-number ids `l0..`; `plan.lines[]` is re-pointed
  to the line with the same text (`src/lib/lyrics/remap.ts`) and dropped when that text is gone.
  PATCH `plan` is validated (`DesignPlanSchema`, ≥ 1 section), not normalized, so operator edits stay
  exactly as made; the renderer repairs anything out of range.
- All route handlers: `export const runtime = "nodejs"`, `dynamic = "force-dynamic"`; JSON errors
  `{ error: string }` with proper status codes; validate ids (no path traversal); size limit ~200 MB.
  `maxDuration` at most 300 (only the process, bible, arc and directions routes set it).
  Route context is typed explicitly (`{ params: Promise<{ id: string }> }`).

### DESIGNER — `src/lib/server/designer/**`
- `researchSong`: Claude (`LIVELYRICS_MODEL` default `claude-sonnet-5-5`), server tools `web_search_20260209` and (phase 8) `web_fetch_20260209`,
  adaptive thinking, streaming, `pause_turn` continuation (≤ 5), refusal handling, server-side
  `fallbacks: "default"` (beta `server-side-fallback-2026-07-01`). Every Claude call caches its system
  rules (`cache_control: ephemeral` on research, design, the structured jobs) and logs the turn's
  tokens (`TurnResult.usage` → `usageLine`: 「用量：輸入 …（快取讀取 …）、輸出 … tokens」) so cost per
  step is visible in the process log. Writes a Traditional-Chinese Markdown
  brief as the band's stage-visual designer: band identity & visual history (album art, MVs, logos,
  colors, past stage shows), song meaning/imagery, mood/energy arc, reference live moments; returns
  sources. Must not reproduce full copyrighted lyrics in the brief.
- Transient failures (HTTP ≥ 500 incl. 529, an `overloaded_error`/`api_error` inside an open stream) are
  retried by `withRetries` (`retry.ts`, wrapped around the deadline transport per step): after the SDK's own
  retries, wait 3 s and 8 s and retry the same model, then try `LIVELYRICS_BACKUP_MODEL` (default
  `claude-opus-5-5`, `off` disables) once — first request of a step only, never a `pause_turn` continuation,
  and never after output has started streaming. The backup sticks for the rest of that step. Injected test
  transports get no retries unless `DesignerDeps.retry` is set.
- Every Claude request (research, design, structured jobs) uses `adaptiveThinking()` in `claude.ts`:
  adaptive thinking with summaries plus `block_binding.prefix_mismatch_behavior: "drop_block"`
  (beta `thinking-binding-controls-2026-08-01`). Sonnet 5.5 binds thinking blocks to the conversation
  prefix and, on accounts created from 2026-08-31, rejects a replayed block whose prefix changed; a
  `pause_turn` continuation that isn't byte-identical therefore drops that block instead of failing.
- One shared SDK client (`clientOptions()` in `claude.ts`): the SDK reads `ANTHROPIC_API_KEY` /
  `ANTHROPIC_AUTH_TOKEN`; when `ANTHROPIC_WORKSPACE_ID` is set every request also sends the
  `anthropic-workspace-id` header, which an identity-linked key that isn't bound to one workspace needs
  (without it the API answers 400; `describeError` turns that and the invalid / unknown workspace
  errors into a Traditional-Chinese hint).
- `designSong`: a second Claude call with structured outputs (`DesignPlanSchema`) using the research,
  lyrics (with line ids + times), audio analysis summary (bpm, energy curve, section guesses), the
  closed scene/lyric-style vocabularies with descriptions, typography rules and the principles above;
  supports `instruction` + `previous` for re-design. Always passes the result through `normalizePlan`.
- Offline designer (no credential or Claude failure): deterministic heuristic plan from analysis +
  lyric repetition (chorus detection) and the 免費研究 findings (genre grammar, imagery, emotion, audio
  mood, sing-along), palette from them (else mood & a stable hash), generated geometric motif SVG.
  Without a credential `researchSong` is 免費研究 (`free-research.ts`, see phase 4b), also after a Claude
  failure.
- `normalizePlan`: clamp numbers, sort & cover `0..duration` with no gaps, colorway length 3, valid
  hex, WCAG contrast fix for `lyricColor`, CJK font must be CJK, drop unknown `lineId`s, sanitize
  `motifSvg` with a strict allowlist (fallback emblem).
- Only the SDK may call Anthropic. Never log API keys.

### AUDIO — `src/lib/audio/**`
- `analyzeSamples(mono, sampleRate, { side?, sideRate? })` pure & deterministic: STFT (own FFT), RMS energy,
  spectral-flux onset, centroid brightness, bass band, tempo (autocorrelation of onset envelope, 70–180 BPM with
  octave-error handling), beat tracking (DP), novelty segmentation (min section ~8 s), waveform peaks
  (~2000 buckets), envelopes at `envelopeRate` 20 Hz normalized 0..1, and (round 14) the 人聲 curve
  `vocal` from `vocal.ts` (with the side signal when given, else the mono model).
- `analyzeFile(file, onProgress)`: decode with Web Audio, downmix (+ the side signal (L − R) / 2 of a stereo
  file, `sideOf`), run in a Web Worker (`new Worker(new URL("./analyze.worker.ts", import.meta.url))`), fall
  back to main thread. The lyric editor also runs it on a stored song's audio to add a missing 人聲 curve.
- `readAudioMetadata(file)` via `music-metadata` `parseBlob`, fallback to file-name parsing.
- `live.ts`: `createMediaElementAnalyser(el)` (cached per element; must not break normal playback
  — connect analyser → destination), `createMicAnalyser()`, tap tempo; features 0..1.
- Unit tests with synthetic signals (click track tempo, loud/quiet section boundaries).

### STAGE — `src/components/stage/**`, `src/lib/stage/**` (except protocol.ts; `src/lib/stage/program/**` = 專屬畫面), `src/lib/type/**` (字體藝術), `src/app/p/[id]/output/**`, `src/app/s/[id]/output/**`, `src/app/stage-lab/**`
- `<StageView project store showGuides renderScale />`: WebGL scene layer + DOM lyric layer +
  blackout/transition overlay + optional test pattern & safe-area guides. Reads `store.get()` in a
  rAF loop (no React re-render per frame). Extrapolates time with `stageTime()`.
- One GLSL fragment shader per `SceneId` sharing uniforms (time, resolution, 3 colorway colors,
  speed, density, intensity, reactivity, live level/bass/onset, beat phase, analysis energy at t,
  motif texture). Section changes transition per `transitionIn` (cut/fade/flash/wipe/bloom), anchored
  to the song clock in track playback (round 12) and reaching the type pass.
  Overrides: scene, freeze, intensity, blackout (smooth ~0.4 s fade). Handles context loss, resize,
  devicePixelRatio, never throws into React.
- Lyric layer implements every `LyricStyleId` & `LyricPlacement`, plan typography via `fontStack`,
  emphasis words, translations, CJK line breaking (~16 chars, punctuation rules), fit-to-safe-area,
  legibility shadow/outline, word timing synthesized when `line.words` is absent, live-cued lines use
  `lineStartedAt`. Per-line `styleOverride` from `plan.lines`.
- Output page (`ProjectionOutput`, both windows): fullscreen black, no chrome, cursor auto-hide, F /
  double-click fullscreen, sends `hello`, answers `ping` with `pong`, applies `project`/`state`; the
  per-song window loads the project via API as a fallback so it can show the key visual idle frame before
  the console connects; the show window performs take transitions and warms `preload`s (phase 2b).

### CONSOLE — `src/app/p/[id]/page.tsx`, `src/app/s/[id]/live/**`, `src/components/console/**`, `src/components/show-live/**`, `src/lib/console/**`
- Controller: owns the `<audio>` (src `api.audioUrl(id)`), modes **track** (time = the audio's own time;
  歌詞偏移 moves the words on it, never the clock: `src/lib/shift.ts`, round 46)
  and **live** (operator cues lines; virtual time jumps to the cued line's start and runs until the next
  line's start; optional mic analyser + tap tempo), computes line/section, publishes `StageState`
  (30 Hz while playing, immediately on change), heartbeat, output-connection status, sends `project`
  on `hello` and after edits. Offset persisted per project in localStorage.
- Layout (dense, dark, keyboard-first): top bar (title/artist, mode switch, transport, time, output
  status + open-output button, redesign), left lyrics list (section-colored, current/next highlight,
  click = jump/cue), center live preview (`StageView`, aspect of the output window) + big
  current/next line, bottom timeline (waveform, section blocks, lyric ticks, cue markers, playhead,
  click/drag seek), right tabbed panel (設計 key visual & section rationale & quick per-section edits /
  研究 brief & sources / 控制 overrides / 同步 sync source, lock and MIDI (phase 5a), offset, BPM, tap, mic).
- Modes in the UI (phase 7): TRACK is labelled 「跟音檔」, LIVE 「手動切換」 (the wire values stay
  `track` / `live`). The mode the operator picks by hand (`chooseMode`: the switch, M) is also stored as
  `livelyrics:console:preferred-mode` and is the starting mode of any song opened without its own
  settings (untimed lyrics still start in LIVE).
- 手動切換 with the track (`settings.liveAudio`, the speaker toggle next to the mode switch; off by
  default because a live band plays the song): in LIVE the audio element plays from where it is while the
  lyrics still wait for cues; play / pause drive both the virtual clock and the audio, the beat comes from
  the track (its analyser and beat grid at the audio's own time). Play means the music: pressing play in
  LIVE turns `liveAudio` on, and a track already playing keeps playing when the operator switches
  TRACK → LIVE (`liveAudio` turns on by itself); a silent LIVE is a paused track or the speaker turned
  off. Switching back to TRACK keeps the running track (the lyrics follow it from there).
- Remote keys (phase 7): the projection window forwards every key except F (its fullscreen), Esc, Tab and
  modifier chords as `{ type: "key", outputId, id, key: { key, code, shiftKey, repeat } }` (output ->
  console). `ProjectionLink` hands it once per console window (`id` de-duplicated) to
  `ConsoleController.onRemoteKey` listeners; the console view maps it with the same `hotkeyAction`
  table (minus help, open output and Esc). So a clicker aimed at the projector, or the projecting
  computer's keyboard while the output is fullscreen, cues lines too.
- Hotkeys (shown in a `?` overlay): Space play/pause (live: next line), →/↓ next line, ←/↑ previous line,
  Enter cue selected, B blackout, L lyrics on/off, F freeze, 1–9 scene override, 0 follow plan,
  [ / ] offset −/+ 0.05 s, T tap tempo, O open output, M mode switch, ? help; . / , next / previous
  section; PageDown / PageUp (what a presentation clicker sends) next / previous line in LIVE, section in
  TRACK; H 保持段落, R 循環段落 (phase 2b), X 回到手動 (phase 5a: stop following the
  timecode / MIDI clock; also in the show's look and pre-show views). The show console adds G (GO) and S
  (standby); the per-song console ignores them. Physical key codes (`KeyH`, `Period`, `KeyX`…), so an active
  IME does not change them; every toggle and jump ignores key repeat. MIDI controllers run the same actions
  (`src/lib/midi/actions.ts` → the view's dispatch, with the HUD); see 同步與控制器 (phase 5a).
- Re-design dialog: free-text instruction → `api.process(id, {steps:["design"], instruction})` with
  streamed progress; then broadcast the new project.

### HOME — `src/app/page.tsx`, `src/app/p/[id]/process/**`, `src/app/p/[id]/lyrics/**`, `src/app/p/[id]/type/**`, `src/components/{home,upload,process,lyrics-editor,type-editor}/**`
- Home: brand header, server status (Claude connected vs 免費研究模式 + the claude.ai option + how to
  set `ANTHROPIC_API_KEY` in `.env.local`), dropzone → metadata + analysis progress → editable song info
  + lyrics option (auto / paste) → create → `/p/[id]/process`. Library cards with accent, status,
  open / re-process / delete.
- Process page: step timeline, streamed research (Markdown), search chips, logs, error + retry, and a
  final key-visual summary (palette, concept, motif) with "進入控制台" / "編輯歌詞".
- Lyrics editor: table of lines (time, text, translation), paste / import LRC / LRCLIB picker,
  tap-sync mode (play, Space marks the current line start and advances), ±0.1 s nudge, auto-distribute
  (untimed / re-estimate the 「估」 lines / all), export LRC, save → `api.updateProject`, offer to re-run
  design. Round 14: per-line 「估」 provenance, re-estimation around taps and manual edits, the 人聲 lane.
  Round 15: 「AI 自動對時」 (`AsrTiming.tsx`, the engine in `src/lib/asr/**`: the in-browser Whisper worker,
  owned by HOME), the `aligned` provenance, 確認全部時間.

## Design system

Operator UI only (home, process, lyrics editor, console, stage-lab chrome). The projection output and
`src/components/stage/**` never use it. Spec and rationale: `docs/UI-AUDIT.md` §3 (Apple website + iOS HIG).

- **Appearance.** `:root` is light (apple.com) and follows `prefers-color-scheme: dark` unless the root has
  `data-theme="light"`. `data-theme="light" | "dark" | "console"` on any element scopes a theme to that
  subtree. The console page wrapper (`src/app/p/[id]/page.tsx`) is `data-theme="console"` (always dark,
  desktop density), `/stage-lab` is `data-theme="dark"`; `html` follows a page-level scope via `:has()`.
  Every scope declares `color-scheme`.
- **Colour tokens** (CSS custom properties, utilities via `@theme inline` so nested scopes work): `--bg
  --surface --surface-2 --surface-3 --elevated`, labels `--label --label-2` (all readable secondary text)
  `--label-3 --label-4` (non-text only), fills `--fill .. --fill-4`, `--separator`, tint (systemBlue, the
  only accent) `--tint` (non-text) `--tint-fill` (button base) `--tint-text` `--tint-text-on-soft`
  `--tint-soft` `--on-tint`, semantic `--red* --orange* --yellow --green --green-switch` (red = blackout,
  on-air, recording, error, delete; orange = warning, waiting; green = connected, done, on),
  `--segment-thumb`, `--scrim`, materials `--material-thin|regular|thick` + `--blur-*`, shadows
  `--shadow-card|lift|overlay|sheet|thumb`, `--hairline` (1 px, 0.5 px on 2x), spacing `--space-*`,
  `--page-gutter --group-gap --row-min-h --row-pad-x`. Utilities: `bg-surface`, `text-label-2`,
  `bg-tint-soft`, `text-red-text` and so on. Code that needs a raw value writes `var(--token)`.
- **No aliases.** The stage-1 transitional names (`bg-panel*`, `border-line`, `text-fg`, `text-muted`,
  `text-faint`, `*-accent*`, `*-ok`, `*-warn`, `*-danger`) were removed in stage 5; use the token names.
  `--focus-ring` is re-resolved in every `[data-theme]` scope, so a nested dark scope gets the dark ring.
  `--header-gutter` (16 px) is the inset of every full-width top bar.
- **Canvas** code reads tokens from its own element, never from `document.documentElement`, and re-reads on
  appearance changes: `readTokens`, `tokenAlpha`, `subscribeAppearance` in `src/lib/ui/canvas-tokens.ts`.
- **Type.** `--font-ui` (SF / PingFang TC, then the bundled Noto Sans TC, `font-sans`), `--font-numeric`
  (time codes, `font-numeric` adds tabular-nums), `--font-code` (`font-mono`: colour codes, LRC only). The
  stage fonts (`FONTS`, `fontStack()`) are separate; the raw `--font-sans` / `--font-mono` variables keep
  the stage's pre-redesign values outside the console, because the stage overlays read them directly. Scale:
  `text-hero text-large-title text-title-1..3 text-intro text-headline text-body text-callout
  text-subheadline text-footnote text-caption text-caption-2`; console `text-c-caption text-c-footnote
  text-c-body text-c-headline text-c-title text-c-clock text-c-now`. CJK text has 0 tracking (never
  positive, never uppercase); `t-latin` applies the size-specific SF tracking to Latin / digits; `tabular`
  for any number that changes. Minimum 11 px.
- **Radius:** `rounded-xs 6 / sm 8 / md 10 / lg 12 / xl 14 / 2xl 20 / 3xl 28 / pill 980` (px).
- **Surfaces:** `material-thin|regular|thick` (solid under reduced transparency, increased contrast, or no
  backdrop-filter support; never on the console top bar, panes or dialog scrims), `border-hairline`,
  `border-t|b|l|r-hairline`, `divide-y-hairline`, `ring-hairline`, `scroll-edge`, `shadow-*`.
- **States:** `press` (scale .97 in 80 ms, springs back on release), `press-tile` (.98), `press-fade`
  (opacity .6), `focus-inset`, `row-current` (the one current-row look: 3 px tint bar, tint-soft, 600),
  `row-standby`, `row-selected`, `skeleton` (static, appears after 300 ms), `reveal-on-scroll`
  (scroll-driven, rare moments). Focus ring: global 2 px tint `:focus-visible`, offset 2, never transitioned
  (outline colour is constant on every element); listbox rings the `aria-selected` option.
- **Motion:** `--ease-out --ease-in-out --ease-drawer --ease-spring` (critically damped `linear()` spring,
  `--dur-spring` 500 ms) and `--ease-spring-snappy` (`--dur-spring-snappy` 350 ms) are Tailwind `ease-*`
  utilities; `--dur-press|release|fast|base|exit|toast|page` via `duration-(--dur-fast)`. Always name the
  curve (`ease-[ease]` for hover and colour, 150 ms); Tailwind's default timing is left as shipped because
  the projection window relies on it; never `transition-all`. Loops: only `animate-spinner` (Phosphor
  Spinner, steps(8)); `animate-caret` (streaming text) and the one-shot `animate-halo` stop under reduced
  motion. JS: `spring`, `springSnappy`, `springMomentum`, `fadeReduced`, `motionFor()`, `scrollBehavior()`,
  `staggerDelay()` and gesture physics (`projectMomentum`, `rubberband`, `rubberbandClamp`,
  `createVelocityTracker`, `shouldDismiss`) in `src/lib/motion.ts`. Keyboard-triggered changes never
  animate; the console animates DOM with CSS only. Real-CSS primitives: `dialog.ui-sheet`, `dialog.ui-alert`
  (materialize: opacity + scale + blur), `dialog.ui-instant`, `.ui-popover`, `input.ui-slider` (set `--p`).
  View transitions (React `<ViewTransition>`): classes `push` / `pop` (page wrappers, links with
  `transitionTypes={["push"]}` / `["pop"]`), `xfade-forward` / `xfade-back` (same-route content), `morph`
  (shared elements, e.g. `project-art-<id>`), `view-transition-name: app-header` anchors the header; all
  become a 150 ms cross-fade under reduced motion.
- **Component kit** (`src/components/ui/`, demo of every state in the dev-only `/ui-lab`, `?theme=` and
  `?section=` narrow it). `index.tsx` is a barrel without `"use client"`: server components can import the
  hook-free parts. Button (filled, tinted, gray, plain, quiet, destructive, destructive-filled; `href` renders
  next/link; `type` defaults to `"button"`, so submit buttons pass `type="submit"`), InsetGroup / ListRow /
  FormRow, SegmentedControl, Switch, Slider, Stepper, Alert and Sheet (native `<dialog>`), Menu and Popover
  (Popover API; `MenuItem` takes `href` + `transitionTypes`), Tooltip, Toast stack (`useToasts`), Banner,
  Tag, StatusCapsule(s), Kbd, Spinner, ProgressBar, EmptyState, Skeleton, Disclosure, TextField / TextArea /
  Select, AppHeader (page and console variants; `heading` replaces title / subtitle), HUD, IconProvider
  (wrapped once in `src/app/layout.tsx`). Icons: `@/components/ui/Icon` (Phosphor, sizes and weights built
  in); the kit itself only imports `kit-icons.tsx`. The z-index scale is `src/lib/ui/z.ts`.
- **Project page chrome.** `src/components/home/ProjectHeading.tsx` is the one thumbnail + title block after
  「‹ 作品庫」 on the design overview, the lyrics editor and the console (same x on all three, shared-element
  names `project-art-<id>` / `project-title-<id>`); `ProjectNotFound.tsx` is the one not-found body under
  each page's header. The lyrics editor's 外觀 choice is applied to `<html>` before first paint by the inline
  script in `src/app/layout.tsx` (`src/components/lyrics-editor/appearance-script.ts`).
- **Preferences:** `prefers-reduced-motion` (no scroll smoothing, no decorative offsets, spring becomes a
  150 ms fade), `prefers-reduced-transparency` (no backdrop-filter anywhere), `prefers-contrast: more`
  (opaque separators, secondary text = label, 3 px focus ring), `forced-colors` (selection has an outline).

## Development notes

- `npm run typecheck` runs `next typegen` first, so the global `PageProps` / `LayoutProps` /
  `RouteContext` helpers exist on a fresh clone.
- **Upload limit** (round 10, B1). Local-mode uploads (`POST /api/projects`, multipart) pass through
  the proxy (`src/proxy.ts`), and Next buffers a proxied request body only up to
  `experimental.proxyClientMaxBodySize` (10 MB by default — a longer body is cut short and the route
  saw 「上傳內容不完整」). `next.config.ts` sets it to 264 MB = `MAX_AUDIO_BYTES` (200 MB) +
  `FORM_OVERHEAD_BYTES` (64 MB, `src/lib/server/audio-files.ts`); `upload-limit.test.ts` keeps the
  three and the dropzone's promise (`MAX_UPLOAD_BYTES`) in step. An upload that still ends early
  says how much arrived (`incompleteMessage`). `scripts/e2e.cjs` uploads a 24 MB silent WAV.
- `next.config.ts` copies ONNX Runtime Web's WebAssembly into `public/ort/<version>/` (git-ignored) every
  time Next loads it; an upgrade of `onnxruntime-web` gets a new versioned folder and the old one is removed.
- Isolated dev servers (`NEXT_DIST_DIR=.next-<name> npx next dev --webpack -p <port>`) are ignored by
  ESLint and git, but `next dev` appends `.next-<name>/types/**` entries to `tsconfig.json` (it checks
  for exact strings, so a glob does not stop it). Restore `tsconfig.json` from git after stopping one.
