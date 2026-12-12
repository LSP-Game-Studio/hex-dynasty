// i18n: strings
// 配方册：几套有名字的组合，摆在明处当目标。
// 每套 = 几张牌 + 它们之间的一个关系（挨着、在同一道墙上、被点到几次……）。关系成立没有，只看这座岛现在算出来的账，判得准。
// 成了有奖励：配方的主角那座建筑的产出乘 TUNE.recipeBoost（大约白升一级）。搭配本身是规则里原有的（词条、连锁照旧算），
// 但量出来光靠原有的那一截，多数配方不如把那一格拿来多摆一座校场——所以加了这一份（数和量法见设计文档）。
// 每一套都要用到别国的牌：这就是"为什么要去拿对手的牌"的那个答案。
import { CARD } from './content';
import type { CardType, Empire } from './content';
import { HEX_COUNT, NEIGHBORS, cardAt } from './board';
import type { Board } from './board';
import type { Eval } from './rules';

/** 配方里的一样东西：一张具体的牌，或者"随便一座别国的专属建筑" */
export type RecipePart = CardType | 'foreign';

export interface Recipe {
  key: string;
  name: string;
  /** 这一套的看点 */
  tip: string;
  /** 要哪几样（可以重复：两座雷神殿就写两遍） */
  parts: readonly RecipePart[];
  /** 这几样之间要成立的关系，一句话 */
  how: string;
  /** 关系成立了没有：返回成了的那几座主角建筑（牌子挂在头一座上，奖励给这几座）；不成立返回空 */
  done(board: Board, owner: Empire, ev: Pick<Eval, 'cascade' | 'stats'>): number[];
  /** 牌子挂在哪种建筑头上（按先后：岛上有哪种就挂哪种） */
  anchor: readonly CardType[];
}

const isForeign = (c: CardType | null, owner: Empire): boolean => c !== null && CARD[c].empire !== null && CARD[c].empire !== owner;
/** 岛上所有满足条件的 type */
function allHex(board: Board, type: CardType, ok: (i: number) => boolean): number[] {
  const out: number[] = [];
  for (let i = 1; i < HEX_COUNT; i++) if (cardAt(board, i) === type && ok(i)) out.push(i);
  return out;
}
const trait = (ev: Pick<Eval, 'stats'>, i: number, t: 'bronze' | 'sun' | 'bandage' | 'obsidian' | 'thunder'): boolean => (ev.stats[i]?.traits?.[t] ?? 0) > 0;

export const RECIPES: readonly Recipe[] = [
  {
    key: 'sunwall', name: '太阳长城', tip: '狼烟扫过墙上的连弩，开战头一波就是烧着的箭雨。',
    parts: ['beacon', 'crossbow', 'pyramid'], how: '连弩站在长城上，并且挨着金字塔',
    anchor: ['crossbow', 'beacon', 'pyramid'],
    done: (board, _o, ev) => allHex(board, 'crossbow', (i) => trait(ev, i, 'sun') && ev.cascade.walls.some((w) => w.includes(i))),
  },
  {
    key: 'undead', name: '不死豹神', tip: '豹武士带着锯刃扑进后排，倒下一秒后裹着绷带爬起来再咬一轮。',
    parts: ['jaguar', 'tomb', 'obsidian'], how: '豹武士营同时挨着陵墓和火山炉',
    anchor: ['jaguar', 'tomb', 'obsidian'],
    done: (board, _o, ev) => allHex(board, 'jaguar', (i) => trait(ev, i, 'bandage') && trait(ev, i, 'obsidian')),
  },
  {
    key: 'prism', name: '三折天雷', tip: '一道光进方尖碑，一折为三，几座雷神殿同时存雷，开战第 1 秒一齐劈下。',
    parts: ['obelisk', 'thunder', 'thunder'], how: '同一座方尖碑折出去的光点亮两座以上的雷神殿',
    anchor: ['thunder', 'obelisk'],
    // 主角是被那座方尖碑点亮的雷神殿（两座以上才算成）
    done: (board, _o, ev) => {
      const out = new Set<number>();
      for (const o of allHex(board, 'obelisk', () => true)) {
        const hit = new Set<number>();
        for (const p of ev.cascade.pulses) if (p.ok && p.from === o && cardAt(board, p.to) === 'thunder') hit.add(p.to);
        if (hit.size >= 2) for (const t of hit) out.add(t);
      }
      return [...out].sort((a, b) => a - b);
    },
  },
  {
    key: 'twins', name: '双羽蛇', tip: '星环塔把脉冲隔空传进血祭坛：被点到两次，开战就是两条羽蛇——而且不用分祭品，两条都是整条的。',
    parts: ['starring', 'bloodaltar'], how: '血祭坛开战前被点到两次以上，其中有星环塔隔空传来的',
    anchor: ['bloodaltar', 'starring'],
    done: (board, _o, ev) => allHex(board, 'bloodaltar', (i) => ev.cascade.acts[i]! >= 2 && ev.cascade.pulses.some((p) => p.ok && p.to === i && p.kind === 'link')),
  },
  {
    key: 'colossus', name: '雷电金人', tip: '披着玄铜重甲的青铜巨像，一戟扫出去带着连锁闪电。',
    parts: ['colossus', 'bronze', 'thunder'], how: '金人工坊同时挨着铸坊和雷神殿',
    anchor: ['colossus', 'thunder', 'bronze'],
    done: (board, _o, ev) => allHex(board, 'colossus', (i) => trait(ev, i, 'bronze') && trait(ev, i, 'thunder')),
  },
  {
    key: 'stormbow', name: '雷霆连弩', tip: '连弩半秒一发，每第三发弹出三道连锁闪电。',
    parts: ['crossbow', 'thunder'], how: '连弩挨着雷神殿',
    anchor: ['crossbow', 'thunder'],
    done: (board, _o, ev) => allHex(board, 'crossbow', (i) => trait(ev, i, 'thunder')),
  },
  {
    key: 'deathless', name: '不死兵马俑', tip: '血最厚、甲最硬的前排，倒下了还能再站起来一次。',
    parts: ['terracotta', 'tomb'], how: '兵马俑营挨着陵墓',
    anchor: ['terracotta', 'tomb'],
    done: (board, _o, ev) => allHex(board, 'terracotta', (i) => trait(ev, i, 'bandage')),
  },
  {
    key: 'bazaar', name: '万邦商栈', tip: '商栈每挨着一座别国的建筑多赚一半：缴获来的牌围着它放。',
    parts: ['market', 'foreign', 'foreign'], how: '商栈挨着两座以上别国的专属建筑',
    anchor: ['market'],
    done: (board, owner) => allHex(board, 'market', (i) => NEIGHBORS[i]!.filter((n) => isForeign(cardAt(board, n), owner)).length >= 2),
  },
];

/** 每套配方点名要的那几种牌（不重样）：岛上缺一种就不用判了（evaluate 每次都要过一遍配方，先筛掉大半） */
export const RECIPE_NEEDS: readonly (readonly CardType[])[] = RECIPES.map((r) => [...new Set(r.parts.filter((p): p is CardType => p !== 'foreign'))]);

export function recipe(key: string): Recipe | undefined {
  return RECIPES.find((r) => r.key === key);
}

export interface RecipeState {
  key: string;
  name: string;
  /** 要的几样里岛上已经有几样 */
  have: number;
  need: number;
  /** 关系成立了（几样都有，而且摆对了） */
  done: boolean;
  /** 还缺哪几样 */
  missing: RecipePart[];
  /** 牌子挂在哪一格（-1 = 岛上一样都没有） */
  hex: number;
}

/** 岛上现在有哪些牌、各几座（没开的地不算；王城不算） */
function census(board: Board, owner: Empire): { count: Map<CardType, number>; foreign: number } {
  const count = new Map<CardType, number>();
  let foreign = 0;
  for (let i = 1; i < HEX_COUNT; i++) {
    const c = cardAt(board, i);
    if (c === null) continue;
    count.set(c, (count.get(c) ?? 0) + 1);
    if (isForeign(c, owner)) foreign++;
  }
  return { count, foreign };
}

/** 每套配方在这座岛上走到哪了 */
export function recipeStates(board: Board, owner: Empire, ev: Eval): RecipeState[] {
  const { count, foreign } = census(board, owner);
  return RECIPES.map((r) => {
    const left = new Map(count);
    let leftForeign = foreign;
    // 具体的牌先占位：点名要的那一座如果正好是别国的，它不再顶"随便一座别国建筑"的名额
    const missing: RecipePart[] = [];
    for (const p of r.parts) {
      if (p === 'foreign') continue;
      const n = left.get(p) ?? 0;
      if (n > 0) {
        left.set(p, n - 1);
        if (isForeign(p, owner)) leftForeign--;
      } else missing.push(p);
    }
    for (const p of r.parts) {
      if (p !== 'foreign') continue;
      if (leftForeign > 0) leftForeign--;
      else missing.push(p);
    }
    const who = r.done(board, owner, ev);
    const at = who.length > 0;
    let hex = who[0] ?? -1;
    if (hex < 0) for (const a of r.anchor) { hex = allHex(board, a, () => true)[0] ?? -1; if (hex >= 0) break; }
    const need = r.parts.length;
    // 关系成立就是成了（判定只看关系；几样都在是它的前提）
    return { key: r.key, name: r.name, have: at ? need : need - missing.length, need, done: at, missing: at ? [] : missing, hex };
  });
}

/** 这张牌是不是这一样 */
export function fitsPart(type: CardType, part: RecipePart, owner: Empire): boolean {
  return part === 'foreign' ? isForeign(type, owner) : part === type;
}

/**
 * 手里（或者战利品里、对手今年会掉）的这张牌补得上哪几套配方缺的那一样：只算"已经开了头"的配方
 * （岛上已经有它的一样东西），不然每张牌都能沾上边。states 是 recipeStates() 的结果。
 */
export function recipesHelped(states: readonly RecipeState[], type: CardType, owner: Empire): RecipeState[] {
  // "随便一座别国建筑"的名额只在点名的那几样都齐了之后才算缺口——不然岛上有了一座别国建筑，之后每张别国的牌都"补得上万邦商栈"
  return states.filter((s) => !s.done && s.have >= 1 && (s.missing.includes(type) || (s.missing.every((p) => p === 'foreign') && s.missing.some((p) => fitsPart(type, p, owner)))));
}

/** 从 was 到 now，这套配方算不算"有进展"（界面上要不要报一句）：新成了；或者已经开了头的配方又凑上一样点名的，或者点名的都齐了再凑上一座别国建筑 */
export function recipeProgressed(was: RecipeState, now: RecipeState): boolean {
  if (now.done && !was.done) return true;
  if (now.done || now.have <= was.have || was.have < 1) return false;
  const named = (s: RecipeState): number => s.missing.filter((p) => p !== 'foreign').length;
  return named(now) < named(was) || named(now) === 0;
}

/**
 * 值得在岛上挂牌子的：成了的，和已经凑了两样以上的。只有一样的不挂——不然大秦的每座连弩从头到尾都顶着"雷霆连弩 1/2"；
 * 缺的那一样出现在手里、战利品里、对手今年的预告里时，那张牌上有标记。
 */
export function recipesShown(states: readonly RecipeState[]): RecipeState[] {
  return states.filter((s) => s.hex >= 0 && (s.done || s.have >= 2));
}
