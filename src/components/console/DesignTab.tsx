"use client";

// 設計: the key visual (its palette gradient is content colour), palette, motifs, typography
// specimen, designer notes, and one inset group per section with quick edits (pop-up selects and
// the scale slider). Edits apply to the projection at once and save automatically.

import { sectionWall, type SectionWall } from "@/lib/stage/program/wall";
import { reviewLine } from "@/lib/visual-review";
import { memo, useMemo } from "react";
import { AssetLibrary } from "@/components/assets/AssetLibrary";
import { stageAssets } from "@/lib/asset-scope";
import { Button, Disclosure, Slider, Tag, Tooltip, cx } from "@/components/ui";
import { posterFacts, stillOnStage, wallReview, type PosterFacts } from "@/components/process/poster-model";
import { SparkleIcon, TextAaIcon } from "@/components/ui/Icon";
import { Markdown } from "@/components/ui/Markdown";
import type { ConsoleController } from "@/lib/console/controller";
import { motifDataUrl, readableTextOn, withAlpha } from "@/lib/console/format";
import { selectSectionIndex, useStageValue } from "@/lib/console/hooks";
import { LYRIC_STYLE_HINTS, LYRIC_STYLE_LABELS, MEDIA_TREATMENT_HINTS, MEDIA_TREATMENT_LABELS, PLACEMENT_LABELS, SCENE_HINTS, SCENE_LABELS, changeLabel } from "@/lib/console/labels";
import { LYRIC_SCALE_MAX, LYRIC_SCALE_MIN, offeredLyricStyles } from "@/lib/console/plan-edit";
import { FONTS, fontStack } from "@/lib/fonts";
import { sectionColors } from "@/lib/poster/colors";
import { INK_STATES, swatch } from "@/lib/poster/inks";
import { projectSafety } from "@/lib/stage/safety";
import { LYRIC_PLACEMENTS, LYRIC_STYLE_IDS, MEDIA_TREATMENTS, SCENE_IDS } from "@/lib/schema";
import { formatTimeShort, linesOfSection } from "@/lib/timeline";
import type { Asset, DesignPlan, LyricPlacement, LyricStyleId, MediaTreatment, Project, SceneId, SectionDesign, SectionMedia } from "@/lib/types";
import { hasTypeSystem } from "@/lib/type/resolve";
import { COLOR_TREATMENTS, RECIPES, VOICES } from "@/lib/type/vocab";
import { sectionName } from "./Preview";
import { SafetyCheck } from "./SafetyControls";
import { Footnote, Group, GroupTitle, KeyValues, PopupSelect } from "./ui";

const SCENE_OPTIONS = SCENE_IDS.map((id) => ({ value: id, label: SCENE_LABELS[id] }));
const PLACEMENT_OPTIONS = LYRIC_PLACEMENTS.map((id) => ({ value: id, label: PLACEMENT_LABELS[id] }));
const TREATMENT_OPTIONS = MEDIA_TREATMENTS.map((id) => ({ value: id, label: MEDIA_TREATMENT_LABELS[id] }));
/** 字體藝術: a section's lyrics are compositions or hidden (the legacy styles only apply without a type system) */
const TYPE_LYRIC_OPTIONS: ReadonlyArray<{ value: "show" | "hidden"; label: string }> = [
  { value: "show", label: "構圖（字體藝術）" },
  { value: "hidden", label: "不顯示" },
];
/** …and on a 音樂祭看板 they are set by its style */
const POSTER_LYRIC_OPTIONS: typeof TYPE_LYRIC_OPTIONS = [{ value: "show", label: "顯示" }, TYPE_LYRIC_OPTIONS[1]];

/**
 * The 歌詞呈現 of the sections hidden here on a 音樂祭看板. A design from before 字體藝術 uses it again in
 * 電影感, so showing the section must bring it back, not a style nobody chose.
 */
const hiddenStyles = new Map<string, LyricStyleId>();

/** 音樂祭看板 on the wall: its style and inks in place of the 字體語言, which only sets 電影感. */
function PosterCard({ controller, facts, design }: { controller: ConsoleController; facts: PosterFacts; design: string }) {
  return (
    <section aria-labelledby="kv-poster">
      <GroupTitle id="kv-poster">音樂祭看板</GroupTitle>
      <Group className="mt-1">
        <div className="flex flex-col gap-2 px-3 py-3" data-testid="design-poster">
          <p className="text-c-body font-semibold text-label">{facts.style}</p>
          <p className="text-c-footnote text-label-2">{facts.description}</p>
          <span className="flex h-5 overflow-hidden rounded-sm ring-hairline" aria-hidden="true">
            {INK_STATES.map((s) => (
              <span key={s} className="flex-1" style={{ background: swatch(facts.poster.style, facts.set[s]) }} />
            ))}
          </span>
          <KeyValues
            items={[
              // (which design this is: the poster is printed over it)
              ...(design ? [{ key: "設計", value: design }] : []),
              { key: "墨色", value: facts.inks },
              { key: "主角", value: facts.subject || "不放" },
              { key: "字體", value: `${FONTS[facts.fonts.cjk].label}＋${FONTS[facts.fonts.latin].label}` },
            ]}
          />
          <p className="text-c-footnote text-label-2">風格與墨色在設計總覽更換。在這個瀏覽器換，這裡和投影會馬上跟著換；在別台電腦換，要重新整理這一頁才看得到。</p>
          <Button variant="gray" icon={TextAaIcon} onClick={() => controller.openTypeEditor()} className="self-start" data-testid="design-open-type-editor">
            開啟排版
          </Button>
        </div>
      </Group>
    </section>
  );
}

/** The song's 字體語言 in the design tab, with the way into the 排版 editor. */
function TypeCard({ controller, plan }: { controller: ConsoleController; plan: DesignPlan }) {
  const ts = plan.typeSystem;
  if (!ts) return null;
  const voice = VOICES[ts.voice];
  const count = new Map<string, number>();
  for (const l of ts.lines) count.set(l.recipe, (count.get(l.recipe) ?? 0) + 1);
  const top = [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([id]) => RECIPES[id as keyof typeof RECIPES]?.label ?? id);
  const edited = ts.lines.filter((l) => l.edit && Object.keys(l.edit).length).length;
  return (
    <section aria-labelledby="kv-type-art">
      <GroupTitle id="kv-type-art">字體藝術</GroupTitle>
      <Group className="mt-1">
        <div className="flex flex-col gap-2 px-3 py-3">
          <p className="text-c-body font-semibold text-label">{voice?.label ?? ts.voice}</p>
          {voice && <p className="text-c-footnote text-label-2">{voice.description}</p>}
          <KeyValues
            items={[
              { key: "字體", value: `${FONTS[ts.fonts.cjk]?.label ?? ts.fonts.cjk}＋${FONTS[ts.fonts.latin]?.label ?? ts.fonts.latin}` },
              { key: "配色", value: COLOR_TREATMENTS[ts.color]?.label ?? ts.color },
              { key: "構圖", value: top.join("、") || "—" },
              ...(edited ? [{ key: "已調整", value: `${edited} 句` }] : []),
            ]}
          />
          <Button variant="gray" icon={TextAaIcon} onClick={() => controller.openTypeEditor()} className="self-start" data-testid="design-open-type-editor">
            開啟排版
          </Button>
        </div>
      </Group>
    </section>
  );
}
const NO_MEDIA = "__none__";

/** A default look for material the operator just picked (lyrics keep priority). */
function defaultMediaFor(asset: Asset, section: SectionDesign): SectionMedia {
  const lyrics = section.lyricStyle !== "hidden";
  if (asset.kind === "logo") return { assetId: asset.id, treatment: "full", fit: "contain", opacity: lyrics ? 0.55 : 0.9, blend: "screen" };
  if (asset.kind === "video") return { assetId: asset.id, treatment: section.energy >= 0.6 ? "beat-cut" : "blur-glow", fit: "cover", opacity: lyrics ? 0.55 : 0.85, blend: "normal" };
  return { assetId: asset.id, treatment: lyrics ? "mask-lyrics" : "duotone", fit: "cover", opacity: lyrics ? 0.65 : 0.85, blend: "normal" };
}

/** 素材 quick edit: which asset, how it is treated, how strongly (`printed`: a 音樂祭看板 prints it in its own inks). */
function MediaPicker({ controller, section, index, assets, disabled, printed }: { controller: ConsoleController; section: SectionDesign; index: number; assets: Asset[]; disabled: boolean; printed: boolean }) {
  const media = section.media ?? null;
  const known = media ? assets.find((a) => a.id === media.assetId) : undefined;
  const options = [{ value: NO_MEDIA, label: "不使用" }, ...assets.map((a) => ({ value: a.id, label: a.scope === "band" ? `樂團：${a.name}` : a.name }))];
  const set = (next: SectionMedia | null) => controller.updateSection(index, { media: next });
  return (
    <div className="mt-2.5 grid grid-cols-2 gap-x-2 gap-y-2.5">
      <PopupSelect<string>
        label="素材"
        value={known ? known.id : NO_MEDIA}
        options={options}
        disabled={disabled}
        onChange={(v) => {
          if (v === NO_MEDIA) return set(null);
          const asset = assets.find((a) => a.id === v);
          if (!asset) return;
          set(media ? { ...media, assetId: asset.id, fit: asset.kind === "logo" ? "contain" : media.fit } : defaultMediaFor(asset, section));
        }}
      />
      {known && media && printed ? (
        <p className="self-end pb-1 text-c-footnote text-label-2">會用看板的墨色印出來，代替主角</p>
      ) : known && media ? (
        <>
          <Tooltip content={MEDIA_TREATMENT_HINTS[media.treatment]}>
            <div className="min-w-0">
              <PopupSelect<MediaTreatment> label="處理" value={media.treatment} options={TREATMENT_OPTIONS} disabled={disabled} onChange={(treatment) => set({ ...media, treatment })} />
            </div>
          </Tooltip>
          <Slider
            label="素材透明度"
            value={media.opacity}
            min={0}
            max={1}
            step={0.05}
            onChange={(opacity) => set({ ...media, opacity })}
            format={(v) => `${Math.round(v * 100)}%`}
            disabled={disabled}
            className="col-span-2 -mt-1.5"
          />
        </>
      ) : (
        <p className="self-end pb-1 text-c-footnote text-label-2">{assets.length ? "只顯示場景" : "先在上方加入素材"}</p>
      )}
    </div>
  );
}

function copy(controller: ConsoleController, text: string) {
  try {
    void navigator.clipboard?.writeText(text).then(
      () => controller.notify(`已複製 ${text}`, "ok"),
      () => controller.notify("無法複製到剪貼簿", "warn"),
    );
  } catch {
    controller.notify("無法複製到剪貼簿", "warn");
  }
}

function KeyVisualCard({ controller, plan, sampleText }: { controller: ConsoleController; plan: DesignPlan; sampleText: string }) {
  const kv = plan.keyVisual;
  const palette = kv.palette ?? [];
  const bg = palette[0]?.hex ?? "";
  const ink = readableTextOn(bg);
  const lyricColor = plan.sections[0]?.lyricColor ?? palette.find((p) => /歌詞|lyric/i.test(p.role))?.hex ?? ink;
  const motifColor = palette[1]?.hex ?? palette[palette.length - 1]?.hex ?? ink;
  const motifSrc = useMemo(() => motifDataUrl(kv.motifSvg, motifColor), [kv.motifSvg, motifColor]);
  const typo: DesignPlan["keyVisual"]["typography"] = kv.typography ?? {
    cjkFont: "noto-sans-tc",
    latinFont: "space-grotesk",
    weight: 700,
    letterSpacing: 0,
    rationale: "",
  };
  const cjk = FONTS[typo.cjkFont];
  const latin = FONTS[typo.latinFont];
  const light = palette[1]?.hex;
  const glow = palette[2]?.hex ?? light;

  return (
    <div className="flex flex-col gap-5">
      {/* the key visual tile: its colours are the band's, not UI chrome */}
      <div
        className="relative overflow-hidden rounded-md p-3.5"
        style={{
          background: [
            light && `radial-gradient(120% 90% at 85% 10%, ${withAlpha(light, 0.45)} 0%, transparent 60%)`,
            glow && `radial-gradient(90% 80% at 10% 100%, ${withAlpha(glow, 0.35)} 0%, transparent 65%)`,
            bg || "var(--surface-2)",
          ]
            .filter(Boolean)
            .join(", "),
        }}
      >
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-c-footnote font-semibold" style={{ color: withAlpha(ink, 0.72) }}>
              主視覺
            </p>
            <h3 className="mt-0.5 text-c-title" style={{ color: ink }}>
              {kv.title || "未命名主視覺"}
            </h3>
          </div>
          {motifSrc && (
            // eslint-disable-next-line @next/next/no-img-element -- inline data: SVG, no optimization possible
            <img src={motifSrc} alt="主視覺符號" className="size-14 shrink-0" draggable={false} />
          )}
        </div>
        {kv.concept && (
          <p className="mt-2 text-c-body" style={{ color: withAlpha(ink, 0.86) }}>
            {kv.concept}
          </p>
        )}
        {kv.moodKeywords?.length > 0 && (
          <p className="mt-2 text-c-footnote" style={{ color: withAlpha(ink, 0.72) }}>
            {kv.moodKeywords.join("、")}
          </p>
        )}
      </div>

      {palette.length > 0 && (
        <section aria-labelledby="kv-palette">
          <GroupTitle id="kv-palette">色票</GroupTitle>
          <div className="mt-1 grid grid-cols-3 gap-1.5">
            {palette.map((p, i) => (
              <Tooltip key={`${p.hex}-${i}`} content={`${p.name || "未命名"}（${p.role}），點擊複製 ${p.hex}`}>
                <button type="button" onClick={() => copy(controller, p.hex)} className="press-tile flex min-w-0 flex-col overflow-hidden rounded-sm bg-surface-2 text-left">
                  <span className="flex h-9 items-end justify-end px-1.5 pb-1" style={{ background: p.hex }}>
                    <span className="font-mono text-[11px] leading-none" style={{ color: withAlpha(readableTextOn(p.hex), 0.8) }}>
                      {p.hex}
                    </span>
                  </span>
                  <span className="block truncate px-2 pt-1 text-c-footnote font-medium text-label">{p.name || "未命名"}</span>
                  <span className="block truncate px-2 pb-1.5 text-c-footnote text-label-2">{p.role}</span>
                </button>
              </Tooltip>
            ))}
          </div>
        </section>
      )}

      {kv.motifs?.length > 0 && (
        <section aria-labelledby="kv-motifs">
          <GroupTitle id="kv-motifs">視覺符號</GroupTitle>
          <div className="mt-1 flex flex-wrap gap-1">
            {kv.motifs.map((m) => (
              <Tag key={m}>{m}</Tag>
            ))}
          </div>
        </section>
      )}

      <section aria-labelledby="kv-type">
        <GroupTitle id="kv-type">字體</GroupTitle>
        <Group className="mt-1">
          <div className="px-3 py-3" style={{ background: bg || "var(--surface-3)" }}>
            <p
              className="line-clamp-2 text-[22px] leading-snug"
              style={{ fontFamily: fontStack(typo.cjkFont, typo.latinFont), fontWeight: typo.weight, letterSpacing: `${typo.letterSpacing}em`, color: lyricColor }}
            >
              {sampleText}
            </p>
          </div>
          <div className="px-3 py-2">
            <KeyValues
              items={[
                { key: "中文", value: cjk?.label ?? typo.cjkFont },
                { key: "西文", value: latin?.label ?? typo.latinFont },
                { key: "字重", value: <span className="tabular">{typo.weight}</span> },
                { key: "字距", value: <span className="tabular">{typo.letterSpacing}em</span> },
              ]}
            />
            {typo.rationale && <p className="mt-1.5 text-c-footnote text-label-2">{typo.rationale}</p>}
          </div>
        </Group>
      </section>

      {plan.designerNotes && (
        <Group>
          <Disclosure summary={<span className="text-c-body font-semibold text-label">設計說明</span>} summaryClassName="min-h-8 px-3" contentClassName="px-3 pb-2">
            <Markdown>{plan.designerNotes}</Markdown>
          </Disclosure>
        </Group>
      )}
    </div>
  );
}

function SectionGroup({
  controller,
  section,
  at,
  index,
  active,
  disabled,
  assets,
  typeMode = false,
  wall,
  colors,
  change,
  poster = false,
  styles = LYRIC_STYLE_IDS,
}: {
  controller: ConsoleController;
  section: SectionDesign;
  /** when it is on, on the console's clock */
  at: Pick<SectionDesign, "start" | "end">;
  index: number;
  active: boolean;
  disabled: boolean;
  assets: Asset[];
  /** 字體藝術: the lyrics are compositions (show / hide only; the 排版 page does the rest) */
  typeMode?: boolean;
  /** round 24 (N4): what the wall shows in this section */
  wall: SectionWall;
  /** [ground, main colour, accent] on the wall */
  colors: readonly string[];
  /** how the wall goes into this section, in words */
  change: string;
  /** a 音樂祭看板 is on: it sets the words and prints a 素材 its own way, and the design's reasons are not about it */
  poster?: boolean;
  /** round 25 (m8): the lyric styles the engine renders for this section's lines */
  styles?: readonly LyricStyleId[];
}) {
  const [bg, primary, accent] = colors;
  const name = sectionName(section);
  const range = `${formatTimeShort(at.start)}-${formatTimeShort(at.end)}`;
  return (
    <Group aria-current={active ? "true" : undefined} aria-label={name.label} role="group">
      <div className={cx("flex min-h-9 items-center gap-2 px-3 py-1", active && "row-current")}>
        <span className="flex shrink-0 overflow-hidden rounded-[3px] ring-hairline" aria-hidden="true">
          {[bg, primary, accent].map((c, i) => (
            <span key={i} className="h-3.5 w-2" style={{ background: c ?? "var(--fill)" }} />
          ))}
        </span>
        <span className="min-w-0 truncate text-c-body font-semibold text-label">{name.label}</span>
        {name.kind && <Tag className="shrink-0">{name.kind}</Tag>}
        {active && (
          <Tag tone="tint" className="shrink-0">
            播放中
          </Tag>
        )}
        <Tooltip content="跳到這一段">
          <Button size="sm" variant="plain" className="-mr-1.5 ml-auto tabular" onClick={() => controller.jumpToSection(index)} aria-label={`跳到${name.label}（${range}）`}>
            {range}
          </Button>
        </Tooltip>
      </div>
      <div className="px-3 pb-3">
        {wall.program && (
          <p className="mb-1 text-c-footnote text-label">
            <span className="font-semibold">畫面：{wall.name}</span>
            {wall.note && <span className="text-label-2">　{wall.note}</span>}
          </p>
        )}
        {section.rationale && !poster && <p className="text-c-footnote text-label-2">{section.rationale}</p>}
        <KeyValues
          className="mt-1.5"
          items={[
            { key: "能量", value: `${Math.round(section.energy * 100)}%` },
            { key: "轉場", value: poster ? "直接切換" : change },
          ]}
        />
        <div className="mt-2.5 grid grid-cols-2 gap-x-2 gap-y-2.5">
          <Tooltip content={wall.program ? `專屬畫面播放時不會出現；只有按數字鍵或關閉專屬畫面時才顯示。${SCENE_HINTS[section.scene]}` : SCENE_HINTS[section.scene]}>
            <div className="min-w-0">
              <PopupSelect<SceneId> label={wall.program ? "備用內建場景" : "場景"} value={section.scene} options={SCENE_OPTIONS} onChange={(scene) => controller.updateSection(index, { scene })} disabled={disabled} />
            </div>
          </Tooltip>
          {typeMode || poster ? (
            <Tooltip content={poster ? "每一句都依看板的風格排；要逐句調整，到「排版」頁" : "每一句都依字體藝術排版；構圖在「排版」頁調整"}>
              <div className="min-w-0">
                <PopupSelect<"show" | "hidden">
                  label="歌詞"
                  value={section.lyricStyle === "hidden" ? "hidden" : "show"}
                  options={poster ? POSTER_LYRIC_OPTIONS : TYPE_LYRIC_OPTIONS}
                  onChange={(v) => {
                    const key = `${controller.id}/${section.id}`;
                    if (v === "hidden") hiddenStyles.set(key, section.lyricStyle);
                    controller.updateSection(index, { lyricStyle: v === "hidden" ? "hidden" : ((!typeMode && hiddenStyles.get(key)) || "line-fade") });
                  }}
                  disabled={disabled}
                />
              </div>
            </Tooltip>
          ) : (
            <Tooltip content={LYRIC_STYLE_HINTS[section.lyricStyle]}>
              <div className="min-w-0">
                <PopupSelect<LyricStyleId>
                  label="歌詞呈現"
                  value={section.lyricStyle}
                  options={styles.map((id) => ({ value: id, label: LYRIC_STYLE_LABELS[id] }))}
                  onChange={(lyricStyle) => controller.updateSection(index, { lyricStyle })}
                  disabled={disabled}
                />
              </div>
            </Tooltip>
          )}
          {!typeMode && !poster && (
          <PopupSelect<LyricPlacement>
            label="歌詞位置"
            value={section.lyricPlacement}
            options={PLACEMENT_OPTIONS}
            onChange={(lyricPlacement) => controller.updateSection(index, { lyricPlacement })}
            disabled={disabled}
          />
          )}
          {!typeMode && !poster && (
          <Slider
            label="字級"
            value={section.lyricScale}
            min={LYRIC_SCALE_MIN}
            max={LYRIC_SCALE_MAX}
            step={0.05}
            onChange={(lyricScale) => controller.updateSection(index, { lyricScale })}
            format={(v) => `×${v.toFixed(2)}`}
            disabled={disabled}
            className="-mt-1.5"
          />
          )}
        </div>
        <MediaPicker controller={controller} section={section} index={index} assets={assets} disabled={disabled} printed={poster} />
      </div>
    </Group>
  );
}

function DesignTabImpl({
  controller,
  project,
  shown,
  redesigning,
  onRedesign,
}: {
  controller: ConsoleController;
  project: Project;
  /** the same song on the console's clock (歌詞偏移): for the times that are printed, never for an edit */
  shown: Project;
  redesigning: boolean;
  onRedesign: () => void;
}) {
  const plan = project.plan;
  const poster = posterFacts(plan, stillOnStage(project));
  const reviewed = wallReview(plan);
  const sectionIndex = useStageValue(controller.store, selectSectionIndex);
  const sampleText = useMemo(() => {
    const lines = project.lyrics?.lines ?? [];
    const chorus = plan ? plan.sections.findIndex((s) => s.kind === "chorus") : -1;
    const inChorus = plan && chorus >= 0 ? linesOfSection(plan, lines, chorus, plan.sections[plan.sections.length - 1].end).find((l) => l.text.trim()) : undefined;
    return (inChorus ?? lines.find((l) => l.text.trim()))?.text.trim() || plan?.keyVisual.title || "舞台上的每一句歌詞";
  }, [project.lyrics, plan]);

  const assets = project.assets ?? [];
  // the section picker also offers the band's shared library
  const pickable = stageAssets(project);
  const library = (
    <AssetLibrary
      projectId={project.id}
      assets={assets}
      density="console"
      onChange={(list, nextPlan) => controller.applyAssets(list, nextPlan)}
      onRedesign={plan ? () => void controller.redesign("") : undefined}
      redesignBusy={redesigning}
      redesignDisabled={redesigning}
      alwaysOfferRedesign={!!plan && !plan.sections.some((s) => s.media)}
    />
  );

  if (!plan) {
    return (
      <div className="flex flex-col items-center px-6 py-10 text-center">
        <SparkleIcon size={32} className="mb-3 text-label-2" />
        <p className="text-c-headline text-label">這首歌還沒有設計方案</p>
        <p className="mt-1 text-c-body text-label-2">投影仍可播放歌詞（使用預設畫面）。讓 AI 設計師研究這首歌後產生主視覺與逐段規劃。</p>
        <Button variant="filled" className="mt-4" icon={SparkleIcon} onClick={onRedesign} loading={redesigning}>
          產生設計
        </Button>
        <div className="mt-8 w-full text-left">{library}</div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5 px-3 pt-1 pb-4">
      {poster ? <PosterCard controller={controller} facts={poster} design={plan.keyVisual.title} /> : <KeyVisualCard controller={controller} plan={plan} sampleText={sampleText} />}
      {/* round 25: Claude's program was rendered and checked (and maybe corrected once) */}
      {!poster && plan.sceneProgram?.check?.summary && (
        <div className="-mt-3 px-1" data-testid="design-scene-check">
          <Footnote className="mt-0">{plan.sceneProgram.check.summary}</Footnote>
        </div>
      )}
      {/* round 31: the designer looked at the real frames (the design overview sends them) */}
      {reviewed && (
        <div className="-mt-3 px-1" data-testid="design-scene-review">
          <Footnote className="mt-0">{reviewLine(reviewed)}</Footnote>
        </div>
      )}
      {!poster && <TypeCard controller={controller} plan={plan} />}
      {/* LED 安全模式 pre-show check: what safe mode changes in this song */}
      <SafetyCheck project={shown} />
      {library}
      <section aria-labelledby="design-sections">
        <GroupTitle id="design-sections">段落設計（{plan.sections.length}）</GroupTitle>
        {redesigning ? <Footnote className="mt-0 mb-1.5">重新設計進行中，完成前暫停手動修改。</Footnote> : <Footnote className="mt-0 mb-1.5">修改會即時套用到投影並自動儲存。</Footnote>}
        {/* round 24 (m9): the term, where it appears */}
        {plan.sections.some((s) => s.rationale.includes("IMAG")) && <Footnote className="mt-0 mb-1.5">IMAG＝大螢幕上主唱的即時特寫畫面；歌詞會避開它所在的位置（畫面中央偏下）。</Footnote>}
        <div className="flex flex-col gap-2">
          {plan.sections.map((s, i) => (
            <SectionGroup key={s.id || i} controller={controller} section={s} at={shown.plan?.sections[i] ?? s} index={i} wall={sectionWall(plan, i)} colors={sectionColors(plan, s)} change={changeLabel(plan, i, projectSafety(project).on)} poster={poster != null} active={i === sectionIndex} disabled={redesigning} assets={pickable} typeMode={hasTypeSystem(plan)} styles={offeredLyricStyles(project, { sectionIndex: i, current: s.lyricStyle })} />
          ))}
        </div>
      </section>
    </div>
  );
}

export const DesignTab = memo(DesignTabImpl);
