// 调数用的小探针：tsx tools/sim/src/probe.ts <打法> <局数> [难度]。一行一个帝国。
import { EMPIRE, EMPIRES } from '@hex/kernel';
import { ARMY, CASUAL, COMBO, GOLD, GREEDY, NOTHING, ORACLE, RANDOM } from './bot';
import type { Policy } from './bot';
import { runs, summarize } from './play';

const P: Record<string, Policy> = { greedy: GREEDY, combo: COMBO, casual: CASUAL, random: RANDOM, nothing: NOTHING, army: ARMY, oracle: ORACLE, gold: GOLD };
const names = (process.argv[2] ?? 'greedy').split(',');
const n = Number(process.argv[3] ?? 40);
const diff = Number(process.argv[4] ?? 0);
const pct = (x: number): string => (Number.isFinite(x) ? `${(x * 100).toFixed(0)}%` : '—').padStart(4);
const f1 = (x: number): string => (Number.isFinite(x) ? x.toFixed(1) : '—').padStart(5);
for (const name of names) {
  for (const e of EMPIRES) {
    const t0 = Date.now();
    const s = summarize(runs(e, P[name]!, n, diff));
    console.log(
      `${name.padEnd(7)} ${EMPIRE[e].short.padEnd(5)} 胜 ${pct(s.win)} 头三场≥2 ${pct(s.early)} 赢局输 ${f1(s.lossesInWins)} 亡于 ${f1(s.deathYear)} 险胜 ${pct(s.close)} | 仗 ${f1(s.medianSeconds)}s 势均 ${f1(s.matchedSeconds)}s(${pct(s.matchedWin)}) 快 ${pct(s.quick)} | 战力比@1,3,6,9,12 ${s.ratio.map((x) => f1(x)).join('')} | 分档胜率 ${s.byRatio.map(pct).join(' ')} | 点亮 ${pct(s.litShare)} 每座 ${f1(s.actsPer)} | 二阶@${f1(s.tier2Year)} 三阶@${f1(s.tier3Year)}(${pct(s.tier3Share)}) | 末年 收入 ${s.lastIncome.toFixed(0)} 兵 ${s.lastUnits.toFixed(0)} 战力 ${s.lastPower.toFixed(0)} 存金 ${s.lastGold.toFixed(0)} | ${((Date.now() - t0) / n).toFixed(0)}ms/局`,
    );
  }
}
