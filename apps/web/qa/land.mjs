// 看沙盘：起游戏，把板从各个机位各截一张，不做断言。调地形和摆件时反复跑它。
//   全景（高处俯视整块板）、建造、侦察三座敌城、三条大道各一张"从自己军队身后顺着进攻方向看"（出营的机位）和一张真的开战。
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
      // 出营的机位：自己军队的身后上方，顺着进攻方向看
      const a = (DEG[k] * Math.PI) / 180;
      const yaw = (Math.atan2(-Math.cos(a), -Math.sin(a)) * 180) / Math.PI;
      await cam(field(k, 7, 0), 45, yaw, 30);
      await sleep(700);
      await shot(`2${k}-behind`);
      await cam(field(k, 15, 0), 40, yaw, 44);
      await sleep(700);
      await shot(`3${k}-behind-wide`);
      await q.key('Space', 200);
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
