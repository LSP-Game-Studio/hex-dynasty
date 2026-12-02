// 调数用：--set 名字=JSON 临时改一个数再跑（不动文件）。TUNE 里的直接写名字（levelCost=[80,200]），
// 难度档的写 d0.perYear=3.6 这样。返回去掉 --set 之后剩下的参数。
import { DIFFICULTY, TUNE } from '@hex/kernel';

export function applySets(argv: string[]): string[] {
  for (let i = argv.indexOf('--set'); i >= 0; i = argv.indexOf('--set', i + 1)) {
    const [k, v] = argv[i + 1]!.split('=');
    const m = /^d(\d)\.(\w+)$/.exec(k!);
    if (m) (DIFFICULTY[Number(m[1])] as unknown as Record<string, unknown>)[m[2]!] = JSON.parse(v!);
    else (TUNE as unknown as Record<string, unknown>)[k!] = JSON.parse(v!);
  }
  return argv.filter((a, i) => a !== '--set' && argv[i - 1] !== '--set');
}
