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
  ratio: number[];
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
    ratio: [1, 3, 6, 9, 12].map((y) => mean(fights.filter((f) => f.year === y).map(ratioOf))),
  };
}
