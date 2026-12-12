// i18n: dev
// 五套招牌连锁：摆好的阵型。测试和自检用它们确认"脉冲怎么走、词条给了谁、召出了什么"和说明书上写的一样。
// 格子编号：0 王城；1–6 内圈；7–18 外圈（见 board.ts）。这些岛全开、默认全是沃土，要紧的地形单独指定。
// 王城的王令（缺省朝东：3、11 两格）都对着空地——这里看的是每一套自己的连锁。
import type { CardType, Empire, Terrain } from './content';
import { HEX_COUNT } from './board';
import type { Board } from './board';

export interface Preset {
  key: string;
  name: string;
  empire: Empire;
  /** 一句话：这一套的看点 */
  tip: string;
  board: Board;
}

type Put = [hex: number, card: CardType, level?: number, rot?: number];
function make(puts: Put[], terrain: Partial<Record<number, Terrain>> = {}): Board {
  const hexes = Array.from({ length: HEX_COUNT }, (_, i) => ({ terrain: terrain[i] ?? ('plains' as Terrain), unlocked: true, card: null as CardType | null, level: 0, half: false, rot: 0 }));
  hexes[0]!.card = 'capital';
  hexes[0]!.level = 1;
  for (const [hex, card, level = 1, rot = 0] of puts) {
    hexes[hex]!.card = card;
    hexes[hex]!.level = level;
    hexes[hex]!.rot = rot;
  }
  return { hexes };
}

export const PRESETS: readonly Preset[] = [
  {
    key: 'sunwall', name: '太阳长城 · 激光万箭阵', empire: 'qin',
    tip: '农庄点着烽火台，狼烟沿墙扫过连弩和金字塔；金字塔的光再顺着墙照回去。连弩带日炎，开战头一波是烧着的箭雨。',
    // 一条直线 18–1–2–10：烽火台、连弩、金字塔（朝西照回去）、烽火台；农庄在墙头外挨着
    board: make([[17, 'farm', 2], [18, 'beacon'], [1, 'crossbow'], [2, 'pyramid', 1, 3], [10, 'beacon'], [6, 'barracks']]),
  },
  {
    key: 'undead', name: '不死豹神突击团', empire: 'aztec',
    tip: '陵墓和火山炉夹着豹营：豹武士带锯刃扑进后排，倒下 1 秒后裹着绷带爬起来再咬一轮。',
    board: make([[1, 'jaguar', 2], [2, 'tomb'], [18, 'obsidian'], [7, 'farm'], [4, 'barracks']], { 18: 'volcano' }),
  },
  {
    key: 'prism', name: '方尖碑三折天雷', empire: 'egypt',
    tip: '农庄点方尖碑，一折为三，三座雷神殿同时存雷；开战第 1 秒一齐劈下，历法石 5 秒后再催一道。',
    // 方尖碑在 3 朝东：三道光打到 10、11、12 上的雷神殿；农庄（三级，发两次）在 2；历法石在 4
    board: make([[0, 'capital', 1, 2], [2, 'farm', 3], [3, 'obelisk', 1, 0], [10, 'thunder'], [11, 'thunder'], [12, 'thunder'], [4, 'calendar'], [6, 'barracks']]),
  },
  {
    key: 'twins', name: '隔空献祭 · 双羽蛇降临', empire: 'greece',
    tip: '农庄点着长城，狼烟扫到墙上的星环塔，星环塔把它隔空传进两格外的血祭坛——两次，开战就是两条羽蛇。',
    // 墙 18–1–2–10，星环塔在 2 连着 4 上的血祭坛；农庄（二级，发两次）在 17
    board: make([[17, 'farm', 2], [18, 'beacon'], [2, 'starring', 1, 4], [10, 'beacon'], [4, 'bloodaltar'], [5, 'barracks']]),
  },
  {
    key: 'colossus', name: '十二金人雷电方阵', empire: 'qin',
    tip: '铸坊和雷神殿夹着金人工坊和重盾方阵：重盾挡住回刺，披甲带电的青铜巨像一戟扫出连锁闪电。',
    // 金人在 2、重盾在 10；两格共同的邻格是 9 和 3：铸坊（铜矿）在 9，雷神殿在 3；农庄在 1 点金人
    board: make([[0, 'capital', 1, 1], [2, 'colossus'], [10, 'hoplite'], [9, 'bronze'], [3, 'thunder'], [1, 'farm']], { 9: 'ore', 2: 'ore' }),
  },
];

export function preset(key: string): Preset | undefined {
  return PRESETS.find((p) => p.key === key);
}
