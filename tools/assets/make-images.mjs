// 出图：23 种建筑的卡面（界面上的小图）和战场的地面贴图。每张出几个种子的候选到 .cache/image-candidates/，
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

const ICON = (subject) => `Game icon illustration of ${subject}, a single small building as an isometric miniature diorama standing on a round patch of ground, chunky low-poly toy style with hand-painted flat colors, warm sunlight from the upper left, soft shadow, centered, filling most of the frame, plain dark navy blue background, no text, no letters, no border, no people`;

/** kind: icon → assets/icons/<名字>.png（256 见方）；tex → assets/tex/<名字>.jpg */
export const SPEC = {
  capital: { kind: 'icon', prompt: ICON('an ancient royal palace on a stepped stone platform with a tall central tower and golden banners') },
  farm: { kind: 'icon', prompt: ICON('a small ancient farm with neat terraced rows of golden wheat, an irrigation canal of blue water and a little mud-brick granary') },
  bronze: { kind: 'icon', prompt: ICON('an ancient bronze foundry workshop, a clay furnace glowing red-orange, a tall chimney and a bronze anvil with a hammer') },
  barracks: { kind: 'icon', prompt: ICON('an ancient military drill yard with a long barracks hall, a rack of spears and round shields and a tall war banner') },
  tower: { kind: 'icon', prompt: ICON('a tall stone and timber watchtower with a large wooden ballista on top') },
  altar: { kind: 'icon', prompt: ICON('an astronomy altar, a ring of standing stone pillars around a floating glowing blue star disc') },
  market: { kind: 'icon', prompt: ICON('an ancient trading house with a gilded dome, colorful merchant tents and piles of gold coins') },
  pyramid: { kind: 'icon', prompt: ICON('a golden stepped Egyptian pyramid with a floating glowing capstone shooting a beam of sunlight') },
  obelisk: { kind: 'icon', prompt: ICON('a tall slender Egyptian obelisk carved with hieroglyphs, topped with a glowing blue and gold crystal that splits a ray of light in three') },
  tomb: { kind: 'icon', prompt: ICON('a black and gold Egyptian tomb temple guarded by a large black jackal-headed statue') },
  ark: { kind: 'icon', prompt: ICON('a gilded scarab-shaped pedestal carrying a golden sphinx statue on a wheeled chariot') },
  jaguar: { kind: 'icon', prompt: ICON('an Aztec warrior camp, a round hut roofed with spotted jaguar pelts and a tall totem pole of green and red feathers') },
  bloodaltar: { kind: 'icon', prompt: ICON('a stepped Aztec obsidian altar with a blazing red fire on top and a green and gold feathered serpent coiled around it') },
  obsidian: { kind: 'icon', prompt: ICON('a dark volcanic stone kiln with glowing lava inside, surrounded by sharp purple-black obsidian crystals') },
  calendar: { kind: 'icon', prompt: ICON('a huge upright round Aztec sun stone calendar disc carved with rings of glyphs, a glowing pointer at its center') },
  beacon: { kind: 'icon', prompt: ICON('a square grey brick beacon tower of an ancient Chinese great wall with battlements, a signal fire burning on top and a column of dark red smoke') },
  terracotta: { kind: 'icon', prompt: ICON('a red and black ancient Chinese army camp hall with rows of grey terracotta soldier statues standing in formation in front') },
  crossbow: { kind: 'icon', prompt: ICON('a wooden platform holding three large ancient bronze repeating crossbow ballistas side by side') },
  colossus: { kind: 'icon', prompt: ICON('a tall wooden casting scaffold around a giant green-bronze statue of an ancient Chinese Qin dynasty warrior with a topknot and lamellar armor holding a long dagger-axe polearm, molten bronze glowing below') },
  hoplite: { kind: 'icon', prompt: ICON('a round white marble platform with a ring of large golden round shields and long spears, a red banner in the center') },
  thunder: { kind: 'icon', prompt: ICON('a white marble Greek temple with columns, a crackling blue ball of lightning floating above its roof') },
  starring: { kind: 'icon', prompt: ICON('a tall slender tower of pale bronze with three floating glowing sky-blue rings around it') },
  menagerie: { kind: 'icon', prompt: ICON('a monster pen made of jagged rock pillars and iron chains, a green multi-headed hydra serpent looking out') },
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
