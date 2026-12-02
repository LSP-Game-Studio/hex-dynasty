// 同一批建筑、同样开出来的地，换个摆法战力差多少：随便摆的中位、机器人实际摆的、爬山找到的最强。
import { CARD, HEX_COUNT, buildable, evaluate, playerTier, rotChoices, tuneRots } from '@hex/kernel';
import type { Board, Empire, Run } from '@hex/kernel';

export interface LayoutSpread {
  year: number;
  cards: number;
  bot: number;
  median: number;
  best: number;
}
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}
const W = { power: 1, oracle: 0, gold: 0 };

export function layoutSpread(run: Run, seed: number, samples = 30, climb = 220): LayoutSpread {
  const rnd = lcg(seed);
  const tier = playerTier(run);
  const owner: Empire = run.empire;
  const board: Board = { hexes: run.board.hexes.map((h) => ({ ...h })) };
  const slots: number[] = [];
  for (let i = 1; i < HEX_COUNT; i++) if (board.hexes[i]!.unlocked && buildable(board.hexes[i]!)) slots.push(i);
  const items = slots.map((i) => ({ card: board.hexes[i]!.card, level: board.hexes[i]!.level, rot: board.hexes[i]!.rot }));
  const power = (): number => evaluate(board, owner, tier).power;
  const bot = power();
  const put = (order: number[], randomRot: boolean): void => {
    slots.forEach((hex, k) => {
      const it = items[order[k]!]!;
      const h = board.hexes[hex]!;
      h.card = it.card; h.level = it.level; h.rot = it.rot;
    });
    if (randomRot) for (const hex of slots) {
      const h = board.hexes[hex]!;
      if (h.card !== null && CARD[h.card].orient !== 'none') { const ch = rotChoices(board, hex); h.rot = ch[Math.floor(rnd() * ch.length)]!; }
    }
  };
  const id = slots.map((_, k) => k);
  const shuffled = (): number[] => {
    const a = id.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = a[i]!; a[i] = a[j]!; a[j] = t; }
    return a;
  };
  const vals: number[] = [];
  for (let s = 0; s < samples; s++) { put(shuffled(), true); vals.push(power()); }
  vals.sort((a, b) => a - b);
  // 爬山：从机器人的摆法出发，随机换两格，涨了就留；每隔一阵把朝向重新对一遍
  let order = id.slice();
  put(order, false);
  let best = bot;
  for (let it = 0; it < climb; it++) {
    const a = Math.floor(rnd() * order.length), b = Math.floor(rnd() * order.length);
    if (a === b) continue;
    const next = order.slice();
    next[a] = order[b]!; next[b] = order[a]!;
    put(next, false);
    tuneRots(board, owner, tier, W, 0);
    const v = power();
    if (v > best) {
      best = v;
      order = next;
      // 把对好的朝向记回去
      slots.forEach((hex, k) => { items[order[k]!]!.rot = board.hexes[hex]!.rot; });
    }
  }
  return { year: run.year, cards: items.filter((x) => x.card !== null).length, bot, median: vals[Math.floor(vals.length / 2)]!, best };
}
