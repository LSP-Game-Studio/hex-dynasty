// 一座岛值多少：每格的产出、三角共鸣怎么配、这座岛能拉出一支什么样的军队。
// 玩家的岛和对手的岛走同一个 evaluate()——对手不是按波次给人头，而是真的按同样的规矩长出来的。
//
// 相邻怎么算：
//   同一种光环叠加用加法（两座农田 = 光环相加），不同种之间相乘（人数 × 体格 × 时代 × 三角）。
//   三角共鸣：三格两两相邻，军事 / 工农 / 文教各一座。每格只能属于一个三角；配法是"凑出尽量多的三角，
//   并列时取格子编号靠前的那组"——悬停预览里看到的就是这个配法。三角里的建筑自己的产出 ×1.5。
import { DISTRICT, MAX_ERA, TUNE } from './content';
import type { District, Doctrine } from './content';
import { HEX_COUNT, NEIGHBORS, TRIPLES } from './board';
import type { Board } from './board';

export type UnitKind = 'line' | 'guard' | 'swarmling' | 'titan' | 'merc';

/** 一队兵：从同一座建筑出来、属性一样 */
export interface Squad {
  kind: UnitKind;
  era: number;
  count: number;
  /** 相对 TUNE.unitHp / unitDmg 的倍数（已含时代） */
  hp: number;
  dmg: number;
  /** 出手速度倍数 */
  rate: number;
  /** 阵亡时再爬出一只蜂兵 */
  split: boolean;
  /** 从哪一格出来的（佣兵是 -1） */
  from: number;
}
export interface TowerSpec {
  from: number;
  era: number;
  dmg: number;
  rate: number;
}
export interface HexStats {
  gold: number;
  sci: number;
  /** 这座建筑出的兵（没有就是 null） */
  squad: Squad | null;
  tower: TowerSpec | null;
  /** 给邻格的光环（展示用） */
  auraCount: number;
  auraHp: number;
  auraRate: number;
  inTriangle: boolean;
}
export interface Eval {
  stats: (HexStats | null)[];
  triangles: (readonly [number, number, number])[];
  gold: number;
  sci: number;
  squads: Squad[];
  towers: TowerSpec[];
  /** 统帅技充能倍数 */
  strikeRate: number;
  capitalEra: number;
  /** 佣兵强度倍数、额外次数 */
  mercMul: number;
  mercExtra: number;
  /** 折成"多少个石器棒手"的战力 */
  power: number;
  units: number;
}

/** 凑出尽量多的互不相交的三角；并列时取字典序最小的一组 */
export function packTriangles(board: Board): (readonly [number, number, number])[] {
  const valid: (readonly [number, number, number])[] = [];
  for (const t of TRIPLES) {
    let mil = 0, ind = 0, civ = 0;
    for (const i of t) {
      const h = board.hexes[i]!;
      if (!h.unlocked || h.district === null) { mil = -9; break; }
      const c = DISTRICT[h.district].cat;
      if (c === 'military') mil++;
      else if (c === 'industry') ind++;
      else if (c === 'civic') civ++;
    }
    if (mil === 1 && ind === 1 && civ === 1) valid.push(t);
  }
  if (valid.length <= 1) return valid;
  let best: number[] = [];
  const cur: number[] = [];
  const used = new Uint8Array(HEX_COUNT);
  const go = (from: number): void => {
    if (cur.length > best.length) best = cur.slice();
    if (cur.length + (valid.length - from) <= best.length) return;
    for (let k = from; k < valid.length; k++) {
      const t = valid[k]!;
      if (used[t[0]] || used[t[1]] || used[t[2]]) continue;
      used[t[0]] = used[t[1]] = used[t[2]] = 1;
      cur.push(k);
      go(k + 1);
      cur.pop();
      used[t[0]] = used[t[1]] = used[t[2]] = 0;
    }
  };
  go(0);
  return best.map((k) => valid[k]!);
}

const eraIdx = (e: number): number => Math.max(0, Math.min(MAX_ERA, e) - 1);

/** 一队兵折成多少个"石器棒手" */
export function squadPower(s: Squad): number {
  return s.count * Math.sqrt(s.hp * s.dmg * s.rate) * TUNE.eraEdge[Math.max(0, s.era - 1)]!;
}

export function evaluate(board: Board, doctrine: Doctrine): Eval {
  const T = TUNE;
  const triangles = packTriangles(board);
  const inTri = new Uint8Array(HEX_COUNT);
  for (const t of triangles) for (const i of t) inTri[i] = 1;
  const tri = (i: number): number => (inTri[i] ? T.triangle : 1);
  const stats: (HexStats | null)[] = [];
  const ev: Eval = { stats, triangles, gold: 0, sci: 0, squads: [], towers: [], strikeRate: 1, capitalEra: board.hexes[0]!.era, mercMul: 1, mercExtra: 0, power: 0, units: 0 };
  const built = (i: number): District | null => {
    const h = board.hexes[i]!;
    return h.unlocked ? h.district : null;
  };

  for (let i = 0; i < HEX_COUNT; i++) {
    const h = board.hexes[i]!;
    const d = built(i);
    if (d === null) { stats.push(null); continue; }
    const st: HexStats = { gold: 0, sci: 0, squad: null, tower: null, auraCount: 0, auraHp: 0, auraRate: 0, inTriangle: inTri[i] === 1 };
    const lv = h.level;
    const e = eraIdx(h.era);
    const civicEra = 1 + T.civicEra * e;
    const auraEra = 1 + T.auraEra * e;

    if (d === 'capital') {
      st.gold = T.capitalGold;
      st.sci = T.capitalSci + (doctrine === 'tech' ? 1 : 0);
      st.squad = { kind: 'guard', era: h.era, count: T.capitalGuard, hp: T.eraHp[e]! * 1.2, dmg: T.eraDmg[e]! * 1.1, rate: 1, split: false, from: i };
    } else if (d === 'academy' || d === 'reactor') {
      let s = d === 'academy' ? T.academySci * lv : T.reactorSci * lv;
      if (d === 'academy') {
        if (h.terrain === 'geothermal') s += 2;
        if (h.terrain === 'ore') s += 1;
        for (const n of NEIGHBORS[i]!) {
          const t = board.hexes[n]!.terrain;
          if (t === 'mountain' || t === 'geothermal') s += T.academyAdj;
        }
        if (doctrine === 'tech') s *= T.doctrineAcademy;
        ev.strikeRate += T.academyStrike * lv * tri(i);
      } else {
        st.auraRate = T.reactorRate * lv * tri(i) * auraEra;
        ev.strikeRate += T.academyStrike * 2 * lv * tri(i);
      }
      st.sci = Math.round(s * tri(i) * civicEra);
    } else if (d === 'market' || d === 'mint') {
      let g = d === 'market' ? T.marketGold * lv : T.mintGold * lv;
      if (d === 'market') {
        if (h.terrain === 'river') g *= T.marketRiver;
        for (const n of NEIGHBORS[i]!) if (built(n) !== null) g += T.marketAdj;
        if (doctrine === 'gold') g *= T.doctrineMarket;
      } else {
        ev.mercMul = Math.max(ev.mercMul, T.mintMerc);
      }
      st.gold = Math.round(g * tri(i) * civicEra);
    } else if (d === 'forge' || d === 'foundry') {
      const terr = h.terrain === 'ore' || h.terrain === 'geothermal' ? T.forgeTerrain : 1;
      const doc = doctrine === 'forge' ? T.doctrineForge : 1;
      st.auraHp = (d === 'forge' ? T.forgeHp : T.foundryAura) * lv * terr * doc * tri(i) * auraEra;
    } else if (d === 'farm') {
      const terr = h.terrain === 'plains' || h.terrain === 'river' ? T.farmTerrain : 1;
      const doc = doctrine === 'swarm' ? T.doctrineFarm : 1;
      st.auraCount = T.farmAura * lv * terr * doc * tri(i) * auraEra;
    }
    stats.push(st);
  }

  // 第二遍：出兵建筑和箭塔吃邻格的光环
  for (let i = 0; i < HEX_COUNT; i++) {
    const h = board.hexes[i]!;
    const d = built(i);
    const st = stats[i];
    if (d === null || st == null) continue;
    const lv = h.level;
    const e = eraIdx(h.era);
    let count = 0, hp = 0, rate = 0, split = false, mountains = 0;
    for (const n of NEIGHBORS[i]!) {
      if (board.hexes[n]!.terrain === 'mountain') mountains++;
      const ns = stats[n];
      if (ns == null) continue;
      count += ns.auraCount;
      hp += ns.auraHp;
      rate += ns.auraRate;
      if (built(n) === 'hive') split = true;
    }
    if (d === 'barracks' || d === 'hive' || d === 'foundry') {
      let base = d === 'barracks' ? T.barracksCount * lv : d === 'hive' ? T.hiveCount * lv : lv;
      if (d === 'barracks' && h.terrain === 'forest') base *= T.forestCount;
      // 巨像不吃人数光环（一级一尊），体格光环照吃
      const n = d === 'foundry' ? lv : Math.max(1, Math.round(base * (1 + count) * tri(i)));
      const hpMul = T.eraHp[e]! * (1 + hp) * (d === 'hive' ? 0.5 : d === 'foundry' ? 9 : 1) * (d === 'foundry' ? tri(i) : 1);
      const dmgMul = T.eraDmg[e]! * (1 + hp * (T.forgeDmg / T.forgeHp)) * (d === 'hive' ? 0.6 : d === 'foundry' ? 3.2 : 1);
      st.squad = { kind: d === 'barracks' ? 'line' : d === 'hive' ? 'swarmling' : 'titan', era: h.era, count: n, hp: hpMul, dmg: dmgMul, rate: 1 + rate, split: d === 'barracks' && split, from: i };
    } else if (d === 'tower') {
      const dmg = T.towerDmg * lv * T.eraDmg[e]! * Math.pow(T.towerMountain, mountains) * tri(i);
      st.tower = { from: i, era: h.era, dmg, rate: (h.terrain === 'forest' ? T.towerForest : 1) * (1 + rate) };
    }
  }

  for (const st of stats) {
    if (st == null) continue;
    ev.gold += st.gold;
    ev.sci += st.sci;
  }
  // 铸币局养着一队常备佣兵：人数跟着全岛的金币年产走（收入有上限，所以它也有上限）
  for (let i = 0; i < HEX_COUNT; i++) {
    const st = stats[i];
    const h = board.hexes[i]!;
    if (st == null || built(i) !== 'mint') continue;
    const e = eraIdx(h.era);
    const n = Math.max(1, Math.round(h.level * (T.mintMercs + ev.gold * T.mintMercsPerGold) * tri(i)));
    st.squad = { kind: 'merc', era: h.era, count: n, hp: T.eraHp[e]! * T.mercHp, dmg: T.eraDmg[e]! * T.mercDmg, rate: 1, split: false, from: i };
  }
  for (const st of stats) {
    if (st == null) continue;
    if (st.squad !== null) {
      ev.squads.push(st.squad);
      ev.power += squadPower(st.squad);
      ev.units += st.squad.count;
    }
    if (st.tower !== null) {
      ev.towers.push(st.tower);
      ev.power += (st.tower.dmg * st.tower.rate) / T.unitDmg * 0.55;
    }
  }
  return ev;
}

/** 把 hex 这一格推进到下一个时代要多少科研；不能推了返回 Infinity */
export function eraCost(board: Board, doctrine: Doctrine, hex: number): number {
  const h = board.hexes[hex]!;
  if (!h.unlocked || h.district === null || h.era >= MAX_ERA) return Infinity;
  let c = TUNE.eraCost[h.era - 1]! * (1 + TUNE.eraCostPerLevel * (h.level - 1));
  if (h.district === 'capital') c *= TUNE.capitalEraCost;
  if (doctrine === 'tech') c *= TUNE.techDiscount;
  return Math.round(c);
}
