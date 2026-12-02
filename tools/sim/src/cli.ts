// pnpm sim [每格多少局] [--only A,B,…] [--jobs n]：把验收表打出来（docs/设计.md 里的数就是从这里抄的）。
// 每一格 = 一个主义 × 一种打法 × 一档难度，跑 n 局整局；格子分给几个子进程并行跑。
import { fork } from 'node:child_process';
import { cpus } from 'node:os';
import { fileURLToPath } from 'node:url';
import { BALANCED, DOCTRINE, DOCTRINES, TIERS, TUNE } from '@hex/kernel';
import type { Doctrine } from '@hex/kernel';
import { ARMY, GOLD, NOTHING, RANDOM, SCIENCE, SCORE, intended } from './bot';
import type { Policy } from './bot';
import { runs, summarize } from './play';
import type { Summary } from './play';

const POLICIES: Record<string, (d: Doctrine) => Policy> = {
  score: () => SCORE,
  random: () => RANDOM,
  nothing: () => NOTHING,
  army: () => ARMY,
  science: () => SCIENCE,
  gold: () => GOLD,
  intended: (d) => intended(d),
  noact: () => ({ ...SCORE, name: '认真摆·战中不花钱', actions: 'none' }),
  noplan: () => ({ ...SCORE, name: '认真摆·不规划三角', weights: { ...BALANCED, plan: 0 } }),
  spam: () => ({ ...NOTHING, name: '什么都不建·战中把钱花光', actions: 'spam' }),
  strongest: () => ({ ...SCORE, name: '认真摆·专挑最强的打', target: 'strongest' }),
};
interface Cell {
  d: Doctrine;
  p: string;
  tier: number;
}
const key = (c: Cell): string => `${c.d}/${c.p}/${c.tier}`;

if (process.argv.includes('--worker')) {
  process.on('message', (m: { cell: Cell; n: number }) => {
    const s = summarize(runs(m.cell.d, POLICIES[m.cell.p]!(m.cell.d), m.n, m.cell.tier));
    process.send!({ key: key(m.cell), s });
  });
} else {
  const args = process.argv.slice(2);
  const n = Number(args.find((a) => /^\d+$/.test(a)) ?? 300);
  const only = args.includes('--only') ? args[args.indexOf('--only') + 1]!.toUpperCase() : '';
  const jobs = Math.max(1, Number(args.includes('--jobs') ? args[args.indexOf('--jobs') + 1] : Math.min(8, cpus().length - 1)));
  const want = (x: string): boolean => only === '' || only.includes(x);
  const cells: Cell[] = [];
  const need = (p: string, tier = 0): void => {
    for (const d of DOCTRINES) if (!cells.some((c) => c.d === d && c.p === p && c.tier === tier)) cells.push({ d, p, tier });
  };
  if (want('A') || want('C') || want('H')) for (const p of ['score', 'random', 'nothing']) need(p);
  if (want('B') || want('E')) for (const p of ['score', 'army', 'science', 'gold', 'intended']) need(p);
  if (want('D')) for (const p of ['score', 'random', 'noplan']) need(p);
  if (want('F')) for (const p of ['score', 'noact', 'spam']) need(p);
  if (want('G')) for (let t = 0; t < TIERS.length; t++) need('score', t);
  if (want('H')) need('strongest');

  const out = new Map<string, Summary>();
  const t0 = Date.now();
  await new Promise<void>((done) => {
    let next = 0, live = 0;
    const self = fileURLToPath(import.meta.url);
    for (let j = 0; j < Math.min(jobs, cells.length); j++) {
      const w = fork(self, ['--worker'], { execArgv: process.execArgv });
      live++;
      const feed = (): void => {
        if (next >= cells.length) {
          w.kill();
          if (--live === 0) done();
          return;
        }
        w.send({ cell: cells[next++]!, n });
      };
      w.on('message', (m: { key: string; s: Summary }) => {
        out.set(m.key, m.s);
        feed();
      });
      feed();
    }
  });
  const S = (d: Doctrine, p: string, tier = 0): Summary => out.get(key({ d, p, tier }))!;
  const pct = (x: number): string => `${(x * 100).toFixed(0)}%`.padStart(4);
  const f1 = (x: number): string => (Number.isFinite(x) ? x.toFixed(1) : '—').padStart(5);
  const name = (d: Doctrine): string => DOCTRINE[d].short;
  const all = (p: string, pick: (s: Summary) => number): number => DOCTRINES.reduce((a, d) => a + pick(S(d, p)), 0) / DOCTRINES.length;
  console.log(`每格 ${n} 局，${cells.length} 格，${jobs} 个进程，${((Date.now() - t0) / 1000).toFixed(0)} 秒。标准难度 = 第 0 档。胜率的抽样误差约 ±${(100 * Math.sqrt(0.25 / n) * 2).toFixed(0)} 个点（95%）。`);

  if (want('A')) {
    console.log('\n== A 输得掉、摆得好不好有区别（验收 1、7）==');
    console.log('主义    认真摆  乱摆  什么都不建 | 认真摆：赢的局里平均输几场  赢的仗里险胜（血量占比掉到过六成以下）  输的局亡于第几年');
    for (const d of DOCTRINES) {
      const a = S(d, 'score');
      console.log(`${name(d).padEnd(4)}    ${pct(a.win)}   ${pct(S(d, 'random').win)}   ${pct(S(d, 'nothing').win)}      |          ${f1(a.lossesInWins)}                    ${pct(a.close)}                         ${f1(a.deathYear)}`);
    }
    console.log(`四个主义合计：赢的局里平均输 ${all('score', (s) => s.lossesInWins).toFixed(2)} 场；险胜占赢的仗的 ${pct(all('score', (s) => s.close))}`);
  }
  if (want('B')) {
    console.log('\n== B 经济有上限（验收 2）==');
    console.log(`硬上限：可建 16 格 × 每格 ${3} 级；换牌每年 ${TUNE.redrawMax} 次；一边上场最多 ${TUNE.sideCap} 个兵（再多就合并）。`);
    console.log('主义    打法        胜率 | 最后一年：年收入  兵数   战力  | 所有局里见过的最大：年收入  兵数   战力');
    for (const d of DOCTRINES) {
      for (const p of ['gold', 'score']) {
        const s = S(d, p);
        console.log(`${name(d).padEnd(4)}    ${(p === 'gold' ? '金币优先' : '认真摆').padEnd(6)}    ${pct(s.win)} |           ${s.lastIncome.toFixed(0).padStart(5)} ${s.lastUnits.toFixed(0).padStart(6)} ${s.lastPower.toFixed(0).padStart(6)}  |                  ${s.maxIncome.toFixed(0).padStart(6)} ${s.maxUnits.toFixed(0).padStart(6)} ${s.maxPower.toFixed(0).padStart(6)}`);
      }
    }
  }
  if (want('C')) {
    console.log('\n== C 一仗打多久（验收 3；1× 速度下的秒数，认真摆）==');
    console.log('主义    全部的中位   势均力敌（战力比 0.8–1.25）的中位   第 2 年之后不到 5 秒就打完的');
    for (const d of DOCTRINES) {
      const s = S(d, 'score');
      console.log(`${name(d).padEnd(4)}      ${f1(s.medianSeconds)}                 ${f1(s.matchedSeconds)}                         ${pct(s.quick)}`);
    }
  }
  if (want('D')) {
    console.log('\n== D 三角是摆出来的（验收 4）==');
    console.log('主义    建筑里有几成在三角里：乱摆   认真摆（照规划）  认真摆（不规划） | 开局就带三角的岛');
    for (const d of DOCTRINES) console.log(`${name(d).padEnd(4)}                          ${pct(S(d, 'random').triShare)}       ${pct(S(d, 'score').triShare)}             ${pct(S(d, 'noplan').triShare)}        |      ${pct(S(d, 'score').startTriangles)}`);
    console.log(`合计：乱摆 ${pct(all('random', (s) => s.triShare))}，认真摆 ${pct(all('score', (s) => s.triShare))}，不规划 ${pct(all('noplan', (s) => s.triShare))}；胜率 照规划 ${pct(all('score', (s) => s.win))} / 不规划 ${pct(all('noplan', (s) => s.win))}`);
  }
  if (want('E')) {
    console.log('\n== E 时代不压倒一切（验收 5；各打法的胜率）==');
    console.log('主义    均衡   只看战力  科研优先  金币优先  本行 | 科研优先 − 其余最好的   本行 − 最好的   最后一年最高的时代（均衡）');
    for (const d of DOCTRINES) {
      const w = (p: string): number => S(d, p).win;
      const others = Math.max(w('score'), w('army'), w('gold'), w('intended'));
      const best = Math.max(others, w('science'));
      console.log(`${name(d).padEnd(4)}    ${pct(w('score'))}    ${pct(w('army'))}     ${pct(w('science'))}     ${pct(w('gold'))}   ${pct(w('intended'))} |        ${((w('science') - others) * 100).toFixed(0).padStart(4)} 点             ${((w('intended') - best) * 100).toFixed(0).padStart(4)} 点            ${f1(S(d, 'score').maxEra)}`);
    }
  }
  if (want('F')) {
    console.log('\n== F 战中花钱有上限（验收 6）==');
    console.log('主义    认真摆·落下风才用   认真摆·一次不用   差   | 什么都不建·把钱花光   | 用的那种每局花掉的金币');
    for (const d of DOCTRINES) {
      const a = S(d, 'score'), b = S(d, 'noact');
      console.log(`${name(d).padEnd(4)}         ${pct(a.win)}               ${pct(b.win)}        ${((a.win - b.win) * 100).toFixed(0).padStart(3)} 点 |        ${pct(S(d, 'spam').win)}           |      ${a.spent.toFixed(0)}`);
    }
  }
  if (want('G')) {
    console.log('\n== G 难度梯（认真摆的机器人在每一档的胜率）==');
    console.log(`主义    ${TIERS.map((t) => t.name.padStart(4)).join('  ')}`);
    for (const d of DOCTRINES) console.log(`${name(d).padEnd(4)}    ${TIERS.map((_, t) => pct(S(d, 'score', t).win)).join('    ')}`);
  }
  if (want('H')) {
    console.log('\n== H 一局多长、先打谁 ==');
    console.log('主义    一局打几仗   仗一共打多少分钟（1×）   专挑最强的打的胜率（对照：挑最弱的）');
    for (const d of DOCTRINES) {
      const s = S(d, 'score');
      console.log(`${name(d).padEnd(4)}      ${f1(s.fights)}          ${f1((s.fights * s.medianSeconds) / 60)}                    ${pct(S(d, 'strongest').win)}（${pct(s.win)}）`);
    }
  }
}
