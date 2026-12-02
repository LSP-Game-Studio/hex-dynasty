// 每一年那一仗的胜率（标准难度）：看有没有哪一年突然变难。tsx tools/sim/src/years.ts [每个帝国多少局] [难度]
import { EMPIRES } from '@hex/kernel';
import { CASUAL, GREEDY, RANDOM } from './bot';
import { runs } from './play';

const n = Number(process.argv[2] ?? 100), diff = Number(process.argv[3] ?? 0);
for (const [name, p] of [['认真摆', GREEDY], ['随手摆', CASUAL], ['乱摆', RANDOM]] as const) {
  const logs = EMPIRES.flatMap((e) => runs(e, p, n, diff));
  const row: string[] = [];
  for (let y = 1; y <= 14; y++) {
    const f = logs.flatMap((l) => l.fights.filter((x) => x.year === y));
    row.push(f.length < 8 ? '  —' : `${Math.round((100 * f.filter((x) => x.won).length) / f.length)}`.padStart(3));
  }
  console.log(`${name.padEnd(4, '　')} 整局胜 ${((100 * logs.filter((l) => l.result === 'won').length) / logs.length).toFixed(0)}% | 第 1–14 年那一仗的胜率 ${row.join(' ')}`);
}
