// 出图：建筑的卡面（界面上的小图）和战场的地面贴图。每张出几个种子的候选到 .cache/image-candidates/，
// 拼成一张总览（sheet）看过之后用 pick 入库。
//   node tools/assets/make-images.mjs gen [名字,名字|all]
//   node tools/assets/make-images.mjs sheet                      把所有候选拼成 .cache/image-candidates/sheet-*.jpg
//   node tools/assets/make-images.mjs pick <名字> <种子> "<为什么挑它>"
// 没有这些图游戏照常跑（卡面只写字，地面用画布现画）。
// 环境变量：COMFYUI_URL（缺省 http://127.0.0.1:8188）。
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { textToImage } from './comfy.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const cache = join(root, '.cache', 'image-candidates');

const ICON = (subject) => `Game icon illustration of ${subject}, a single small building as an isometric miniature diorama standing on a round patch of grass, chunky low-poly toy style with hand-painted flat colors, warm sunlight from the upper left, soft shadow, centered, filling most of the frame, plain dark navy blue background, no text, no letters, no border, no people`;

/** kind: icon → assets/icons/<名字>.png（256 见方）；tex → assets/tex/<名字>.jpg */
export const SPEC = {
  capital: { kind: 'icon', prompt: ICON('a walled royal keep with a tall central tower and a large golden banner') },
  barracks: { kind: 'icon', prompt: ICON('a military barracks, a long timber hall with red roof, a training yard with wooden dummies and a rack of spears and shields, a red flag') },
  forge: { kind: 'icon', prompt: ICON('a blacksmith forge workshop with a tall brick chimney, a glowing orange furnace opening and an anvil outside') },
  farm: { kind: 'icon', prompt: ICON('a small farm with neat rows of golden wheat, a little red barn and a wooden windmill') },
  academy: { kind: 'icon', prompt: ICON('a small academy with white marble columns, a blue dome roof and a brass telescope pointing at the sky') },
  market: { kind: 'icon', prompt: ICON('a market with three stalls under striped red and yellow awnings, wooden crates and a pile of gold coins') },
  tower: { kind: 'icon', prompt: ICON('a tall round stone watchtower with battlements and a large wooden ballista on top') },
  foundry: { kind: 'icon', prompt: ICON('a heavy industrial foundry where a giant iron statue of a warrior is being assembled under a gantry crane, a pool of glowing molten metal') },
  hive: { kind: 'icon', prompt: ICON('a strange organic insect hive mound made of dark red resin with many round holes, a magenta glow from inside, a few large beetles crawling on it') },
  reactor: { kind: 'icon', prompt: ICON('a futuristic fusion reactor, a white cooling tower beside a glowing cyan energy sphere held in a metal ring') },
  mint: { kind: 'icon', prompt: ICON('a treasury mint building with a shining golden dome, a heavy vault door and tall stacks of gold coins in front') },
  ground: {
    kind: 'tex',
    width: 1024,
    height: 1024,
    prompt: 'Top-down orthographic view of a painted game terrain texture filling the whole frame, dry short grassland with patches of bare tan earth and small tufts of green grass, soft hand-painted look, muted olive and ochre colors, low contrast, even flat diffuse lighting with no shadows, nothing on it, no objects, no paths, no text, seamless tiling texture',
  },
};

const [cmd, a, b, c] = process.argv.slice(2);
if (cmd === 'gen') {
  for (const name of !a || a === 'all' ? Object.keys(SPEC) : a.split(',')) {
    const s = SPEC[name];
    mkdirSync(join(cache, name), { recursive: true });
    for (let i = 0; i < (s.seeds ?? 2); i++) {
      const seed = 301 + i;
      const file = join(cache, name, `s${seed}.png`);
      if (existsSync(file)) continue;
      const t0 = Date.now();
      writeFileSync(file, await textToImage({ prompt: s.prompt, width: s.width ?? 768, height: s.height ?? 768, seed, prefix: `hex/${name}` }));
      console.log(`${name} s${seed}  ${((Date.now() - t0) / 1000).toFixed(0)}s`);
    }
  }
} else if (cmd === 'sheet') {
  // 每张总览 4 列：一行一个名字的各个种子
  const names = Object.keys(SPEC).filter((n) => existsSync(join(cache, n)));
  const cell = 320;
  for (let page = 0; page * 6 < names.length; page++) {
    const part = names.slice(page * 6, page * 6 + 6);
    const tiles = [];
    for (let r = 0; r < part.length; r++) {
      const files = readdirSync(join(cache, part[r])).filter((f) => /^s\d+\.png$/.test(f)).sort();
      for (let k = 0; k < Math.min(4, files.length); k++) tiles.push({ input: await sharp(join(cache, part[r], files[k])).resize(cell, cell, { fit: 'cover' }).toBuffer(), left: k * cell, top: r * cell });
    }
    await sharp({ create: { width: cell * 4, height: cell * part.length, channels: 3, background: '#000' } }).composite(tiles).jpeg({ quality: 82 }).toFile(join(cache, `sheet-${page + 1}.jpg`));
    console.log(`sheet-${page + 1}.jpg：${part.join('、')}（每行从左到右种子 301 起）`);
  }
} else if (cmd === 'pick' && SPEC[a] !== undefined && b) {
  const s = SPEC[a];
  const outDir = join(root, 'assets', s.kind === 'icon' ? 'icons' : 'tex');
  mkdirSync(outDir, { recursive: true });
  const src = join(cache, a, `s${b}.png`);
  const file = s.kind === 'icon' ? `${a}.png` : `${a}.jpg`;
  if (s.kind === 'icon') await sharp(src).resize(256, 256).png({ compressionLevel: 9, palette: true, quality: 90 }).toFile(join(outDir, file));
  else await sharp(src).resize(512, 512).jpeg({ quality: 86 }).toFile(join(outDir, file));
  const metaFile = join(outDir, 'meta.json');
  const meta = existsSync(metaFile) ? JSON.parse(readFileSync(metaFile, 'utf8')) : { doc: '每张图：提示词、种子、为什么挑它。模型：Qwen Image 2.1（25 步 euler）。', images: {} };
  meta.images[a] = { file, prompt: s.prompt, seed: Number(b), why: c ?? '' };
  writeFileSync(metaFile, JSON.stringify(meta, null, 2) + '\n');
  console.log(`入库 assets/${s.kind === 'icon' ? 'icons' : 'tex'}/${file}`);
} else console.log('用法：node tools/assets/make-images.mjs gen [名字|all]  |  sheet  |  pick <名字> <种子> "<为什么>"');
