// 局外：只有一条难度梯。赢了当前最高的一档就解锁下一档；每个帝国记着赢过的最高档。进行到一半的局也存在这里。
import { DIFFICULTY, EMPIRES } from './content';
import type { Empire } from './content';
import { rollSpoils } from './run';
import type { Run } from './run';

export interface Meta {
  v: 2;
  /** 已解锁到第几档（下标） */
  unlocked: number;
  /** 每个帝国赢过的最高档（-1 = 还没赢过） */
  best: Record<Empire, number>;
  runs: number;
  wins: number;
  /** 进行中的一局（只在建造阶段存） */
  run: Run | null;
}

export function createMeta(): Meta {
  return { v: 2, unlocked: 0, best: { egypt: -1, aztec: -1, qin: -1, greece: -1 }, runs: 0, wins: 0, run: null };
}

/** 一局结束：记账，赢了当前最高档就解锁下一档。返回有没有新解锁 */
export function recordRun(meta: Meta, run: Run): boolean {
  meta.runs++;
  meta.run = null;
  if (run.phase !== 'won') return false;
  meta.wins++;
  if (run.diff > meta.best[run.empire]) meta.best[run.empire] = run.diff;
  if (run.diff >= meta.unlocked && meta.unlocked < DIFFICULTY.length - 1) {
    meta.unlocked = run.diff + 1;
    return true;
  }
  return false;
}

export function serializeMeta(meta: Meta): string {
  return JSON.stringify(meta);
}
/** 读存档。旧版本（v1：五时代、主义）的存档读不了，当作没有——从头开始 */
export function parseMeta(text: string | null): Meta | null {
  if (text === null) return null;
  try {
    const m = JSON.parse(text) as Meta;
    if (m.v !== 2 || typeof m.unlocked !== 'number' || m.best === undefined) return null;
    for (const d of EMPIRES) if (typeof m.best[d] !== 'number') return null;
    m.unlocked = Math.max(0, Math.min(DIFFICULTY.length - 1, Math.floor(m.unlocked)));
    if (m.run !== null && (m.run.v !== 2 || m.run.phase !== 'build' || !Array.isArray(m.run.board?.hexes))) m.run = null;
    // 加"半级"之前存下的局：没有这一项的当作没攒
    if (m.run !== null) for (const b of [m.run.board, ...m.run.rivals.map((x) => x.board)]) for (const h of b.hexes) h.half = h.half === true;
    // M3 之前存下的局接着玩（规则按新的算）：移位不再计次，那一项丢掉
    if (m.run !== null) delete (m.run as { moved?: boolean }).moved;
    // "年初预告战利品"之前存下的局：对手今年掉哪张牌还没定，现在补上（接着这一局的随机数往下掷）
    if (m.run !== null && m.run.rivals.some((x) => x.walls > 0 && x.spoil === undefined)) {
      const r = { s: m.run.s };
      rollSpoils(m.run, r);
      m.run.s = r.s;
    }
    if (m.run !== null && m.run.news === undefined) m.run.news = null;
    return m;
  } catch {
    return null;
  }
}
