// 音樂祭看板: which character may stand as tall as the wall. Never a function word (it says nothing at that
// size) and never a dark word or a part of one. The designers choose with these rules, and so does the
// stage when a poster names none (`glyph: ""`): the title's own character.

import { DARK_SEAL, touchesDark } from "../type/sensitive";
import { toTraditional } from "../zh-variants";

/** Characters that are a picture by themselves. */
export const PICTURE_CHARS: ReadonlySet<string> = new Set([
  ..."傘雨海夜燈車門路山河風雪雷火花月星光牆夢心手眼淚鐵城港船島橋樓窗樹葉草鳥魚狗貓龍虎馬神拳歌鼓琴酒菸茶鹽糖雲霧冰石沙浪潮岸岩谷森林田雞牛羊蝶蜂蟲骨肉皮嘴臉髮背肩膝腳鞋衣帽戒鏡鐘錶信紙筆書字畫線針鎖鑰刀繩輪胎票袋杯碗瓶床椅桌櫃箱旗鈴塔廟街巷港站台橘桃梅蘭菊竹松柳藤根刺翼羽尾角爪影聲吻火鬼魂王后兵賊家國人神天日晴晨昏春夏秋冬",
]);

/** Characters that carry no image. */
export const FUNCTION_CHARS: ReadonlySet<string> = new Set([
  ..."的了是在我你妳您他她它們這那就也都不沒無有和與跟把被給讓會能要想說去來到從向對於而但卻或若如果因為所以嗎呢吧啊喔哦呀啦囉嘛嘿之其此某每各很太更最再又還才只個一二三兩些麼什怎誰哪裡裏中上下過著得地么这那们个来为会说对让还没与从阮恁咱伊攏袂毋佮佇欲先後前已曾將並且及以可自己何幾多少嗯第次",
]);

const HAN = /^\p{Script=Han}$/u;

/** `c`, a Chinese character of `text`, may be set as tall as the wall. */
export function mayTower(c: string, text = c): boolean {
  return HAN.test(c) && !FUNCTION_CHARS.has(c) && !DARK_SEAL.test(toTraditional(c)) && !touchesDark(c, text);
}

/** What a title may leave out when it is spelt: the particles that say nothing by themselves. (Never a negation: 無人海岸 without its 無 is a sea of people.) */
const PARTICLES: ReadonlySet<string> = new Set([..."的了之啊喔哦呀啦囉嘛"]);

/**
 * The title as the wall spells it, a character a plate while nothing is sung: its two to four characters in their
 * own order. Empty for one the wall cannot say in full: a longer one, one with a dark word in it (no part of one
 * stands as tall as the wall), one that is not all characters.
 */
export function speltTitle(title: string): string[] {
  const letters = [...title.normalize("NFC")].filter((c) => /[\p{L}\p{N}]/u.test(c));
  if (!letters.length || !letters.every((c) => HAN.test(c)) || touchesDark(title)) return [];
  const said = letters.filter((c) => !PARTICLES.has(c));
  if (said.length < 2 || said.length > 4) return [];
  // (the same character twice in a row would be one plate that stands for two)
  if (said.some((c, i) => c === said[i - 1])) return [];
  return said.every((c) => !DARK_SEAL.test(toTraditional(c)) && !touchesDark(c, title)) ? said : [];
}

/**
 * The title's own: its first character that is a picture, else its first that is not a function word;
 * without Chinese its first letter as a capital. "" when nothing in it may tower.
 */
export function titleGlyph(title: string): string {
  const letters = [...title];
  if (!letters.some((c) => HAN.test(c))) return touchesDark(title) ? "" : (letters.find((c) => /[\p{L}\p{N}]/u.test(c))?.toLocaleUpperCase() ?? "");
  const may = letters.filter((c) => mayTower(c, title));
  return may.find((c) => PICTURE_CHARS.has(c)) ?? may[0] ?? "";
}
