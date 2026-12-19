// Moving among stamp tiles with the arrow keys (M16-14, rule 12): the gallery
// and the Stamps Palette lay their tiles out as wrapping rows, in one or more
// sections, so the next tile is found by where the tiles are on screen.

/** The tiles under `root`, in order. */
export const tilesIn = (root: ParentNode): HTMLElement[] =>
  Array.from(root.querySelectorAll<HTMLElement>('[data-stamp-key]'));

/**
 * The tile an arrow, Home or End key moves to from `current`: `undefined` for
 * another key, `null` when Up leaves the first row (the caller's filter box).
 */
export function tileMove(
  root: ParentNode,
  current: HTMLElement,
  key: string,
): HTMLElement | null | undefined {
  const all = tilesIn(root);
  const i = all.indexOf(current);
  if (i < 0) return undefined;
  switch (key) {
    case 'ArrowRight':
      return all[Math.min(all.length - 1, i + 1)];
    case 'ArrowLeft':
      return all[Math.max(0, i - 1)];
    case 'Home':
      return all[0];
    case 'End':
      return all[all.length - 1];
    case 'ArrowDown':
    case 'ArrowUp': {
      const down = key === 'ArrowDown';
      const r = current.getBoundingClientRect();
      const rest = down ? all.slice(i + 1) : all.slice(0, i).reverse();
      // The nearest other row, then the tile of it closest to this column.
      const first = rest.find((e) => {
        const top = e.getBoundingClientRect().top;
        return down ? top > r.top + 2 : top < r.top - 2;
      });
      if (!first) return down ? current : null;
      const rowTop = first.getBoundingClientRect().top;
      const row = rest.filter((e) => Math.abs(e.getBoundingClientRect().top - rowTop) <= 2);
      return row.reduce((best, e) =>
        Math.abs(e.getBoundingClientRect().left - r.left) <
        Math.abs(best.getBoundingClientRect().left - r.left)
          ? e
          : best,
      );
    }
    default:
      return undefined;
  }
}
