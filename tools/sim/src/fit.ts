// 拿机器人打出来的真仗回归战力估值的分项权重（rules.ts 的 POWER_W）。
// 做法：每一仗记下两边各分项的战力（powerParts，没乘权重）、各自的神格阶和神迹倍数、谁赢了；
// 拟合 赢的概率 = σ(k · ln(己方战力 ÷ 对手战力) + b)，其中 战力 = Σ 权重 × 分项。步兵那一项的权重固定是 1。
// 输出拟合出来的权重，和"战力持平（0.9–1.1 倍）的仗赢几成"在拟合前后的对照（就是验收表 G 的中间那一列）。
// tsx tools/sim/src/fit.ts [每个帝国每种打法多少局]
import { DIFFICULTY, EMPIRE, EMPIRES, POWER_PARTS, POWER_W, TIER_EDGE, evalPlayer, evalRival, playerRank, powerParts, rivalRank, tierMul } from '@hex/kernel';
import type { Empire, Eval, PowerPart, Run } from '@hex/kernel';
import { CASUAL, COMBO, GREEDY, RANDOM, playRun } from './bot';
import type { Policy } from './bot';

interface Sample {
  e: Empire;
  /** 对手是哪个帝国 */
  re: Empire;
  /** 哪种打法打出来的 */
  pol: string;
  a: number[];
  b: number[];
  ma: number;
  mb: number;
  won: boolean;
}
const n = Number(process.argv[2] ?? 100);
const samples: Sample[] = [];
const mul = (ev: Eval, rank: number, stat: number): number => (1 + 0.12 * (ev.miracleRate - 1)) * tierMul(TIER_EDGE, rank) * stat;
function collect(p: Policy, diff: number, runs: number): void {
  for (const e of EMPIRES) for (let i = 0; i < runs; i++) {
    const pending: Omit<Sample, 'won'>[] = [];
    const log = playRun(31337 + i * 6151 + EMPIRES.indexOf(e) * 97 + diff * 13, e, diff, p, (run: Run) => {
      const pe = evalPlayer(run), re = evalRival(run, run.target);
      const pa = powerParts(pe), pb = powerParts(re);
      pending.push({ e, pol: p.name, re: run.rivals[run.target]!.empire, a: POWER_PARTS.map((k) => pa[k]), b: POWER_PARTS.map((k) => pb[k]), ma: mul(pe, playerRank(run), 1), mb: mul(re, rivalRank(run.rivals[run.target]!), DIFFICULTY[diff]!.stat) });
    });
    log.fights.forEach((f, k) => { if (pending[k] !== undefined) samples.push({ ...pending[k]!, won: f.won }); });
  }
}
const t0 = Date.now();
collect(GREEDY, 0, n);
collect(CASUAL, 0, n);
collect(RANDOM, 0, n);
collect(COMBO, 1, Math.max(4, Math.round(n / 4)));
console.log(`${samples.length} 场仗，${((Date.now() - t0) / 1000).toFixed(0)} 秒`);

const K = POWER_PARTS.length;
const LINE = POWER_PARTS.indexOf('line');
const power = (x: number[], w: number[]): number => x.reduce((s, v, i) => s + v * w[i]!, 0);
/** 每个帝国整体再乘的一个数（各国的神迹、打法不在分项里）：对数，四个加起来是 0 */
const phi = EMPIRES.map(() => 0);
const EI = (e: Empire): number => EMPIRES.indexOf(e);
const edge = (s: Sample): number => Math.exp(phi[EI(s.e)]! - phi[EI(s.re)]!);
/** 战力持平（0.9–1.1 倍）的仗，各帝国赢几成 */
function parity(w: number[]): string {
  return EMPIRES.map((e) => {
    const f = samples.filter((s) => s.e === e).filter((s) => { const r = (edge(s) * s.ma * power(s.a, w)) / (s.mb * power(s.b, w)); return r >= 0.9 && r < 1.1; });
    return `${EMPIRE[e].short} ${f.length < 20 ? '—' : `${Math.round((100 * f.filter((s) => s.won).length) / f.length)}%`}（${f.length} 场）`;
  }).join('，');
}
function loss(w: number[], k: number, b: number): number {
  let l = 0;
  for (const s of samples) {
    const z = k * Math.log((edge(s) * s.ma * power(s.a, w)) / (s.mb * power(s.b, w))) + b;
    l += Math.log(1 + Math.exp(s.won ? -z : z));
  }
  return l / samples.length;
}

// 起点：眼下的权重
const theta = POWER_PARTS.map((p) => Math.log(POWER_W[p]));
let k = 6, b = 0.3;
const w0 = theta.map(Math.exp);
console.log(`眼下的权重：平均损失 ${loss(w0, k, b).toFixed(4)}（k、b 还没拟合）；战力持平的仗赢几成：${parity(w0)}`);
// Adam
const NP = K + 2 + EMPIRES.length;
const m = new Array<number>(NP).fill(0), v = new Array<number>(NP).fill(0);
const RIDGE = 0.02;
for (let it = 1; it <= 4000; it++) {
  const w = theta.map(Math.exp);
  const g = new Array<number>(NP).fill(0);
  for (const s of samples) {
    const pa = power(s.a, w), pb = power(s.b, w);
    const lr = Math.log((edge(s) * s.ma * pa) / (s.mb * pb));
    const z = k * lr + b;
    const y = s.won ? 1 : 0;
    const d = 1 / (1 + Math.exp(-z)) - y;
    for (let i = 0; i < K; i++) g[i]! += d * k * ((w[i]! * s.a[i]!) / pa - (w[i]! * s.b[i]!) / pb);
    g[K]! += d * lr;
    g[K + 1]! += d;
    g[K + 2 + EI(s.e)]! += d * k;
    g[K + 2 + EI(s.re)]! -= d * k;
  }
  for (let i = 0; i < NP; i++) {
    let gi = g[i]! / samples.length;
    if (i < K) gi += RIDGE * theta[i]! / K;
    m[i] = 0.9 * m[i]! + 0.1 * gi;
    v[i] = 0.999 * v[i]! + 0.001 * gi * gi;
    const step = (0.03 * (m[i]! / (1 - Math.pow(0.9, it)))) / (Math.sqrt(v[i]! / (1 - Math.pow(0.999, it))) + 1e-8);
    if (i < K) { if (i !== LINE) theta[i]! -= step; }
    else if (i === K) k -= step;
    else if (i === K + 1) b -= step;
    else phi[i - K - 2]! -= step;
  }
  const mean = phi.reduce((x, y) => x + y, 0) / phi.length;
  for (let i = 0; i < phi.length; i++) phi[i]! -= mean;
}
const w1 = theta.map(Math.exp);
console.log(`拟合之后：平均损失 ${loss(w1, k, b).toFixed(4)}，k = ${k.toFixed(2)}，b = ${b.toFixed(2)}；战力持平的仗赢几成：${parity(w1)}`);
for (const pol of [...new Set(samples.map((s) => s.pol))]) {
  const row = EMPIRES.map((e) => {
    const f = samples.filter((s) => s.pol === pol && s.e === e).filter((s) => { const r = (s.ma * power(s.a, w0)) / (s.mb * power(s.b, w0)); return r >= 0.9 && r < 1.1; });
    return `${EMPIRE[e].short} ${f.length < 20 ? '—' : `${Math.round((100 * f.filter((s) => s.won).length) / f.length)}%`}（${f.length}）`;
  });
  console.log(`  眼下的权重、只看「${pol}」：战力持平的仗赢 ${row.join('，')}`);
}
console.log(`帝国系数（各国整体再乘的数）：${EMPIRES.map((e, i) => `${EMPIRE[e].short} ${Math.exp(phi[i]!).toFixed(3)}`).join('，')}`);
console.log('各分项的权重（相对步兵；括号里是这一项在所有仗里平均占战力的几成——占得少的那几项权重不可靠）：');
const share = POWER_PARTS.map((_, i) => samples.reduce((s, x) => s + x.a[i]! / Math.max(1e-9, power(x.a, w0)) + x.b[i]! / Math.max(1e-9, power(x.b, w0)), 0) / (2 * samples.length));
console.log(POWER_PARTS.map((p, i) => `  ${p.padEnd(11)} ${w1[i]!.toFixed(2)}（${(100 * share[i]!).toFixed(1)}%）`).join('\n'));
console.log(`\nexport const POWER_W: Record<PowerPart, number> = { ${POWER_PARTS.map((p: PowerPart, i) => `${p}: ${(Math.round(w1[i]! * 20) / 20).toFixed(2).replace(/0$/, '').replace(/\.$/, '')}`).join(', ')} };`);
