// Arrange (M16-05, D-94, owner Q26; spike S38 §5): the order of a page's
// markups is the order of its /Annots, later on top (ISO 32000-1 §12.5.2).
// Bring to Front and Send to Back move the selected markups to the end or the
// start; Bring Forward and Send Backward move each past one other markup. A
// pop-up moves with its parent, right after it, and is never a step; nor are
// links and form fields (they are not arranged). The selected markups keep
// their order among themselves. Pure.

export type Arrange = 'front' | 'back' | 'forward' | 'backward';

/** One entry of a page's /Annots. */
export interface OrderEntry {
  /** The annotation's /NM, or `#<object number>` without one. */
  key: string;
  /** A markup another can step past (not a pop-up, link or form field). */
  step: boolean;
  /** A pop-up's parent (its key). */
  parent?: string;
}

/** The new order, and the groups that move (each a markup and its pop-ups), or null: no change. */
export interface ArrangePlan {
  order: string[];
  units: string[][];
}

interface Unit {
  keys: string[];
  picked: boolean;
  step: boolean;
}

/** Arranges the markups `picked` (their keys) on a page in `order`. */
export function arrangePlan(
  order: readonly OrderEntry[],
  picked: ReadonlySet<string>,
  how: Arrange,
): ArrangePlan | null {
  // A picked markup takes its pop-ups along; everything else stays an entry of its own.
  const popupsOf = new Map<string, string[]>();
  for (const e of order)
    if (e.parent && picked.has(e.parent))
      popupsOf.set(e.parent, [...(popupsOf.get(e.parent) ?? []), e.key]);
  const units: Unit[] = [];
  for (const e of order) {
    if (e.parent && picked.has(e.parent)) continue;
    const isPicked = picked.has(e.key) && e.step;
    units.push({
      keys: isPicked ? [e.key, ...(popupsOf.get(e.key) ?? [])] : [e.key],
      picked: isPicked,
      step: e.step,
    });
  }
  let next: Unit[];
  if (how === 'front' || how === 'back') {
    const moving = units.filter((u) => u.picked);
    const staying = units.filter((u) => !u.picked);
    next = how === 'front' ? [...staying, ...moving] : [...moving, ...staying];
  } else {
    next = [...units];
    const up = how === 'forward';
    const pickedUnits = next.filter((u) => u.picked);
    // The one nearest the way they go moves first, and none steps past another picked one,
    // so the picked markups keep their order.
    for (const u of up ? pickedUnits.reverse() : pickedUnits) {
      const at = next.indexOf(u);
      const dir = up ? 1 : -1;
      let j = at + dir;
      while (j >= 0 && j < next.length && !next[j]?.picked && !next[j]?.step) j += dir;
      const past = next[j];
      if (!past || past.picked) continue;
      next.splice(at, 1);
      if (up) {
        // `past` is now at j - 1: after it, and after its own pop-ups.
        let k = j;
        while (k < next.length && isPopupOf(order, next[k]?.keys[0], past.keys[0])) k++;
        next.splice(k, 0, u);
      } else next.splice(j, 0, u);
    }
  }
  const flat = next.flatMap((u) => u.keys);
  const was = order.map((e) => e.key);
  if (flat.every((k, i) => k === was[i])) return null;
  return { order: flat, units: next.filter((u) => u.picked).map((u) => u.keys) };
}

function isPopupOf(
  order: readonly OrderEntry[],
  key: string | undefined,
  parent: string | undefined,
) {
  return !!key && !!parent && order.some((e) => e.key === key && e.parent === parent);
}

/**
 * The single moves (`EPDFPage_MoveAnnots`: the listed entries land together,
 * the first at `to`) that take `current` to `target`, moving only `units`:
 * every other entry keeps its order, so the units go to the end, then each to
 * its place from the first. Pure.
 */
export function movesFor(
  current: readonly string[],
  target: readonly string[],
  units: readonly (readonly string[])[],
): { keys: string[]; to: number }[] {
  const moving = units.filter((u) => u.length > 0);
  if (moving.length === 0) return [];
  const all = moving.flat();
  const live = [...current];
  const moves: { keys: string[]; to: number }[] = [];
  const apply = (keys: readonly string[], to: number): void => {
    const rest = live.filter((k) => !keys.includes(k));
    live.splice(0, live.length, ...rest.slice(0, to), ...keys, ...rest.slice(to));
    moves.push({ keys: [...keys], to });
  };
  // Already where they go: nothing to do.
  if (live.every((k, i) => k === target[i])) return [];
  // Together in the new order (Front, Back): one move.
  const first = target.indexOf(all[0] ?? '');
  if (first >= 0 && all.every((k, i) => target[first + i] === k)) {
    apply(all, first);
    return moves;
  }
  const atEnd = live.slice(live.length - all.length);
  if (!(atEnd.length === all.length && atEnd.every((k, i) => k === all[i])))
    apply(all, live.length - all.length);
  const byStart = [...moving].sort(
    (p, q) => target.indexOf(p[0] ?? '') - target.indexOf(q[0] ?? ''),
  );
  for (const u of byStart) {
    const to = target.indexOf(u[0] ?? '');
    if (to < 0 || live.indexOf(u[0] ?? '') === to) continue;
    apply(u, to);
  }
  return moves;
}
