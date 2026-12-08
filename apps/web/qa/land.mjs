// 看沙盘：起游戏，把板从各个机位各截一张，不做断言。调地形和摆件时反复跑它。
//   全景（高处俯视整块板）、斜看、建造、侦察三座敌城；三条大道各一张空的（顺着大道看过去）、出营列阵的三拍、开战。
// 用法：node apps/web/qa/land.mjs [帝国] [--size 1600x900] [--out 目录] [--quick]（--quick 只截全景和建造）
import { copyFileSync, mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { sleep, start } from './lib.mjs';

const argv = process.argv.slice(2);
const empire = argv.find((a) => ['egypt', 'aztec', 'qin', 'greece'].includes(a)) ?? 'egypt';
const sizeArg = argv.includes('--size') ? argv[argv.indexOf('--size') + 1] : '1600x900';
const out = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : null;
const quick = argv.includes('--quick');
const [width, height] = sizeArg.split('x').map(Number);
const q = await start({ width, height });
const shot = (n) => q.shot(`land-${empire}-${n}`);
const cam = (target, pitch, yaw, dist) => q.page.evaluate((t, p, y, d) => window.__game.cheat.camera(t, p, y, d), target, pitch, yaw, dist);
const R0 = 6.4, DEG = [-128, -90, -52];
const field = (k, fx, fz) => {
  const a = (DEG[k] * Math.PI) / 180, dx = Math.cos(a), dz = Math.sin(a);
  return [dx * (R0 + fx) - dz * fz, 0, dz * (R0 + fx) + dx * fz];
};
try {
  await q.open('fresh=1&mute=1&seed=11');
  await q.click(`emp-${empire}`, 500);
  await q.startRun(1200);
  await q.cheat('grow', 7);
  await q.cheat('gold', 500);
  await sleep(900);
  await q.page.mouse.move(width / 2, height - 6);
  await shot('01-build');
  await cam([0, 0, -22], 62, 0, 118);
  await sleep(700);
  await shot('02-overview');
  await cam([0, 0, -20], 32, 28, 96);
  await sleep(700);
  await shot('03-oblique');
  if (!quick) {
    for (let k = 0; k < 3; k++) {
      // 换目标再换回来：机位回到建造
      await q.click(`rival-${k}`, 300);
      await q.key('KeyS', 1400);
      await shot(`1${k}-scout`);
      await q.key('KeyS', 900);
      // 从自己城区身后顺着这条大道看过去（空的，没有兵）：路、路肩、远处的敌城和地标
      const a = (DEG[k] * Math.PI) / 180;
      const yaw = (Math.atan2(-Math.cos(a), -Math.sin(a)) * 180) / Math.PI;
      await cam(field(k, 15, 0), 40, yaw, 44);
      await sleep(700);
      await shot(`2${k}-road`);
      // 真的出营列阵：出营、推进、两军列阵各截一张；然后是开打之后的侧面机位
      await q.key('Space', 200);
      // （阵容和上一仗一样的时候这一段放得快：等"到了这一拍或者已经过了"，过了就不截）
      for (const beat of [1, 2, 3]) {
        await q.waitFor((b) => { const m = window.__game.state(); return m.musterBeat >= b || m.screen === 'battle'; }, 30000, beat);
        await sleep(beat === 3 ? 150 : 300);
        if ((await q.state()).musterBeat === beat) await shot(`3${k}-muster-${beat}`);
      }
      await q.waitFor(() => window.__game.state().screen === 'battle', 30000);
      await sleep(1800);
      await shot(`4${k}-battle`);
      await q.cheat('win');
      await q.waitFor(() => window.__game.state().screen === 'report', 40000);
      await sleep(300);
      await q.key('Enter', 600);
      let s = await q.state();
      if (s.screen === 'loot') await q.click('btn-cash', 600);
      s = await q.state();
      if (s.screen !== 'build') throw new Error(`没回到建造：${s.screen}`);
    }
  }
  console.log(JSON.stringify(await q.page.evaluate(() => window.__game.perf())));
  console.log('problems:', q.problems.length ? q.problems.join('\n') : 'none');
} catch (e) {
  console.log('LAND ERROR', e.stack || e.message);
  await shot('99-error').catch(() => {});
  console.log('problems:', q.problems.join('\n'));
}
if (out !== null) {
  mkdirSync(out, { recursive: true });
  for (const f of q.shots) copyFileSync(f, join(out, basename(f)));
}
await q.close();
