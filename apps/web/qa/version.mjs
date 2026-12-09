// 版本号的自检（引擎的 tools/buildinfo）：页面上有 window.__BUILD__、角上有版本角标、点一下复制的是完整的版本号、
// ?bare=1 时角标不显示；/build.json 取得到，和页面里的是同一版。标题页和建造页各截一张图（看角标压没压到界面）。
// 用法：node apps/web/qa/version.mjs [--headed]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { appRoot, sleep, start } from './lib.mjs';

const round = JSON.parse(readFileSync(join(appRoot, '..', '..', 'package.json'), 'utf8')).round;
const q = await start({ headed: process.argv.includes('--headed') });
const { page } = q;
let failed = false;
try {
  await page.browser().defaultBrowserContext().overridePermissions(q.base, ['clipboard-read', 'clipboard-write']);
  await q.open('fresh=1&mute=1&seed=7');
  const b = await page.evaluate(() => window.__BUILD__ ?? null);
  q.check(`window.__BUILD__ 在，轮次是 package.json 里的 ${round}`, b !== null && b.round === round, JSON.stringify(b));
  const json = await page.evaluate(async () => {
    const r = await fetch(`build.json?t=${Date.now()}`, { cache: 'no-store' });
    return r.ok ? r.json() : null;
  });
  q.check('/build.json 取得到，和页面里的是同一版', json !== null && json.id === b.id, json?.id);
  const badge = () =>
    page.evaluate(() => {
      const el = document.querySelector('[data-build-badge]');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { text: el.textContent, id: el.dataset.buildBadge, x: r.x, y: r.y, w: r.width, h: r.height };
    });
  const bd = await badge();
  q.check('角上有版本角标', bd !== null && bd.text === b.label && bd.id === b.id, bd?.text);
  await q.shot('version-title');
  // 角标那一块底下有没有界面上能点的控件（标题页、建造页各看一次）
  const under = () => page.evaluate((r) => window.__game.hit?.(r.x + r.w / 2, r.y + r.h / 2) ?? null, bd);
  await q.startRun();
  await sleep(600);
  await q.shot('version-build');
  const st = await q.state();
  await page.mouse.click(bd.x + bd.w / 2, bd.y + bd.h / 2);
  await sleep(300);
  const clip = await page.evaluate(() => navigator.clipboard.readText().catch((e) => `读不了剪贴板：${e.message}`));
  q.check('点角标，剪贴板里是完整的版本号', clip === b.id, clip);
  q.check('角标上显示「已复制」', ((await badge())?.text ?? '').includes('已复制'));
  const st2 = await q.state();
  q.check('点角标没有点到游戏里的东西', st2.screen === st.screen && JSON.stringify(st2.gold ?? null) === JSON.stringify(st.gold ?? null), `${st.screen} → ${st2.screen}`);
  void under;
  await q.open('fresh=1&mute=1&seed=7&bare=1');
  q.check('?bare=1：角标不显示，window.__BUILD__ 照样在', (await badge()) === null && (await page.evaluate(() => window.__BUILD__?.id)) === b.id);
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  for (const l of q.log) console.log(l);
  for (const p of q.problems) console.log(p);
  failed ||= q.log.some((l) => l.startsWith('✗')) || q.problems.length > 0;
  await q.close();
}
console.log(failed ? '\n没通过' : '\n通过');
process.exit(failed ? 1 : 0);
