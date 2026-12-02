// 每一年那一仗的胜率（标准难度）：看有没有哪一年突然变难。tsx tools/sim/src/years.ts [每个帝国多少局] [难度] [打法,打法…] [--set 名字=JSON …]
import { EMPIRES } from '@hex/kernel';
import { CASUAL, COMBO, GREEDY, RANDOM } from './bot';
import { runs } from './play';
import { applySets } from './tune';

const pos = applySets(process.argv.slice(2));
const n = Number(pos[0] ?? 100), diff = Number(pos[1] ?? 0);
const ALL = { greedy: ['认真摆', GREEDY], casual: ['随手摆', CASUAL], random: ['乱摆', RANDOM], combo: ['会调阵', COMBO] } as const;
const which = (pos[2] ?? 'greedy,casual,random').split(',') as (keyof typeof ALL)[];
for (const [name, p] of which.map((k) => ALL[k])) {
  const logs = EMPIRES.flatMap((e) => runs(e, p, n, diff));
  const row: string[] = [];
  for (let y = 1; y <= 14; y++) {
    const f = logs.flatMap((l) => l.fights.filter((x) => x.year === y));
    row.push(f.length < 8 ? '  —' : `${Math.round((100 * f.filter((x) => x.won).length) / f.length)}`.padStart(3));
  }
  console.log(`${name.padEnd(4, '　')} 整局胜 ${((100 * logs.filter((l) => l.result === 'won').length) / logs.length).toFixed(0)}% | 第 1–14 年那一仗的胜率 ${row.join(' ')}`);
}
