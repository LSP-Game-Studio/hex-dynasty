// 把一种打法跑很多局，汇总成验收表里的一行。
import { EMPIRES } from '@hex/kernel';
import type { Empire } from '@hex/kernel';
import { playRun } from './bot';
import type { FightLog, Policy, RunLog } from './bot';

export interface Summary {
  n: number;
  win: number;
  /** 赢下来的局平均输几场 */
  lossesInWins: number;
  /** 输掉的局平均死在第几年 */
  deathYear: number;
  /** 头三场里至少赢两场的局占多少 */
  early: number;
  /** 赢的仗里，玩家血量占比掉到过 60% 以下的比例 */
  close: number;
  medianSeconds: number;
  /** 势均力敌（战力比 0.8–1.25）的仗的中位时长、这些仗的胜率 */
  matchedSeconds: number;
  matchedWin: number;
  /** 第 2 年之后不到 5 秒就打完的比例 */
  quick: number;
  lastIncome: number;
  lastUnits: number;
  lastPower: number;
  lastGold: number;
  maxIncome: number;
  maxUnits: number;
  maxPower: number;
  maxGold: number;
  fights: number;
  /** 连锁：有建筑的格子里被点到过的占几成、每座平均被点几次、见过的最多一座几次、最多几波、最多几道脉冲 */
  litShare: number;
  actsPer: number;
  maxActs: number;
  maxWaves: number;
  maxPulses: number;
  /** 飞升到第二阶、第三阶平均在第几年（没到的不算）；到了第三阶的局占多少 */
  tier2Year: number;
  tier3Year: number;
  tier3Share: number;
  /** 战力比（己方 / 对手）落在各档里的仗的胜率：<0.7、0.7–0.9、0.9–1.1、1.1–1.4、>1.4 */
  byRatio: number[];
  /** 各档里有几场仗、赢了几场（几种打法合起来算胜率用） */
  ratioN: number[];
  ratioWon: number[];
  ratio: number[];
  /** 岛摆满（四段都开、没有空地）的那一年的中位（到结束都没满的算"没满"= Infinity）；摆满过的局占多少 */
  fullYear: number;
  fullShare: number;
  /** 第 6、9、12 年开战时：三级建筑占建筑的几成（平均）、手里金币的中位 */
  l3At: number[];
  goldAt: number[];
  /** 第 10 年之前整座岛（摆满而且全三级）就升满了的局占多少；到结束时升满过的局占多少 */
  maxedEarly: number;
  maxedEver: number;
  /** 总进账里花掉了几成（平均）；一局的总进账（平均） */
  spent: number;
  earned: number;
  /** 一局平均：换牌、升级、扩地各花多少金币；换几次牌、花金币升几级、拆几座、挪几步 */
  spend: number[];
  counts: number[];
  /** 第 3、6、9、12 年开战时岛上别国的专属建筑平均几座；第 12 年一座都没有的局占多少（打到第 12 年的局里） */
  foreignAt: number[];
  foreignNone12: number;
  /** 一局里至少成过一套配方的局占多少；一局平均成过几套（不重样）；各套配方成过的局占多少 */
  recipeAny: number;
  recipeKinds: number;
  recipeShare: Record<string, number>;
  /** 赢的仗里大胜、胜、险胜各占多少；输的仗里惜败占多少 */
  grades: number[];
  nearShare: number;
}

const mean = (a: number[]): number => (a.length === 0 ? NaN : a.reduce((s, x) => s + x, 0) / a.length);
const median = (a: number[]): number => {
  if (a.length === 0) return NaN;
  const s = a.slice().sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)]!;
};

export function runs(empire: Empire, policy: Policy, n: number, diff = 0, seed0 = 1): RunLog[] {
  const out: RunLog[] = [];
  for (let i = 0; i < n; i++) out.push(playRun(seed0 * 7919 + i * 104729 + EMPIRES.indexOf(empire) * 31, empire, diff, policy));
  return out;
}

export function summarize(logs: RunLog[]): Summary {
  const fights: FightLog[] = logs.flatMap((l) => l.fights);
  const won = logs.filter((l) => l.result === 'won');
  const wonFights = fights.filter((f) => f.won);
  const last = logs.map((l) => l.fights[l.fights.length - 1]!).filter((f) => f !== undefined);
  const late = fights.filter((f) => f.year > 2);
  const ratioOf = (f: FightLog): number => f.power / Math.max(0.01, f.rivalPower);
  const matched = fights.filter((f) => ratioOf(f) > 0.8 && ratioOf(f) < 1.25);
  const firstAt = (l: RunLog, tier: number): number => l.fights.find((f) => f.tier >= tier)?.year ?? NaN;
  const bands: [number, number][] = [[0, 0.7], [0.7, 0.9], [0.9, 1.1], [1.1, 1.4], [1.4, 99]];
  return {
    n: logs.length,
    win: won.length / logs.length,
    lossesInWins: mean(won.map((l) => l.losses)),
    deathYear: mean(logs.filter((l) => l.result === 'lost').map((l) => l.year)),
    early: logs.filter((l) => l.fights.slice(0, 3).filter((f) => f.won).length >= 2).length / logs.length,
    close: wonFights.filter((f) => f.lowShare < 0.6).length / Math.max(1, wonFights.length),
    medianSeconds: median(fights.map((f) => f.seconds)),
    matchedSeconds: median(matched.map((f) => f.seconds)),
    matchedWin: matched.filter((f) => f.won).length / Math.max(1, matched.length),
    quick: late.filter((f) => f.seconds < 5).length / Math.max(1, late.length),
    lastIncome: mean(last.map((f) => f.income)),
    lastUnits: mean(last.map((f) => f.units)),
    lastPower: mean(last.map((f) => f.power)),
    lastGold: mean(last.map((f) => f.gold)),
    maxIncome: Math.max(...fights.map((f) => f.income)),
    maxUnits: Math.max(...fights.map((f) => f.units)),
    maxPower: Math.max(...fights.map((f) => f.power)),
    maxGold: Math.max(...fights.map((f) => f.gold)),
    fights: mean(logs.map((l) => l.fights.length)),
    litShare: mean(fights.filter((f) => f.built > 0).map((f) => f.lit / f.built)),
    actsPer: mean(fights.filter((f) => f.built > 0).map((f) => f.acts / f.built)),
    maxActs: Math.max(...fights.map((f) => f.maxActs)),
    maxWaves: Math.max(...fights.map((f) => f.waves)),
    maxPulses: Math.max(...fights.map((f) => f.pulses)),
    tier2Year: mean(logs.map((l) => firstAt(l, 2)).filter((y) => !Number.isNaN(y))),
    tier3Year: mean(logs.map((l) => firstAt(l, 3)).filter((y) => !Number.isNaN(y))),
    tier3Share: logs.filter((l) => !Number.isNaN(firstAt(l, 3))).length / logs.length,
    byRatio: bands.map(([lo, hi]) => {
      const f = fights.filter((x) => ratioOf(x) >= lo && ratioOf(x) < hi);
      return f.length < 5 ? NaN : f.filter((x) => x.won).length / f.length;
    }),
    ratioN: bands.map(([lo, hi]) => fights.filter((x) => ratioOf(x) >= lo && ratioOf(x) < hi).length),
    ratioWon: bands.map(([lo, hi]) => fights.filter((x) => ratioOf(x) >= lo && ratioOf(x) < hi && x.won).length),
    ratio: [1, 3, 6, 9, 12].map((y) => mean(fights.filter((f) => f.year === y).map(ratioOf))),
    fullYear: median(logs.map((l) => l.fights.find((f) => f.full)?.year ?? Infinity)),
    fullShare: logs.filter((l) => l.fights.some((f) => f.full)).length / logs.length,
    l3At: [6, 9, 12].map((y) => mean(fights.filter((f) => f.year === y && f.built > 0).map((f) => f.l3 / f.built))),
    goldAt: [6, 9, 12].map((y) => median(fights.filter((f) => f.year === y).map((f) => f.gold))),
    maxedEarly: logs.filter((l) => l.fights.some((f) => f.year < 10 && f.full && f.l3 === f.built)).length / logs.length,
    maxedEver: logs.filter((l) => l.fights.some((f) => f.full && f.l3 === f.built)).length / logs.length,
    spent: mean(logs.map((l) => 1 - l.goldEnd / Math.max(1, l.earned))),
    earned: mean(logs.map((l) => l.earned)),
    spend: [mean(logs.map((l) => l.spend.redraw)), mean(logs.map((l) => l.spend.upgrade)), mean(logs.map((l) => l.spend.expand))],
    counts: [mean(logs.map((l) => l.spend.redraws)), mean(logs.map((l) => l.spend.upgrades)), mean(logs.map((l) => l.spend.demolished)), mean(logs.map((l) => l.spend.moves))],
    foreignAt: [3, 6, 9, 12].map((y) => mean(fights.filter((f) => f.year === y).map((f) => f.foreign))),
    foreignNone12: (() => { const f = fights.filter((x) => x.year === 12); return f.filter((x) => x.foreign === 0).length / Math.max(1, f.length); })(),
    recipeAny: logs.filter((l) => l.fights.some((f) => f.recipes.length > 0)).length / logs.length,
    recipeKinds: mean(logs.map((l) => new Set(l.fights.flatMap((f) => f.recipes)).size)),
    recipeShare: (() => {
      const out: Record<string, number> = {};
      for (const l of logs) for (const k of new Set(l.fights.flatMap((f) => f.recipes))) out[k] = (out[k] ?? 0) + 1 / logs.length;
      return out;
    })(),
    grades: (['crush', 'win', 'narrow'] as const).map((g) => wonFights.filter((f) => f.grade === g).length / Math.max(1, wonFights.length)),
    nearShare: (() => { const lost = fights.filter((f) => !f.won); return lost.filter((f) => f.grade === 'near').length / Math.max(1, lost.length); })(),
  };
}
