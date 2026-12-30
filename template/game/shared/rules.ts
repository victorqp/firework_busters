import { CONFIG, type Firework } from "./config.ts";

export type Role = "patrol" | "rascal";
export type Vec = { x: number; y: number };

export interface Player {
  id: string;
  role: Role;
  pos: Vec;
  speed: number;
  onBike: boolean;
  hasBike: boolean;
  money: number;
  warnings: number;
  /** Seconds left of litter duty; the player cannot act meanwhile. */
  penalty: number;
  carrying: Firework | null;
  /** Seconds of ignition done so far, or null when not igniting. */
  igniting: number | null;
  /** Reward that is only paid out once the player leaves the escape radius. */
  pending: { origin: Vec; amount: number } | null;
}

export type CatchResult =
  | { ok: true; confiscated: "firework" | "reward"; penalised: boolean }
  | { ok: false; reason: "not-allowed" | "too-far" | "innocent" };

export function newPlayer(id: string, role: Role, pos: Vec): Player {
  return {
    id, role, pos: { ...pos }, speed: 0, onBike: false, hasBike: false, money: CONFIG.startMoney,
    warnings: 0, penalty: 0, carrying: null, igniting: null, pending: null,
  };
}

export const distance = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);

/** Whether the viewer sees the target's name. The caller supplies line of sight. */
export function recognises(viewer: Player, target: Player, lineOfSight: boolean): boolean {
  if (!lineOfSight) return false;
  const { ally, running, disguised } = CONFIG.recognise;
  const range = viewer.role === target.role ? ally
    : target.role === "patrol" || target.speed > CONFIG.disguiseMaxSpeed ? running : disguised; // the patrol wears a uniform
  return distance(viewer.pos, target.pos) <= range;
}

/** The smallest firework costs whatever a broke rascal has left, so nobody gets stuck without money. */
export function priceFor(p: Player, kind: Firework): number {
  const { price } = CONFIG.fireworks[kind];
  return kind === "small" ? Math.min(price, p.money) : price;
}

export function buyFirework(p: Player, kind: Firework): boolean {
  const price = priceFor(p, kind);
  if (p.role !== "rascal" || p.penalty > 0 || p.carrying || p.pending || p.money < price) return false;
  p.money -= price;
  p.carrying = kind;
  return true;
}

export function buyBike(p: Player): boolean {
  if (p.hasBike || p.penalty > 0 || p.igniting !== null || p.money < CONFIG.bikePrice) return false;
  p.money -= CONFIG.bikePrice;
  p.hasBike = true;
  p.onBike = true;
  return true;
}

export function startIgniting(p: Player): boolean {
  if (!p.carrying || p.onBike || p.penalty > 0 || p.igniting !== null) return false;
  p.igniting = 0;
  return true;
}

export function cancelIgniting(p: Player): void {
  p.igniting = null;
}

/** Advance one player's timers. Returns what happened so the server can announce it. */
export function tick(p: Player, dt: number): "launched" | "escaped" | null {
  p.penalty = Math.max(0, p.penalty - dt);
  if (p.igniting !== null && p.carrying) {
    p.igniting += dt;
    const { igniteSeconds, reward } = CONFIG.fireworks[p.carrying];
    if (p.igniting >= igniteSeconds) {
      p.pending = { origin: { ...p.pos }, amount: reward };
      p.carrying = null;
      p.igniting = null;
      return "launched";
    }
  }
  if (p.pending && distance(p.pos, p.pending.origin) >= CONFIG.escapeRadius) {
    p.money += p.pending.amount;
    p.pending = null;
    return "escaped";
  }
  return null;
}

export function attemptCatch(patrol: Player, target: Player, reach: number = CONFIG.catchRange): CatchResult {
  if (patrol.role !== "patrol" || target.role !== "rascal" || patrol.onBike || patrol.penalty > 0) {
    return { ok: false, reason: "not-allowed" };
  }
  if (distance(patrol.pos, target.pos) > reach) return { ok: false, reason: "too-far" };
  if (!target.carrying && !target.pending) {
    patrol.money = Math.max(0, patrol.money - CONFIG.falseCatchFine);
    return { ok: false, reason: "innocent" };
  }
  const confiscated = target.pending ? "reward" : "firework";
  target.pending = null;
  target.carrying = null;
  target.igniting = null;
  patrol.money += CONFIG.catchReward;
  target.warnings += 1;
  const penalised = target.warnings >= CONFIG.warningsForPenalty;
  if (penalised) {
    target.warnings = 0;
    target.money = Math.floor(target.money * (1 - CONFIG.penaltyMoneyShare));
    target.penalty = CONFIG.penaltySeconds;
  }
  return { ok: true, confiscated, penalised };
}

/** Bots to add so both roles are equal in size and large enough for the zone. */
export function botsNeeded(humans: Record<Role, number>, zoneArea: number): Record<Role, number> {
  const forZone = Math.min(CONFIG.maxPerRole, Math.ceil(zoneArea / CONFIG.zoneAreaPerPlayer));
  const size = Math.max(CONFIG.minPerRole, forZone, humans.patrol, humans.rascal);
  return { patrol: size - humans.patrol, rascal: size - humans.rascal };
}

/** The one-line hint that tells a player what to do next. */
export function nextStep(p: Player): string {
  if (p.penalty > 0) return `Litter duty: ${Math.ceil(p.penalty)}s left`;
  if (p.role === "patrol") return "Find rascals with fireworks. Get close and press Catch";
  if (p.pending) {
    const left = Math.ceil(CONFIG.escapeRadius - distance(p.pos, p.pending.origin));
    return `Get away! ${left} m to go. Run, or walk to blend in`;
  }
  if (p.igniting !== null) return "Keep holding to light it. Let go to cancel";
  if (p.carrying) return "Take the fireworks to a launch spot. Walk to blend in";
  return "Go to a dealer to buy fireworks";
}

/** Shown with a small trophy to the patrol member who made a successful catch. */
export function catchTrophy(regionShortName: string): string {
  return `Thank you for protecting ${regionShortName}!`;
}
