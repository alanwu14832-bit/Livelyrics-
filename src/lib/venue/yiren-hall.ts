// 臺大第一學生活動中心 怡仁堂 (活大禮堂), as far as public sources give it.
//
// Sourced: the office's as-built plan of the 2016 renovation (竣工圖, 1/120, with printed dimensions),
// its equipment list and its briefing deck, all on active.ntu.edu.tw. The plan gives the stage's
// plan dimensions and every seat (288, counted off the drawing: 87 + 121 + 80); the equipment list
// gives the 270-inch 4:3 screen and the projector. Nothing published gives a height: the stage's,
// the opening's and the ceiling's are read off the office's photographs and marked as estimates,
// like the rake. The drawing itself says site measurement governs.

import type { VenueSpec } from "./types";

const OFFICE = "https://www.active.ntu.edu.tw";
const PLAN = { name: "竣工圖", url: `${OFFICE}/1F-D` };
const EQUIPMENT = { name: "設備清單", url: `${OFFICE}/cm/paragraph_file/1/2261/怡仁堂設備清單(3).pdf` };
const PAGE = { name: "場地介紹", url: `${OFFICE}/1F-A` };

/** 270 inches on the diagonal at 4:3 */
const SCREEN_WIDTH = (270 * 0.0254 * 4) / 5;
const SCREEN_HEIGHT = (270 * 0.0254 * 3) / 5;

export const YIREN_HALL: VenueSpec = {
  id: "ntu-yiren",
  name: "怡仁堂",
  place: "臺大第一學生活動中心",
  // inner width and length scaled off the plan (the rear wall is a shallow V: 16.2 m at the sides, 17.3 m in the middle)
  hall: { width: 20.3, depth: 17.0, height: 6.2 },
  stage: {
    width: 11.0,
    depth: 5.3,
    height: 0.68,
    openingWidth: 11.2,
    openingHeight: 4.8,
    apron: 2.6,
    apronWidth: 7.25,
    steps: 3,
  },
  screen: { kind: "projection", width: SCREEN_WIDTH, surface: { width: SCREEN_WIDTH, height: SCREEN_HEIGHT }, bottom: 0.45, setback: 4.3, pixelsWide: 1024 },
  seating: {
    firstRow: 4.25,
    pitch: 1.05,
    rise: 0.17,
    flatRows: 1,
    lastRow: 9,
    seatWidth: 0.55,
    blocks: [
      // the audience's left: eleven rows, seven seats in the front one
      // (the missing seat is the one beside the forestage's steps)
      { center: -6.9, seats: 8, rows: 11, startRow: -1, frontSeats: 7, frontShift: -0.275, yaw: -0.16 },
      { center: 0, seats: 12, rows: 10, startRow: 0, frontSeats: 13 },
      // the right block has no front row: the wheelchair space is there
      { center: 6.9, seats: 8, rows: 10, startRow: 0, yaw: 0.16 },
    ],
  },
  desk: { z: 15.2, width: 3.8, depth: 1.5 },
  sideDisplays: { x: 7.6, y: 2.9, width: 2.4, height: 1.4 },
  colors: { wall: "#8f8a88", front: "#cdc7bd", floor: "#6b6763", seat: "#b0232a", seatBack: "#c8a26c", curtain: "#8a161c", ceiling: "#b9a58d", stage: "#d6b98f" },
  facts: [
    { label: "座位", value: "288 席，固定座椅，階梯式", source: PAGE, estimated: false },
    { label: "座位分區", value: "左 87・中 121・右 80", source: PLAN, estimated: false },
    { label: "舞台後緣寬", value: "11.0 m", source: PLAN, estimated: false },
    { label: "舞台深（含前舞台）", value: "8.42 m", source: PLAN, estimated: false },
    { label: "前舞台正面寬", value: "7.25 m", source: PLAN, estimated: false },
    { label: "投影幕", value: "270 吋，4:3（約 5.5 × 4.1 m）", source: EQUIPMENT, estimated: false },
    { label: "投影機", value: "8,200 流明，XGA 1024×768", source: EQUIPMENT, estimated: false },
    { label: "音控台", value: "後方中央，3.8 × 1.5 m", source: PLAN, estimated: false },
    { label: "觀眾席內寬", value: "約 20.3 m", estimated: true },
    { label: "鏡框開口", value: "約 11.2 × 4.8 m", estimated: true },
    { label: "舞台高", value: "約 0.7 m（四階）", estimated: true },
    { label: "天花板高", value: "約 6.2 m", estimated: true },
    { label: "每排升高", value: "約 17 cm", estimated: true },
    { label: "投影幕位置", value: "舞台後段，下緣離地約 0.45 m", estimated: true },
  ],
  caveat: "平面尺寸與座位來自臺大學生活動中心管理組公布的竣工圖與設備清單；所有高度（舞台、鏡框、天花板、階梯）沒有公開數字，是從官方照片估的，圖上也註明以現場丈量為準。進場前請用捲尺確認標「估計」的項目。",
};
