import type { Firework } from "./config.ts";
import type { Role, Vec } from "./rules.ts";

/** Messages between a player and the server. Kept short, because they go out ten times a second. */
export type ToServer =
  | { t: "hi"; key: string; name: string; role: Role; wish: [number, number] | null; /** Fine with waiting for friends first, in a private room. */ lobby?: boolean }
  | { t: "m"; x: number; y: number; z: number; s: number; w: number }
  | { t: "hold"; on: boolean } | { t: "buy"; kind: Firework } | { t: "bike" } | { t: "catch" } | { t: "bye" }
  /** The first player in a private room lets the round begin. */
  | { t: "start" }
  /** Change sides while waiting. */
  | { t: "side"; role: Role };

export interface OwnState {
  money: number; warnings: number; penalty: number; carrying: Firework | null; igniting: number | null;
  pending: { origin: Vec; amount: number } | null; stamina: number; tired: boolean; earned: number; catches: number;
  hasBike: boolean; onBike: boolean; grace: number;
}
/** Somebody in view: number, x, y, z, yaw, speed, flags, and a name once recognised. */
export type Seen = [number, number, number, number, number, number, number, string?];
export const FLAG = { bike: 1, crouch: 2, known: 4, loaded: 8, patrol: 16, pack: 32 } as const;
export interface Row { name: string; role: Role; earned: number; money: number; me: boolean; bot: boolean }

export type ToClient =
  /** In a private room, before the first round: who is there, the one who may start first. */
  | { t: "wait"; people: { name: string; role: Role; me: boolean }[] }
  | { t: "round"; role: Role; name: string; room: string; at: [number, number, number]; left: number; humans: number }
  | { t: "s"; left: number; me: OwnState; seen: Seen[]; /** Opponents in a chase with this player, wherever they are. */ chase?: [string, number, number][]; /** People on the same team, wherever they are. */ mates?: [string, number, number][] }
  | { t: "places"; pickups: Vec[]; spots: Vec[]; alerts: { at: Vec; left: number; kind: "launch" | "report" }[] }
  | { t: "rows"; rows: Row[]; humans: number }
  | { t: "e"; e: RoomEvent }
  | { t: "party"; at: Vec; kind: Firework; view: "full" | "inset" }
  | { t: "put"; at: [number, number, number] }
  | { t: "over"; rows: Row[]; next: number }
  | { t: "sorry"; why: string };

/** What happened, told with names instead of ids; "me" is the player who receives it. */
export type RoomEvent =
  | { type: "launched"; id: string; at: Vec; kind: Firework } | { type: "escaped"; id: string; amount: number }
  | { type: "caught"; by: string; id: string; confiscated: "firework" | "reward"; penalised: boolean }
  | { type: "wrong"; by: string; id: string } | { type: "spotted"; by: string; id: string } | { type: "report"; at: Vec } | { type: "over" };

/** Nicknames that look the same count as the same. */
export const sameName = (name: string) => name.normalize("NFKC").toLowerCase();

/** Letters, digits, spaces and a few marks; at most sixteen characters. Null when it cannot be used. */
export function cleanName(text: unknown): string | null {
  if (typeof text !== "string") return null;
  const name = text.normalize("NFC").replace(/[^\p{L}\p{N} ._-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 16).trim();
  return /[\p{L}\p{N}]/u.test(name) ? name : null;
}
