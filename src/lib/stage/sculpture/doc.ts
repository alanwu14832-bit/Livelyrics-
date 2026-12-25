// 立體主角: the model format as Claude reads it (part of the scene prompt). Keep it in step with spec.ts.

import { MODELS } from "./library";
import { LIMITS } from "./spec";

/** A small model that uses most of the format: a frame, a hinge, a repeat, a lamp, an open move. */
const SAMPLE = {
  name: "提燈",
  materials: { iron: { color: "pri", kind: "satin", tone: 0.12 }, glass: { color: "acc", kind: "glass", tone: 0.5 }, flame: { color: "acc", kind: "glow", tone: 1, glow: 1.5 }, brass: { color: "acc", kind: "metal", tone: 0.8, rough: 0.2 } },
  groups: [
    { id: "lamp", at: [0, 2.6, 0], move: { kind: "sway", axis: [0, 0, 1], amount: 4, period: 9 } },
    { id: "door", parent: "lamp", at: [-0.36, -1.7, 0.42], move: { kind: "open", rot: [0, -95, 0] } },
  ],
  parts: [
    { shape: "lathe", mat: "iron", group: "lamp", at: [0, -1.9, 0], profile: [[0, 0], [0.62, 0], [0.64, 0.06], [0.5, 0.14], [0, 0.14]] },
    { shape: "box", mat: "iron", group: "lamp", at: [0.42, -1.1, 0.42], size: [0.06, 1.35, 0.06], bevel: 0.015, repeat: { kind: "ring", n: 4, r: 0 } },
    { shape: "lathe", mat: "iron", group: "lamp", at: [0, -0.44, 0], profile: [[0, 0], [0.66, 0], [0.6, 0.1], [0.22, 0.34], [0.1, 0.44], [0, 0.44]] },
    { shape: "box", mat: "glass", group: "door", at: [0.36, 0.6, 0], size: [0.7, 1.2, 0.02], bevel: 0.005 },
    { shape: "lathe", mat: "flame", group: "lamp", at: [0, -1.68, 0], profile: [[0, 0], [0.09, 0.05], [0.15, 0.18], [0.1, 0.36], [0, 0.6]], move: { kind: "open", from: 0.6, scale: 1.2 } },
    { shape: "torus", mat: "brass", group: "lamp", at: [0, 0.2, 0], rot: [90, 0, 0], r: 0.2, tube: 0.03 },
  ],
  lights: [{ at: [0, -1.35, 0], color: "acc", power: 1.4, group: "lamp" }],
  light: { key: 0.6 },
  camera: { yaw: 22, pitch: 6, focal: 2.8 },
  floor: "mirror",
};

export const SCULPTURE_DOC = `立體主角：一個真正的 3D 模型，站在文字區的另一側。舞台會替它打光（柔和的主燈與影子、從背後勾邊的副燈、映在亮面上的攝影棚、地面倒影），自動取景（不會碰到字），主歌退後、副歌變大變亮、橋段改成逆光。
填在 sculpture 欄位，三選一：
- null：這首歌的主角用 GLSL 畫。
- "library:<id>"：用模型庫裡現成的（${MODELS.map((m) => `${m.id} ${m.name}`).join("、")}）。
- 你替這首歌建的模型：一段 JSON 文字（格式如下）。歌裡有明確的「一樣東西」（一把傘、一座燈塔、一雙鞋、一台公車）時，優先自己建，那才是這首歌獨有的。

JSON 格式（單位約等於公尺；整個模型高約 2–3；x 向右、y 向上、z 朝觀眾；地面是 y = 0；角度都是度）：
{ "name": 繁中 2–8 字, "materials": {…}, "groups": […], "parts": […], "lights": […], "light": {…}, "camera": {…}, "floor": … }
- materials：{ 名字: { color, tip?, kind, tone, tipTone?, rough?, glow? } }，最多 ${LIMITS.materials} 種。color／tip 只能是 pri acc ink bg pal0…pal5（這首歌的配色，不能寫色碼）；tip 是往形狀末端漸變的顏色（花瓣尖、管子末端、立體的頂端）。kind：matte satin gloss metal glass paper（透光，花瓣和紙）cloth stone glow（自己發光）。tone 0.05 幾乎全黑、0.3 深、0.7 亮、1 最亮；glow 0–2。
- parts：每個零件 { shape, mat, group?, at?, rot?, scale?, repeat?, move?, aside? }，最多 ${LIMITS.parts} 個；rot 是 [繞 x, 繞 y, 繞 z]。形狀：
  box { size:[寬,高,深], bevel }｜sphere { r, from?, to? }（0–1 只取一段高度）｜cylinder { r, top, h, bevel }（底在 y = 0；top 是上緣半徑，0 = 圓錐）｜torus { r, tube, arc }（平躺在 xz 面）
  lathe { profile:[[半徑,高度],…], arc?, smooth? }：繞 y 軸車出來，由下往上寫外輪廓；瓶子、燈罩、柱子、帽子、火焰都用它
  tube { path:[[x,y,z],…], r, end?, closed? }：沿著平滑曲線的管子，end 是末端半徑
  extrude { outline:[[x,y],…], depth, bevel, smooth? }：把平面輪廓擠出厚度（厚度沿 z，置中）；吉他琴身、星星、招牌、屋頂
  petal { length, width, bend, cup, point }：從原點往上長的花瓣／葉子／羽毛，+z 是外側；bend 尖端往外彎幾度，cup 兩側往內收，point 尖的程度
  sheet { rows:[[[x,y,z],…],…] }：一張由點陣定義的曲面（布、帆、翅膀）；只有兩列兩點就是一片平面
- repeat（最多三層，內層先寫）：ring { n, r, axis?, start?, arc? }（每一份的 +z 朝外；axis "z" 是面向觀眾的一圈，+y 朝外）｜line { n, step, turn?, grow? }｜scatter { n, box, seed, size:[小,大] }（散在橢球裡）｜spiral { n, r, dome?, tilt? }（向日葵的排法）｜mirror { axis:"x" 或 "z" }。repeat 先擺好每一份的位置和方向，零件自己的 at／rot 再在那一份裡面算（ring 的 at:[0,h,0] 是把整圈抬高；scatter 每一份方向不同，要把整群移到別處請放進 group）。零件連同複製最多 ${LIMITS.copies} 個，自己會動的複製最多 ${LIMITS.movers} 個。
- move（零件或群組都可以有）：spin { axis, amount 每分鐘幾圈 }｜sway { axis, amount 幾度, period 秒 }（演出時還會跟著拍子盪，一拍換一邊；掛著的、站得鬆的、會點頭的東西都給它一個）｜bob { at, period }｜open { at?, rot?, scale?, from?, stagger?, begin?, end? }：副歌打開時走到的位置、角度、大小（門打開、花綻放、蓋子掀起）；begin／end（0–1）排先後：蓋子 end 0.35 先開，裡面的東西 begin 0.3 再出來｜song {同 open}：整首歌只走一次，從第一秒到最後一秒（沙漏、蠟燭燒短）｜beat { amount ≤ 0.1 }。動作要慢，繞著零件自己的原點轉，所以鉸鏈要放在原點。
- groups：{ id, parent?, at, rot?, move? }，最多 ${LIMITS.groups} 個；群組裡的零件座標從群組的 at 算起。
- lights：模型裡的燈，最多 ${LIMITS.lights} 盞 { at, color, power 0–4, group? }。放在發光的東西裡面（火焰、窗內、門後），不要貼在不透明的面前方，那會照出一塊光斑。light：{ key, rim, fill } 舞台燈的倍率；自己會發光的東西把 key 調到 0.5 左右。
- camera：{ yaw, pitch, focal 2–3.5 }。floor："mirror" "water" "matte" "none"（飄在空中）。aside: true 的零件是陪襯，不算進取景。

建模的標準：遠遠一看輪廓就認得出是什麼；先抓對大比例，再加三到五個只有這個東西才有的細節（接縫、把手、鉚釘、鬆掉的線）；邊緣都要有一點 bevel 才接得到光；材質明暗要拉開（一種很深、一種中間、一小塊最亮）；副歌一定要有東西「打開」。不要堆疊抽象方塊。

範例：${JSON.stringify(SAMPLE)}

用了 sculpture 之後，source 只畫它背後的空氣：整體很暗，文字區的另一側一團柔和的背光（用 uParams.x 決定打開多少），再加一種這首歌的天氣（霧、雨、星塵、海平線、光束擇一），不要再畫別的主角，也不要畫地面。`;
