// 每套配方值多少。配方是规则里本来就有的搭配，不另给奖励；这张表就是看它是不是真的强（不是的话那只是个名字）。两个问题分开量：
//   值不值得凑  摆成了的最强摆法，对"把配方里别国的那几样换成校场"之后的最强摆法——去拿别国的牌，比多摆几座普通兵营强多少；
//   关系要不要紧  同样这几座建筑，摆成了的最强摆法，对"不成这套配方"的最强摆法——非得照配方说的那样挨着不可吗。
// 每套用一座标准的岛：配方要的那几样，加一座二级农庄、一两座校场；全是沃土、全开。摆法都是搜出来的（随机摆一批，再一座一座挪着爬山）。
import { CARD, HEX_COUNT, RECIPES, buildable, createBattle, evaluate, recipeStates, rotChoices, runBattle, tuneRots } from '@hex/kernel';
import type { Board, CardType, Empire, Eval, Terrain } from '@hex/kernel';

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}
type Item = [card: CardType, level?: number];
/** 每套配方的标准岛：谁的岛、岛上有哪几座 */
const KIT: Record<string, { empire: Empire; items: Item[] }> = {
  sunwall: { empire: 'qin', items: [['beacon'], ['beacon'], ['crossbow'], ['pyramid'], ['farm', 2], ['barracks']] },
  undead: { empire: 'aztec', items: [['jaguar'], ['tomb'], ['obsidian'], ['farm', 2], ['barracks']] },
  prism: { empire: 'egypt', items: [['obelisk'], ['thunder'], ['thunder'], ['farm', 2], ['barracks']] },
  twins: { empire: 'aztec', items: [['starring'], ['bloodaltar'], ['farm', 2], ['barracks'], ['barracks']] },
  colossus: { empire: 'qin', items: [['colossus'], ['bronze'], ['thunder'], ['farm', 2], ['barracks']] },
  stormbow: { empire: 'qin', items: [['crossbow'], ['thunder'], ['farm', 2], ['barracks']] },
  deathless: { empire: 'qin', items: [['terracotta'], ['tomb'], ['farm', 2], ['barracks']] },
  bazaar: { empire: 'egypt', items: [['market'], ['beacon'], ['crossbow'], ['farm', 2], ['barracks']] },
};

export interface RecipeValue {
  key: string;
  name: string;
  /** 值不值得凑：成了的最强摆法 ÷ 别国的那几样换成校场之后的最强摆法（战力、金币年产），和这两种摆法对打成了的赢几成 */
  worth: { power: number; gold: number; duel: number };
  /** 关系要不要紧：成了的最强摆法 ÷ 同样几座建筑不成这套配方的最强摆法 */
  relation: { power: number; gold: number; duel: number };
}

function blank(): Board {
  const hexes = Array.from({ length: HEX_COUNT }, () => ({ terrain: 'plains' as Terrain, unlocked: true, card: null as CardType | null, level: 0, half: false, rot: 0 }));
  hexes[0]!.card = 'capital';
  hexes[0]!.level = 1;
  return { hexes };
}

/** big = 中后期的规模：标准岛上再加三座二级校场、一座二级铸坊（异变建筑身边的兵多了，值不值要重新看） */
export function recipeValue(key: string, big = false, tries = 260, climb = 160): RecipeValue {
  const rec = RECIPES.find((r) => r.key === key)!;
  const base = KIT[key]!;
  const kit = big ? { empire: base.empire, items: [...base.items, ['barracks', 2], ['barracks', 2], ['barracks', 2], ['tower', 2]] as Item[] } : base;
  const owner = kit.empire;
  const rnd = lcg(977 + key.length * 131);
  const slots: number[] = [];
  const probe = blank();
  for (let i = 1; i < HEX_COUNT; i++) if (buildable(probe.hexes[i]!)) slots.push(i);
  const W = { power: 1, oracle: 0, gold: 0 };
  // 万邦商栈比的是钱，别的比战力
  const score = (ev: Eval): number => (key === 'bazaar' ? ev.gold + ev.power * 0.01 : ev.power);
  let items = kit.items;
  const build = (where: number[], randomRot: boolean): Board => {
    const b = blank();
    items.forEach(([card, level = 1], k) => {
      const h = b.hexes[where[k]!]!;
      h.card = card; h.level = level;
    });
    if (randomRot) for (const hex of where) {
      const h = b.hexes[hex]!;
      if (CARD[h.card!].orient !== 'none') { const ch = rotChoices(b, hex); h.rot = ch[Math.floor(rnd() * ch.length)]!; }
    }
    b.hexes[0]!.rot = Math.floor(rnd() * 6);
    tuneRots(b, owner, 1, W, 0);
    tuneRots(b, owner, 1, W, 0);
    return b;
  };
  const isDone = (b: Board, ev: Eval): boolean => recipeStates(b, owner, ev).find((x) => x.key === key)!.done;
  const search = (want: boolean | null): { board: Board; ev: Eval } | null => {
    let best: { where: number[]; board: Board; ev: Eval; v: number } | null = null;
    const consider = (where: number[]): void => {
      const b = build(where, true);
      const ev = evaluate(b, owner);
      if (want !== null && isDone(b, ev) !== want) return;
      const v = score(ev);
      if (best === null || v > best.v) best = { where, board: b, ev, v };
    };
    for (let t = 0; t < tries; t++) {
      const free = slots.slice();
      consider(items.map(() => free.splice(Math.floor(rnd() * free.length), 1)[0]!));
    }
    // 爬山：把一座建筑挪到别的格子（空的就搬过去，有建筑就对调），涨了而且还满足"成 / 不成"就留
    for (let t = 0; t < climb && best !== null; t++) {
      const cur: number[] = (best as { where: number[] }).where;
      const k = Math.floor(rnd() * cur.length);
      const to = slots[Math.floor(rnd() * slots.length)]!;
      const next = cur.slice();
      const other = next.indexOf(to);
      if (other === k) continue;
      if (other >= 0) next[other] = next[k]!;
      next[k] = to;
      consider(next);
    }
    return best;
  };
  const done = search(true), not = search(false);
  // 别国的那几样换成校场（对这座岛的主人来说的"别国"）
  items = kit.items.map(([card, level]) => (CARD[card].empire !== null && CARD[card].empire !== owner ? ['barracks', level] : [card, level]) as Item);
  const plain = search(null);
  if (done === null || not === null || plain === null) throw new Error(`${rec.name}：搜不出${done === null ? '成了的' : '没成的'}摆法`);
  const duel = (other: Eval): number => {
    if (key === 'bazaar') return NaN;
    let wins = 0, fights = 0;
    for (let s = 0; s < 40; s++) for (const flip of [false, true]) {
      const A = { ev: done.ev, empire: owner, tier: 1, stat: 1 }, B = { ev: other, empire: owner, tier: 1, stat: 1 };
      const fight = runBattle(createBattle(flip ? B : A, flip ? A : B, 5000 + s * 31 + (flip ? 7 : 0), { autoPlayer: true }));
      fights++;
      if ((fight.winner === 0) !== flip) wins++;
    }
    return wins / fights;
  };
  const versus = (other: Eval): { power: number; gold: number; duel: number } => ({ power: done.ev.power / other.power, gold: done.ev.gold / Math.max(1, other.gold), duel: duel(other) });
  return { key, name: rec.name, worth: versus(plain.ev), relation: versus(not.ev) };
}

if (process.argv[1]?.endsWith('recipes.ts')) {
  const big = process.argv.includes('--big');
  const only = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  for (const r of RECIPES) {
    if (only.length > 0 && !only.includes(r.key)) continue;
    const v = recipeValue(r.key, big);
    const f = (x: { power: number; gold: number; duel: number }): string => `战力 ×${x.power.toFixed(2)} 金币 ×${x.gold.toFixed(2)} 对打赢 ${Number.isNaN(x.duel) ? '—' : (x.duel * 100).toFixed(0) + '%'}`;
    console.log(`${v.name.padEnd(6, '　')} 值不值得凑（对换成校场）：${f(v.worth)} | 关系要不要紧（对同样几座不成配方）：${f(v.relation)}`);
  }
}
