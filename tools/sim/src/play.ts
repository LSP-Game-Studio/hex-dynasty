// 把一种打法跑很多局，汇总成验收表里的一行。
import { DOCTRINES } from '@hex/kernel';
import type { Doctrine } from '@hex/kernel';
import { playRun } from './bot';
import type { FightLog, Policy, RunLog } from './bot';

export interface Summary {
  n: number;
  win: number;
  /** 赢下来的局平均输几场 */
  lossesInWins: number;
  /** 输掉的局平均死在第几年 */
  deathYear: number;
  /** 赢的仗里，玩家血量占比掉到过 60% 以下的比例 */
  close: number;
  medianSeconds: number;
  /** 势均力敌（战力比 0.8–1.25）的仗的中位时长 */
  matchedSeconds: number;
  /** 第 2 年之后不到 5 秒就打完的比例 */
  quick: number;
  triShare: number;
  startTriangles: number;
  /** 最后一年的收入、兵数、战力、金币 */
  lastIncome: number;
  lastUnits: number;
  lastPower: number;
  maxIncome: number;
  maxUnits: number;
  maxPower: number;
  spent: number;
  fights: number;
  maxEra: number;
  ratio: number[];
}

const mean = (a: number[]): number => (a.length === 0 ? NaN : a.reduce((s, x) => s + x, 0) / a.length);
const median = (a: number[]): number => {
  if (a.length === 0) return NaN;
  const s = a.slice().sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)]!;
};

export function runs(doctrine: Doctrine, policy: Policy, n: number, tier = 0, seed0 = 1): RunLog[] {
  const out: RunLog[] = [];
  for (let i = 0; i < n; i++) out.push(playRun(seed0 * 7919 + i * 104729 + DOCTRINES.indexOf(doctrine) * 31, doctrine, tier, policy));
  return out;
}

export function summarize(logs: RunLog[]): Summary {
  const fights: FightLog[] = logs.flatMap((l) => l.fights);
  const won = logs.filter((l) => l.result === 'won');
  const wonFights = fights.filter((f) => f.won);
  const last = logs.map((l) => l.fights[l.fights.length - 1]!).filter((f) => f !== undefined);
  const late = fights.filter((f) => f.year > 2);
  const matched = fights.filter((f) => f.power / f.rivalPower > 0.8 && f.power / f.rivalPower < 1.25);
  return {
    n: logs.length,
    win: won.length / logs.length,
    lossesInWins: mean(won.map((l) => l.losses)),
    deathYear: mean(logs.filter((l) => l.result === 'lost').map((l) => l.year)),
    close: wonFights.filter((f) => f.lowShare < 0.6).length / Math.max(1, wonFights.length),
    medianSeconds: median(fights.map((f) => f.seconds)),
    matchedSeconds: median(matched.map((f) => f.seconds)),
    quick: late.filter((f) => f.seconds < 5).length / Math.max(1, late.length),
    triShare: mean(fights.filter((f) => f.built > 0).map((f) => f.inTri / f.built)),
    startTriangles: logs.filter((l) => l.startTriangles > 0).length / logs.length,
    lastIncome: mean(last.map((f) => f.income)),
    lastUnits: mean(last.map((f) => f.units)),
    lastPower: mean(last.map((f) => f.power)),
    maxIncome: Math.max(...fights.map((f) => f.income)),
    maxUnits: Math.max(...fights.map((f) => f.units)),
    maxPower: Math.max(...fights.map((f) => f.power)),
    spent: mean(logs.map((l) => l.fights.reduce((s, f) => s + f.spent, 0))),
    fights: mean(logs.map((l) => l.fights.length)),
    maxEra: mean(last.map((f) => f.maxEra)),
    ratio: [1, 3, 6, 9, 12].map((y) => mean(fights.filter((f) => f.year === y).map((f) => f.power / f.rivalPower))),
  };
}
