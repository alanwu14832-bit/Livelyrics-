# Livelyrics — collaboration guide for any coding agent

This file is for an AI coding agent (Gemini, Jules, Claude, …) that joins this repository. Read it, then
`CLAUDE.md`, `AGENTS.md` and `docs/ARCHITECTURE.md` (the Round 22–32 sections are the newest) before changing
anything. User-facing text is **Traditional Chinese**.

## What the product is

Local web app: the operator uploads a song → the app (Claude, or an offline designer when there is no key)
researches it as the band's stage-visual designer and designs a key visual plus a lyric / animation plan →
an operator console drives a projection window that shows **animation and lyrics only**.
Stack: Next.js 16 (webpack), React 19, TypeScript, zod v4, WebGL (GLSL), vitest, Playwright.

## How the picture is made today

- The wall is drawn by a **scene program** (a GLSL fragment program) written by Claude, or built by the offline
  composer. Code: `src/lib/stage/program/` (`composer.ts` = the 13 forms, `critique.ts` / `probe.ts` = CPU
  render + self-check, `self-check.ts` = offline re-tuning, `wall.ts` = operator-facing names).
- The designer: `src/lib/server/designer/` (`scene-program.ts` form weights + prompts, `palette-targets.ts` =
  OKLCH palette ranges per genre, `offline.ts`, `concept.ts`, `prompts.ts`).
- Lyric typography: `src/components/stage/type/`, `src/lib/type/`.
- Video export (pre-rendered, for media servers): `src/lib/export/` (`frames.ts`, `encode.ts` using mediabunny)
  and the `/p/[id]/export` route. See ARCHITECTURE.md "Pre-rendered video export".
- Media and mood-board images (user uploads) show on stage through `src/lib/stage/media/`.
- 歌名字卡 (round 38): `src/lib/type/title-card.ts` (when, what, the synthetic line) and
  `TypeLayer.composeTitleCard`. The card is a line of the song's own type system: do not give it a renderer
  of its own, and do not let an image model draw words (ARCHITECTURE.md round 38 says why). A new face goes
  into `FONT_IDS`, `font-meta.ts`, `fonts.ts`, `FONT_CATALOG` and a voice's `fontsOk`; only OFL faces with
  full Big5 level-1 coverage.
- 立體空間 (round 40): `src/lib/stage/program/space.ts` (the `sp*` helpers, injected only where a program calls them: add
  one there and to `SPACE_KIT_DOC`, never to the prelude) and `spatial-forms.ts` (hall, gate, spheres, blocks). Light in linear
  (`spLin`), expose once (`spShow`). No ray marching: the server renders every program on the CPU several times.
- 字卡質感 (round 39): `src/lib/title-material.ts` (the contract), `src/lib/server/title-material-job.ts`,
  `TitleMaterialPanel.tsx`. The model's picture is only ever the colour of the ink plate
  (`materialInk` in `scenes/type.ts`, mirrored in `scenes/legibility.ts`): never let it into a coverage
  value, and keep every luminance decision after the safety pass (`material.test.ts` checks both). The
  layout key must not contain anything that changes between builds.
- AI 背景圖 as the main picture (round 36): `output.backdrop = "plate"`; the compose is the `uBackgroundPlate`
  branch of `behindScene` (`src/lib/stage/scenes/media.ts`), its constants are in
  `src/lib/stage/media/background.ts`, and `background-words.test.ts` runs that GLSL on the CPU. Keep the
  rule that nothing of the still is inside the words' box.
- 後製 (round 35): one finish over every frame (glow into the dark, a tone curve, the look's colours in the
  shadows), `src/lib/stage/scenes/finish.ts` (shaders), `src/lib/stage/finish.ts` (per-frame parameters and
  the test mirror). It sits before the type pass and the LED safety pass; keep it there.
- 場地模擬 (round 34): the live stage on the screen of a 3D hall, `src/lib/venue/` (the hall's numbers and
  geometry, pure) and `src/components/venue/` (raw WebGL2 over the real `StageView`). A new hall is one
  `VenueSpec` file; mark every number sourced or estimated.
- Paid, optional additions (each switches itself off without its key): AI 背景圖 (round 30, generated
  background stills, `src/lib/server/ai-background-*.ts`; round 32, the band's pictures as style references; round 33, a still becomes a looping clip through Gemini's
  video model, `src/lib/server/ai-motion-*.ts`; round 37, the still is both ends of the clip, so the loop has no seam) and 看成品 (round 31, Claude looks at real frames the
  browser rendered and may correct its program once, `src/lib/server/visual-review.ts`).

## Hard rules (do not break)

1. **Legibility first.** Nothing may fight the words: lit share and edge busyness inside each lyric box are
   capped (`scripts/legibility.cjs`, `critique.ts` checks `words-dark` / `words-calm`). Nothing goes near-white.
2. **Photosensitive safety.** Stage output goes through `src/lib/stage/safety.ts` (flash and luminance limits).
   Never add a path that bypasses it.
3. **Works offline.** Any paid or networked feature must be optional and switch itself off when its key is
   missing. The offline designer is what users without a key get.
4. **No new npm dependencies** without asking the owner first.
5. **Secrets.** Never put API keys, `.env` files or Vercel variables in the repo, in a PR, or in a prompt.
   Keys are pasted only into Vercel. Never ask the owner to paste a secret into chat.
6. **No user data in git.** `data/` is git-ignored: uploaded audio, lyrics and generated plans must never be
   committed. Do not commit dataset audio, lyrics or annotations.
7. `maxDuration` of any route must be ≤ 300 seconds (Vercel Hobby).
8. Never commit `tsconfig.json` (`next dev` / `next build` rewrite it); restore it with `git checkout tsconfig.json`.
9. Shared contracts (`src/lib/types.ts`, `schema.ts`, `stage/protocol.ts`, `timeline.ts`, `fonts.ts`,
   `api-client.ts`) change only with coordination. Say so in the PR.

## Commands

```
NODE_USE_ENV_PROXY=1 npm install        # in the cloud container, network commands need the prefix
npm run typecheck
npm run lint
npx vitest run                          # sync.test.ts / timecode tests can fail under load; re-run them alone
NODE_USE_ENV_PROXY=1 NEXT_DIST_DIR=.next-<name> npm run build
node scripts/e2e*.cjs                   # against a production server, see ARCHITECTURE.md "Development notes"
node scripts/legibility.cjs             # lyric legibility on real frames
node scripts/set-variety.cjs            # prints the 12-song form / palette matrix
node scripts/e2e-visual-review.cjs      # 看成品 in a real browser against scripts/claude-stub.cjs (never the real API)
node scripts/e2e-finish.cjs             # 畫面後製: the finish changes the frame, keeps black black, the console switch
node scripts/e2e-plate.cjs              # AI 背景圖 as the main picture, against scripts/image-stub.cjs (never the real API)
node scripts/e2e-title-card.cjs         # 歌名字卡 and the display faces (no AI service)
node scripts/e2e-space.cjs              # 立體空間: the four places, 「要有立體空間感」 (no AI service)
node scripts/e2e-sculpture.cjs          # 立體主角: pick, size, remove, export, a model from Claude (claude-stub.cjs, never the real API)
node scripts/e2e-piece.cjs              # 雕塑畫面: the panel, the song's curve, export, the loop file, a piece from Claude (claude-stub.cjs, never the real API)
node scripts/e2e-title-material.cjs     # 字卡質感, against image-stub.cjs (never the real API)
node scripts/e2e-designer-pick.cjs      # 請設計師挑一張, against claude-stub.cjs and image-stub.cjs (never the real APIs)
```

Known failures that also happen on unmodified main: `e2e-led` (navigation timeout), `e2e-sync` (timecode
dropout, sometimes beat-phase under load), `e2e-directions` and `e2e-free-research` (browser-error counts).
Anything else that fails is yours.

## Working together (more than one agent)

- Each agent works on **its own branch** and opens a **draft PR** into `main`. Do not push to `main`, do not
  force-push, do not rewrite someone else's branch. Merge conflicts: merge `main` into your branch.
- Pick **one clear scope per branch**. `composer.ts` and `scene-program.ts` are large and easy to conflict on;
  if you must touch them, keep the diff small and say which function you changed.
- Before asking for review: typecheck, lint and vitest clean; for anything visible, capture before / after
  frames and put them in the PR description (frames are JPEG, kept out of git).
- PR description: what changed, why, how it was checked (counts), what is not done. One honest paragraph is
  enough. No model names in commit messages or PR text.
- WebGL here runs on SwiftShader in the container: frames are faithful, frame rates are not.

## Definition of done for a visual change

typecheck + lint + vitest clean · `legibility.cjs` passes on emo, demo, folk and city pop · the critique
(`critique.ts`) shows no near-white and at most one miss per form × song · e2e results listed, with every
failure shown to reproduce on main · `docs/ARCHITECTURE.md` gets a short section for the change.
