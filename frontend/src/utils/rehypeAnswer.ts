interface HastNode {
  type: string;
  value?: string;
  tagName?: string;
  properties?: Record<string, string>;
  children?: HastNode[];
}

function textOf(node: HastNode): string {
  return node.value ?? node.children?.map(textOf).join("") ?? "";
}

function findAll(node: HastNode, tagName: string): HastNode[] {
  return (node.children ?? []).flatMap((child) => [
    ...(child.tagName === tagName ? [child] : []),
    ...findAll(child, tagName),
  ]);
}

const FIGURE = /^[≈~<>+-]?\s*\d[\d.,\s]*%?$/;

/** Right-aligns table columns that hold only figures, so digits line up. */
export function rehypeFigureColumns() {
  return (tree: HastNode) => {
    for (const table of findAll(tree, "table")) {
      const heads = findAll(table, "th");
      const rows = findAll(table, "tr")
        .map((row) => findAll(row, "td"))
        .filter((cells) => cells.length > 0);
      heads.forEach((head, column) => {
        const cells = rows.flatMap((row) => row[column] ?? []);
        if (
          cells.length &&
          cells.every((cell) => FIGURE.test(textOf(cell).trim()))
        ) {
          for (const cell of [head, ...cells]) {
            cell.properties = { ...cell.properties, align: "right" };
          }
        }
      });
    }
  };
}

// Long answers finish on time by sharing the last delay.
const MAX_WORDS = 120;

/**
 * Wraps every word in a span carrying its position, for `.reveal-word` in
 * globals.css to fade in one after another.
 */
export function rehypeReveal() {
  return (tree: HastNode) => {
    let index = 0;

    const wrap = (node: HastNode): HastNode[] => {
      if (node.type !== "text" || !node.value?.trim()) {
        node.children = node.children?.flatMap(wrap);
        return [node];
      }
      return node.value.split(/(\s+)/).map((value) => {
        if (!value.trim()) {
          return { type: "text", value };
        }
        const word = Math.min(index, MAX_WORDS);
        index += 1;
        return {
          type: "element",
          tagName: "span",
          properties: { className: "reveal-word", style: `--word:${word}` },
          children: [{ type: "text", value }],
        };
      });
    };

    tree.children = tree.children?.flatMap(wrap);
  };
}
