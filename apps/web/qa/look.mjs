// 看一眼画面：起游戏，走到几个要紧的画面各截一张，不做断言。调画面时反复跑它。
// 用法：node apps/web/qa/look.mjs [帝国] [--size 1600x900]
import { sleep, start } from './lib.mjs';

const argv = process.argv.slice(2);
const empire = argv.find((a) => ['egypt', 'aztec', 'qin', 'greece'].includes(a)) ?? 'egypt';
const sizeArg = argv.includes('--size') ? argv[argv.indexOf('--size') + 1] : '1600x900';
const [width, height] = sizeArg.split('x').map(Number);
const q = await start({ width, height });
const shot = (n) => q.shot(`look-${empire}-${n}`);
const st = () => q.state();
try {
  await q.open('fresh=1&mute=1&seed=11');
  await q.click(`emp-${empire}`, 500);
  await shot('01-title');
  await q.click('btn-start', 1200);
  await shot('02-build');
  // 指着一块空地：预览
  let s = await st();
  const empty = s.run.hexes.map((h, i) => (i > 0 && h.unlocked && h.card === null && h.buildable ? i : -1)).filter((i) => i > 0);
  await q.hoverHex(empty[0], 500);
  await shot('03-preview');
  for (let k = 0; k < 4; k++) {
    s = await st();
    if (s.run.hand.length === 0) break;
    const e = s.run.hexes.map((h, i) => (i > 0 && h.unlocked && h.card === null && h.buildable ? i : -1)).filter((i) => i > 0);
    if (e.length === 0) break;
    await q.clickHex(e[0], 400);
  }
  await q.page.mouse.move(40, 700);
  await sleep(600);
  await shot('04-placed');
  // 长几年：后期的岛
  await q.cheat('grow', 7);
  await q.cheat('gold', 500);
  await sleep(900);
  await shot('05-late-build');
  s = await st();
  const built = s.run.hexes.map((h, i) => (i > 0 && h.card ? i : -1)).filter((i) => i > 0);
  await q.clickHex(built[2], 500);
  await shot('06-selected');
  await q.key('Escape', 200);
  await q.key('KeyS', 1300);
  await shot('07-scout');
  await q.key('KeyS', 900);
  // 仪式和开战
  await q.key('Space', 900);
  await shot('08-ritual');
  await q.waitFor(() => window.__game.state().screen === 'battle', 20000);
  await sleep(2600);
  await shot('09-battle');
  await q.cheat('miracleReady');
  await sleep(200);
  await q.key('Space', 500);
  await shot('10-miracle');
  await sleep(5000);
  await shot('11-battle-late');
  console.log(JSON.stringify(await q.page.evaluate(() => window.__game.perf())));
  console.log('problems:', q.problems.length ? q.problems.join('\n') : 'none');
} catch (e) {
  console.log('LOOK ERROR', e.stack || e.message);
  await shot('99-error').catch(() => {});
  console.log('problems:', q.problems.join('\n'));
}
await q.close();
