"use client";

// 畫面風格 (round 43) on the design overview: 音樂祭看板 (a flat, printed look laid over the design) or
// 電影感 (the design itself). With the poster on, the panel picks its style, its inks, what is printed and
// how it is arranged. Every pick shows at once and is saved right after (the newest pick wins); no Claude
// call, no charge. The design underneath stays as it is, so the switch goes both ways without loss. Only
// 「請設計師看成品」 asks Claude: it looks at a few printed sheets and may change the picks once.

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Button, InsetGroup, ListRow, SegmentedControl, Sheet, TextField } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import { api } from "@/lib/api-client";
import { errorText } from "@/lib/console/ai-backgrounds";
import { INK_SET_IDS, INK_SETS, INK_STATES, type InkSetId, type InkState } from "@/lib/poster/inks";
import { titleGlyph } from "@/lib/poster/glyph";
import { POSTER_STYLE_INFO, POSTER_STYLES, type Poster, type PosterStyle } from "@/lib/poster/spec";
import { stageBackgrounds } from "@/lib/stage/media/background";
import { MODELS } from "@/lib/stage/sculpture/library";
import { formatTimeShort } from "@/lib/timeline";
import type { Project } from "@/lib/types";
import { reviewLine } from "@/lib/visual-review";
import { saveThumb, useKeyStill } from "./key-still";
import { glyphShows, lookOf, nextVary, oneGlyph, ownSubject, pictureNote, savePicks, shownSubject, storedPoster, withPoster, type Look } from "./poster-model";
import { reviewPhaseLine, type VisualReviewControl } from "./visual-review";

const LOOKS = [
  { value: "poster", label: "音樂祭看板", caption: "平塗的底色、撐滿牆面的大字，主角印成兩色網點。歌詞一句換一張。" },
  { value: "cinema", label: "電影感", caption: "照這首歌的設計方案：有光影和空間的畫面，歌詞排在留白裡。" },
] as const satisfies readonly { value: Look; label: string; caption: string }[];

/** How wide each ground stands in a swatch: the chorus' is what the audience remembers. */
const STRIPE: Record<InkState, number> = { calm: 3, rise: 2, loud: 4, flip: 2 };

export function PosterPanel({
  project,
  disabled: off,
  review,
  onProject,
}: {
  project: Project;
  disabled?: boolean;
  /** 看成品 of the poster (held by the summary); absent while the design itself is on the wall */
  review?: VisualReviewControl;
  onProject: (project: Project) => void;
}) {
  // Claude is looking at these very sheets: a pick now would throw the answer away
  const looking = review?.phase.phase === "sending" || review?.phase.phase === "waiting";
  const disabled = off || looking;
  const plan = project.plan;
  const poster = storedPoster(plan);
  const on = lookOf(plan) === "poster";
  const [suggesting, setSuggesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const headId = useId();

  // the song's picture in the library is the wall's: with the poster on, the poster
  const still = useKeyStill(on ? project : null);
  const fresh = still.status === "ready" ? still.still : null;
  const [kept, setKept] = useState(fresh);
  if (fresh && fresh !== kept) setKept(fresh);
  useEffect(() => {
    if (on && fresh && !saving) void saveThumb(project, fresh);
  }, [on, project, fresh, saving]);

  // picks go out one at a time; `project` moves on while one is being saved
  const latest = useRef(project);
  useEffect(() => {
    latest.current = project;
  }, [project]);
  const waiting = useRef<Poster | null>(null);
  const sending = useRef(false);

  if (!plan) return null;

  const pick = async (change: Partial<Poster>) => {
    const base = waiting.current ?? storedPoster(latest.current.plan);
    if (!base || disabled || suggesting) return;
    const before = storedPoster(latest.current.plan);
    const next = { ...base, ...change };
    waiting.current = next;
    // shown before it is saved: the preview above, an open console and its projection follow the tap
    latest.current = withPoster(latest.current, next);
    onProject(latest.current);
    setError(null);
    if (sending.current) return;
    sending.current = true;
    setSaving(true);
    let kept = before;
    const { saved, error: failed } = await savePicks(
      () => {
        const p = waiting.current;
        waiting.current = null;
        return p;
      },
      async (p) => {
        // (the poster alone: this page's copy of the plan may be older than what the console saved)
        const answer = await api.updateProject(project.id, { poster: p });
        kept = storedPoster(answer.plan);
        return answer;
      },
    );
    sending.current = false;
    setSaving(false);
    if (failed) {
      setError(`沒有存成功，已經換回原本的樣子：${failed}`);
      latest.current = withPoster(latest.current, kept);
      onProject(latest.current);
    } else if (saved) {
      latest.current = saved;
      onProject(saved);
    }
  };

  const choose = async (look: Look) => {
    if (look === (on ? "poster" : "cinema")) return;
    if (poster) return void pick({ on: look === "poster" });
    setSuggesting(true);
    setError(null);
    try {
      onProject(await api.suggestPoster(project.id));
    } catch (e) {
      setError(errorText(e, "沒有選出看板，請再試一次。"));
    } finally {
      setSuggesting(false);
    }
  };

  const subject = poster ? shownSubject(plan, poster) : null;
  const own = ownSubject(plan);
  const stills = stageBackgrounds(project).length > 0;
  const reviewText = review ? (reviewPhaseLine(review.phase) ?? reviewLine(plan.sceneProgram?.review)) : null;

  return (
    <section aria-labelledby={headId} className="min-w-0" data-testid="poster-panel" data-look={on ? "poster" : "cinema"} data-poster={on && poster ? `${poster.style}/${poster.inks}/${poster.subject}/${poster.vary}` : ""}>
      <h3 id={headId} className="text-title-3 text-label">
        畫面風格
      </h3>
      <div className={cx("mt-4 grid min-w-0 items-start gap-x-8 gap-y-5", on && "md:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]")}>
        <div className={cx("min-w-0", !on && "max-w-[34rem]")}>
          <SegmentedControl<Look>
            touch
            fullWidth
            label="畫面風格"
            value={suggesting || on ? "poster" : "cinema"}
            onChange={(v) => void choose(v)}
            options={LOOKS}
            disabled={disabled || suggesting}
          />
          <p className="mt-1 text-[12px] leading-4 text-label-2" aria-live="polite">
            {suggesting ? "正在替這首歌選一張看板…" : "兩種都留著，隨時可以換。換風格、墨色、主角和排法都不用 Claude，也不花錢。"}
          </p>
          {error && (
            <p role="alert" className="mt-2 text-[13px] leading-5 text-red-text">
              {error}
            </p>
          )}
        </div>
        {on && poster && (
          <figure className="min-w-0">
            <div className="overflow-hidden rounded-xl bg-black" style={{ aspectRatio: kept ? `${kept.width} / ${kept.height}` : "16 / 9", maxWidth: kept && kept.height > kept.width ? "15rem" : undefined }}>
              {kept ? (
                // eslint-disable-next-line @next/next/no-img-element -- an object URL rendered in the browser
                <img src={kept.url} alt={`${POSTER_STYLE_INFO[poster.style].label}在這首歌裡的樣子`} className={cx("block size-full object-cover transition-opacity", !fresh && "opacity-50")} data-testid="poster-still" data-fresh={fresh ? "1" : "0"} />
              ) : (
                still.status !== "error" && <div className="skeleton size-full" aria-hidden="true" />
              )}
            </div>
            <figcaption className="mt-2 px-1 text-[13px] leading-5 text-label-2">
              {still.status === "error" ? still.error : fresh ? `${formatTimeShort(fresh.t)} 的畫面：${POSTER_STYLE_INFO[poster.style].label}，${INK_SETS[poster.inks].label}` : "正在算出這個樣子…"}
            </figcaption>
            {reviewText && (
              <p className="mt-1 px-1 text-[13px] leading-5 text-label-2" data-testid="poster-review" data-review-phase={review?.phase.phase} data-review-verdict={plan.sceneProgram?.review?.verdict ?? ""} aria-live="polite">
                {reviewText}
              </p>
            )}
            {review?.status?.eligible && (
              <Button
                variant="gray"
                size="sm"
                className="mt-2 min-h-11 lg:min-h-8"
                disabled={off || review.busy}
                onClick={review.ask}
                data-testid="poster-review-ask"
                title="把這首歌的幾格實際畫面交給 Claude 看，需要時換一次風格、墨色或排法（會用一次 Claude API）"
              >
                {plan.sceneProgram?.review ? "請設計師再看一次成品" : "請設計師看成品"}（用一次 Claude）
              </Button>
            )}
          </figure>
        )}
      </div>

      {on && poster && subject && (
        <div className="mt-6 space-y-7">
          <StyleGrid value={poster.style} inks={poster.inks} disabled={disabled} onPick={(style) => void pick({ style })} />
          <InkGrid value={poster.inks} disabled={disabled} onPick={(inks) => void pick({ inks })} />
            <InsetGroup
              header="內容與排法"
              footer={pictureNote(poster.style, subject.id)}
            >
              <ListRow
                title="主角"
                subtitle={subject.name || "不放"}
                accessory={
                  <Button variant="tinted" size="sm" disabled={disabled} onClick={() => setSheet(true)} data-testid="poster-subject-open">
                    更換…
                  </Button>
                }
              />
              {glyphShows(poster.style, subject.id) && <GlyphRow value={poster.glyph} fallback={titleGlyph(project.meta.title)} disabled={disabled} onPick={(glyph) => void pick({ glyph })} />}
              <ListRow
                title="排法"
                subtitle="同樣的風格，換一種擺法"
                accessory={
                  <Button variant="tinted" size="sm" disabled={disabled} onClick={() => void pick(nextVary(poster))} data-testid="poster-vary">
                    換一個排法
                  </Button>
                }
              />
            </InsetGroup>
          <Sheet open={sheet} onClose={() => setSheet(false)} title="主角" cancelLabel="完成">
            <div className="p-4">
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {[
                  ...(own ? [{ id: "own", name: "用這首歌自己的", note: own, src: ownThumb(project) }] : []),
                  ...(stills ? [{ id: "still", name: "AI 背景圖", note: "把這首歌保留的 AI 背景圖印成兩色", src: null }] : []),
                  { id: "none", name: "不放", note: "只有字和色塊", src: null },
                  ...MODELS.map((m) => ({ id: m.id, name: m.name, note: m.note, src: `/sculptures/${m.id}.webp` })),
                ].map((m) => {
                  const picked = subject.id === m.id;
                  return (
                    <li key={m.id}>
                      <button
                        type="button"
                        className={cx("press block w-full overflow-hidden rounded-xl bg-fill-3 text-left", picked && "outline outline-2 outline-offset-2 outline-tint")}
                        aria-pressed={picked}
                        disabled={disabled}
                        onClick={() => {
                          setSheet(false);
                          if (!picked) void pick({ subject: m.id });
                        }}
                        data-testid={`poster-subject-${m.id}`}
                        title={m.note}
                      >
                        {m.src ? (
                          // eslint-disable-next-line @next/next/no-img-element -- a 6 KB static thumbnail
                          <img src={m.src} alt="" width={320} height={180} loading="lazy" className="block aspect-video w-full bg-black object-cover" />
                        ) : (
                          <span className="flex aspect-video w-full items-center justify-center px-3 text-center text-[13px] leading-5" style={{ background: INK_SETS[poster.inks].loud.ground, color: INK_SETS[poster.inks].loud.ink }}>
                            {m.id === "none" ? "只有字" : m.id === "still" ? "印成兩色" : m.note}
                          </span>
                        )}
                        <span className="block px-3 py-2 text-[13px] leading-5 text-label">{m.name}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          </Sheet>
        </div>
      )}
    </section>
  );
}

/** The song's own model has a picture when it came from the library; one written for the song is named instead. */
function ownThumb(project: Project): string | null {
  const id = (project.plan?.sceneProgram?.sculpture as { library?: unknown } | null | undefined)?.library;
  return typeof id === "string" && MODELS.some((m) => m.id === id) ? `/sculptures/${id}.webp` : null;
}

function Choices({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  const id = useId();
  return (
    <div role="radiogroup" aria-labelledby={id} className="min-w-0">
      <h4 id={id} className="mb-2 text-[13px] leading-5 text-label-2">
        {title}
      </h4>
      <div className={className}>{children}</div>
    </div>
  );
}

const TILE =
  "relative block min-w-0 cursor-default overflow-hidden outline-2 outline-offset-2 outline-transparent has-checked:outline-tint has-checked:outline-solid has-focus-visible:outline-solid has-focus-visible:shadow-[0_0_0_7px_var(--tint-soft)] has-disabled:opacity-35";

function StyleGrid({ value, inks, disabled, onPick }: { value: PosterStyle; inks: InkSetId; disabled?: boolean; onPick: (style: PosterStyle) => void }) {
  const name = useId();
  return (
    <Choices title="風格" className="grid gap-3 sm:grid-cols-3">
      {POSTER_STYLES.map((id) => (
        <label key={id} className={cx(TILE, "rounded-xl bg-surface max-sm:flex max-sm:items-center")} data-testid={`poster-style-${id}`}>
          <input type="radio" name={name} className="sr-only" checked={value === id} disabled={disabled} onChange={() => onPick(id)} />
          <StylePicture style={id} inks={inks} />
          <span className="block min-w-0 flex-1 px-3 pt-2 pb-2.5">
            <span className={cx("block text-[15px] leading-5 text-label", value === id && "font-semibold")}>{POSTER_STYLE_INFO[id].label}</span>
            <span className="mt-0.5 block text-[12px] leading-[17px] text-label-2">{POSTER_STYLE_INFO[id].description}</span>
          </span>
        </label>
      ))}
    </Choices>
  );
}

/** A style's thumbnail; without the file its name stands on the chorus' ground, set as large as it goes. */
function StylePicture({ style, inks }: { style: PosterStyle; inks: InkSetId }) {
  const [missing, setMissing] = useState(false);
  const { ground, ink } = INK_SETS[inks].loud;
  return (
    <span className="relative flex aspect-video w-full items-center justify-center overflow-hidden max-sm:aspect-auto max-sm:w-32 max-sm:shrink-0 max-sm:self-stretch" style={{ background: ground, color: ink, containerType: "inline-size" }} aria-hidden="true">
      <span className="font-black whitespace-nowrap" style={{ fontSize: "24cqw", lineHeight: 1 }}>
        {POSTER_STYLE_INFO[style].label}
      </span>
      {!missing && (
        // eslint-disable-next-line @next/next/no-img-element -- a static thumbnail of a few KB
        <img src={`/posters/${style}.webp`} alt="" width={320} height={180} loading="lazy" onError={() => setMissing(true)} className="absolute inset-0 size-full object-cover" />
      )}
    </span>
  );
}

function InkGrid({ value, disabled, onPick }: { value: InkSetId; disabled?: boolean; onPick: (inks: InkSetId) => void }) {
  const name = useId();
  return (
    <Choices title="墨色：主歌、鋪陳、副歌、副歌的反面" className="grid grid-cols-4 gap-x-3 gap-y-4 sm:grid-cols-8">
      {INK_SET_IDS.map((id) => (
        <label key={id} className="block min-w-0 cursor-default text-center" data-testid={`poster-inks-${id}`}>
          <span className={cx(TILE, "flex h-11 rounded-md shadow-[inset_0_0_0_var(--hairline)_var(--separator)]")}>
            <input type="radio" name={name} className="sr-only" checked={value === id} disabled={disabled} onChange={() => onPick(id)} />
            {INK_STATES.map((s) => (
              <span key={s} style={{ flexGrow: STRIPE[s], background: INK_SETS[id][s].ground }} />
            ))}
          </span>
          <span className={cx("mt-1.5 block text-[12px] leading-4", value === id ? "font-semibold text-label" : "text-label-2")}>{INK_SETS[id].label}</span>
        </label>
      ))}
    </Choices>
  );
}

/** 「一個字」: one character. A second one typed replaces the first; an input method may compose freely. */
function GlyphRow({ value, fallback, disabled, onPick }: { value: string; fallback: string; disabled?: boolean; onPick: (glyph: string) => void }) {
  const [text, setText] = useState(value);
  // the stored one changed (saved, refused, another window): the field follows and keeps its focus
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    setText(value);
  }
  const id = useId();
  const settle = (typed: string) => {
    const g = oneGlyph(typed);
    setText(g);
    if (g !== value) onPick(g);
  };
  const hint = useMemo(() => (value ? "一個放大到整面牆高的字" : fallback ? `留空就用歌名的「${fallback}」` : "留空就不放"), [value, fallback]);
  return (
    <ListRow
      title={<label htmlFor={id}>一個字</label>}
      subtitle={hint}
      accessory={
        <span className="w-16 shrink-0">
          <TextField
            id={id}
            size="lg"
            value={text}
            disabled={disabled}
            placeholder={fallback}
            autoComplete="off"
            onChange={(e) => {
              if ((e.nativeEvent as InputEvent).isComposing) setText(e.target.value);
              else settle(e.target.value);
            }}
            onCompositionEnd={(e) => settle(e.currentTarget.value)}
            className="text-center"
            data-testid="poster-glyph"
          />
        </span>
      }
    />
  );
}
