// 机器人的岛最后都摆了些什么：tsx tools/sim/src/comp.ts [打法] [局数] [难度] [--set 名字=JSON …]。一行一个帝国：第 12 年开战时每种建筑平均几座（括号里是平均等级）。
import { CARD, EMPIRE, EMPIRES } from '@hex/kernel';
import type { CardType } from '@hex/kernel';
import { COMBO, GREEDY, playRun } from './bot';
import { applySets } from './tune';

const pos = applySets(process.argv.slice(2));
const policy = pos[0] === 'combo' ? COMBO : GREEDY;
const n = Number(pos[1] ?? 40), diff = Number(pos[2] ?? 0), at = Number(pos[3] ?? 12);
for (const e of EMPIRES) {
  const count = new Map<CardType, number>(), level = new Map<CardType, number>();
  let boards = 0, power = 0, foe = 0;
  for (let i = 0; i < n; i++) {
    const log = playRun(900 + i * 7919 + EMPIRES.indexOf(e) * 31, e, diff, policy, (run) => {
      if (run.year !== at) return;
      boards++;
      for (const h of run.board.hexes) {
        if (!h.unlocked || h.card === null || h.card === 'capital') continue;
        count.set(h.card, (count.get(h.card) ?? 0) + 1);
        level.set(h.card, (level.get(h.card) ?? 0) + h.level);
      }
    });
    const f = log.fights.find((x) => x.year === at);
    if (f !== undefined) { power += f.power; foe += f.rivalPower; }
  }
  const rows = [...count.entries()].sort((a, b) => b[1] - a[1]).map(([c, k]) => `${CARD[c].name.slice(0, 4)} ${(k / boards).toFixed(1)}(${(level.get(c)! / k).toFixed(1)})`);
  console.log(`${EMPIRE[e].short.padEnd(5, '　')} 第 ${at} 年 ${boards} 座岛，战力 ${(power / boards).toFixed(0)} 对 ${(foe / boards).toFixed(0)}：${rows.join('  ')}`);
}
