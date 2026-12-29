import type { Where } from "./fill";
import { declare, px, type Css } from "./html";
import { difference, itemCss, spaces, textCss, type Props } from "./style";

export interface Level { text: Css; item: Css; gap: Css }
/** A kind of text that a class in the shared design describes, such as the title of a layout. */
export interface Base { cls: string[]; selector: string; box: Css; props: Props[]; levels: Level[]; used: Set<number>; /** Something on a slide has this class. */ seen: boolean; under: Base | null }

export function levelOf(props: Props, where: Where): Level {
  const { before, after } = spaces(props, where);
  return { text: textCss(props, where), item: itemCss(props, where), gap: { "margin-top": px(before + after) } };
}

export function makeBase(cls: string[], selector: string, box: Css, props: Props[], where: Where, under: Base | null = null): Base {
  return { cls, selector, box, props, levels: props.map((one) => levelOf(one, where)), used: new Set(), seen: false, under };
}

/** What the rule for one level adds to the first level. */
export const added = (base: Base, level: number): Css => level ? difference(base.levels[level]!.text, base.levels[0]!.text) : {};

const isList = ({ bullet }: Props) => bullet?.kind === "char" || bullet?.kind === "auto";

/** The rules of one kind of text. Those of a layout say only how it differs from its master. */
export function rules(base: Base): string[] {
  const { selector, levels, under } = base;
  const lines: string[] = [];
  const put = (name: string, css: Css) => { if (Object.keys(css).length) lines.push(`${name} { ${declare(css)}; }`); };
  const first = levels[0]!;
  const below = under?.levels[0];
  put(selector, { ...difference(base.box, under?.box ?? {}), ...difference(first.text, below?.text ?? {}) });
  if (base.props.some(isList)) put(`${selector} li`, difference(first.item, below?.item ?? {}));
  put(`${selector} * + *`, difference(first.gap, below?.gap ?? {}));
  for (const at of [...base.used].filter(Boolean).sort((a, b) => a - b)) {
    const level = levels[at]!;
    put(`${selector} .l${at + 1}`, difference(level.text, { ...first.text, ...under ? added(under, at) : {} }));
    if (base.props.some(isList)) put(`${selector} li.l${at + 1}`, difference(level.item, { ...first.item, ...under ? difference(under.levels[at]!.item, under.levels[0]!.item) : {} }));
    put(`${selector} * + .l${at + 1}`, difference(level.gap, { ...first.gap, ...under ? difference(under.levels[at]!.gap, under.levels[0]!.gap) : {} }));
  }
  return lines;
}
