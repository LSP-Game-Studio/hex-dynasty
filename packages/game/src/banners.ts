// 出营列阵时每一队兵头顶的旗：这一队是哪座建筑出的（图）、多少人（规则里的真人数，不是画面上并过之后的个数）、几级（星）。
// 战力最高的那一队是金旗。开打几秒之后缩成小旗（只剩图和还活着几个）。对手的旗是红边的。
import { box, col, image, row, text } from '@dream/ui';
import type { Rgba, UiNode } from '@dream/ui';
import { CARD } from '@hex/kernel';
import type { CardType } from '@hex/kernel';
import { C, CARD_ICON, ROLE_UI, font } from './theme';

export interface Banner {
  side: 0 | 1;
  squad: number;
  /** 哪座建筑出的 */
  card: CardType;
  /** 多少人：列阵时是出营的人数，开打之后是还活着的 */
  count: number;
  /** 建筑几级 */
  level: number;
  /** 这一边战力最高的那一队 */
  gold: boolean;
  /** 屏幕上的位置（界面的单位）：旗的底边中点 */
  x: number;
  y: number;
  /** 开打之后的小旗 */
  small: boolean;
}

const FOE: Rgba = [0.94, 0.38, 0.31, 1];

function art(hasIcon: (name: string) => boolean, d: CardType, size: number): UiNode {
  if (hasIcon(d)) return image(d, { layout: { width: size, height: size, shrink: 0 }, look: { radius: Math.round(size / 5) } });
  const color = ROLE_UI[CARD[d].role];
  return box({ layout: { width: size, height: size, align: 'center', justify: 'center', shrink: 0 }, look: { fill: [color[0], color[1], color[2], 0.25], radius: Math.round(size / 5), border: { width: 1, color } } }, [text(CARD_ICON[d], { font: font(size * 0.6, 700), color })]);
}

export function bannerNodes(list: readonly Banner[], hasIcon: (name: string) => boolean): UiNode[] {
  return list.map((b) => {
    const edge: Rgba = b.gold ? C.brass : b.side === 0 ? C.edgeBright : FOE;
    const ink: Rgba = b.gold ? C.brassInk : C.ink;
    const fill: Rgba = b.gold ? [C.brass[0], C.brass[1], C.brass[2], 0.96] : b.side === 0 ? [0.07, 0.06, 0.04, 0.88] : [0.2, 0.04, 0.03, 0.88];
    const id = `banner-${b.side}-${b.squad}`;
    if (b.small) {
      return row({ id, key: id, layout: { inset: { left: Math.round(b.x - 23), top: Math.round(b.y - 20) }, width: 46, height: 20, padding: [1, 3], gap: 3, align: 'center', justify: 'center' }, look: { fill: [fill[0], fill[1], fill[2], 0.7], radius: 5, border: { width: 1, color: edge } } }, [
        art(hasIcon, b.card, 15),
        text(`${b.count}`, { font: font(11.5, 800), color: ink, wrap: false }),
      ]);
    }
    return row({ id, key: id, layout: { inset: { left: Math.round(b.x - 44), top: Math.round(b.y - 34) }, width: 88, height: 34, padding: [2, 5], gap: 5, align: 'center', justify: 'center' }, look: { fill, radius: 7, border: { width: b.gold ? 2 : 1.5, color: edge }, shadow: { blur: 8, y: 3, color: [0, 0, 0, 0.4] } } }, [
      art(hasIcon, b.card, 26),
      col({ layout: { gap: 0, shrink: 0 } }, [
        text(`×${b.count}`, { font: font(15, 800), color: ink, wrap: false, id: `${id}-count` }),
        text('★'.repeat(Math.max(1, Math.min(3, b.level))), { font: font(9, 700), color: b.gold ? C.brassInk : C.brass, wrap: false }),
      ]),
    ]);
  });
}
