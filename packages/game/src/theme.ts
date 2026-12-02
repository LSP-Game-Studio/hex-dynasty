// 画面基调：晴天下的一张微缩沙盘——暖的地、冷的海，己方的颜色最亮。
// 所有"什么东西是什么颜色"的决定都在这一个文件里：界面的配色（线性 rgba）、物件的颜色、字体。
import { hexToLinear } from '@dream/engine';
import type { Vec3 } from '@dream/format';
import { hex } from '@dream/ui';
import type { Font, Rgba } from '@dream/ui';
import type { District, Doctrine, Terrain } from '@hex/kernel';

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

/** 四个主义的颜色（界面） */
export const DOC_UI: Readonly<Record<Doctrine, Rgba>> = { forge: hex('#F0803C'), swarm: hex('#E0477A'), tech: hex('#4CC3E8'), gold: hex('#F2C744') };
/** 四个主义的颜色（3D 里的旗、盾、涂装；线性） */
export const DOC_COL: Readonly<Record<Doctrine, Vec3>> = { forge: hexToLinear('#E8642A'), swarm: hexToLinear('#C92C63'), tech: hexToLinear('#2AA6D6'), gold: hexToLinear('#E9B52C') };
export const DOC_ICON: Readonly<Record<Doctrine, string>> = { forge: '⚙', swarm: '✹', tech: '✦', gold: '◈' };

export const DISTRICT_UI: Readonly<Record<District, Rgba>> = {
  capital: hex('#F1D27A'), barracks: hex('#E8705A'), forge: hex('#F0914A'), farm: hex('#C9D45A'), academy: hex('#63C9F0'), market: hex('#F2C744'), tower: hex('#B9C0D0'),
  foundry: hex('#F0803C'), hive: hex('#E0477A'), reactor: hex('#4CE0E8'), mint: hex('#F7DA6A'),
};
export const DISTRICT_ICON: Readonly<Record<District, string>> = {
  capital: '♛', barracks: '⚔', forge: '⚒', farm: '❀', academy: '✎', market: '◎', tower: '♜', foundry: '♞', hive: '✹', reactor: '✦', mint: '◈',
};
export const CAT_NAME = { core: '核心', military: '军事', industry: '工农', civic: '文教' } as const;
export const CAT_UI = { core: hex('#F1D27A'), military: hex('#E8705A'), industry: hex('#C9D45A'), civic: hex('#63C9F0') } as const;

/** 地形的颜色（3D，线性）：顶面、侧面 */
export const TERRAIN_COL: Readonly<Record<Terrain, { top: Vec3; side: Vec3 }>> = {
  plains: { top: hexToLinear('#9DBB5A'), side: hexToLinear('#7A6A45') },
  forest: { top: hexToLinear('#5E8F45'), side: hexToLinear('#5F5438') },
  river: { top: hexToLinear('#8FB56A'), side: hexToLinear('#6F6648') },
  ore: { top: hexToLinear('#9A8468'), side: hexToLinear('#5E4E3C') },
  geothermal: { top: hexToLinear('#7C7672'), side: hexToLinear('#4B4542') },
  mountain: { top: hexToLinear('#8D8A84'), side: hexToLinear('#5A5650') },
};
export const TERRAIN_UI: Readonly<Record<Terrain, Rgba>> = { plains: hex('#B6D46A'), forest: hex('#6FB05A'), river: hex('#6FC3E6'), ore: hex('#C9A57A'), geothermal: hex('#F08A5A'), mountain: hex('#B5B0A8') };

export const COL = {
  sea: hexToLinear('#1F5F7C'),
  seaDeep: hexToLinear('#1C5673'),
  sand: hexToLinear('#B9A777'),
  field: hexToLinear('#B9B27A'),
  fieldDark: hexToLinear('#9C9866'),
  wood: hexToLinear('#8A5E36'),
  woodDark: hexToLinear('#5E3E22'),
  thatch: hexToLinear('#C9A65A'),
  stone: hexToLinear('#A9A69C'),
  stoneDark: hexToLinear('#76736B'),
  tile: hexToLinear('#B5523A'),
  brick: hexToLinear('#A6583F'),
  slate: hexToLinear('#4A4E58'),
  concrete: hexToLinear('#C9CBC6'),
  glass: hexToLinear('#7FC6DE'),
  alloy: hexToLinear('#3B4252'),
  neon: hexToLinear('#5BF0FF'),
  steel: hexToLinear('#9099A6'),
  iron: hexToLinear('#5C636E'),
  brass: hexToLinear('#C99A3E'),
  gold: hexToLinear('#F2C23A'),
  skin: hexToLinear('#D9A26E'),
  fur: hexToLinear('#6B4A2C'),
  leather: hexToLinear('#7A5230'),
  olive: hexToLinear('#6E7A4A'),
  track: hexToLinear('#2E2F33'),
  white: hexToLinear('#F2EEE2'),
  black: hexToLinear('#1E1C1A'),
  leaf: hexToLinear('#3E7A38'),
  leafDark: hexToLinear('#2D5F2E'),
  water: hexToLinear('#4FB3D9'),
  lava: hexToLinear('#FF7A2E'),
  crop: hexToLinear('#D9C24A'),
  cropGreen: hexToLinear('#8FB04A'),
  ally: hexToLinear('#F4F7FA'),
  foe: hexToLinear('#3A1612'),
} satisfies Record<string, Vec3>;

export function num(v: number): string {
  return Math.round(v).toLocaleString('en-US');
}
