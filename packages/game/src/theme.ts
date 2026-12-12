// i18n: strings
// 画面基调：晴天下的一张微缩沙盘——四个帝国各有一套颜色：沙金钴蓝、黑曜翡翠、玄黑秦红、白石天青。
// 所有"什么东西是什么颜色"的决定都在这一个文件里：界面的配色（线性 rgba）、物件的颜色、字体。
import { hexToLinear } from '@dream/engine';
import type { Vec3 } from '@dream/format';
import { hex } from '@dream/ui';
import type { Font, Rgba } from '@dream/ui';
import type { CardType, Empire, Role, Terrain, Trait } from '@hex/kernel';

export const FONT_FAMILY = '"Microsoft YaHei UI", "PingFang SC", "Noto Sans SC", system-ui, sans-serif';

export function font(size: number, weight = 400): Font {
  return { family: FONT_FAMILY, size, weight };
}

export const C = {
  panel: hex('#1B1711', 0.92),
  panelLight: hex('#2A241A', 0.96),
  panelSolid: hex('#1F1A13'),
  edge: hex('#57482F'),
  edgeBright: hex('#A58A52'),
  ink: hex('#F4EAD3'),
  inkSoft: hex('#C2B291'),
  inkDim: hex('#8A7C62'),
  brass: hex('#EDBE5C'),
  brassDark: hex('#7E5E1F'),
  brassInk: hex('#2B1D05'),
  red: hex('#F0604E'),
  redDark: hex('#6E1D16'),
  green: hex('#77D694'),
  greenDark: hex('#1A4E2E'),
  cyan: hex('#74D8E6'),
  blue: hex('#5AA9F2'),
  orange: hex('#F5A04A'),
  violet: hex('#BB92F2'),
  button: hex('#322819'),
  buttonHover: hex('#44371F'),
  buttonPress: hex('#221B10'),
  disabled: hex('#1E1912', 0.9),
  disabledInk: hex('#615644'),
  shade: hex('#060504', 0.72),
  clear: [0, 0, 0, 0],
} satisfies Record<string, Rgba>;

/** 四个帝国的颜色（界面） */
export const EMP_UI: Readonly<Record<Empire, Rgba>> = { egypt: hex('#F2C744'), aztec: hex('#3FC98A'), qin: hex('#E5564B'), greece: hex('#63C4F2') };
export const EMP_ICON: Readonly<Record<Empire, string>> = { egypt: '☀', aztec: '❖', qin: '♜', greece: '✦' };

/** 一个帝国的一套材料（3D，线性）：墙、顶、饰边、布（旗和衣服）、第二种布、金属、岛的地、岛脚下的台 */
export interface Palette {
  wall: Vec3;
  roof: Vec3;
  trim: Vec3;
  cloth: Vec3;
  cloth2: Vec3;
  metal: Vec3;
  ground: Vec3;
  shore: Vec3;
  /** 发光的小面（火、符文、电）的颜色 */
  glow: Vec3;
}
export const PAL: Readonly<Record<Empire, Palette>> = {
  egypt: { wall: hexToLinear('#E2CD98'), roof: hexToLinear('#D9A93A'), trim: hexToLinear('#2B56B8'), cloth: hexToLinear('#2F5FC4'), cloth2: hexToLinear('#F0E6C8'), metal: hexToLinear('#E8B830'), ground: hexToLinear('#D8BE7A'), shore: hexToLinear('#C9A860'), glow: hexToLinear('#FFD25A') },
  aztec: { wall: hexToLinear('#5E6B5A'), roof: hexToLinear('#2A262E'), trim: hexToLinear('#2FA36B'), cloth: hexToLinear('#1FA36A'), cloth2: hexToLinear('#C2312B'), metal: hexToLinear('#3A3440'), ground: hexToLinear('#3E6B46'), shore: hexToLinear('#4A5A40'), glow: hexToLinear('#FF5A3C') },
  qin: { wall: hexToLinear('#8E8A80'), roof: hexToLinear('#26272C'), trim: hexToLinear('#B8322A'), cloth: hexToLinear('#B8322A'), cloth2: hexToLinear('#26272C'), metal: hexToLinear('#5E8F7A'), ground: hexToLinear('#7E9272'), shore: hexToLinear('#8C8A7C'), glow: hexToLinear('#FF7A3A') },
  greece: { wall: hexToLinear('#EFECE4'), roof: hexToLinear('#C9654A'), trim: hexToLinear('#3FA9E8'), cloth: hexToLinear('#3F9FE0'), cloth2: hexToLinear('#C22F2F'), metal: hexToLinear('#E6C25A'), ground: hexToLinear('#A9C49A'), shore: hexToLinear('#A3B3BE'), glow: hexToLinear('#7FD8FF') },
};
/** 兵身上的旗、盾的颜色（己方敌方都用自己帝国的） */
export const EMP_COL: Readonly<Record<Empire, Vec3>> = { egypt: PAL.egypt.cloth, aztec: PAL.aztec.cloth, qin: PAL.qin.cloth, greece: PAL.greece.cloth };

export const ROLE_UI: Readonly<Record<Role, Rgba>> = { core: hex('#F1D27A'), starter: hex('#7BD66A'), conduit: hex('#5AA9F2'), mutator: hex('#BB92F2'), finisher: hex('#F0705A') };
export const TRAIT_UI: Readonly<Record<Trait, Rgba>> = { bronze: hex('#D9A05A'), sun: hex('#F7D34A'), bandage: hex('#E8DDB8'), obsidian: hex('#C06AE0'), thunder: hex('#6FCBFF') };
export const TRAIT_GLYPH: Readonly<Record<Trait, string>> = { bronze: '甲', sun: '炎', bandage: '绷', obsidian: '刃', thunder: '雷' };

export const CARD_ICON: Readonly<Record<CardType, string>> = {
  capital: '♛', farm: '❀', bronze: '⚒', barracks: '⚔', tower: '♜', altar: '✶', market: '◎',
  pyramid: '▲', obelisk: '◆', tomb: '☥', ark: '♞',
  jaguar: '✹', bloodaltar: '♨', obsidian: '◈', calendar: '☼',
  beacon: '♖', terracotta: '▣', crossbow: '➶', colossus: '♜',
  hoplite: '⛨', thunder: '↯', starring: '◎', menagerie: '♘',
};

/** 地形的颜色（3D，线性）：顶面、侧面 */
export const TERRAIN_COL: Readonly<Record<Terrain, { top: Vec3; side: Vec3 }>> = {
  plains: { top: hexToLinear('#9DBB5A'), side: hexToLinear('#7A6A45') },
  forest: { top: hexToLinear('#5E8F45'), side: hexToLinear('#5F5438') },
  river: { top: hexToLinear('#8FB56A'), side: hexToLinear('#6F6648') },
  ore: { top: hexToLinear('#A9825A'), side: hexToLinear('#5E4E3C') },
  volcano: { top: hexToLinear('#6E6460'), side: hexToLinear('#4B4542') },
  mountain: { top: hexToLinear('#8D8A84'), side: hexToLinear('#5A5650') },
};
export const TERRAIN_UI: Readonly<Record<Terrain, Rgba>> = { plains: hex('#B6D46A'), forest: hex('#6FB05A'), river: hex('#6FC3E6'), ore: hex('#D9A57A'), volcano: hex('#F08A5A'), mountain: hex('#B5B0A8') };

export const COL = {
  sea: hexToLinear('#1F5F7C'),
  sand: hexToLinear('#B9A777'),
  wood: hexToLinear('#8A5E36'),
  woodDark: hexToLinear('#5E3E22'),
  thatch: hexToLinear('#C9A65A'),
  stone: hexToLinear('#A9A69C'),
  stoneDark: hexToLinear('#76736B'),
  brick: hexToLinear('#A6583F'),
  iron: hexToLinear('#5C636E'),
  steel: hexToLinear('#9099A6'),
  bronze: hexToLinear('#B9773A'),
  bronzeGreen: hexToLinear('#5E8F7A'),
  gold: hexToLinear('#F2C23A'),
  skin: hexToLinear('#C98E5C'),
  skinPale: hexToLinear('#E0B48A'),
  fur: hexToLinear('#6B4A2C'),
  leather: hexToLinear('#7A5230'),
  white: hexToLinear('#F2EEE2'),
  linen: hexToLinear('#E6DCC0'),
  black: hexToLinear('#1E1C1A'),
  obsidian: hexToLinear('#2B2233'),
  purple: hexToLinear('#7A3FB8'),
  jade: hexToLinear('#2FA36B'),
  blood: hexToLinear('#B8231F'),
  leaf: hexToLinear('#3E7A38'),
  leafDark: hexToLinear('#2D5F2E'),
  water: hexToLinear('#4FB3D9'),
  lava: hexToLinear('#FF7A2E'),
  crop: hexToLinear('#D9C24A'),
  cropGreen: hexToLinear('#8FB04A'),
  marble: hexToLinear('#EFECE4'),
  azure: hexToLinear('#5BC8FF'),
  cobalt: hexToLinear('#2F5FC4'),
  spot: hexToLinear('#D9A23A'),
  ally: hexToLinear('#F4F7FA'),
  foe: hexToLinear('#3A1612'),
} satisfies Record<string, Vec3>;

export function num(v: number): string {
  return Math.round(v).toLocaleString('en-US');
}
