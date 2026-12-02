// 开着声音跑一小段：生成的音效读进来几条、放过几次。听不到，只看它们有没有真的接上。
// 用法：node apps/web/qa/samples.mjs
import { sleep, start } from './lib.mjs';

const q = await start({ width: 1280, height: 720 });
try {
  await q.open('fresh=1&seed=7');
  await q.click('btn-start', 1200);
  const s = await q.state();
  const empty = s.run.hexes.findIndex((h, i) => i > 0 && h.unlocked && h.district === null && h.buildable);
  await q.clickHex(empty, 500);
  await q.cheat('grow', 6);
  await q.key('Space', 6000);
  await q.cheat('strikeReady');
  await q.key('Space', 1500);
  await q.cheat('win');
  await q.waitFor(() => window.__game.state().screen === 'report', 30000);
  await sleep(500);
  const r = await q.page.evaluate(() => ({ loaded: window.__sound?.loaded ?? [], played: window.__sound?.samplesPlayed ?? 0 }));
  q.check('生成的音效读进来了', r.loaded.length >= 15, `${r.loaded.length} 个名字：${r.loaded.join(' ')}`);
  q.check('这一段里放过它们', r.played >= 10, `${r.played} 次`);
  q.check('控制台没有报错', q.problems.filter((p) => p.startsWith('[')).length === 0, q.problems.join(' | '));
} catch (e) {
  q.check(`流程中断：${e.message}`, false);
}
console.log(q.log.join('\n'));
const failed = q.log.filter((l) => l.startsWith('✗')).length;
await q.close();
process.exit(failed === 0 ? 0 : 1);
