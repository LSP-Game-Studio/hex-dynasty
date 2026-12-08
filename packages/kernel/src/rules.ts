// 一座岛值多少：先把战前的连锁算完（cascade.ts），再按每格的充能、邻格的词条、脚下的地形，
// 算出这座岛开战时拉得出一支什么样的军队、每年出多少金币和神谕。
// 玩家的岛和对手的岛走同一个 evaluate()——对手不是按波次给人头，而是真的按同样的规矩长出来的。
import { LV, MAX_TIER, TIER_EDGE, TUNE, isGiant, isTroop, takesTraits } from './content';
import type { CardType, Empire, Trait } from './content';
import { HEX_COUNT, NEIGHBORS, cardAt } from './board';
import type { Board } from './board';
import { runCascade } from './cascade';
import type { Cascade } from './cascade';
import { CARD } from './content';
import { RECIPES, RECIPE_NEEDS } from './recipes';

export type UnitKind = 'guard' | 'line' | 'terracotta' | 'jaguar' | 'hoplite' | 'anubis' | 'sphinx' | 'serpent' | 'colossus' | 'hydra';
export const GIANT_KINDS: readonly UnitKind[] = ['sphinx', 'serpent', 'colossus', 'hydra'];
/** 五个词条各自的强度（0 = 没有） */
export type TraitSet = Record<Trait, number>;
export const NO_TRAITS: TraitSet = { bronze: 0, sun: 0, bandage: 0, obsidian: 0, thunder: 0 };

/** 一队兵：从同一座建筑出来、属性一样 */
export interface Squad {
  kind: UnitKind;
  count: number;
  /** 相对 TUNE.unitHp / unitDmg 的倍数（不含神格阶的倍数——那个开战时按全国的阶乘上去） */
  hp: number;
  dmg: number;
  rate: number;
  /** 减伤 0–0.75 */
  armor: number;
  /** 开战时的护盾：最大血量的这么多倍 */
  shield: number;
  traits: TraitSet;
  /** 开场的那一下有多重（豹武士头一扑的撕裂、兵马俑接敌的一撞） */
  opener: number;
  from: number;
  /** 过载：这座建筑战前被点到 3 次以上（血量、伤害已经乘进去了；画面上多一圈光） */
  surge: boolean;
}
export interface TowerSpec {
  from: number;
  kind: 'tower' | 'crossbow';
  dmg: number;
  period: number;
  traits: TraitSet;
  /** 开战头一波多打几支 */
  volley: number;
}
export interface PyramidSpec {
  from: number;
  dmg: number;
}
export interface BoltSpec {
  from: number;
  n: number;
  dmg: number;
}
/** 战中"再动一次"（历法石每 5 秒、祭坛在放神迹时）落到一座建筑上是什么效果 */
export type Trigger =
  | { k: 'reinforce'; squad: number }
  | { k: 'volley'; tower: number }
  | { k: 'beam'; pyramid: number }
  | { k: 'bolt'; dmg: number; from: number }
  | { k: 'guard'; squad: number }
  | { k: 'frenzy'; from: number };
export interface HexStats {
  gold: number;
  oracle: number;
  /** 这座建筑出的兵（没有就是 -1）：ev.squads 的下标 */
  squad: number;
  tower: number;
  pyramid: number;
  bolt: number;
  traits: TraitSet | null;
  /** 给邻格的词条和强度 */
  gives: Trait | null;
  givesStrength: number;
  /** 血祭坛从这座兵营抽走了几个兵 */
  taken: number;
  /** 这座建筑是一套成了的配方的主角：产出乘 recipeBoost */
  boost: boolean;
}
export interface Eval {
  cascade: Cascade;
  stats: (HexStats | null)[];
  gold: number;
  oracle: number;
  squads: Squad[];
  towers: TowerSpec[];
  pyramids: PyramidSpec[];
  bolts: BoltSpec[];
  /** 历法石：转几圈、每圈让哪几格再动一次 */
  calendars: { from: number; turns: number; hexes: number[] }[];
  altars: { from: number; hexes: number[] }[];
  triggers: (Trigger | null)[];
  /** 神迹充能倍数 */
  miracleRate: number;
  /** 商栈的击杀进账一场最多多少（0 = 没有商栈） */
  bountyCap: number;
  /** 折成"多少个凡人步兵"的战力（已含神格阶） */
  power: number;
  units: number;
  /** 这座岛上成了的配方（key） */
  recipes: string[];
}

const MUTATOR: Partial<Record<CardType, Trait>> = { bronze: 'bronze', pyramid: 'sun', tomb: 'bandage', obsidian: 'obsidian', thunder: 'thunder' };

export function traitCount(t: TraitSet): number {
  return (t.bronze > 0 ? 1 : 0) + (t.sun > 0 ? 1 : 0) + (t.bandage > 0 ? 1 : 0) + (t.obsidian > 0 ? 1 : 0) + (t.thunder > 0 ? 1 : 0);
}

/**
 * 一队兵折成多少个"凡人步兵"（不含神格阶）。各项系数是对决标定出来的（tools/sim/src/calib.ts）。
 * M3 改了站位（同营成组、豹武士绕翼）之后重标过一遍：步兵、兵马俑、重盾原先低估了两到五成，没带开场一扑的豹武士高估了两三成。
 */
export function squadPower(s: Squad): number {
  const t = s.traits;
  const k = s.kind;
  const hp = s.hp * (1 / (1 - Math.min(0.75, s.armor))) * (1 + s.shield) * (t.bandage > 0 ? 1 + t.bandage * 1.9 : 1);
  const dmg = s.dmg * (t.obsidian > 0 ? 1.15 + 0.2 * t.obsidian : 1) * (t.thunder > 0 ? 1.2 + 0.22 * t.thunder : 1) * (t.sun > 0 && k === 'line' ? 1.3 + 0.1 * t.sun : 1) * (k === 'jaguar' ? 1 + 1.2 * s.opener : 1);
  const edge = k === 'line' ? 1.0 : k === 'guard' ? 1.08 : k === 'terracotta' ? 1.47 : k === 'jaguar' ? 0.7 : k === 'hoplite' ? 2.05 : k === 'sphinx' ? 1.6 : k === 'serpent' ? 2.0 : k === 'colossus' ? 1.6 : k === 'hydra' ? 1.55 : 1;
  return s.count * Math.sqrt(hp * dmg * s.rate) * edge;
}
function towerPower(tw: TowerSpec): number {
  const t = tw.traits;
  const mul = (t.sun > 0 ? 1.2 + 0.1 * t.sun : 1) * (t.obsidian > 0 ? 1.1 + 0.08 * t.obsidian : 1) * (t.thunder > 0 ? 1.2 + 0.08 * t.thunder : 1);
  // 伤害翻 2.5 倍（三级）实打出来是 2 倍上下：按 0.75 次方算
  return Math.pow((tw.dmg / tw.period) / TUNE.unitDmg, 0.75) * (tw.kind === 'crossbow' ? 2.1 : 3.2) * mul + (tw.volley * tw.dmg * mul) / TUNE.unitHp * 0.5;
}

/**
 * tier 可以带小数：整数部分是第几阶（王令射几道、画面上的金幡光环），小数部分是离下一阶走了多远。
 * 兵的血量、伤害和估出来的战力按它在两阶之间连着涨（rankOf 把神谕折成这个数），所以飞升那一下只多一道王令，不再整体跳一截。
 */
export function evaluate(board: Board, owner: Empire, tier = 1): Eval {
  const T = TUNE;
  const cas = runCascade(board, Math.floor(tier));
  const stats: (HexStats | null)[] = [];
  const ev: Eval = { cascade: cas, stats, gold: 0, oracle: 0, squads: [], towers: [], pyramids: [], bolts: [], calendars: [], altars: [], triggers: new Array<Trigger | null>(HEX_COUNT).fill(null), miracleRate: 1, bountyCap: 0, power: 0, units: 0, recipes: [] };
  const at = (i: number): CardType | null => cardAt(board, i);
  const lv = (i: number): number => LV[Math.max(1, Math.min(3, board.hexes[i]!.level)) - 1]!;
  const high = (i: number): boolean => board.hexes[i]!.terrain === 'mountain';

  // 第一遍：每座异变建筑给邻格什么词条、多强
  for (let i = 0; i < HEX_COUNT; i++) {
    const c = at(i);
    if (c === null) { stats.push(null); continue; }
    const h = board.hexes[i]!;
    const st: HexStats = { gold: 0, oracle: 0, squad: -1, tower: -1, pyramid: -1, bolt: -1, traits: null, gives: MUTATOR[c] ?? null, givesStrength: 0, taken: 0, boost: false };
    if (c === 'bronze') st.givesStrength = lv(i) * (h.terrain === 'ore' || h.terrain === 'volcano' ? T.bronzeTerrain : 1) * (1 + T.bronzeCharge * cas.charge[i]!);
    else if (c === 'pyramid') st.givesStrength = lv(i);
    else if (c === 'tomb') st.givesStrength = T.bandageHp[h.level - 1]!;
    else if (c === 'obsidian') st.givesStrength = Math.sqrt(lv(i)) * (h.terrain === 'volcano' ? T.obsidianVolcano : 1);
    else if (c === 'thunder') st.givesStrength = lv(i);
    stats.push(st);
  }
  // 每格吃到的词条：邻格的异变建筑；星环塔把自己邻格的词条带给它连着的那一座
  const traitsOf = (i: number): TraitSet => {
    const t: TraitSet = { ...NO_TRAITS };
    const eat = (around: number): void => {
      for (const n of NEIGHBORS[around]!) {
        const ns = stats[n];
        if (ns == null || ns.gives === null || n === i) continue;
        if (ns.gives === 'bronze') t.bronze += ns.givesStrength;
        else t[ns.gives] = Math.max(t[ns.gives], ns.givesStrength);
      }
    };
    eat(i);
    for (const [tower, to] of cas.links) if (to === i) eat(tower);
    return t;
  };

  // 每格吃到的词条先定下来，再看哪几套配方成了：成了的配方，主角那座建筑的产出多一截（一座只吃一份）
  for (let i = 0; i < HEX_COUNT; i++) {
    const c = at(i);
    const st = stats[i];
    if (c === null || st == null) continue;
    const tr = takesTraits(c) ? traitsOf(i) : null;
    if (tr !== null && !isTroop(c)) tr.bandage = 0;
    st.traits = tr;
  }
  const present = new Set<CardType>();
  for (let i = 1; i < HEX_COUNT; i++) { const c = at(i); if (c !== null) present.add(c); }
  RECIPES.forEach((r, k) => {
    if (!RECIPE_NEEDS[k]!.every((c) => present.has(c))) return;
    const who = r.done(board, owner, ev);
    if (who.length === 0) return;
    ev.recipes.push(r.key);
    for (const i of who) stats[i]!.boost = true;
  });

  // 血祭坛：邻格农庄的收成、邻格兵营三成的兵
  const taken = new Array<number>(HEX_COUNT).fill(1);
  const offerings = new Array<number>(HEX_COUNT).fill(0);
  for (let i = 1; i < HEX_COUNT; i++) {
    if (at(i) !== 'bloodaltar') continue;
    for (const n of NEIGHBORS[i]!) {
      const c = at(n);
      if (c === 'farm') offerings[i]! += lv(n);
      else if (isTroop(c)) {
        offerings[i]! += lv(n) * taken[n]! * T.bloodTake * 2;
        taken[n]! *= 1 - T.bloodTake;
      }
    }
  }

  const addSquad = (i: number, s: Omit<Squad, 'from' | 'surge'>): number => {
    // 过载：被点到 surgeActs 次以上的兵营（和王城的近卫），兵的血量、伤害多一截。巨像、胡狼守卫本来就按充能长，不再叠这一层
    const surge = cas.acts[i]! >= T.surgeActs && (isTroop(at(i)) || at(i) === 'capital');
    ev.squads.push({ ...s, hp: s.hp * (surge ? T.surge : 1), dmg: s.dmg * (surge ? T.surge : 1), from: i, surge });
    return ev.squads.length - 1;
  };
  for (let i = 0; i < HEX_COUNT; i++) {
    const c = at(i);
    const st = stats[i];
    if (c === null || st == null) continue;
    const h = board.hexes[i]!;
    const L = lv(i) * (st.boost ? T.recipeBoost : 1);
    const ch = cas.charge[i]!;
    const acts = cas.acts[i]!;
    const tr = st.traits;
    const armorOf = (base: number): number => (tr === null ? base : Math.min(0.75, 1 - (1 - base) * (1 / (1 + T.bronzeArmor * tr.bronze))));
    const dmgOf = (base: number): number => base * (tr === null ? 1 : 1 + T.bronzeDmg * tr.bronze);
    const none = tr ?? { ...NO_TRAITS };
    switch (c) {
      case 'capital':
        st.gold = T.capitalGold;
        st.oracle = T.capitalOracle;
        st.squad = addSquad(i, { kind: 'guard', count: Math.round(T.capitalGuard * (1 + T.capitalCharge * ch)), hp: 1.2, dmg: 1.1, rate: 1, armor: 0, shield: 0, traits: { ...NO_TRAITS }, opener: 0 });
        break;
      case 'farm':
        st.gold = Math.round(T.farmGold * L) + acts;
        break;
      case 'market': {
        let foreign = 0, g = T.marketGold * L;
        for (const n of NEIGHBORS[i]!) {
          const nc = at(n);
          if (nc !== null && CARD[nc].empire !== null && CARD[nc].empire !== owner) foreign++;
        }
        if (h.terrain === 'river') g *= T.marketRiver;
        if (h.terrain === 'forest') g *= T.marketForest;
        st.gold = Math.round(g * (1 + T.marketForeign * Math.min(T.marketForeignCap, foreign)));
        ev.bountyCap += Math.round(T.bountyCap * L);
        break;
      }
      case 'altar':
        st.oracle = Math.round(T.altarOracle * L * (high(i) ? T.altarMountain : 1));
        ev.miracleRate += T.altarMiracle * L;
        ev.altars.push({ from: i, hexes: [] });
        break;
      case 'barracks': {
        const n = Math.max(1, Math.round(T.barracksCount * L * (h.terrain === 'plains' ? T.barracksPlains : 1) * (1 + T.barracksCharge * ch) * taken[i]!));
        st.taken = Math.round(T.barracksCount * L * (1 - taken[i]!));
        st.squad = addSquad(i, { kind: 'line', count: n, hp: 1, dmg: dmgOf(1), rate: 1, armor: armorOf(0), shield: 0, traits: none, opener: 0 });
        break;
      }
      case 'terracotta': {
        let adj = 0;
        for (const n of NEIGHBORS[i]!) if (isTroop(at(n)) || at(n) === 'beacon') adj++;
        const n = Math.max(1, Math.round(T.terracottaCount * L * (1 + T.terracottaCharge * ch) * taken[i]!));
        st.taken = Math.round(T.terracottaCount * L * (1 - taken[i]!));
        st.squad = addSquad(i, { kind: 'terracotta', count: n, hp: T.terracottaHp, dmg: dmgOf(T.terracottaDmg), rate: 1, armor: armorOf(Math.min(0.5, T.terracottaArmor + T.terracottaArmorAdj * adj)), shield: 0, traits: none, opener: 1 + 0.25 * ch });
        break;
      }
      case 'jaguar': {
        const n = Math.max(1, Math.round(T.jaguarCount * L * (h.terrain === 'forest' ? T.jaguarForest : 1) * (1 + T.jaguarCharge * ch) * taken[i]!));
        st.taken = Math.round(T.jaguarCount * L * (1 - taken[i]!));
        st.squad = addSquad(i, { kind: 'jaguar', count: n, hp: T.jaguarHp, dmg: dmgOf(T.jaguarDmg), rate: 1.15, armor: armorOf(0), shield: 0, traits: none, opener: ch });
        break;
      }
      case 'hoplite': {
        const n = Math.max(1, Math.round(T.hopliteCount * L * (1 + T.hopliteCharge * ch) * taken[i]!));
        st.taken = Math.round(T.hopliteCount * L * (1 - taken[i]!));
        st.squad = addSquad(i, { kind: 'hoplite', count: n, hp: T.hopliteHp, dmg: dmgOf(T.hopliteDmg), rate: 1, armor: armorOf(0), shield: Math.min(1.5, T.hopliteShield * ch), traits: none, opener: 0 });
        break;
      }
      case 'tomb':
        st.squad = addSquad(i, { kind: 'anubis', count: acts, hp: T.anubisHp * L, dmg: dmgOf(T.anubisDmg * Math.sqrt(L)), rate: 1, armor: armorOf(0.15), shield: 0, traits: none, opener: 0 });
        break;
      case 'ark': {
        let sum = 0;
        for (const n of NEIGHBORS[i]!) if (at(n) !== 'capital') sum += cas.acts[n]!;
        sum = Math.min(T.arkCap, sum);
        const k = 1 + T.arkPerAct * sum;
        st.squad = addSquad(i, { kind: 'sphinx', count: 1, hp: T.giantHp * L * k, dmg: dmgOf(T.giantDmg * 0.8 * Math.sqrt(L) * k), rate: 1, armor: armorOf(0.1), shield: Math.min(0.9, T.arkShield * sum), traits: none, opener: 0 });
        break;
      }
      case 'bloodaltar': {
        // 两条羽蛇分一份祭品：各自弱一些。"双羽蛇"这套配方成了（星环塔隔空传进来）的话不用分：两条都是整条的
        const k = (1 + T.serpentOffering * Math.sqrt(offerings[i]!)) * (1 + T.serpentCharge * Math.max(0, ch - 1)) * (acts >= 2 && !st.boost ? T.serpentTwin : 1);
        st.squad = addSquad(i, { kind: 'serpent', count: acts >= 2 ? 2 : 1, hp: T.giantHp * 0.78 * L * k, dmg: dmgOf(T.giantDmg * 0.82 * Math.sqrt(L) * k), rate: 1, armor: armorOf(0), shield: 0, traits: none, opener: 0 });
        break;
      }
      case 'colossus': {
        const k = 1 + T.colossusLayer * (ch + (h.terrain === 'ore' ? 1 : 0));
        st.squad = addSquad(i, { kind: 'colossus', count: 1, hp: T.giantHp * L * k, dmg: dmgOf(T.giantDmg * Math.sqrt(L) * k), rate: 1, armor: armorOf(0.2), shield: 0, traits: none, opener: 0 });
        break;
      }
      case 'menagerie': {
        const k = 1 + T.hydraCharge * ch;
        st.squad = addSquad(i, { kind: 'hydra', count: 1, hp: T.giantHp * 1.3 * L * k, dmg: dmgOf(T.giantDmg * 0.76 * Math.sqrt(L) * k), rate: 1, armor: armorOf(0), shield: 0, traits: none, opener: 0 });
        break;
      }
      case 'tower':
        ev.towers.push({ from: i, kind: 'tower', dmg: T.towerDmg * L * (high(i) ? T.towerMountain : 1), period: T.towerPeriod / (1 + T.towerCharge * ch), traits: none, volley: 0 });
        st.tower = ev.towers.length - 1;
        break;
      case 'crossbow':
        ev.towers.push({ from: i, kind: 'crossbow', dmg: T.crossbowDmg * L, period: T.crossbowPeriod / (h.terrain === 'forest' ? T.crossbowForest : 1), traits: none, volley: Math.round(T.crossbowVolley * L * ch) });
        st.tower = ev.towers.length - 1;
        break;
      case 'pyramid':
        ev.pyramids.push({ from: i, dmg: T.pyramidDmg * L * (1 + T.pyramidCharge * (ch + (h.terrain === 'river' ? 1 : 0))) });
        st.pyramid = ev.pyramids.length - 1;
        break;
      case 'thunder': {
        const dmg = T.thunderDmg * L * (high(i) ? T.thunderMountain : 1) * (acts > 0 ? ch / acts : 1);
        ev.bolts.push({ from: i, n: acts, dmg });
        st.bolt = ev.bolts.length - 1;
        break;
      }
      default:
        break;
    }
  }

  // 战中"再动一次"落在每座建筑上是什么
  for (let i = 1; i < HEX_COUNT; i++) {
    const c = at(i);
    const st = stats[i];
    if (c === null || st == null) continue;
    if (isTroop(c) && st.squad >= 0) ev.triggers[i] = { k: 'reinforce', squad: st.squad };
    else if (st.tower >= 0) ev.triggers[i] = { k: 'volley', tower: st.tower };
    else if (st.pyramid >= 0) ev.triggers[i] = { k: 'beam', pyramid: st.pyramid };
    else if (st.bolt >= 0) ev.triggers[i] = { k: 'bolt', dmg: ev.bolts[st.bolt]!.dmg, from: i };
    else if (c === 'tomb') ev.triggers[i] = { k: 'guard', squad: st.squad };
    else if (isGiant(c)) ev.triggers[i] = { k: 'frenzy', from: i };
  }
  for (let i = 1; i < HEX_COUNT; i++) {
    const c = at(i);
    if (c === 'calendar') ev.calendars.push({ from: i, turns: T.calendarTurns[board.hexes[i]!.level - 1]!, hexes: NEIGHBORS[i]!.filter((n) => ev.triggers[n] !== null) });
  }
  for (const a of ev.altars) a.hexes = NEIGHBORS[a.from]!.filter((n) => ev.triggers[n] !== null);

  // 账
  for (const st of stats) {
    if (st == null) continue;
    ev.gold += st.gold;
    ev.oracle += st.oracle;
  }
  for (const s of ev.squads) ev.units += s.count;
  const parts = powerParts(ev);
  let p = 0;
  for (const k of POWER_PARTS) p += POWER_W[k] * parts[k];
  // 祭坛让神迹来得更快：每多一成充能，全军多算一点
  p *= 1 + 0.12 * (ev.miracleRate - 1);
  ev.power = p * tierMul(TIER_EDGE, tier);
  return ev;
}

/** 战力估值的分项：每种兵各一项，加上箭楼、连弩、金字塔的光、天雷、历法石的复读、祭坛的再动 */
export type PowerPart = UnitKind | 'tower' | 'crossbow' | 'pyramid' | 'bolt' | 'calendar' | 'altar';
export const POWER_PARTS: readonly PowerPart[] = ['guard', 'line', 'terracotta', 'jaguar', 'hoplite', 'anubis', 'sphinx', 'serpent', 'colossus', 'hydra', 'tower', 'crossbow', 'pyramid', 'bolt', 'calendar', 'altar'];
/**
 * 每个分项再乘的权重：拿机器人打出来的真仗回归出来的（tools/sim/src/fit.ts）——对决标定（calib.ts）只量得出"一样东西对一堆步兵"，
 * 混着打的时候谁值多少要看真仗。步兵那一项固定是 1，其余的是相对它的。
 */
export const POWER_W: Record<PowerPart, number> = { guard: 0.75, line: 1.0, terracotta: 0.9, jaguar: 1.15, hoplite: 0.9, anubis: 1.45, sphinx: 1.35, serpent: 1.1, colossus: 1.25, hydra: 1.2, tower: 1.35, crossbow: 1.5, pyramid: 1.5, bolt: 1.05, calendar: 0.9, altar: 1.15 };
/** 一座岛的战力拆成分项（没乘权重、神迹和神格阶） */
export function powerParts(ev: Eval): Record<PowerPart, number> {
  const T = TUNE;
  const out = Object.fromEntries(POWER_PARTS.map((k) => [k, 0])) as Record<PowerPart, number>;
  for (const s of ev.squads) out[s.kind] += squadPower(s);
  for (const tw of ev.towers) out[tw.kind] += towerPower(tw);
  // 金字塔的光原先高估了近一倍（一道最多烧六个，伤害再高也烧不出更多）；天雷原先低估了近一半
  for (const py of ev.pyramids) out.pyramid += Math.pow(py.dmg / 22, 0.78) * 4.0;
  for (const b of ev.bolts) out.bolt += (b.n * b.dmg) / T.unitHp * 1.65;
  const trigValue = (i: number): number => {
    const tg = ev.triggers[i];
    if (tg == null) return 0;
    if (tg.k === 'reinforce') return squadPower(ev.squads[tg.squad]!) * T.reinforce * 0.6;
    if (tg.k === 'volley') return towerPower(ev.towers[tg.tower]!) * 0.15;
    if (tg.k === 'beam') return (ev.pyramids[tg.pyramid]!.dmg / 22) * 0.6;
    if (tg.k === 'bolt') return (tg.dmg / T.unitHp) * 1.1;
    if (tg.k === 'guard') return 2.2;
    return 0.6;
  };
  // 援军一队加起来不超过原队的四成，所以圈数再多也只算到三圈
  for (const c of ev.calendars) for (const i of c.hexes) out.calendar += (ev.triggers[i]!.k === 'reinforce' || ev.triggers[i]!.k === 'guard' ? Math.min(3, c.turns) : c.turns) * trigValue(i);
  for (const a of ev.altars) for (const i of a.hexes) out.altar += 1.2 * trigValue(i);
  return out;
}

const isUnitPart = (k: PowerPart): k is UnitKind => k !== 'tower' && k !== 'crossbow' && k !== 'pyramid' && k !== 'bolt' && k !== 'calendar' && k !== 'altar';
/** 战力里兵的那一项乘的倍数（权重之外的那两个：神迹充能、神格阶） */
function powerScale(ev: Eval, tier: number): number {
  return (1 + 0.12 * (ev.miracleRate - 1)) * tierMul(TIER_EDGE, tier);
}
/**
 * 界面上的战力拆成两块：兵，和建筑的火力与后援（箭楼、连弩、金字塔的光、天雷、历法石、祭坛）。两块加起来就是 ev.power。
 * tier 和 evaluate 用的是同一个数（带小数的神格阶）。
 */
export function powerSplit(ev: Eval, tier: number): { troops: number; fire: number } {
  const parts = powerParts(ev);
  let troops = 0;
  for (const k of POWER_PARTS) if (isUnitPart(k)) troops += POWER_W[k] * parts[k];
  troops *= powerScale(ev, tier);
  return { troops, fire: Math.max(0, ev.power - troops) };
}
/**
 * 打完之后还剩的兵值多少战力：和战前同一个公式、同一套权重，人数换成还活着的、血换成现在的。
 * left 和 ev.squads 一一对应：count = 这一队还活着多少人，hp = 活着的还剩几成血（0–1）。
 * 援军算在它那一队里，所以打得顺的时候这个数可能比战前的"兵"还多一点。
 */
export function troopPowerLeft(ev: Eval, tier: number, left: readonly { count: number; hp: number }[]): number {
  let p = 0;
  ev.squads.forEach((s, i) => {
    const l = left[i];
    if (l === undefined || l.count <= 0) return;
    p += POWER_W[s.kind] * squadPower({ ...s, count: l.count, hp: s.hp * Math.max(0, Math.min(1, l.hp)) });
  });
  return p * powerScale(ev, tier);
}

/** 神格走到哪了：1 = 凡人，2 = 第二阶，3 = 第三阶，中间是小数（神谕离下一阶攒了几成）。到了第三阶封顶 */
export function rankOf(oracle: number): number {
  const [a, b] = TUNE.tierAt;
  if (oracle >= b) return MAX_TIER;
  return oracle >= a ? 2 + (oracle - a) / (b - a) : 1 + Math.max(0, oracle) / a;
}
/** 一张"每一阶一个数"的表（tierStat、TIER_EDGE）在带小数的阶上取值：两阶之间线性地连起来 */
export function tierMul(table: readonly number[], rank: number): number {
  const r = Math.max(1, Math.min(MAX_TIER, rank));
  const i = Math.floor(r);
  return i >= MAX_TIER ? table[MAX_TIER - 1]! : table[i - 1]! + (table[i]! - table[i - 1]!) * (r - i);
}
/** 神谕攒到这个数是第几阶 */
export function tierOf(oracle: number): number {
  return oracle >= TUNE.tierAt[1] ? 3 : oracle >= TUNE.tierAt[0] ? 2 : 1;
}
