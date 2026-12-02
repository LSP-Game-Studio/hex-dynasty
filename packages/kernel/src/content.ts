// 所有的名字和数。规则在 rules.ts / battle.ts / run.ts，它们只从这里拿数：调平衡只动这个文件。
// 验收表（pnpm sim）就是在这些数上跑出来的，改了数要重跑。

export type Terrain = 'plains' | 'forest' | 'river' | 'ore' | 'geothermal' | 'mountain';
export type Doctrine = 'forge' | 'swarm' | 'tech' | 'gold';
export type District = 'capital' | 'barracks' | 'forge' | 'farm' | 'academy' | 'market' | 'tower' | 'foundry' | 'hive' | 'reactor' | 'mint';
/** 三角共鸣看的是"类别"：军事、工农、文教各一 */
export type Category = 'core' | 'military' | 'industry' | 'civic';

export const DOCTRINES: readonly Doctrine[] = ['forge', 'swarm', 'tech', 'gold'];
export const CORE_DISTRICTS: readonly District[] = ['barracks', 'forge', 'farm', 'academy', 'market', 'tower'];
export const MAX_ERA = 5;
export const MAX_LEVEL = 3;

export interface TerrainDef {
  name: string;
  buildable: boolean;
  tip: string;
}
export const TERRAIN: Record<Terrain, TerrainDef> = {
  plains: { name: '沃野', buildable: true, tip: '农田的增兵光环 ×1.4' },
  forest: { name: '林地', buildable: true, tip: '兵营多出四分之一的兵；箭塔射得更快' },
  river: { name: '河谷', buildable: true, tip: '商埠收入 ×1.5；农田光环 ×1.4' },
  ore: { name: '矿脉', buildable: true, tip: '熔炉光环 ×1.4；学院 +1 科研' },
  geothermal: { name: '地热', buildable: true, tip: '熔炉光环 ×1.4；学院 +2 科研，邻格学院也 +2' },
  mountain: { name: '山岭', buildable: false, tip: '不能建；邻格学院 +2 科研，邻格箭塔伤害 ×1.3' },
};

export interface DistrictDef {
  name: string;
  cat: Category;
  /** 主义专属（只能开局带着或从败者手里缴获） */
  exclusive: Doctrine | null;
  tag: string;
  desc: string;
}
export const DISTRICT: Record<District, DistrictDef> = {
  capital: { name: '都城', cat: 'core', exclusive: null, tag: '核心', desc: '每年 +金 +科研，出一队近卫。它的时代决定统帅技的威力。' },
  barracks: { name: '兵营', cat: 'military', exclusive: null, tag: '出兵', desc: '每级出 4 个兵，时代跟着这座兵营走。吃邻格农田（人数）和熔炉（体格）。' },
  forge: { name: '熔炉', cat: 'industry', exclusive: null, tag: '体格', desc: '邻格出兵建筑的兵更耐打、更能打。建在矿脉、地热上更强。' },
  farm: { name: '农田', cat: 'industry', exclusive: null, tag: '人数', desc: '邻格出兵建筑多出兵。建在沃野、河谷上更强。' },
  academy: { name: '学院', cat: 'civic', exclusive: null, tag: '科研', desc: '每年出科研，靠着山岭、地热更多。科研用来把某一格推进到下一个时代。' },
  market: { name: '商埠', cat: 'civic', exclusive: null, tag: '金币', desc: '每年出金币，邻格每有一座建筑再多一点。建在河谷上 ×1.5。' },
  tower: { name: '箭塔', cat: 'military', exclusive: null, tag: '远程支援', desc: '开战后从本岛往战场上轰。靠着山岭更疼，时代越高越疼。' },
  foundry: { name: '巨像工坊', cat: 'industry', exclusive: 'forge', tag: '钢铁专属', desc: '每级出一尊巨像（血厚、横扫、把人撞飞），邻格出兵建筑也吃它的体格光环。' },
  hive: { name: '蜂巢', cat: 'military', exclusive: 'swarm', tag: '蜂群专属', desc: '每级出 6 只又快又脆的蜂兵；邻格兵营的兵阵亡时再爬出一只。' },
  reactor: { name: '聚变堆', cat: 'civic', exclusive: 'tech', tag: '科技专属', desc: '每年大量科研；邻格出兵建筑和箭塔出手更快。' },
  mint: { name: '铸币局', cat: 'civic', exclusive: 'gold', tag: '财团专属', desc: '每年大量金币，还养着一队常备佣兵——全岛收入越高人越多。战中叫来的佣兵也更强。' },
};

export interface DoctrineDef {
  name: string;
  short: string;
  core: District;
  exclusive: District;
  desc: string;
  startGold: number;
}
export const DOCTRINE: Record<Doctrine, DoctrineDef> = {
  forge: { name: '钢铁主义', short: '钢铁', core: 'forge', exclusive: 'foundry', desc: '熔炉光环 ×1.3，兵更耐打更能打。专属：巨像工坊。', startGold: 30 },
  swarm: { name: '蜂群主义', short: '蜂群', core: 'farm', exclusive: 'hive', desc: '农田光环 ×1.45；友军倒下时周围的兵发狂。专属：蜂巢。', startGold: 30 },
  tech: { name: '科技主义', short: '科技', core: 'academy', exclusive: 'reactor', desc: '都城开局就在铁骑时代；学院科研 ×1.1，统帅技充能更快。专属：聚变堆。', startGold: 30 },
  gold: { name: '财团主义', short: '财团', core: 'market', exclusive: 'mint', desc: '商埠收入 ×1.4；战中的佣兵和收买都便宜四分之一。专属：铸币局。', startGold: 45 },
};

export interface EraDef {
  name: string;
  unit: string;
  ranged: string;
  strike: string;
}
export const ERA: readonly EraDef[] = [
  { name: '石器', unit: '棒手', ranged: '投石手', strike: '滚石' },
  { name: '铁骑', unit: '骑士', ranged: '弓手', strike: '火矢' },
  { name: '火器', unit: '铳兵', ranged: '野炮', strike: '排炮' },
  { name: '机械', unit: '战车', ranged: '自走炮', strike: '导弹' },
  { name: '聚变', unit: '机甲', ranged: '浮空机', strike: '天基光矛' },
];

/** 难度梯：赢了当前这一档解锁下一档 */
export interface TierDef {
  name: string;
  /** 对手每年多拿几张牌 */
  cards: number;
  /** 对手摆牌有多认真（0 = 乱摆，1 = 每张都挑最好的格子） */
  skill: number;
  /** 对手的兵血量、伤害乘数 */
  stat: number;
}
export const TIERS: readonly TierDef[] = [
  { name: '标准', cards: 0, skill: 0.55, stat: 1.0 },
  { name: '老练', cards: 0.3, skill: 0.7, stat: 1.05 },
  { name: '强敌', cards: 0.6, skill: 0.8, stat: 1.1 },
  { name: '铁壁', cards: 0.9, skill: 0.9, stat: 1.18 },
  { name: '天命', cards: 1.2, skill: 1.0, stat: 1.28 },
];

export const TUNE = {
  // ── 一局 ──
  hearts: 3,
  /** 每个对手要打下几次才算征服 */
  walls: 4,
  /** 对手的科研打几折（它不用花心思，科研全砸在时代上） */
  rivalSci: 0.8,
  /** 对手每年拿牌的节奏（第 n 年乘这个数）：早年长得快，后面慢下来 */
  rivalPace: [1.5, 1.5, 1.5, 1.5, 1.5, 1.4, 1.3, 1.1, 0.9, 0.7, 0.6, 0.5, 0.5, 0.5],
  /** 被打下一道城墙的对手全国动员：当年多拿这么多张牌 */
  rivalRally: 1.5,
  drawPerYear: 3,
  handCap: 6,
  /** 每年最多换几次牌，第 n 次换牌的价 */
  redrawMax: 2,
  redrawCost: [10, 22],
  expandCost: [20, 35, 50, 70],
  moveCost: 8,
  /** 花金币把一座建筑升一级（1→2、2→3）；同名牌叠上去也升级，不花钱 */
  levelCost: [40, 75],
  /** 卖掉一张用不上的牌 */
  sellGold: 5,
  /** 抽牌权重（自己的专属牌另算） */
  deckWeight: { barracks: 3, forge: 2, farm: 2, academy: 2, market: 2, tower: 1.6 } as Record<string, number>,
  exclusiveWeight: 0.8,

  // ── 产出 ──
  capitalGold: 12,
  capitalSci: 2,
  winGold: 10,
  winGoldPerYear: 3,
  winSci: 2,
  /** 打输了的抚恤 */
  loseGold: 8,
  loseGoldPerYear: 3,
  conquerGold: 40,
  conquerSci: 10,
  lootCash: 25,
  marketGold: 9,
  marketRiver: 1.5,
  marketAdj: 2,
  mintGold: 18,
  /** 铸币局的常备佣兵：每级 mintMercs + 年收入 × mintMercsPerGold 个 */
  mintMercs: 3,
  mintMercsPerGold: 1 / 10,
  academySci: 3,
  academyAdj: 2,
  reactorSci: 4,
  /** 文教类建筑每高一个时代多出这么多 */
  civicEra: 0.25,
  /** 光环类建筑每高一个时代强这么多 */
  auraEra: 0.12,
  triangle: 1.75,

  // ── 推进时代：从 e 到 e+1 花多少科研（下标 e-1）──
  eraCost: [8, 15, 25, 38],
  /** 建筑每高一级，推进时代贵这么多（大城改造起来更费劲） */
  eraCostPerLevel: 0.5,
  capitalEraCost: 1.5,
  techDiscount: 1,

  // ── 出兵 ──
  barracksCount: 4,
  forestCount: 1.25,
  capitalGuard: 4,
  farmAura: 0.22,
  farmTerrain: 1.4,
  forgeHp: 0.24,
  forgeDmg: 0.18,
  forgeTerrain: 1.4,
  foundryAura: 0.2,
  /** 各主义本行建筑的加成：钢铁的熔炉、蜂群的农田、科技的学院、财团的商埠 */
  doctrineForge: 1.3,
  doctrineFarm: 1.45,
  doctrineAcademy: 1.1,
  doctrineMarket: 1.4,
  hiveCount: 6,
  reactorRate: 0.18,
  towerDmg: 16,
  towerMountain: 1.3,
  towerForest: 1.2,

  // ── 战场 ──
  unitHp: 100,
  unitDmg: 21,
  /** 每个时代的血量、伤害乘数（两者相乘：1 / 1.8 / 3.1 / 5.3 / 9） */
  eraHp: [1, 1.33, 1.75, 2.3, 3.0],
  eraDmg: [1, 1.33, 1.75, 2.3, 3.0],
  /** 估战力时给高时代的兵多算的那一截（射程、溅射、打低时代的加伤——对决标定出来的） */
  eraEdge: [1, 1.05, 1.2, 1.35, 1.5],
  /** 打低时代的每差一代多这么多伤害，封顶 */
  eraGapBonus: 0.1,
  eraGapCap: 3,
  /** 每个时代远程兵占几成、射程、跑多快、弹道多快、有没有溅射 */
  eraRanged: [0.2, 0.3, 0.45, 0.5, 0.5],
  eraRange: [5, 6, 7.5, 8.5, 9.5],
  eraSpeed: [2.3, 2.7, 2.2, 2.9, 3.1],
  eraSplash: [0, 0, 0.8, 0.95, 1.1],
  rangedDmg: 0.72,
  splashShare: 0.22,
  /** 一边最多这么多个兵，再多就几个并成一个（血和伤害照并） */
  sideCap: 150,
  fieldLen: 30,
  fieldHalf: 6,
  battleTimeout: 75,
  strikeStart: 30,
  strikeRate: 3.6,
  strikeDmg: 70,
  strikeRadius: 3.4,
  academyStrike: 0.12,
  techStrike: 1.2,
  frenzySeconds: 2.5,
  frenzyRate: 1.3,

  // ── 战中花钱 ──
  mercBase: 12,
  mercPerYear: 6,
  mercCount: 4,
  mercCountPerYear: 0.6,
  mercHp: 1.3,
  mercDmg: 1.2,
  mintMerc: 1.4,
  bribeBase: 15,
  bribePerYear: 8,
  /** 收买：敌军开战时总血量的这个比例 */
  bribeShare: 0.15,
  goldDiscount: 0.75,
} as const;

/** 对手的性子：开局多几张牌、每年几张、对科研多上心 */
export interface RivalStyle {
  name: string;
  city: string;
  head: number;
  perYear: number;
}
export const RIVAL: Record<Doctrine, RivalStyle> = {
  swarm: { name: '蜂群部族', city: '万巢原', head: 5.5, perYear: 4.2 },
  forge: { name: '钢铁工国', city: '铁砧城', head: 5, perYear: 4.6 },
  gold: { name: '财团联邦', city: '金穹港', head: 5, perYear: 4.6 },
  tech: { name: '科技议会', city: '观星台', head: 4.5, perYear: 5.0 },
};

/** 三角共鸣的名字：军事 × 工农 × 文教 */
export function triangleName(mil: District, ind: District, civ: District): string {
  const a = mil === 'tower' ? '烽' : mil === 'hive' ? '巢' : '营';
  const b = ind === 'farm' ? '田' : ind === 'foundry' ? '坊' : '炉';
  const c = civ === 'academy' ? '学' : civ === 'market' ? '市' : civ === 'reactor' ? '堆' : '库';
  return `${a}${b}${c}三角`;
}
