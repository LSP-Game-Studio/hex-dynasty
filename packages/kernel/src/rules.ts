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
}

const MUTATOR: Partial<Record<CardType, Trait>> = { bronze: 'bronze', pyramid: 'sun', tomb: 'bandage', obsidian: 'obsidian', thunder: 'thunder' };

export function traitCount(t: TraitSet): number {
  return (t.bronze > 0 ? 1 : 0) + (t.sun > 0 ? 1 : 0) + (t.bandage > 0 ? 1 : 0) + (t.obsidian > 0 ? 1 : 0) + (t.thunder > 0 ? 1 : 0);
}

/** 一队兵折成多少个"凡人步兵"（不含神格阶）。各项系数是对决标定出来的（tools/sim/src/calib.ts） */
export function squadPower(s: Squad): number {
  const t = s.traits;
  const k = s.kind;
  const hp = s.hp * (1 / (1 - Math.min(0.75, s.armor))) * (1 + s.shield) * (t.bandage > 0 ? 1 + t.bandage * 1.9 : 1);
  const dmg = s.dmg * (t.obsidian > 0 ? 1.15 + 0.2 * t.obsidian : 1) * (t.thunder > 0 ? 1.25 + 0.1 * t.thunder : 1) * (t.sun > 0 && k === 'line' ? 1.1 + 0.04 * t.sun : 1) * (k === 'jaguar' ? 1 + 0.5 * s.opener : 1);
  const edge = k === 'line' ? 0.86 : k === 'terracotta' ? 1.1 : k === 'jaguar' ? 0.8 : k === 'hoplite' ? 1.45 : k === 'sphinx' ? 1.6 : k === 'serpent' ? 2.0 : k === 'colossus' ? 1.6 : k === 'hydra' ? 1.55 : 1;
  return s.count * Math.sqrt(hp * dmg * s.rate) * edge;
}
function towerPower(tw: TowerSpec): number {
  const t = tw.traits;
  const mul = (t.sun > 0 ? 1.2 + 0.1 * t.sun : 1) * (t.obsidian > 0 ? 1.1 + 0.08 * t.obsidian : 1) * (t.thunder > 0 ? 1.2 + 0.08 * t.thunder : 1);
  return Math.sqrt((tw.dmg / tw.period) / TUNE.unitDmg) * (tw.kind === 'crossbow' ? 2.5 : 3.1) * mul + (tw.volley * tw.dmg * mul) / TUNE.unitHp * 0.5;
}

export function evaluate(board: Board, owner: Empire, tier = 1): Eval {
  const T = TUNE;
  const cas = runCascade(board, tier);
  const stats: (HexStats | null)[] = [];
  const ev: Eval = { cascade: cas, stats, gold: 0, oracle: 0, squads: [], towers: [], pyramids: [], bolts: [], calendars: [], altars: [], triggers: new Array<Trigger | null>(HEX_COUNT).fill(null), miracleRate: 1, bountyCap: 0, power: 0, units: 0 };
  const at = (i: number): CardType | null => cardAt(board, i);
  const lv = (i: number): number => LV[Math.max(1, Math.min(3, board.hexes[i]!.level)) - 1]!;
  const high = (i: number): boolean => board.hexes[i]!.terrain === 'mountain';

  // 第一遍：每座异变建筑给邻格什么词条、多强
  for (let i = 0; i < HEX_COUNT; i++) {
    const c = at(i);
    if (c === null) { stats.push(null); continue; }
    const h = board.hexes[i]!;
    const st: HexStats = { gold: 0, oracle: 0, squad: -1, tower: -1, pyramid: -1, bolt: -1, traits: null, gives: MUTATOR[c] ?? null, givesStrength: 0, taken: 0 };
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
    const L = lv(i);
    const ch = cas.charge[i]!;
    const acts = cas.acts[i]!;
    const tr = takesTraits(c) ? traitsOf(i) : null;
    if (tr !== null && !isTroop(c)) tr.bandage = 0;
    st.traits = tr;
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
        // 两条羽蛇分一份祭品：各自弱一些
        const k = (1 + T.serpentOffering * Math.sqrt(offerings[i]!)) * (1 + T.serpentCharge * Math.max(0, ch - 1)) * (acts >= 2 ? T.serpentTwin : 1);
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
  let p = 0;
  for (const s of ev.squads) {
    p += squadPower(s);
    ev.units += s.count;
  }
  for (const tw of ev.towers) p += towerPower(tw);
  for (const py of ev.pyramids) p += (py.dmg / 22) * 5.2;
  for (const b of ev.bolts) p += (b.n * b.dmg) / T.unitHp * 0.9;
  const trigValue = (i: number): number => {
    const tg = ev.triggers[i];
    if (tg == null) return 0;
    if (tg.k === 'reinforce') return squadPower(ev.squads[tg.squad]!) * T.reinforce * 0.4;
    if (tg.k === 'volley') return towerPower(ev.towers[tg.tower]!) * 0.15;
    if (tg.k === 'beam') return (ev.pyramids[tg.pyramid]!.dmg / 22) * 0.6;
    if (tg.k === 'bolt') return (tg.dmg / T.unitHp) * 1.1;
    if (tg.k === 'guard') return 2.2;
    return 0.6;
  };
  // 援军一队加起来不超过原队的四成，所以圈数再多也只算到三圈
  for (const c of ev.calendars) for (const i of c.hexes) p += (ev.triggers[i]!.k === 'reinforce' || ev.triggers[i]!.k === 'guard' ? Math.min(3, c.turns) : c.turns) * trigValue(i);
  for (const a of ev.altars) for (const i of a.hexes) p += 1.2 * trigValue(i);
  // 祭坛让神迹来得更快：每多一成充能，全军多算一点
  p *= 1 + 0.12 * (ev.miracleRate - 1);
  ev.power = p * TIER_EDGE[Math.max(1, Math.min(MAX_TIER, tier)) - 1]!;
  return ev;
}

/** 神谕攒到这个数是第几阶 */
export function tierOf(oracle: number): number {
  return oracle >= TUNE.tierAt[1] ? 3 : oracle >= TUNE.tierAt[0] ? 2 : 1;
}
