/**
 * Where a wall stands on the ground and stops whoever walks there, as pairs of corners. Not where it is opened for a way through the
 * building, and not where it hangs over a hollow below the first floor: there only corners that follow each other are a piece of wall.
 */
export function footing(ring: number[], low: (corner: number) => boolean, opened: [number, number][] = [], hollow = false): [number, number][] {
  const out: [number, number][] = [], open = (p: number, q: number) => opened.some(([r, s]) => (p === r && q === s) || (p === s && q === r));
  const at = hollow ? ring : ring.filter(low), n = hollow ? at.length : at.length - 1;
  for (let i = 0; i < n; i++) { const p = at[i], q = at[(i + 1) % at.length]; if (low(p) && low(q) && p !== q && !open(p, q)) out.push([p, q]); }
  return out;
}
