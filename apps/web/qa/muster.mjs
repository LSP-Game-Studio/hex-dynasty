// 看出营列阵：起一仗，四拍各截一两张（出营、推进、列阵、接战），再截开打几秒之后的小旗。不做断言，调列阵时反复跑它。
// 每一拍开始就把时间放慢，截的是这一拍中间的样子。
// 用法：node apps/web/qa/muster.mjs [帝国] [--size 1600x900] [--years 5] [--target 0|1|2] [--behind] [--out 目录]
import { copyFileSync, mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { sleep, start } from './lib.mjs';

const argv = process.argv.slice(2);
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const empire = argv.find((a) => ['egypt', 'aztec', 'qin', 'greece'].includes(a)) ?? 'qin';
const [width, height] = arg('--size', '1600x900').split('x').map(Number);
const years = Number(arg('--years', '5'));
const target = Number(arg('--target', '1'));
const behind = argv.includes('--behind');
const outArg = arg('--out', null);
const q = await start({ width, height });
const tag = `muster-${empire}-t${target}${behind ? '-behind' : ''}`;
const shot = (n) => q.shot(`${tag}-${n}`);
try {
  await q.open(`fresh=1&mute=1&seed=11${behind ? '&cam=behind' : ''}`);
  await q.click(`emp-${empire}`, 400);
  await q.startRun(1000);
  await q.cheat('grow', years);
  await sleep(500);
  await q.act('target', target);
  await sleep(300);
  await q.key('Space', 200);
  for (const beat of [1, 2, 3]) {
    await q.waitFor((k) => window.__game.state().musterBeat === k, 30000, beat);
    await q.cheat('pace', 0.12);
    await sleep(beat === 1 ? 2600 : 2200);
    await shot(`${beat}a-${['out', 'march', 'hold'][beat - 1]}`);
    if (beat !== 3) {
      await sleep(3400);
      await shot(`${beat}b-${['out', 'march'][beat - 1]}`);
    }
    await q.cheat('pace', 1);
  }
  await q.waitFor(() => window.__game.state().screen === 'battle', 30000);
  await q.cheat('pace', 0.12);
  await sleep(1500);
  await shot('4a-engage');
  await sleep(4000);
  await shot('4b-engage');
  await q.cheat('pace', 1);
  await sleep(3000);
  await shot('5-battle-small-flags');
  const s = await q.state();
  console.log(`旗：${s.banners.length} 面；出营列阵的快慢 ×${s.musterPace}`);
  console.log(q.problems.length === 0 ? '控制台没有报错' : `有报错：\n${q.problems.join('\n')}`);
  if (outArg !== null) {
    mkdirSync(outArg, { recursive: true });
    for (const f of q.shots) copyFileSync(f, join(outArg, basename(f)));
  }
} catch (e) {
  console.log('MUSTER ERROR', e.stack || e.message);
  await shot('99-error').catch(() => {});
} finally {
  await q.close();
}
