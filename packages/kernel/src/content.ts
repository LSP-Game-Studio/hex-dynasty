// i18n: strings
// 所有的名字和数。规则在 cascade.ts / rules.ts / battle.ts / run.ts，它们只从这里拿数：调平衡只动这个文件。
// 验收表（pnpm sim）就是在这些数上跑出来的，改了数要重跑。

export type Terrain = 'plains' | 'forest' | 'river' | 'ore' | 'volcano' | 'mountain';
export type Empire = 'egypt' | 'aztec' | 'qin' | 'greece';
export type CardType =
  | 'capital'
  | 'farm' | 'bronze' | 'barracks' | 'tower' | 'altar' | 'market'
  | 'pyramid' | 'obelisk' | 'tomb' | 'ark'
  | 'jaguar' | 'bloodaltar' | 'obsidian' | 'calendar'
  | 'beacon' | 'terracotta' | 'crossbow' | 'colossus'
  | 'hoplite' | 'thunder' | 'starring' | 'menagerie';
/** 四种角色：起点发脉冲，传导改路，异变给邻格的兵改词条，军阵 / 终结收脉冲出兵 */
export type Role = 'core' | 'starter' | 'conduit' | 'mutator' | 'finisher';
/** 五个神赐词条 */
export type Trait = 'bronze' | 'sun' | 'bandage' | 'obsidian' | 'thunder';

export const EMPIRES: readonly Empire[] = ['egypt', 'aztec', 'qin', 'greece'];
export const UNIVERSAL: readonly CardType[] = ['farm', 'bronze', 'barracks', 'tower', 'altar', 'market'];
export const EMPIRE_CARDS: Readonly<Record<Empire, readonly CardType[]>> = {
  egypt: ['pyramid', 'obelisk', 'tomb', 'ark'],
  aztec: ['jaguar', 'bloodaltar', 'obsidian', 'calendar'],
  qin: ['beacon', 'terracotta', 'crossbow', 'colossus'],
  greece: ['hoplite', 'thunder', 'starring', 'menagerie'],
};
export const ALL_CARDS: readonly CardType[] = [...UNIVERSAL, ...EMPIRES.flatMap((e) => EMPIRE_CARDS[e])];
export const TRAITS: readonly Trait[] = ['bronze', 'sun', 'bandage', 'obsidian', 'thunder'];
export const MAX_LEVEL = 3;
export const MAX_TIER = 3;
/** 一座建筑在一次战前仪式里最多被激活几次 */
export const MAX_ACTS = 4;

export interface TerrainDef {
  name: string;
  buildable: boolean;
  tip: string;
}
export const TERRAIN: Record<Terrain, TerrainDef> = {
  plains: { name: '沃土', buildable: true, tip: '农庄的脉冲更强；校场多出三分之一的兵' },
  forest: { name: '密林', buildable: true, tip: '商栈多赚一半；连弩射得更快；豹武士多出两成' },
  river: { name: '河谷', buildable: true, tip: '农庄脉冲更强；商栈收入翻倍；金字塔多一层充能' },
  ore: { name: '铜矿', buildable: true, tip: '青铜铸坊的重甲 ×1.5；巨像工坊多一层青铜' },
  volcano: { name: '火山', buildable: true, tip: '火山炉的锯刃 ×1.6；青铜铸坊的重甲 ×1.5' },
  mountain: { name: '圣山', buildable: true, tip: '高地：建在上面的祭坛多出一半神谕，雷神殿的雷、箭楼的箭重一半' },
};

export interface CardDef {
  name: string;
  /** 两三个字的短名（地图上的标签、战报） */
  short: string;
  empire: Empire | null;
  role: Role;
  /** 角色下面的小字 */
  tag: string;
  desc: string;
  /** dir = 有朝向（六个方向）；link = 连到恰好隔两格的一座建筑 */
  orient: 'none' | 'dir' | 'link';
}
export const CARD: Record<CardType, CardDef> = {
  capital: { name: '王城', short: '王城', empire: null, role: 'core', tag: '核心·王令', desc: '每年出金币和神谕，带一队近卫。开战前朝一个方向射一道王令，点亮沿途所有建筑（按 R 转）；神格每高一阶多一道。自己被点亮近卫更多；长城可以拿它当一头。', orient: 'dir' },
  farm: { name: '沃土农庄', short: '农庄', empire: null, role: 'starter', tag: '起点', desc: '开战前头一个亮：向周围六格各发一道丰饶脉冲。二级起隔一拍再发一次。', orient: 'none' },
  bronze: { name: '青铜铸坊', short: '铸坊', empire: null, role: 'mutator', tag: '异变·重甲', desc: '邻格的兵披上【玄铜重甲】：正面减伤、不怕撞。每被脉冲点一次再厚一层。', orient: 'none' },
  barracks: { name: '征兵校场', short: '校场', empire: null, role: 'finisher', tag: '军阵', desc: '出步兵方阵。每被脉冲点一次，兵力 +35%。邻格的神赐词条全都继承。', orient: 'none' },
  tower: { name: '瞭望箭楼', short: '箭楼', empire: null, role: 'finisher', tag: '远程', desc: '开战后从本岛往战场上射。继承邻格的词条（日炎箭、雷箭、锯刃箭）；每被点一次射得更快。', orient: 'none' },
  altar: { name: '星象祭坛', short: '祭坛', empire: null, role: 'conduit', tag: '飞升·直传', desc: '每年出神谕：神谕越多全军越强，攒够了全国飞升一阶；神迹充能更快。被脉冲点到时，脉冲沿原方向穿过去，点亮身后的第一座建筑。战中每放一次神迹，邻格建筑再动一次。', orient: 'none' },
  market: { name: '黄金商栈', short: '商栈', empire: null, role: 'starter', tag: '经济', desc: '每年出金币；每挨着一座别国的建筑多一半。己方每打倒一个精英或巨像，当场进账。', orient: 'none' },

  pyramid: { name: '黄金金字塔', short: '金字塔', empire: 'egypt', role: 'starter', tag: '起点·射线', desc: '开战前朝正前方射一道日光，点亮沿途所有建筑；邻格的远程带【太阳灼烧】。战中每 4 秒塔尖射一道光，充能越多越粗。', orient: 'dir' },
  obelisk: { name: '水晶方尖碑', short: '方尖碑', empire: 'egypt', role: 'conduit', tag: '传导·折射', desc: '可以转向的棱镜：被点到时，朝前方三个方向各折出一道光，威力 +30%。', orient: 'dir' },
  tomb: { name: '阿努比斯陵墓', short: '陵墓', empire: 'egypt', role: 'mutator', tag: '异变·复生', desc: '邻格的兵得【冥界绷带】：倒下 1 秒后裹着绷带爬起来再战一次。每被点一次，多一名胡狼守卫领军。', orient: 'none' },
  ark: { name: '圣甲虫太阳方舟', short: '方舟', empire: 'egypt', role: 'finisher', tag: '终结·巨像', desc: '吸收周围六格建筑的激活次数，开战驶出一尊带金盾、边碾边撒火球的狮身战车。', orient: 'none' },

  jaguar: { name: '黑曜石豹武士营', short: '豹营', empire: 'aztec', role: 'finisher', tag: '突袭', desc: '出一群又快又狠的豹武士，绕过前排直扑对面的远程。每被点一次，头一扑带一圈撕裂。', orient: 'none' },
  bloodaltar: { name: '太阳血祭坛', short: '血祭坛', empire: 'aztec', role: 'starter', tag: '起点·献祭', desc: '开战前收下邻格农庄的收成和邻格兵营三成的兵做祭品，当场召出一条喷火的羽蛇（自己被点到两次就是两条），再向周围六格发一道血色脉冲。', orient: 'none' },
  obsidian: { name: '黑曜石火山炉', short: '火山炉', empire: 'aztec', role: 'mutator', tag: '异变·血爆', desc: '邻格的兵得【黑曜石锯刃】：无视一半护甲、砍出流血，杀敌时炸开一圈血爆。建在火山上更强。', orient: 'none' },
  calendar: { name: '太阳历法石', short: '历法石', empire: 'aztec', role: 'conduit', tag: '传导·复读', desc: '开战后每 5 秒转满一圈，邻格六座建筑各再动一次：箭楼连射、金字塔再射、兵营来援、巨兽发狂。', orient: 'none' },

  beacon: { name: '长城烽火台', short: '烽火台', empire: 'qin', role: 'conduit', tag: '传导·长城', desc: '两座烽火台在同一条直线上，中间自动连成长城。墙上任意一座被点到，狼烟沿墙扫过，整排依次点亮。', orient: 'none' },
  terracotta: { name: '玄甲兵马俑营', short: '俑营', empire: 'qin', role: 'finisher', tag: '铁壁', desc: '出整齐的玄甲方阵，血厚带甲；每挨着一座兵营或烽火台甲更厚。接敌的一瞬全军前突撞一次。', orient: 'none' },
  crossbow: { name: '墨家连弩阵', short: '连弩', empire: 'qin', role: 'finisher', tag: '万箭', desc: '射得极快的机关弩，继承邻格所有词条。每被点一次，开战头一波多一轮齐射。', orient: 'none' },
  colossus: { name: '十二金人工坊', short: '金人', empire: 'qin', role: 'finisher', tag: '终结·巨像', desc: '每被点一次，炉里多浇一层青铜；开战走出一尊挥戟横扫的青铜巨像。建在铜矿上多一层。', orient: 'none' },

  hoplite: { name: '重盾方阵', short: '重盾', empire: 'greece', role: 'finisher', tag: '精锐', desc: '人少但极硬的金盾长矛兵：正面常常格挡，挡住就回刺一矛。被点到时披上金色圣盾，吃掉头一波爆发。', orient: 'none' },
  thunder: { name: '奥林匹斯雷神殿', short: '雷神殿', empire: 'greece', role: 'mutator', tag: '异变·先手雷暴', desc: '邻格的兵得【雷霆武器】：每第三击弹出三道连锁闪电。每被点一次存一道天雷，开战第 1 秒一齐劈下。', orient: 'none' },
  starring: { name: '星环塔', short: '星环塔', empire: 'greece', role: 'conduit', tag: '传导·跳传', desc: '和恰好隔两格的一座己方建筑连一道光桥：收到的脉冲隔空传过去，自己邻格的词条也一并带过去。', orient: 'link' },
  menagerie: { name: '神话兽栏', short: '兽栏', empire: 'greece', role: 'finisher', tag: '终结·巨兽', desc: '放出一头九头蛇：每掉四分之一的血多长一颗头，多咬一个、咬得更快。', orient: 'none' },
};

export const ROLE_NAME: Record<Role, string> = { core: '核心', starter: '起点', conduit: '传导', mutator: '异变', finisher: '军阵' };

export interface TraitDef {
  name: string;
  from: CardType;
  tip: string;
}
export const TRAIT: Record<Trait, TraitDef> = {
  bronze: { name: '玄铜重甲', from: 'bronze', tip: '正面减伤、不怕撞' },
  sun: { name: '太阳灼烧', from: 'pyramid', tip: '远程带灼烧，烧穿前排' },
  bandage: { name: '冥界绷带', from: 'tomb', tip: '倒下 1 秒后爬起来再战一次' },
  obsidian: { name: '黑曜石锯刃', from: 'obsidian', tip: '破甲、流血，杀敌血爆' },
  thunder: { name: '雷霆武器', from: 'thunder', tip: '每第三击三道连锁闪电' },
};

/** 出步兵的、出巨像的、从本岛往战场上射的 */
export const TROOP_CARDS: readonly CardType[] = ['barracks', 'terracotta', 'jaguar', 'hoplite'];
export const GIANT_CARDS: readonly CardType[] = ['ark', 'bloodaltar', 'colossus', 'menagerie'];
export const TOWER_CARDS: readonly CardType[] = ['tower', 'crossbow'];
export function isTroop(c: CardType | null): boolean { return c !== null && TROOP_CARDS.includes(c); }
export function isGiant(c: CardType | null): boolean { return c !== null && GIANT_CARDS.includes(c); }
export function isTower(c: CardType | null): boolean { return c !== null && TOWER_CARDS.includes(c); }
/** 吃邻格词条的建筑 */
export function takesTraits(c: CardType | null): boolean { return isTroop(c) || isGiant(c) || isTower(c) || c === 'tomb'; }

export interface EmpireDef {
  name: string;
  short: string;
  /** 这个帝国当对手时的城名 */
  city: string;
  desc: string;
  /** 开局摆在岛上的那一座（除校场外）、开局手里的两张专属牌 */
  start: CardType;
  hand: readonly [CardType, CardType];
  miracle: string;
  miracleTip: string;
  /** 神迹是不是要点落点 */
  aimed: boolean;
}
export const EMPIRE: Record<Empire, EmpireDef> = {
  egypt: { name: '太阳法老王朝', short: '古埃及', city: '日轮城', desc: '日光折射成网，倒下的兵再爬起来。金字塔射线、方尖碑折射、陵墓复生、狮身战车。', start: 'farm', hand: ['pyramid', 'tomb'], miracle: '拉神烈阳', miracleTip: '点战场降下日冕：范围伤害、短暂致盲，所有金字塔立刻再射一道', aimed: true },
  aztec: { name: '羽蛇神国', short: '阿兹特克', city: '蛇石城', desc: '开战前先献祭、当场召羽蛇；锯刃见血就炸，历法石每 5 秒复读一轮。', start: 'farm', hand: ['bloodaltar', 'obsidian'], miracle: '太阳血月', miracleTip: '4 秒血月：全军移速、攻速翻倍，每杀一个回一口血、多续半秒', aimed: false },
  qin: { name: '玄甲机关王朝', short: '大秦', city: '玄武关', desc: '烽火台连成长城，一点狼烟整排点亮；玄甲方阵顶在前面，连弩万箭齐发。', start: 'farm', hand: ['terracotta', 'crossbow'], miracle: '大风齐射令', miracleTip: '所有箭楼、连弩立刻打一轮双倍齐射；前排举盾 4 秒，减伤七成', aimed: false },
  greece: { name: '雷霆圣殿', short: '古希腊', city: '云柱城', desc: '雷神殿存雷、开战第 1 秒一齐劈下；星环塔隔空跳传；重盾方阵挡住就回刺。', start: 'farm', hand: ['thunder', 'hoplite'], miracle: '宙斯天罚', miracleTip: '三道天雷点杀对面最强的精英和巨像；所有雷神殿立刻再劈一道', aimed: false },
};

/** 三阶神格 */
export const TIER_NAME: readonly string[] = ['凡人城邦', '神谕王朝', '诸神降临'];

/** 难度：标准给第一次上手的人；神王是原先那条按认真摆的机器人标定的线 */
export interface DifficultyDef {
  name: string;
  tip: string;
  /** 对手开局先摆几张、每年几张（乘上当年的节奏） */
  head: number;
  perYear: number;
  /** 对手每年拿牌的节奏（第 n 年乘这个数） */
  pace: readonly number[];
  /** 对手摆牌有多认真（0 = 乱摆，1 = 每张都挑最好的格子和朝向） */
  skill: number;
  /** 对手的兵血量、伤害乘数 */
  stat: number;
  /** 对手的神谕打几折 */
  oracle: number;
  /** 对手每年把自己的岛重排几步（移位、互换，和玩家拖建筑是同一个动作）；0 = 摆下去就不动 */
  arrange: number;
}
export const DIFFICULTY: readonly DifficultyDef[] = [
  { name: '标准', tip: '给第一次上手的人：对手起手少、头几年长得慢', head: 3, perYear: 3.95, pace: [0.9, 1.0, 1.05, 1.1, 1.1, 1.15, 1.15, 1.05, 0.85, 0.6, 0.4, 0.3, 0.25, 0.25], skill: 0.6, stat: 1.0, oracle: 0.9, arrange: 0 },
  { name: '神王', tip: '对手起手多、长得快，每年还会把自己的岛重排几步', head: 4.5, perYear: 4.0, pace: [1.3, 1.3, 1.3, 1.35, 1.5, 1.65, 1.8, 1.9, 2.0, 2.1, 2.2, 2.3, 2.3, 2.3], skill: 0.95, stat: 1.14, oracle: 1.0, arrange: 2 },
  { name: '神王·贰', tip: '对手每张牌都挑最好的格子，兵更硬', head: 5, perYear: 3.9, pace: [1.3, 1.3, 1.3, 1.35, 1.5, 1.65, 1.8, 1.9, 2.0, 2.1, 2.2, 2.3, 2.3, 2.3], skill: 1.0, stat: 1.16, oracle: 1.0, arrange: 3 },
  { name: '神王·叁', tip: '满过载的诸神阵型', head: 5.5, perYear: 4.2, pace: [1.3, 1.3, 1.3, 1.35, 1.5, 1.65, 1.8, 1.9, 2.0, 2.1, 2.2, 2.3, 2.3, 2.3], skill: 1.0, stat: 1.28, oracle: 1.1, arrange: 4 },
];

/** 升星：一级、二级、三级的产出倍数 */
export const LV: readonly number[] = [1, 1.6, 2.5];

export const TUNE = {
  // ── 一局 ──
  hearts: 3,
  /** 每个对手要打下几次才算征服 */
  walls: 4,
  /** 被打下一道城墙的对手全国动员：当年多拿这么多张牌 */
  rivalRally: 1.0,
  drawPerYear: 3,
  handCap: 6,
  /** 换牌不限次数，一年之内越换越贵：头一次这么多，之后每换一次价钱乘 redrawGrow，过年归零 */
  redrawCost: 15,
  redrawGrow: 3,
  expandCost: [20, 35, 50, 70],
  /** 花金币把一座建筑升一级（1→2、2→3）；同名牌叠上去、两座同级的并在一起也升级，不花钱 */
  levelCost: [60, 130],
  sellGold: 5,
  /** 拆掉一座建筑，每张叠进去的牌退这么多（一级 1 张、二级 2 张、三级 4 张、攒着的半级 1 张） */
  demolishGold: 5,
  /** 抽牌权重：通用牌、自己帝国的专属牌 */
  deckWeight: { farm: 2.2, bronze: 1.6, barracks: 3, tower: 1.6, altar: 1.3, market: 1.6 } as Record<string, number>,
  empireWeight: 1.25,
  /** 在场入池：缴获来的别国专属牌摆在岛上、还没到三级，它就进自己的抽牌 / 换牌堆，权重这么多（本国专属牌的一半） */
  lootPoolWeight: 1.25,
  /** 战利品里那张败者的专属牌带几级：到了这两年（含）起分别是二级、三级 */
  lootLevelAt: [5, 9],
  /**
   * 战果分级（只动战利品和抚恤，墙和心照旧一场一道、一颗）。看打完那一刻赢的一方还剩多少血（相对它开战时的总血量）：
   * 赢的时候己方剩 gradeCrush 以上是大胜，gradeNarrow 以下是险胜；输的时候对手只剩 gradeNear 以下是惜败。
   */
  gradeCrush: 0.6,
  gradeNarrow: 0.25,
  gradeNear: 0.1,
  /**
   * 大胜的战利品好在哪：pick = 败者的四张专属牌随你挑一张；extra = 多一张它的专属牌可选（年初一并预告）；level = 预告的那张高一级。
   * 定的是 pick（三种各量过，见设计文档）。
   */
  crushSpoil: 'pick' as 'pick' | 'extra' | 'level',
  /** 惜败的抚恤是平常的这么多倍 */
  nearLossGold: 1.6,
  /** 没被你打的两个对手每年互相打一场：输的那个这一年少长这么多张牌（0 = 关掉） */
  skirmishLoss: 1,

  // ── 产出 ──
  capitalGold: 12,
  capitalOracle: 3,
  winGold: 10,
  winGoldPerYear: 2,
  winOracle: 1,
  loseGold: 8,
  loseGoldPerYear: 3,
  conquerGold: 40,
  conquerOracle: 6,
  lootCash: 25,
  farmGold: 3,
  marketGold: 9,
  marketRiver: 2,
  marketForest: 1.5,
  /** 商栈每挨着一座别国的建筑多这么多，最多算几座 */
  marketForeign: 0.5,
  marketForeignCap: 4,
  /** 商栈的击杀进账：每个精英 / 巨像给多少，一场最多（× 商栈等级倍数） */
  bountyGold: 5,
  bountyCap: 24,
  altarOracle: 3,
  /** 建在圣山上的祭坛神谕乘这么多 */
  altarMountain: 1.5,
  /** 神谕攒到这么多飞升到第二阶、第三阶 */
  tierAt: [26, 78],
  /** 每一阶兵的血量、伤害乘数；估战力时再乘一个修正 */
  tierStat: [1, 1.32, 1.72],

  // ── 连锁 ──
  farmPlains: 1.25,
  farmRiver: 1.25,
  /** 农庄的脉冲威力：一级、二级、三级 */
  farmPower: [1, 1.1, 1.3],
  obeliskPower: [1.3, 1.45, 1.6],
  /** 长城、祭坛传出去的脉冲威力：一级、二级、三级（长城看墙上最高的那座烽火台） */
  relayPower: [1, 1.2, 1.4],
  /** 星环塔跳传的威力：它一次只传一座，传得重一些 */
  starPower: [1.1, 1.3, 1.5],
  /** 一座建筑的充能（收到的脉冲威力之和）封顶 */
  chargeCap: 5,
  /**
   * 配方成了的奖励：配方的主角那座建筑（牌子挂着的那一座）的产出乘这么多——大约是白升一级（一级升二级是 ×1.6）。
   * 一座建筑只吃一份。量出来不给这一份的话，多数配方还不如把别国那张牌的位置拿来多摆一座校场（见设计文档的配方表）。
   */
  recipeBoost: 1.6,
  /** 过载：出兵的建筑一次仪式里被点到这么多次以上，它出的兵血量、伤害乘 surge */
  surgeActs: 3,
  surge: 1.2,

  // ── 出兵 ──
  capitalGuard: 4,
  /** 王城每点充能近卫多这么多 */
  capitalCharge: 0.25,
  barracksCount: 4,
  barracksPlains: 1.35,
  /** 每点充能多这么多兵 */
  barracksCharge: 0.35,
  terracottaCount: 4.8,
  terracottaHp: 1.7,
  terracottaDmg: 0.85,
  terracottaArmor: 0.22,
  terracottaArmorAdj: 0.1,
  terracottaCharge: 0.35,
  jaguarCount: 6,
  jaguarForest: 1.2,
  jaguarHp: 0.72,
  jaguarDmg: 1.08,
  jaguarCharge: 0.25,
  hopliteCount: 3.5,
  hopliteHp: 2.5,
  hopliteDmg: 1.2,
  hopliteBlock: 0.5,
  /** 圣盾：每点充能吸收最大血量的这么多 */
  hopliteShield: 0.3,
  /** 重盾每点充能多这么多人（人少，涨得也少） */
  hopliteCharge: 0.08,
  /** 巨像的血、伤（相对一个普通兵） */
  giantHp: 7.5,
  giantDmg: 2.7,
  /** 狮身战车：周围建筑每激活一次强这么多；金盾 = 最大血量 × 这么多 × 激活次数 */
  arkPerAct: 0.055,
  /** 狮身战车最多算这么多次激活 */
  arkCap: 12,
  arkShield: 0.02,
  /** 羽蛇：祭品越多越强（按祭品数的平方根）；多被点一次再强这么多；被点到两次以上召第二条 */
  serpentOffering: 0.22,
  serpentCharge: 0.08,
  /** 两条羽蛇分一份祭品：各自是一条的这么多 */
  serpentTwin: 0.58,
  bloodTake: 0.3,
  /** 巨像：每层青铜（每点充能）强这么多 */
  colossusLayer: 0.27,
  hydraCharge: 0.2,
  anubisHp: 3.4,
  anubisDmg: 2.1,
  towerDmg: 32,
  towerPeriod: 1.7,
  towerMountain: 1.5,
  towerCharge: 0.3,
  crossbowDmg: 17.5,
  crossbowPeriod: 0.5,
  crossbowForest: 1.2,
  /** 连弩每点充能开战多打这么多支（× 等级倍数） */
  crossbowVolley: 10,
  pyramidDmg: 22,
  pyramidPeriod: 4,
  pyramidCharge: 0.28,
  thunderDmg: 115,
  thunderMountain: 1.5,
  thunderSplash: 1.3,

  // ── 词条 ──
  bronzeArmor: 0.32,
  bronzeDmg: 0.07,
  bronzeCharge: 0.18,
  bronzeTerrain: 1.5,
  sunBurn: 0.8,
  bandageHp: [0.4, 0.5, 0.6],
  bandageRate: 1.5,
  obsidianVolcano: 1.6,
  obsidianPierce: 0.5,
  obsidianBleed: 0.32,
  obsidianBurst: 13,
  thunderChain: 0.7,

  // ── 战场 ──
  unitHp: 100,
  unitDmg: 21,
  lineRanged: 0.25,
  rangedDmg: 0.72,
  rangedRange: 6,
  splashShare: 0.22,
  /** 一边最多这么多个兵，再多就几个并成一个（血和伤害照并） */
  sideCap: 150,
  fieldLen: 30,
  fieldHalf: 6,
  battleTimeout: 80,
  /** 豹武士绕后：离盯上的远程横向还有这么远时贴着边线跑，近了才切进去 */
  flankNear: 4.5,
  miracleStart: 50,
  miracleRate: 5,
  altarMiracle: 0.15,
  /** 神迹之后祭坛让邻格再动一次：两次之间最少隔几秒 */
  altarIcd: 3,
  raDmg: 80,
  raRadius: 3.4,
  raBlind: 2,
  moonSeconds: 4,
  moonExtend: 0.5,
  moonExtendCap: 4,
  moonHeal: 0.03,
  moonRate: 1.6,
  galeWard: 0.7,
  galeSeconds: 4,
  zeusDmg: 130,
  /** 历法石：每隔几秒、一场最多转几圈（× 等级）；复读时兵营来援是原队的这么多 */
  calendarPeriod: 5,
  calendarTurns: [3, 4, 5],
  reinforce: 0.14,
  frenzySeconds: 3,
  frenzyRate: 1.5,
} as const;

/** 估战力时每一阶多算的那一截 */
export const TIER_EDGE: readonly number[] = [1, 1.43, 1.98];
