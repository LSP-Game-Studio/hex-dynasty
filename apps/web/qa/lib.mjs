// 自检脚本共用的那一套：起 Vite、无头 Chrome（开着 WebGPU）打开游戏，给一组"照着真人操作"的小函数。
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { createServer } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
export const appRoot = resolve(here, '..');
export const outDir = join(here, 'out');

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  const found = candidates.find((p) => existsSync(p));
  if (!found) throw new Error('找不到 Chrome 或 Edge，请设置环境变量 CHROME_PATH');
  return found;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function start({ width = 1600, height = 900, headed = false } = {}) {
  mkdirSync(outDir, { recursive: true });
  const server = await createServer({ root: appRoot, logLevel: 'error', server: { port: 0, host: '127.0.0.1' } });
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  const browser = await puppeteer.launch({
    executablePath: findBrowser(),
    headless: !headed,
    args: ['--lang=zh-CN', '--enable-unsafe-webgpu', '--enable-features=Vulkan', '--ignore-gpu-blocklist', '--use-angle=d3d11', '--disable-gpu-sandbox', '--autoplay-policy=no-user-gesture-required', `--window-size=${width},${height}`],
    defaultViewport: { width, height, deviceScaleFactor: 1 },
  });
  const log = [];
  const problems = [];
  const shots = [];
  const page = await browser.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`[console.error] ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));

  const q = {
    page,
    base,
    log,
    problems,
    shots,
    async open(query = 'fresh=1&mute=1&seed=7') {
      await page.goto(`${base}/?${query}`, { waitUntil: 'load' });
      await page.waitForFunction(() => window.__ready === true || typeof window.__error === 'string', { timeout: 60000 });
      const err = await page.evaluate(() => window.__error ?? null);
      if (err) throw new Error(`游戏没起来：${err}`);
      await sleep(300);
    },
    state: () => page.evaluate(() => window.__game.state()),
    cheat: (fn, ...args) => page.evaluate((f, a) => window.__game.cheat[f](...a), fn, args),
    act: (name, arg) => page.evaluate((n, a) => window.__game.act(n, a), name, arg),
    async shot(name) {
      const file = join(outDir, `${name}.png`);
      await page.screenshot({ path: file });
      shots.push(file);
    },
    /** 用真的鼠标点界面上带 id 的控件 */
    async click(id, wait = 150) {
      const p = await page.evaluate((i) => window.__game.find(i), id);
      if (!p) throw new Error(`界面上没有 ${id}`);
      if (p.disabled) throw new Error(`${id} 是灰的`);
      await page.mouse.click(p.x + p.width / 2, p.y + p.height / 2);
      await sleep(wait);
    },
    /** 点「开始」。新开的一局先是开局三选一：挑第 pick 张（-1 = 都不要折成金币；null = 不挑，停在三选一上） */
    async startRun(wait = 800, pick = 0) {
      await q.click('btn-start', wait);
      if (pick === null) return;
      const s = await q.state();
      if (s.screen === 'loot') await q.click(pick < 0 ? 'btn-cash' : `loot-${pick}`, 400);
    },
    async key(code, wait = 150) {
      await page.keyboard.press(code);
      await sleep(wait);
    },
    /** 用真的鼠标点自己岛上的一格 */
    async clickHex(i, wait = 200) {
      const p = await page.evaluate((k) => window.__game.hexScreen(k), i);
      await page.mouse.move(p.x, p.y);
      await sleep(60);
      await page.mouse.click(p.x, p.y);
      await sleep(wait);
    },
    async hoverHex(i, wait = 200) {
      const p = await page.evaluate((k) => window.__game.hexScreen(k), i);
      await page.mouse.move(p.x - 3, p.y - 3);
      await page.mouse.move(p.x, p.y);
      await sleep(wait);
    },
    async clickAt(x, y, wait = 150) {
      await page.mouse.click(x, y);
      await sleep(wait);
    },
    waitFor: (pred, timeout = 30000, arg) => page.waitForFunction(pred, { timeout, polling: 50 }, arg),
    check(what, ok, detail = '') {
      log.push(`${ok ? '✓' : '✗'} ${what}${detail ? `  (${detail})` : ''}`);
      if (!ok) problems.push(what + (detail ? `: ${detail}` : ''));
    },
    async close() {
      await browser.close();
      await server.close();
    },
  };
  return q;
}

/** 岛上 19 格的轴坐标和邻接（和内核 board.ts 的排法一样：0 王城，1–6 内圈，7–18 外圈） */
export const HEX_QR = (() => {
  const dirs = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
  const out = [[0, 0]];
  for (let ring = 1; ring <= 2; ring++) {
    let q = 0, r = -ring;
    for (let side = 0; side < 6; side++) for (let step = 0; step < ring; step++) { out.push([q, r]); q += dirs[side][0]; r += dirs[side][1]; }
  }
  return out;
})();
export const hexDist = (a, b) => {
  const dq = HEX_QR[b][0] - HEX_QR[a][0], dr = HEX_QR[b][1] - HEX_QR[a][1];
  return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(-dq - dr));
};
export const neighbors = (i) => HEX_QR.map((_, j) => j).filter((j) => hexDist(i, j) === 1);

/** 按住一格拖到另一格（真的鼠标） */
export async function dragHex(q, from, to, hold = 0) {
  const a = await q.page.evaluate((k) => window.__game.hexScreen(k), from);
  const b = await q.page.evaluate((k) => window.__game.hexScreen(k), to);
  await q.page.mouse.move(a.x, a.y);
  await sleep(60);
  await q.page.mouse.down();
  await q.page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 6 });
  await q.page.mouse.move(b.x, b.y, { steps: 6 });
  await sleep(120 + hold);
  return async () => {
    await q.page.mouse.up();
    await sleep(250);
  };
}
