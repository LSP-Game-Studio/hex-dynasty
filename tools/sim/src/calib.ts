// 标定"战力"这个估值：一样东西（一队兵、一个词条、一座箭楼……）到底顶多少个凡人步兵。
// 做法：12 个步兵护着这样东西，去打 k 个步兵；找胜率五五开的 k，k − 12 就是它实打出来的分量，和估值公式给的数并排看。
// tsx tools/sim/src/calib.ts
import { NO_TRAITS, TUNE, createBattle, runBattle, squadPower } from '@hex/kernel';
import type { Eval, Squad, TowerSpec, TraitSet } from '@hex/kernel';

const line = (count: number, traits: Partial<TraitSet> = {}, extra: Partial<Squad> = {}): Squad => ({ kind: 'line', count, hp: 1, dmg: 1, rate: 1, armor: 0, shield: 0, traits: { ...NO_TRAITS, ...traits }, opener: 0, from: 1, surge: false, ...extra });
function army(squads: Squad[], o: Partial<Eval> = {}): Eval {
  return { cascade: { acts: [], charge: [], pulses: [], waves: 0, walls: [], links: [], rays: [] }, stats: [], gold: 0, oracle: 0, squads, towers: [], pyramids: [], bolts: [], calendars: [], altars: [], triggers: new Array(19).fill(null), miracleRate: 0, bountyCap: 0, power: 0, units: 0, recipes: [], ...o };
}
function winRate(a: Eval, k: number, tierA = 1, n = 60): number {
  let w = 0;
  for (let i = 0; i < n; i++) {
    const b = createBattle({ ev: a, empire: 'qin', tier: tierA, stat: 1 }, { ev: army([line(k)]), empire: 'qin', tier: 1, stat: 1 }, 1000 + i * 77, {});
    b.auto = [false, false];
    runBattle(b);
    if (b.winner === 0) w++;
  }
  return w / n;
}
/** 胜率五五开的 k（二分） */
function equal(a: Eval, tierA = 1): number {
  let lo = 1, hi = 400;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (winRate(a, mid, tierA) > 0.5) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}
const ESCORT = 12;
const base = equal(army([line(ESCORT)]));
console.log(`12 个步兵 ≈ ${base} 个步兵（应当是 12 上下）`);
function show(name: string, a: Eval, formula: number, tier = 1): void {
  const k = equal(a, tier);
  console.log(`${name.padEnd(34)} 实打 ${(k - base).toFixed(1).padStart(6)}   估值 ${formula.toFixed(1).padStart(6)}`);
}
const sq = (s: Squad): void => show(`${s.kind} ×${s.count}${s.armor ? ' 甲' + s.armor : ''}${s.shield ? ' 盾' + s.shield : ''}${s.opener ? ' 开场' + s.opener : ''}`, army([line(ESCORT), s]), squadPower(s));
const T = TUNE;
sq(line(12));
sq({ ...line(4), kind: 'guard', hp: 1.2, dmg: 1.1 });
sq({ ...line(4), kind: 'terracotta', hp: T.terracottaHp, dmg: T.terracottaDmg, armor: T.terracottaArmor, opener: 1 });
sq({ ...line(8), kind: 'terracotta', hp: T.terracottaHp, dmg: T.terracottaDmg, armor: 0.38, opener: 1 });
sq({ ...line(5), kind: 'jaguar', hp: T.jaguarHp, dmg: T.jaguarDmg, rate: 1.15 });
sq({ ...line(10), kind: 'jaguar', hp: T.jaguarHp, dmg: T.jaguarDmg, rate: 1.15, opener: 2 });
sq({ ...line(2), kind: 'hoplite', hp: T.hopliteHp, dmg: T.hopliteDmg });
sq({ ...line(5), kind: 'hoplite', hp: T.hopliteHp, dmg: T.hopliteDmg, shield: 0.6 });
sq({ ...line(1), kind: 'anubis', hp: T.anubisHp, dmg: T.anubisDmg, armor: 0.15 });
sq({ ...line(3), kind: 'anubis', hp: T.anubisHp, dmg: T.anubisDmg, armor: 0.15 });
sq({ ...line(1), kind: 'sphinx', hp: T.giantHp, dmg: T.giantDmg * 0.8, armor: 0.1 });
sq({ ...line(1), kind: 'sphinx', hp: T.giantHp * 1.6, dmg: T.giantDmg * 0.8 * 1.6, armor: 0.1, shield: 0.3 });
sq({ ...line(1), kind: 'serpent', hp: T.giantHp * 0.75, dmg: T.giantDmg * 0.85 });
sq({ ...line(2), kind: 'serpent', hp: T.giantHp * 0.75 * 1.4, dmg: T.giantDmg * 0.85 * 1.4 });
sq({ ...line(1), kind: 'colossus', hp: T.giantHp, dmg: T.giantDmg, armor: 0.2 });
sq({ ...line(1), kind: 'colossus', hp: T.giantHp * 1.9, dmg: T.giantDmg * 1.9, armor: 0.2 });
sq({ ...line(1), kind: 'hydra', hp: T.giantHp * 1.05, dmg: T.giantDmg * 0.72 });
console.log('— 词条（给 12 个步兵）：实打 = 多顶了几个步兵；估值 = 公式多算了几个 —');
const tr = (name: string, t: Partial<TraitSet>, armor = 0, dmg = 1): void => {
  const s = line(ESCORT, t, { armor, dmg });
  const k = equal(army([s]));
  console.log(`${name.padEnd(34)} 实打 ${(k - base).toFixed(1).padStart(6)}   估值 ${(squadPower(s) - squadPower(line(ESCORT))).toFixed(1).padStart(6)}`);
};
const arm = (s: number): number => 1 - 1 / (1 + T.bronzeArmor * s);
tr('重甲 强度 1', { bronze: 1 }, arm(1), 1 + T.bronzeDmg);
tr('重甲 强度 3', { bronze: 3 }, arm(3), 1 + T.bronzeDmg * 3);
tr('重甲 强度 6', { bronze: 6 }, arm(6), 1 + T.bronzeDmg * 6);
tr('日炎 强度 1', { sun: 1 });
tr('日炎 强度 2.5', { sun: 2.5 });
tr('绷带 0.5', { bandage: 0.5 });
tr('绷带 0.8', { bandage: 0.8 });
tr('锯刃 强度 1', { obsidian: 1 });
tr('锯刃 强度 2', { obsidian: 2 });
tr('锯刃 强度 5', { obsidian: 5 });
tr('雷霆 强度 1', { thunder: 1 });
tr('雷霆 强度 2.5', { thunder: 2.5 });
console.log('— 本岛的支援（12 个步兵护着）—');
const tw = (name: string, t: TowerSpec, f: number): void => show(name, army([line(ESCORT)], { towers: [t] }), f);
const TW = (kind: 'tower' | 'crossbow', lv: number, traits: Partial<TraitSet> = {}, volley = 0): TowerSpec => ({ from: 3, kind, dmg: (kind === 'tower' ? T.towerDmg : T.crossbowDmg) * lv, period: kind === 'tower' ? T.towerPeriod : T.crossbowPeriod, traits: { ...NO_TRAITS, ...traits }, volley });
tw('箭楼 一级', TW('tower', 1), 2.6 * Math.sqrt(T.towerDmg / T.towerPeriod / T.unitDmg));
tw('箭楼 三级', TW('tower', 2.5), 0);
tw('箭楼 一级 日炎', TW('tower', 1, { sun: 1 }), 0);
tw('箭楼 一级 雷霆', TW('tower', 1, { thunder: 1 }), 0);
tw('箭楼 一级 锯刃', TW('tower', 1, { obsidian: 1 }), 0);
tw('连弩 一级', TW('crossbow', 1), 0);
tw('连弩 三级', TW('crossbow', 2.5), 0);
tw('连弩 一级 开场 12 支', TW('crossbow', 1, {}, 12), 0);
tw('连弩 一级 开场 24 支', TW('crossbow', 1, {}, 24), 0);
tw('连弩 一级 日炎', TW('crossbow', 1, { sun: 1 }), 0);
tw('连弩 一级 雷霆', TW('crossbow', 1, { thunder: 1 }), 0);
for (const m of [1, 2.4, 5]) show(`金字塔 伤害 ×${m}`, army([line(ESCORT)], { pyramids: [{ from: 3, dmg: T.pyramidDmg * m }] }), 0);
for (const n of [1, 2, 4, 8]) show(`天雷 ${n} 道`, army([line(ESCORT)], { bolts: [{ from: 3, n, dmg: T.thunderDmg }] }), 0);
show('天雷 4 道 ×2.5', army([line(ESCORT)], { bolts: [{ from: 3, n: 4, dmg: T.thunderDmg * 2.5 }] }), 0);
{
  const trig = new Array(19).fill(null);
  trig[1] = { k: 'reinforce', squad: 0 };
  show('历法石 3 圈 · 邻一座 12 兵的校场', army([line(ESCORT)], { triggers: trig, calendars: [{ from: 2, turns: 3, hexes: [1] }] }), 0);
  show('历法石 5 圈 · 邻一座 12 兵的校场', army([line(ESCORT)], { triggers: trig, calendars: [{ from: 2, turns: 5, hexes: [1] }] }), 0);
}
console.log('— 神格阶：同样 12 个步兵，高一阶、高两阶顶多少个凡人步兵 —');
for (const t of [2, 3]) console.log(`第 ${t} 阶 12 个步兵 ≈ ${equal(army([line(ESCORT)]), t)} 个凡人步兵（公式：${(12 * [1, 1.32, 1.72][t - 1]!).toFixed(1)}）`);
for (const k of [24, 48]) console.log(`${k} 个步兵打 ${k} 个步兵要 ${(() => { const b = createBattle({ ev: army([line(k)]), empire: 'qin', tier: 1, stat: 1 }, { ev: army([line(k)]), empire: 'qin', tier: 1, stat: 1 }, 5, {}); b.auto = [false, false]; runBattle(b); return b.t.toFixed(1); })()} 秒`);
