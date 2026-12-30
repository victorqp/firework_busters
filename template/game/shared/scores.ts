export interface Score { name: string; games: number; money: number }

/** Add one finished game to a list of scores. Names that differ only in case are the same player. */
export function addGame(scores: Score[], name: string, money: number): Score[] {
  const same = (s: Score) => s.name.toLowerCase() === name.toLowerCase(), old = scores.find(same);
  const next = { name, games: (old?.games ?? 0) + 1, money: (old?.money ?? 0) + Math.max(0, Math.round(money)) };
  return [...scores.filter((s) => !same(s)), next];
}

/** Highest total first; with equal money, the player who needed fewer games. Equal results share a place. */
export function ranking(scores: Score[]): (Score & { place: number })[] {
  const sorted = [...scores].sort((a, b) => b.money - a.money || a.games - b.games || a.name.localeCompare(b.name));
  let place = 0;
  return sorted.map((s, i) => {
    const before = sorted[i - 1];
    if (!before || before.money !== s.money || before.games !== s.games) place = i + 1;
    return { ...s, place };
  });
}

/** A round finished in the browser, on its way to the public solo ranking. */
export interface SoloRound { id: string; key: string; name: string; money: number }
/**
 * More than anybody can win in one round. Solo rounds run in the browser, so the server has to take the player's
 * word for the amount; this and the number of rounds per hour keep made-up scores within what is possible.
 */
export const SOLO_MOST = 5000, SOLO_PER_HOUR = 5;
export function validSolo(r: unknown): r is SoloRound {
  const v = r as SoloRound, code = (s: unknown) => typeof s === "string" && /^[\w-]{8,64}$/.test(s);
  return Boolean(v) && typeof v === "object" && code(v.id) && code(v.key) && typeof v.name === "string" && Number.isInteger(v.money) && v.money >= 0 && v.money <= SOLO_MOST;
}
