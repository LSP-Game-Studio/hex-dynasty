// 看动作：起一仗，机位凑近战线，连着截十几帧（每帧隔 70 毫秒上下），看出手、挨打、倒地是不是连着的。不做断言。
// 用法：node apps/web/qa/motion.mjs [帝国] [--size 1600x900] [--zoom 3] [--years 5] [--frames 12] [--out 目录]
import { copyFileSync, mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { sleep, start } from './lib.mjs';

const argv = process.argv.slice(2);
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const empire = argv.find((a) => ['egypt', 'aztec', 'qin', 'greece'].includes(a)) ?? 'greece';
const [width, height] = arg('--size', '1600x900').split('x').map(Number);
const zoom = Number(arg('--zoom', '3'));
const years = Number(arg('--years', '5'));
const frames = Number(arg('--frames', '12'));
const wait = Number(arg('--wait', '2600'));
const outArg = arg('--out', null);
const q = await start({ width, height });
try {
  await q.open('fresh=1&mute=1&seed=11');
  await q.click(`emp-${empire}`, 400);
  await q.startRun(1000);
  await q.cheat('grow', years);
  await sleep(600);
  await q.key('Space', 400);
  await q.waitFor(() => window.__game.state().screen === 'battle', 30000);
  // 等两军接上：找两边最靠前的兵中间那一点
  await sleep(wait);
  const mid = await q.page.evaluate(() => {
    const b = window.__game.battle();
    const xs = [0, 1].map((s) => b.units.filter((u) => u.alive && u.side === s && !u.ranged).map((u) => u.x));
    const z = b.units.filter((u) => u.alive && !u.ranged).map((u) => u.z).sort((a, c) => a - c);
    return { x: (Math.max(...xs[0]) + Math.min(...xs[1])) / 2, z: z[Math.floor(z.length / 2)] ?? 0 };
  });
  await q.cheat('closeUp', zoom, mid.x, mid.z);
  // 放慢到二十分之一：截一张图要几百毫秒，放慢了相邻两张才只隔几十毫秒的战场时间
  await q.cheat("pace", 0.15);
  await sleep(300);
  for (let i = 0; i < frames; i++) {
    const t = await q.page.evaluate(() => window.__game.battle()?.t ?? -1);
    await q.shot(`motion-${empire}-${String(i).padStart(2, '0')}`);
    console.log(`第 ${i} 张：战场 ${t.toFixed(2)} 秒`);
  }
  await q.cheat('pace', 1);
  console.log(JSON.stringify(await q.page.evaluate(() => window.__game.perf())));
  console.log(q.problems.length === 0 ? '控制台没有报错' : `有报错：\n${q.problems.join('\n')}`);
  if (outArg !== null) {
    mkdirSync(outArg, { recursive: true });
    for (const f of q.shots) copyFileSync(f, join(outArg, basename(f)));
  }
} finally {
  await q.close();
}
