// 阅兵：每一种兵各摆一排在战场上，按开战机位的远近截图（再拉近截几张看造型）。不做断言，调兵的造型和动作时反复跑它。
// 每排从阵后到阵前：站、跑、蓄力、出手、换一种劈法、倒地。己方在左、对手在右。
// 用法：node apps/web/qa/troops.mjs [--size 1600x900] [--out 目录]
import { copyFileSync, mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { sleep, start } from './lib.mjs';

const argv = process.argv.slice(2);
const sizeArg = argv.includes('--size') ? argv[argv.indexOf('--size') + 1] : '1600x900';
const outArg = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : null;
const [width, height] = sizeArg.split('x').map(Number);
const q = await start({ width, height });
const shot = (n) => q.shot(`troops-${n}`);
try {
  await q.open('fresh=1&mute=1&seed=11');
  await q.click('emp-qin', 400);
  await q.startRun(1000);
  const parade = (o) => q.page.evaluate((x) => window.__game.cheat.parade(x), o);
  // 开战机位的远近（人少时的近机位）：两批各一张整片
  for (const page of [0, 1]) {
    const n = await parade({ page });
    console.log(`第 ${page} 批摆了 ${n} 个`);
    await sleep(900);
    await shot(`0${page + 1}-battle-distance-page${page}`);
  }
  // 拉近看造型：每批上下两半
  let k = 3;
  for (const page of [0, 1]) {
    for (const row of page === 0 ? [2, 6, 10] : [1, 3.5, 6]) {
      await parade({ page, zoom: 2.2, row });
      await sleep(700);
      await shot(`${String(k++).padStart(2, '0')}-close-page${page}-row${row}`);
    }
  }
  // 带词条、第三阶的打扮；掉甲、带伤的两档
  for (const [name, o] of [['traits-tier3', { traits: true, tier: 3 }], ['wear-1', { wear: 1 }], ['wear-2', { wear: 2 }], ['mummy', { mummy: true }]]) {
    for (const page of [0, 1]) {
      await parade({ page, zoom: 2.2, row: page === 0 ? 6 : 3, ...o });
      await sleep(700);
      await shot(`${String(k++).padStart(2, '0')}-close-page${page}-${name}`);
    }
  }
  await parade({ off: true });
  console.log(q.problems.length === 0 ? '控制台没有报错' : `有报错：\n${q.problems.join('\n')}`);
  if (outArg !== null) {
    mkdirSync(outArg, { recursive: true });
    for (const f of q.shots) copyFileSync(f, join(outArg, basename(f)));
    console.log(`截图另存了一份到 ${outArg}`);
  }
} finally {
  await q.close();
}
