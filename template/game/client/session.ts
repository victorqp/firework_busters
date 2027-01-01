import { visiting } from "./tester.ts";
import type { Role } from "../shared/rules.ts";
import type { GameState } from "../shared/sim.ts";
import type { Mode } from "./scene.ts";

/** Everything needed to pick a game up again after the browser dropped the page. */
export interface Session {
  region: string; mode: Mode; x: number; y: number; z: number; yaw: number; pitch: number; /** A round in this browser, or the room of one on the server. */ game: GameState | null; room: string | null; role: Role; /** The solo round on the leaderboard. */ round?: string;
  waypoint: { x: number; y: number; label?: string } | null; saved: number;
}

const KEY = "firework-busters.session", KEEP = 30 * 60 * 1000;

export function loadSession(region: string): Session | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "null") as Session | null;
    const fresh = s && s.region === region && Date.now() - s.saved < KEEP && [s.x, s.y, s.z, s.yaw].every(Number.isFinite) && (s.room || (s.game?.actors?.length && !s.game.over));
    return fresh ? s : null;
  } catch {
    return null;
  }
}

/** Save every second and whenever the page is hidden, which is the last moment a phone guarantees. */
export function keepSession(read: () => Omit<Session, "saved">, stopped: () => boolean) {
  const save = () => {
    if (visiting || stopped()) return; // the real game that may be waiting here stays as it is
    try { localStorage.setItem(KEY, JSON.stringify({ ...read(), saved: Date.now() })); } catch { /* private mode: play on without it */ }
  };
  setInterval(save, 1000);
  document.addEventListener("visibilitychange", () => { if (document.hidden) save(); });
  addEventListener("pagehide", save);
}

export function endSession() {
  if (visiting) return;
  try { localStorage.removeItem(KEY); } catch { /* nothing was stored */ }
}
