// 六边王朝的游戏入口（index.html）。一张画布，界面全部由显卡画。
// 启动：WebGPU 在不在 → 渲染器 → @hex/game 的 Game（标题 → 建造 → 开战 → 战报 → ……）→ 前几帧画完 → window.__ready。
// 起不来（没有 WebGPU、渲染器报错）时显示 index.html 里那一页 DOM——这是唯一允许的 DOM 回退。
// 存档：localStorage；读不了就放在内存里。声音：WebAudio 现合成，第一次按下之后才出声（?mute=1 静音）；
// assets/ 下有生成的音效、贴图、卡面时用上（没有也照常跑）。
// 画质：渲染器按设备自己选档（quality: 'auto'），?q=low|mid|high 强制；现在是哪一档看 window.__game.perf().quality。
// 语言：?lang= → 存下的 lsp-lang → 浏览器偏好 → 英文；标题画面右上角的按钮换语言（存下选择、换掉 ?lang= 重新载入，见 chooseLanguage）。
// 地址参数和调试接口见 packages/game/src/game.ts 开头；调试：window.__game、window.__sound。
import type { BuildInfo } from '@dream/buildinfo';
import { mountBuildBadge } from '@dream/buildinfo/badge';
import { Renderer, WebGpuUnavailableError, createGpuContext } from '@dream/engine';
import { language, languageUrl, missing, pickLanguage, setLanguage, t } from '@dream/i18n';
import { Game, NullSound, SynthSound, memoryKv } from '@hex/game';
import type { GameApi, IconSheet, KeyValue, SampleManifest } from '@hex/game';
import en from '../../../locales/en.json';

declare global {
  interface Window {
    __ready?: boolean;
    __error?: string;
    __game?: GameApi;
    /** 声音（调试：loaded 看生成的音效读进来几条，samplesPlayed 看放过几次） */
    __sound?: SynthSound;
    __i18n?: { language: typeof language; missing: typeof missing };
  }
}

let storedLang: string | null = null;
try {
  storedLang = window.localStorage.getItem('lsp-lang');
} catch {
  storedLang = null;
}
/** 这一版有的语言（标题画面上换语言的按钮在这几种之间换） */
const LANGUAGES = ['zh', 'en'] as const;
const lang = pickLanguage({ search: location.search, stored: storedLang, preferred: navigator.languages, supported: LANGUAGES, fallback: 'en' });
if (new URLSearchParams(location.search).has('lang')) {
  try {
    window.localStorage.setItem('lsp-lang', lang);
  } catch {
    // 隐私模式或禁用 localStorage 时忽略
  }
}
setLanguage(lang, { en });
window.__i18n = { language, missing };
document.documentElement.lang = lang === 'zh' ? 'zh-Hans' : 'en';
document.title = t('六边王朝');

/**
 * 玩家在标题画面上换语言：存下选择（lsp-lang，各游戏和门户共用），再换掉地址里的 ?lang= 重新载入——
 * ?lang= 排在存下的选择前面，只存不换地址的话，带着 ?lang=zh 进来的页面重新载入又回到中文
 */
function chooseLanguage(next: string): void {
  try {
    window.localStorage.setItem('lsp-lang', next);
  } catch {
    // 存不了也照样换：地址里的 ?lang= 管这一次
  }
  location.replace(languageUrl(location.href, next));
}

/** 构建时注入（vite.config.ts 的 buildInfo 插件）：这一版的版本号 */
declare const __BUILD__: BuildInfo;
// 角上的版本号（点一下复制完整的版本号）；同时挂到 window.__BUILD__。?bare=1 时不显示
mountBuildBadge(__BUILD__, { corner: 'br', copiedText: t('已复制') });

function fail(title: string, text: string, detail = ''): void {
  const box = document.getElementById('fallback')!;
  document.getElementById('fallback-title')!.textContent = title;
  document.getElementById('fallback-text')!.textContent = text;
  document.getElementById('fallback-detail')!.textContent = detail;
  box.classList.add('on');
  (document.getElementById('view') as HTMLCanvasElement).style.display = 'none';
  window.__error = `${t('{title}：{text}', { title, text })}${detail ? `\n${detail}` : ''}`;
}

/** localStorage；用不了（隐私模式、被禁）就放在内存里 */
function browserKv(): KeyValue {
  try {
    const k = '__hex_probe';
    window.localStorage.setItem(k, '1');
    window.localStorage.removeItem(k);
    return window.localStorage;
  } catch {
    return memoryKv();
  }
}

/** 生成的音效（assets/audio/manifest.json + 文件）：目录还没有时两张表都是空的，照旧现合成 */
function useGeneratedAudio(sound: SynthSound): void {
  const manifests = import.meta.glob<SampleManifest>('../../../assets/audio/manifest.json', { eager: true, import: 'default' });
  const files = import.meta.glob<string>('../../../assets/audio/**/*.{ogg,mp3,wav,flac}', { eager: true, query: '?url', import: 'default' });
  const manifest = Object.values(manifests)[0];
  if (manifest === undefined) return;
  sound.useSamples(manifest, (file) => files[`../../../assets/audio/${file}`] ?? null);
}

async function loadImages(files: Record<string, string>): Promise<Record<string, ImageBitmap>> {
  const out: Record<string, ImageBitmap> = {};
  await Promise.all(
    Object.entries(files).map(async ([path, url]) => {
      try {
        out[path.split('/').pop()!.replace(/\.[a-z]+$/, '')] = await createImageBitmap(await (await fetch(url)).blob());
      } catch (e) {
        console.warn('图读不了：', path, e);
      }
    }),
  );
  return out;
}

/** 生成的卡面（assets/icons/*.png）：拼成一张图集交给界面；一张都没有就返回 undefined */
async function loadIcons(): Promise<IconSheet | undefined> {
  const imgs = await loadImages(import.meta.glob<string>('../../../assets/icons/*.{jpg,png,webp}', { eager: true, query: '?url', import: 'default' }));
  const names = Object.keys(imgs).sort();
  if (names.length === 0) return undefined;
  const cell = 128, cols = 4, rows = Math.ceil(names.length / cols);
  const cv = new OffscreenCanvas(cols * cell, rows * cell);
  const g = cv.getContext('2d')!;
  const sprites: IconSheet['sprites'] = {};
  names.forEach((n, i) => {
    const x = (i % cols) * cell, y = Math.floor(i / cols) * cell;
    g.drawImage(imgs[n]!, x, y, cell, cell);
    sprites[n] = { width: cell, height: cell, x, y };
  });
  return { sprites, image: cv, width: cv.width, height: cv.height };
}

async function boot(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const canvas = document.getElementById('view') as HTMLCanvasElement;
  let renderer: Renderer;
  try {
    const gpu = await createGpuContext(canvas);
    // 画质档交给引擎：手机低档、平板中档、桌面高档（高档什么都不动，画面和不写这一项逐像素相同）。
    // 地址参数 q=low|mid|high|auto、sr=像素比、rt=compact|full、dr=0 可以强制（见 engine 的 quality.ts）
    renderer = await Renderer.create(gpu, {
      autoResize: true,
      quality: 'auto',
      qualityParams: params,
      onError: (m) => {
        console.error(m);
        if (window.__ready !== true) fail(t('画面起不来'), t('渲染器报错了。'), m);
      },
    });
  } catch (e) {
    if (e instanceof WebGpuUnavailableError) fail(t('这个浏览器不支持 WebGPU'), t('请用新版的 Chrome / Edge（桌面版 113 以上）打开。'), e.message);
    else fail(t('画面起不来'), t('渲染器没能启动。'), String((e as Error)?.stack ?? e));
    return;
  }
  let sound: SynthSound | NullSound;
  if (params.get('mute') === '1') sound = new NullSound();
  else {
    sound = new SynthSound();
    useGeneratedAudio(sound);
    window.__sound = sound;
  }
  const [textures, icons] = await Promise.all([loadImages(import.meta.glob<string>('../../../assets/tex/*.{jpg,png,webp}', { eager: true, query: '?url', import: 'default' })), loadIcons()]);
  const game = await Game.create({ renderer, canvas, kv: params.get('fresh') === '1' ? memoryKv() : browserKv(), sound, params, textures, languages: { supported: LANGUAGES, choose: chooseLanguage }, ...(icons !== undefined ? { icons } : {}) });
  window.__game = game.api();
  const loop = (now: number): void => {
    game.frame(now);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  await game.ready;
  window.__ready = true;
}

boot().catch((e) => fail(t('启动失败'), t('出了点意外。'), String((e as Error)?.stack ?? e)));
