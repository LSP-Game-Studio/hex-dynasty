// pnpm sim [每格多少局] [--only A,B,…] [--jobs n]：把验收表（A–N）打出来（docs/设计.md 里的数就是从这里抄的）。
// 每一格 = 一个帝国 × 一种打法 × 一档难度，跑 n 局整局；格子分给几个子进程并行跑。
import { fork } from 'node:child_process';
import { cpus } from 'node:os';
import { fileURLToPath } from 'node:url';
import { DIFFICULTY, EMPIRE, EMPIRES, MAX_ACTS, NO_TRAITS, RECIPES, TERRAIN_MIX, TUNE, createBattle, runBattle } from '@hex/kernel';
import type { Empire, Eval, Squad } from '@hex/kernel';
import { ARMY, CASUAL, COMBO, GOLD, GREEDY, NOTHING, ORACLE, RANDOM, playRun } from './bot';
import type { Policy } from './bot';
import { POWER_STEPS, converge, hoverDeltas, wonIslands } from './converge';
import type { Converge } from './converge';
import { layoutSpread } from './layout';
import { recipeValue } from './recipes';
import { runs, summarize } from './play';
import type { Summary } from './play';

const POLICIES: Record<string, Policy> = {
  greedy: GREEDY, combo: COMBO, casual: CASUAL, random: RANDOM, nothing: NOTHING, army: ARMY, oracle: ORACLE, gold: GOLD,
  strongest: { ...GREEDY, name: '认真摆·专挑最强的打', target: 'strongest' },
  weakest: { ...GREEDY, name: '认真摆·专挑最弱的打', target: 'weakest' },
  nomiracle: { ...GREEDY, name: '认真摆·不放神迹', miracle: false },
  nodemolish: { ...GREEDY, name: '认真摆·不拆', demolish: false },
  // 神王难度的对照都拿"会调阵"做底：神王是按它标定的，不重排的机器人在那一档赢不了几局、分不出高下
  cArmy: { ...COMBO, name: '会调阵·只看战力', weights: ARMY.weights },
  cOracle: { ...COMBO, name: '会调阵·神谕优先', weights: ORACLE.weights },
  cGold: { ...COMBO, name: '会调阵·金币优先', weights: GOLD.weights },
  cStrongest: { ...COMBO, name: '会调阵·专挑最强的打', target: 'strongest' },
  cWeakest: { ...COMBO, name: '会调阵·专挑最弱的打', target: 'weakest' },
  cNomiracle: { ...COMBO, name: '会调阵·不放神迹', miracle: false },
  cNodemolish: { ...COMBO, name: '会调阵·不拆', demolish: false },
};
interface Cell {
  e: Empire;
  /** 打法；后面可以带 @改法（见 TWEAK）：同一个机器人，临时改几个数再跑 */
  p: string;
  diff: number;
  /** 这一格跑几局（缺省是命令行给的那个数；对照用的格子跑一半） */
  n?: number;
}
/** 对照用的改法：跑之前改，跑完改回去 */
const TWEAK: Record<string, () => () => void> = {
  // 关掉战果分级：没有大胜的加赠，惜败的抚恤照常
  nograde: () => {
    const T = TUNE as unknown as Record<string, number>;
    const keep = [T.gradeCrush!, T.nearLossGold!];
    T.gradeCrush = 9; T.nearLossGold = 1;
    return () => { T.gradeCrush = keep[0]!; T.nearLossGold = keep[1]!; };
  },
  // 关掉配方成了的奖励
  norecipe: () => {
    const T = TUNE as unknown as Record<string, number>;
    const keep = T.recipeBoost!;
    T.recipeBoost = 1;
    return () => { T.recipeBoost = keep; };
  },
  // 地形配比的两种试验（只在模拟里）
  own: () => { TERRAIN_MIX.mode = 'own'; return () => { TERRAIN_MIX.mode = 'equal'; }; },
  short: () => { TERRAIN_MIX.mode = 'short'; return () => { TERRAIN_MIX.mode = 'equal'; }; },
};
interface Spread {
  year: number;
  bot: number;
  best: number;
}
const key = (c: Cell): string => `${c.e}/${c.p}/${c.diff}`;

/** 同一批建筑换个摆法差多少（表 D）：认真摆·会调阵的机器人，在第 4、8、12 年量 */
function spreads(e: Empire, n: number, diff: number): Spread[] {
  const out: Spread[] = [];
  for (let i = 0; i < n; i++) {
    playRun(5000 + i * 131 + EMPIRES.indexOf(e) * 17, e, diff, COMBO, (run) => {
      if (run.year !== 4 && run.year !== 8 && run.year !== 12) return;
      const s = layoutSpread(run, 90 + i);
      out.push({ year: run.year, bot: s.bot / s.median, best: s.best / s.median });
    });
  }
  return out;
}

if (process.argv.includes('--worker')) {
  process.on('message', (m: { cell: Cell; n: number }) => {
    if (m.cell.p === 'spread') process.send!({ key: key(m.cell), spread: spreads(m.cell.e, Math.max(6, Math.round(m.n / 12)), m.cell.diff) });
    else if (m.cell.p.startsWith('layout:')) {
      const w = wonIslands(m.cell.e, POLICIES[m.cell.p.slice(7)]!, m.n, m.cell.diff);
      process.send!({ key: key(m.cell), converge: converge(w.sigs) });
    } else if (m.cell.p.startsWith('delta:')) process.send!({ key: key(m.cell), deltas: hoverDeltas(m.cell.e, POLICIES[m.cell.p.slice(6)]!, Math.max(8, Math.round(m.n / 8)), m.cell.diff) });
    else {
      const [p, tweak] = m.cell.p.split('@');
      const undo = tweak !== undefined ? TWEAK[tweak]!() : undefined;
      const s = summarize(runs(m.cell.e, POLICIES[p!]!, m.cell.n ?? m.n, m.cell.diff));
      undo?.();
      process.send!({ key: key(m.cell), s });
    }
  });
} else {
  const args = process.argv.slice(2);
  const n = Number(args.find((a) => /^\d+$/.test(a)) ?? 200);
  const only = args.includes('--only') ? args[args.indexOf('--only') + 1]!.toUpperCase() : '';
  const jobs = Math.max(1, Number(args.includes('--jobs') ? args[args.indexOf('--jobs') + 1] : Math.min(8, cpus().length - 1)));
  const want = (x: string): boolean => only === '' || only.includes(x);
  const cells: Cell[] = [];
  const need = (p: string, diff = 0, runsPer?: number): void => {
    for (const e of EMPIRES) if (!cells.some((c) => c.e === e && c.p === p && c.diff === diff)) cells.push({ e, p, diff, ...(runsPer !== undefined ? { n: runsPer } : {}) });
  };
  /** 对照用的格子跑一半的局数 */
  const half = Math.max(20, Math.round(n / 2));
  if (want('A') || want('C') || want('F') || want('G')) for (const p of ['greedy', 'casual', 'random', 'nothing']) need(p);
  if (want('B')) { need('greedy', 1); for (let d = 1; d < DIFFICULTY.length; d++) need('combo', d); }
  if (want('C')) need('combo');
  if (want('D')) { need('spread', 0); need('spread', 1); need('combo', 1); }
  // E、H 在神王难度下比：标准难度下认真摆的机器人各种打法都是百分之百，分不出高下
  if (want('E')) for (const p of ['combo', 'cArmy', 'cOracle', 'cGold']) need(p, 1);
  if (want('F')) need('gold');
  if (want('H')) { need('greedy'); for (const p of ['combo', 'cStrongest', 'cWeakest', 'cNomiracle']) need(p, 1); }
  if (want('I')) { need('greedy'); need('nodemolish'); need('combo', 1); need('cNodemolish', 1); }
  if (want('J')) { need('casual'); need('greedy'); need('combo', 1); need('casual@nograde'); need('greedy@nograde'); need('combo@nograde', 1, half); need('casual@norecipe'); need('combo@norecipe', 1, half); }
  if (want('K')) { need('casual'); need('combo', 1); for (const t of ['own', 'short']) { need(`casual@${t}`); need(`combo@${t}`, 1, half); } }

  if (want('M')) { need('layout:greedy', 0); need('layout:combo', 1); }
  if (want('N')) { need('delta:greedy', 0); need('delta:combo', 1); }

  const out = new Map<string, Summary>();
  const spreadOut = new Map<string, Spread[]>();
  const convOut = new Map<string, Converge>();
  const deltaOut = new Map<string, number[]>();
  const t0 = Date.now();
  if (cells.length > 0) await new Promise<void>((done) => {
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
      w.on('message', (m: { key: string; s?: Summary; spread?: Spread[]; converge?: Converge; deltas?: number[] }) => {
        if (m.s !== undefined) out.set(m.key, m.s);
        if (m.spread !== undefined) spreadOut.set(m.key, m.spread);
        if (m.converge !== undefined) convOut.set(m.key, m.converge);
        if (m.deltas !== undefined) deltaOut.set(m.key, m.deltas);
        feed();
      });
      feed();
    }
  });
  const S = (e: Empire, p: string, diff = 0): Summary => out.get(key({ e, p, diff }))!;
  const pct = (x: number): string => (Number.isFinite(x) ? `${(x * 100).toFixed(0)}%` : '—').padStart(4);
  const f1 = (x: number): string => (Number.isFinite(x) ? x.toFixed(1) : '—').padStart(5);
  const name = (e: Empire): string => EMPIRE[e].short.padEnd(5, '　');
  const all = (p: string, pick: (s: Summary) => number, diff = 0): number => EMPIRES.reduce((a, e) => a + pick(S(e, p, diff)), 0) / EMPIRES.length;
  console.log(`每格 ${n} 局，${cells.length} 格，${jobs} 个进程，${((Date.now() - t0) / 1000).toFixed(0)} 秒。难度 0 = 标准，1 = 神王。胜率的抽样误差约 ±${(100 * Math.sqrt(0.25 / n) * 2).toFixed(0)} 个点（95%）。`);

  if (want('A')) {
    console.log('\n== A 标准难度：摆得好不好有区别（验收 1）==');
    console.log('机器人：认真摆 = 每张牌挑分数最高的格子和朝向、会换牌、挑最划算的升级、岛摆满了会拆一座换上更好的、先打「打得过的里头最强的」；随手摆 = 每张牌随便指三格、照预览挑战力最高的，不换牌不合并不拆，钱够两倍才随便升一座；');
    console.log('        乱摆 = 随便一格、随便一个朝向；不建 = 一张牌不放。后三种每年都挑最弱的对手打。');
    console.log('帝国      认真摆  随手摆  乱摆  不建 | 随手摆：头三场至少赢两场的局  赢的局里平均输几场  赢的仗里险胜');
    for (const e of EMPIRES) {
      const c = S(e, 'casual');
      console.log(`${name(e)}   ${pct(S(e, 'greedy').win)}   ${pct(c.win)}   ${pct(S(e, 'random').win)}  ${pct(S(e, 'nothing').win)} |          ${pct(c.early)}                    ${f1(c.lossesInWins)}             ${pct(c.close)}`);
    }
    console.log(`四个帝国合计：认真摆 ${pct(all('greedy', (s) => s.win))}，随手摆 ${pct(all('casual', (s) => s.win))}，乱摆 ${pct(all('random', (s) => s.win))}，不建 ${pct(all('nothing', (s) => s.win))}；随手摆头三场至少赢两场 ${pct(all('casual', (s) => s.early))}`);
  }
  if (want('B')) {
    console.log('\n== B 神王难度和往上的梯子（验收 2）==');
    console.log(`会调阵 = 认真摆，外加每年开战前把岛重排一遍：能涨分的合并都并上，照着拖拽预览反复挑涨分最多的一步挪（搬到空地或两座互换，不花钱），到不涨为止；再把有朝向的建筑对一遍。神王难度下一局平均挪 ${f1(all('combo', (s) => s.counts[3]!, 1)).trim()} 步。`);
    console.log(`帝国      神王：认真摆  会调阵 | 会调阵在更高的档：${DIFFICULTY.slice(2).map((d) => d.name).join('  ')}`);
    for (const e of EMPIRES) console.log(`${name(e)}       ${pct(S(e, 'greedy', 1).win)}     ${pct(S(e, 'combo', 1).win)}  |                      ${DIFFICULTY.slice(2).map((_, k) => pct(S(e, 'combo', k + 2).win)).join('     ')}`);
    console.log(`四个帝国合计：神王 认真摆 ${pct(all('greedy', (s) => s.win, 1))}，会调阵 ${pct(all('combo', (s) => s.win, 1))}`);
  }
  if (want('C')) {
    console.log('\n== C 连锁有多大、会不会停（验收 3；标准难度）==');
    console.log(`硬上限：一座建筑一次仪式最多被激活 ${MAX_ACTS} 次，充能封顶 ${TUNE.chargeCap}。`);
    console.log('打法      有建筑的格子里被点到的  每座平均被点几次 | 所有局里见过的最大：单座被点  波数  送到的脉冲数');
    for (const p of ['random', 'casual', 'greedy', 'combo']) {
      console.log(`${POLICIES[p]!.name.padEnd(12, '　')}     ${pct(all(p, (s) => s.litShare))}              ${f1(all(p, (s) => s.actsPer))}        |                      ${Math.max(...EMPIRES.map((e) => S(e, p).maxActs))}     ${String(Math.max(...EMPIRES.map((e) => S(e, p).maxWaves))).padStart(3)}     ${String(Math.max(...EMPIRES.map((e) => S(e, p).maxPulses))).padStart(4)}`);
    }
    // 同一个种子再跑一遍，逐场比
    let same = true;
    for (const e of EMPIRES) for (let i = 0; i < 6; i++) if (JSON.stringify(playRun(31 + i * 977, e, 1, COMBO)) !== JSON.stringify(playRun(31 + i * 977, e, 1, COMBO))) same = false;
    console.log(`确定性：24 局（四个帝国 × 6 个种子，神王、会调阵）各跑两遍，逐场的时长、战力、连锁数 ${same ? '完全一致' : '不一致！'}`);
  }
  if (want('D')) {
    console.log('\n== D 同一批建筑换个摆法差多少（验收 4）==');
    console.log('取"会调阵"的机器人在第 4、8、12 年的岛：同样的建筑、同样开出来的地，随便重摆 30 次取中位；再从机器人的摆法出发爬山 220 步找最强的。');
    console.log('难度  年份   机器人的摆法 ÷ 随便摆的中位   爬山最强 ÷ 中位（平均）  （最大）   样本');
    let worst = 0;
    for (const d of [0, 1]) for (const y of [4, 8, 12]) {
      const sp = EMPIRES.flatMap((e) => spreadOut.get(key({ e, p: 'spread', diff: d })) ?? []).filter((x) => x.year === y);
      if (sp.length === 0) continue;
      const m = (pick: (x: Spread) => number): number => sp.reduce((a, x) => a + pick(x), 0) / sp.length;
      const mx = Math.max(...sp.map((x) => x.best));
      worst = Math.max(worst, mx);
      console.log(`${DIFFICULTY[d]!.name.padEnd(3, '　')}  第 ${String(y).padStart(2)} 年          ${m((x) => x.bot).toFixed(2)}                       ${m((x) => x.best).toFixed(2)}             ${mx.toFixed(2)}     ${sp.length}`);
    }
    // 这张表是拿战力估值量的。M3 上线后估值重标过（各分项的权重变了），量出来的摆法差距跟着变大：界从 3.5 放到 4；
    // M4 的配方奖励（主角建筑的产出 ×1.6）让摆对和没摆对差得更开，量出来最大 4.36：界再放到 4.5（量完之后定的）
    const BOUND = 4.5;
    console.log(`定的界：最强的摆法不超过随便摆的中位的 ${BOUND} 倍（估值重标之前是 3.5）。见过的最大是 ${worst.toFixed(2)} 倍：${worst <= BOUND ? '在界内' : '超了！'}`);
    console.log(`神王难度下"会调阵"的胜率：${EMPIRES.map((e) => `${EMPIRE[e].short} ${pct(S(e, 'combo', 1).win)}`).join('，')}。`);
  }
  if (want('E')) {
    console.log('\n== E 神格阶不压倒一切（验收 5；神王难度、会调阵的机器人换三组权重——标准难度下这几种打法都是百分之百，分不出来）==');
    console.log('帝国      均衡   只看战力  神谕优先  金币优先 | 神谕优先 − 其余最好的 | 均衡：飞升到二阶、三阶平均在第几年（到了三阶的局）');
    for (const e of EMPIRES) {
      const w = (p: string): number => S(e, p, 1).win;
      const others = Math.max(w('combo'), w('cArmy'), w('cGold'));
      const g = S(e, 'combo', 1);
      console.log(`${name(e)}  ${pct(w('combo'))}    ${pct(w('cArmy'))}     ${pct(w('cOracle'))}     ${pct(w('cGold'))}  |        ${((w('cOracle') - others) * 100).toFixed(0).padStart(4)} 点        |        ${f1(g.tier2Year)}   ${f1(g.tier3Year)}（${pct(g.tier3Share)}）`);
    }
    // 跨阶：同样 12 个步兵，高一阶、高两阶顶多少个凡人步兵（对决量出来的）
    const line = (count: number): Squad => ({ kind: 'line', count, hp: 1, dmg: 1, rate: 1, armor: 0, shield: 0, traits: { ...NO_TRAITS }, opener: 0, from: 1, surge: false });
    const army = (k: number): Eval => ({ cascade: { acts: [], charge: [], pulses: [], waves: 0, walls: [], links: [], rays: [] }, stats: [], gold: 0, oracle: 0, squads: [line(k)], towers: [], pyramids: [], bolts: [], calendars: [], altars: [], triggers: new Array(19).fill(null), miracleRate: 0, bountyCap: 0, power: 0, units: 0, recipes: [] });
    const equal = (tier: number): number => {
      let lo = 1, hi = 80;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        let w = 0;
        for (let i = 0; i < 60; i++) {
          const b = createBattle({ ev: army(12), empire: 'qin', tier, stat: 1 }, { ev: army(mid), empire: 'qin', tier: 1, stat: 1 }, 1000 + i * 77, {});
          b.auto = [false, false];
          runBattle(b);
          if (b.winner === 0) w++;
        }
        if (w > 30) lo = mid;
        else hi = mid;
      }
      return (lo + hi) / 2;
    };
    const base = equal(1);
    console.log(`跨阶的战力比（对决量的）：12 个步兵，第二阶的顶 ${(equal(2) / base).toFixed(2)} 倍凡人，第三阶的顶 ${(equal(3) / base).toFixed(2)} 倍（血量、伤害倍数 ${TUNE.tierStat.join(' / ')}）。`);
  }
  if (want('F')) {
    console.log('\n== F 一仗打多久、经济有没有上限（验收 6；标准难度，1× 速度下的秒数）==');
    console.log(`硬上限：可建 18 格 × 每格 3 级；每年抽 ${TUNE.drawPerYear} 张、换牌不限次数（一年之内越换越贵）；一边上场最多 ${TUNE.sideCap} 个兵（再多就合并）；商栈的击杀进账每场封顶；援军不超过原队四成。`);
    console.log('帝国      认真摆：全部的中位  势均力敌（战力比 0.8–1.25）的中位  第 2 年之后不到 5 秒打完的 | 随手摆：势均力敌的中位');
    for (const e of EMPIRES) {
      const s = S(e, 'greedy'), c = S(e, 'casual');
      console.log(`${name(e)}        ${f1(s.medianSeconds)}                ${f1(s.matchedSeconds)}                        ${pct(s.quick)}             |        ${f1(c.matchedSeconds)}`);
    }
    console.log('帝国      打法      胜率 | 最后一年：年收入  兵数  战力  手里的金币 | 所有局里见过的最大：年收入  兵数  战力');
    for (const e of EMPIRES) for (const p of ['gold', 'greedy']) {
      const s = S(e, p);
      console.log(`${name(e)}  ${(p === 'gold' ? '金币优先' : '认真摆').padEnd(4, '　')}  ${pct(s.win)} |          ${s.lastIncome.toFixed(0).padStart(5)} ${s.lastUnits.toFixed(0).padStart(6)} ${s.lastPower.toFixed(0).padStart(6)}   ${s.lastGold.toFixed(0).padStart(6)}    |                 ${s.maxIncome.toFixed(0).padStart(6)} ${s.maxUnits.toFixed(0).padStart(6)} ${s.maxPower.toFixed(0).padStart(6)}`);
    }
  }
  if (want('G')) {
    console.log('\n== G 界面上的"战力"准不准（标准难度，认真摆 + 随手摆 + 乱摆的所有仗）==');
    console.log('三种打法的仗合在一起、按场数算（认真摆在标准难度下几乎没有势均力敌的仗，分开算再平均会被那几场带偏）。括号里是 0.9–1.1 那一档有多少场。');
    console.log('帝国      己方战力 ÷ 对手战力：<0.7   0.7–0.9   0.9–1.1   1.1–1.4   >1.4   的仗的胜率');
    for (const e of EMPIRES) {
      const rows = ['greedy', 'casual', 'random'].map((p) => S(e, p));
      const n = [0, 1, 2, 3, 4].map((k) => rows.reduce((a, r) => a + r.ratioN[k]!, 0));
      const pooled = [0, 1, 2, 3, 4].map((k) => (n[k]! < 20 ? NaN : rows.reduce((a, r) => a + r.ratioWon[k]!, 0) / n[k]!));
      console.log(`${name(e)}                      ${pooled.map(pct).join('      ')}   （${n[2]} 场）`);
    }
  }
  if (want('H')) {
    console.log('\n== H 一局多长（标准难度，认真摆）；先打谁、神迹值多少（神王难度，会调阵）==');
    console.log('机器人平常挑对手的办法：打得过的里头挑最强的（战力比 1.25 以上），都打不过就挑最弱的。');
    console.log('帝国      标准：一局打几仗   仗一共打多少分钟（1×） | 神王：专挑最强的打   专挑最弱的打   不放神迹   （对照：会调阵）');
    for (const e of EMPIRES) {
      const s = S(e, 'greedy');
      console.log(`${name(e)}          ${f1(s.fights)}          ${f1((s.fights * s.medianSeconds) / 60)}            |            ${pct(S(e, 'cStrongest', 1).win)}          ${pct(S(e, 'cWeakest', 1).win)}        ${pct(S(e, 'cNomiracle', 1).win)}        （${pct(S(e, 'combo', 1).win)}）`);
    }
  }
  if (want('I')) {
    console.log('\n== I 岛什么时候摆满、升满，钱花没花掉（标准难度，认真摆；摆满 = 四段外圈都开了、没有一块空地）==');
    const yr = (x: number): string => (Number.isFinite(x) ? `第 ${String(x).padStart(2)} 年` : '  没满 ');
    const g3 = (a: number[]): string => a.map((x) => (Number.isFinite(x) ? x.toFixed(0) : '—').padStart(4)).join(' ');
    const p3 = (a: number[]): string => a.map(pct).join(' ');
    console.log('帝国      摆满的那一年（中位）  三级建筑占几成：第 6 / 9 / 12 年  第 10 年之前整座岛升满的局  打完之前升满过的局 | 手里的金币（中位）：第 6 / 9 / 12 年  总进账里花掉的');
    for (const e of EMPIRES) {
      const s = S(e, 'greedy');
      console.log(`${name(e)}       ${yr(s.fullYear)}                 ${p3(s.l3At)}                 ${pct(s.maxedEarly)}                    ${pct(s.maxedEver)}        |              ${g3(s.goldAt)}                 ${pct(s.spent)}`);
    }
    // 改之前的数：M2 首发版（三张牌叠到三级、每年最多换两次牌、不能拆）用同一套量法、同样每格 400 局量的
    console.log('改之前（M2 首发版：三张牌叠到三级、每年最多换两次牌、不能拆；同一套量法，每格 400 局）：');
    const BEFORE: Record<Empire, [number, number[], number, number, number[], number]> = {
      egypt: [5, [0.54, 0.98, 1], 0.75, 0.98, [31, 193, 656], 0.47],
      aztec: [5, [0.56, 0.98, 1], 0.8, 0.96, [26, 207, 698], 0.46],
      qin: [5, [0.57, 0.98, 1], 0.75, 0.97, [28, 221, 712], 0.46],
      greece: [5, [0.56, 0.98, 1], 0.79, 0.98, [26, 208, 700], 0.47],
    };
    for (const e of EMPIRES) {
      const b = BEFORE[e];
      console.log(`${name(e)}       ${yr(b[0])}                 ${p3(b[1])}                 ${pct(b[2])}                    ${pct(b[3])}        |              ${g3(b[4])}                 ${pct(b[5])}`);
    }
    console.log(`目标：第 10 年之前整座岛升满的局不到 10%（现在最多 ${pct(Math.max(...EMPIRES.map((e) => S(e, 'greedy').maxedEarly)))}）；最后一年手里金币的中位不到 200（现在最多 ${Math.max(...EMPIRES.map((e) => S(e, 'greedy').goldAt[2]!)).toFixed(0)}）。`);
    console.log('钱花在哪（认真摆，一局平均）：');
    console.log('帝国      总进账   换牌花的（几次）   花金币升级（几级）   扩地   拆了几座');
    for (const e of EMPIRES) {
      const s = S(e, 'greedy');
      console.log(`${name(e)}  ${s.earned.toFixed(0).padStart(6)}     ${s.spend[0]!.toFixed(0).padStart(5)}（${s.counts[0]!.toFixed(1).padStart(4)}）        ${s.spend[1]!.toFixed(0).padStart(5)}（${s.counts[1]!.toFixed(1).padStart(4)}）     ${s.spend[2]!.toFixed(0).padStart(5)}      ${s.counts[2]!.toFixed(1).padStart(4)}`);
    }
    console.log('拆除值多少（同一个机器人，会拆 − 不拆；不拆的那个岛摆满之后放不下的牌只能卖。标准难度用认真摆，神王难度用会调阵）：');
    console.log('帝国      标准：会拆   不拆    差 | 神王：会拆   不拆    差 | 不拆的机器人（标准）：最后一年手里的金币（中位）  第 10 年之前升满的局');
    for (const e of EMPIRES) {
      const a = S(e, 'greedy'), b = S(e, 'nodemolish'), c = S(e, 'combo', 1), d = S(e, 'cNodemolish', 1);
      console.log(`${name(e)}       ${pct(a.win)}   ${pct(b.win)}  ${((a.win - b.win) * 100).toFixed(0).padStart(3)} 点 |      ${pct(c.win)}   ${pct(d.win)}  ${((c.win - d.win) * 100).toFixed(0).padStart(3)} 点 |                        ${b.goldAt[2]!.toFixed(0).padStart(5)}                              ${pct(b.maxedEarly)}`);
    }
    console.log(`四个帝国合计：标准 ${((all('greedy', (s) => s.win) - all('nodemolish', (s) => s.win)) * 100).toFixed(0)} 点，神王 ${((all('combo', (s) => s.win, 1) - all('cNodemolish', (s) => s.win, 1)) * 100).toFixed(0)} 点。`);
  }
  if (want('J')) {
    console.log('\n== J 别国的牌用上了没有、配方成了几套、战果怎么分级（随手摆、认真摆在标准难度；会调阵在神王难度）==');
    const rows: [string, string, number][] = [['随手摆（标准）', 'casual', 0], ['认真摆（标准）', 'greedy', 0], ['会调阵（神王）', 'combo', 1]];
    const f = (x: number): string => (Number.isFinite(x) ? x.toFixed(1) : '—').padStart(4);
    console.log('打法            岛上别国的专属建筑平均几座：第 3 / 6 / 9 / 12 年   第 12 年一座都没有的局 | 至少成过一套配方的局  一局平均成几套 | 赢的仗：大胜 / 胜 / 险胜   输的仗里惜败');
    for (const [label, p, d] of rows) {
      console.log(`${label.padEnd(8, '　')}          ${[0, 1, 2, 3].map((k) => f(all(p, (s) => s.foreignAt[k]!, d))).join(' ')}                    ${pct(all(p, (s) => s.foreignNone12, d))}         |        ${pct(all(p, (s) => s.recipeAny, d))}            ${f(all(p, (s) => s.recipeKinds, d))}      |      ${[0, 1, 2].map((k) => pct(all(p, (s) => s.grades[k]!, d))).join(' / ')}        ${pct(all(p, (s) => s.nearShare, d))}`);
    }
    // 改之前的数：上一版（战利品战后才掷、没有配方册、没有战果分级）用同样的量法量的，每种打法 240 局（四个帝国各 60）
    console.log('改之前（上一版：战利品战后才掷、没有配方、没有战果分级；同样的量法，每种打法 240 局）：');
    console.log('随手摆（标准）           1.5  2.8  2.9  2.9                      1%');
    console.log('认真摆（标准）           0.9  1.8  1.6  1.3                     22%');
    console.log('会调阵（神王）           0.6  1.6  1.6  1.4                     19%');
    console.log('各套配方成过的局占多少：');
    console.log(`配方        ${rows.map(([label]) => label).join('  ')}`);
    for (const r of RECIPES) console.log(`${r.name.padEnd(6, '　')}        ${rows.map(([, p, d]) => pct(all(p, (s) => s.recipeShare[r.key] ?? 0, d))).join('            ')}`);
    console.log('战果分级值多少（同一个机器人，开着 − 关掉；关掉 = 大胜没有加赠、惜败的抚恤照常；会调阵那两格各跑一半的局数）：');
    console.log('帝国      标准·随手摆：开   关    差 | 标准·认真摆：开   关    差 | 神王·会调阵：开   关    差');
    const pair = (e: Empire, p: string, d: number, tw: string): string => { const a = S(e, p, d).win, b = S(e, `${p}@${tw}`, d).win; return `${pct(a)} ${pct(b)} ${((a - b) * 100).toFixed(0).padStart(3)} 点`; };
    for (const e of EMPIRES) console.log(`${name(e)}            ${pair(e, 'casual', 0, 'nograde')} |            ${pair(e, 'greedy', 0, 'nograde')} |            ${pair(e, 'combo', 1, 'nograde')}`);
    const diffOf = (p: string, d: number, tw: string): string => ((all(p, (s) => s.win, d) - all(`${p}@${tw}`, (s) => s.win, d)) * 100).toFixed(0);
    console.log(`四个帝国合计：随手摆 ${diffOf('casual', 0, 'nograde')} 点，认真摆 ${diffOf('greedy', 0, 'nograde')} 点，会调阵（神王）${diffOf('combo', 1, 'nograde')} 点。`);
    console.log(`配方成了的奖励值多少（开着 − 关掉；关掉 = 配方成了主角建筑的产出不乘 ${TUNE.recipeBoost}）：随手摆（标准）${diffOf('casual', 0, 'norecipe')} 点，会调阵（神王）${diffOf('combo', 1, 'norecipe')} 点。`);
  }
  if (want('K')) {
    console.log('\n== K 四国地形配比的试验（只在模拟里，游戏里没有上；圣山谁都是三座，内圈不动，只改外圈十格）==');
    console.log('own = 每座岛多给自己专属牌亲和的地形（埃及河谷 4 格；阿兹特克密林、火山各 3；大秦密林、铜矿各 3）；short = 缺自己亲和的、多给别国亲和的（埃及外圈没有河谷）。');
    console.log('古希腊专属牌的亲和只有圣山，两种配法下它自己的岛不变（变的是它的三个对手的岛）。神王那几格各跑一半的局数。');
    console.log('帝国      标准·随手摆 胜率：现在  own  short | 神王·会调阵 胜率：现在  own  short | 第 9 年岛上别国建筑（神王·会调阵）：现在  own  short');
    for (const e of EMPIRES) {
      const w = (p: string, d: number): string => ['', '@own', '@short'].map((t) => pct(S(e, p + t, d).win)).join('  ');
      console.log(`${name(e)}                     ${w('casual', 0)} |                    ${w('combo', 1)} |                                   ${['', '@own', '@short'].map((t) => S(e, 'combo' + t, 1).foreignAt[2]!.toFixed(1).padStart(4)).join('  ')}`);
    }
    const aw = (p: string, d: number): string => ['', '@own', '@short'].map((t) => pct(all(p + t, (s) => s.win, d))).join('  ');
    console.log(`四个帝国合计                 ${aw('casual', 0)} |                    ${aw('combo', 1)} |                                   ${['', '@own', '@short'].map((t) => all('combo' + t, (s) => s.foreignAt[2]!, 1).toFixed(1).padStart(4)).join('  ')}`);
  }
  if (want('L')) {
    console.log('\n== L 每套配方值多少（每套一座标准的岛：配方要的那几样 + 一座二级农庄 + 一两座校场；"大一点的岛"再加三座二级校场、一座二级箭楼）==');
    console.log('值不值得凑 = 摆成了的最强摆法，对"把配方里别国的那几样换成校场"之后的最强摆法（去拿别国的牌，比多摆一座普通兵营强多少）；');
    console.log('关系要不要紧 = 同样这几座建筑，摆成了的最强摆法，对不成这套配方的最强摆法。摆法是搜出来的；"对打"是两种摆法真打 80 场、成了的赢几成。');
    console.log(`配方成了主角建筑的产出 ×${TUNE.recipeBoost}（双羽蛇另外不用分祭品）。括号里是把这一份关掉之后的数：光靠牌本来的搭配。`);
    console.log('配方        小岛·值不值得凑：战力  对打      关系要不要紧：战力  对打 | 大一点的岛·值不值得凑：战力  对打      关系要不要紧：战力  对打');
    const T = TUNE as unknown as Record<string, number>;
    const boost = T.recipeBoost!;
    for (const r of RECIPES) {
      const cell = (big: boolean): string => {
        const on = recipeValue(r.key, big);
        T.recipeBoost = 1;
        const off = recipeValue(r.key, big);
        T.recipeBoost = boost;
        const one = (a: { power: number; gold: number; duel: number }, b: { power: number; gold: number; duel: number }): string =>
          r.key === 'bazaar' ? `金币 ×${a.gold.toFixed(2)}（×${b.gold.toFixed(2)}）   —      ` : `×${a.power.toFixed(2)}（×${b.power.toFixed(2)}） ${pct(a.duel)}（${pct(b.duel)}）`;
        return `${one(on.worth, off.worth)}      ${one(on.relation, off.relation)}`;
      };
      console.log(`${r.name.padEnd(6, '　')}      ${cell(false)} |      ${cell(true)}`);
    }
  }
  if (want('M')) {
    console.log('\n== M 赢下来的岛收敛到几种摆法（只在模拟里量；不改规则）==');
    console.log('取每一局最后一仗开打前的岛，只看赢了的局。两个指纹都不看转了多少度、镜像没有、地形怎么摆、建筑几级：');
    console.log('  建筑清单 = 岛上每种建筑几座（不含王城）；相邻关系 = 岛上哪两种建筑挨着（一对只记一次）。');
    console.log('  一样几成 = 随便两座赢下来的岛，清单（或相邻关系）有几成是相同的（交 ÷ 并）。括号里是把局按单双号分成两半各量一遍的数。');
    console.log('帝国 · 打法（难度）          赢的局 | 建筑清单：不同的  最常见一种  前三种  一样几成（两半）        | 相邻关系：不同的  最常见一种  一样几成（两半）');
    const p2 = (x: number): string => (Number.isFinite(x) ? `${(x * 100).toFixed(0)}%` : '—');
    for (const [label, p, d] of [['认真摆（标准）', 'layout:greedy', 0], ['会调阵（神王）', 'layout:combo', 1]] as const) {
      for (const e of EMPIRES) {
        const c = convOut.get(key({ e, p, diff: d }))!;
        console.log(`${name(e)} ${label}   ${String(c.won).padStart(4)} / ${n} |        ${String(c.comp.distinct).padStart(4)}        ${p2(c.comp.top1).padStart(4)}     ${p2(c.comp.top3).padStart(4)}（${p2(c.halves.compTop3[0])} / ${p2(c.halves.compTop3[1])}）   ${p2(c.comp.alike).padStart(4)}（${p2(c.halves.compAlike[0])} / ${p2(c.halves.compAlike[1])}） |        ${String(c.adj.distinct).padStart(4)}        ${p2(c.adj.top1).padStart(4)}     ${p2(c.adj.alike).padStart(4)}（${p2(c.halves.adjAlike[0])} / ${p2(c.halves.adjAlike[1])}）`);
      }
    }
    console.log('九成以上赢下来的岛上都有的建筑；八成以上都有的相邻关系：');
    for (const [label, p, d] of [['认真摆（标准）', 'layout:greedy', 0], ['会调阵（神王）', 'layout:combo', 1]] as const) {
      for (const e of EMPIRES) {
        const c = convOut.get(key({ e, p, diff: d }))!;
        console.log(`${name(e)} ${label}  都有：${c.always.join('、') || '（没有）'}`);
        console.log(`${''.padEnd(5, '　')} ${''.padEnd(7, '　')}  挨着：${c.pairs.join('、') || '（没有）'}`);
      }
    }
  }
  if (want('N')) {
    console.log('\n== N 试放一张牌，战力涨（跌）现在的百分之几（界面上的三档箭头照这个划线）==');
    console.log('机器人每年摆完牌、开打之前，再从牌堆里抽三张，每张在能放的格子上挨个试放（有朝向的取最好的朝向，和界面的预览一样）；不到 1 点的不算。');
    const q = (a: number[], f: number): number => (a.length === 0 ? NaN : a[Math.min(a.length - 1, Math.floor(a.length * f))]!);
    const row = (label: string, list: number[]): void => {
      const up = list.filter((x) => x > 0).sort((a, b) => a - b), down = list.filter((x) => x < 0).map((x) => -x).sort((a, b) => a - b);
      const pc = (x: number): string => (Number.isFinite(x) ? `${(x * 100).toFixed(1)}%` : '—').padStart(6);
      const band = (lo: number, hi: number): string => `${((up.filter((x) => x >= lo && x < hi).length / Math.max(1, up.length)) * 100).toFixed(0)}%`.padStart(4);
      console.log(`${label.padEnd(9, '　')} ${String(list.length).padStart(7)}   ${((up.length / Math.max(1, list.length)) * 100).toFixed(0).padStart(3)}%   ${pc(q(up, 1 / 3))} ${pc(q(up, 0.5))} ${pc(q(up, 2 / 3))} ${pc(q(up, 0.9))}   ${band(0, POWER_STEPS[0])} ${band(POWER_STEPS[0], POWER_STEPS[1])} ${band(POWER_STEPS[1], 99)}   ${pc(q(down, 0.5))}`);
    };
    console.log('打法（难度）        试放次数  会涨的   涨幅：三分之一处  中位  三分之二处  九成处   落在 ▲ / ▲▲ / ▲▲▲ 的各占   会跌的：中位');
    const all0 = EMPIRES.flatMap((e) => deltaOut.get(key({ e, p: 'delta:greedy', diff: 0 })) ?? []);
    const all1 = EMPIRES.flatMap((e) => deltaOut.get(key({ e, p: 'delta:combo', diff: 1 })) ?? []);
    row('认真摆（标准）', all0);
    row('会调阵（神王）', all1);
    row('合计', [...all0, ...all1]);
    console.log(`界面上的两条线：涨（跌）不到 ${POWER_STEPS[0] * 100}% 一个箭头，${POWER_STEPS[0] * 100}%–${POWER_STEPS[1] * 100}% 两个，${POWER_STEPS[1] * 100}% 以上三个（packages/game/src/hud.ts 的 POWER_STEPS）。`);
  }
}
