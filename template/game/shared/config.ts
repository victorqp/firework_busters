/** Filled in while building, see vite.config.ts. */
declare const __TEST_TOOLS__: boolean;

/** Every tunable number of the game. Distances in metres, times in seconds, money in euros. */
export const CONFIG = {
  title: "Firework Busters",
  /** Public repository, shown on the About page as the way to reach the maker. Empty hides it. */
  sourceUrl: "https://github.com/victorqp/firework_busters",
  /** Region that opens without ?region= in the address: the id of a file in regions/. */
  defaultRegion: "meerhoven",
  /**
   * Diving from the map to any spot and the fireworks preview, to look at the model. Off in every normal
   * build, because it would be cheating; `npm start` turns it on for solo rounds on your own computer.
   */
  testTools: typeof __TEST_TOOLS__ !== "undefined" && __TEST_TOOLS__,
  roundSeconds: 15 * 60,
  minPerRole: 5,
  maxPerRole: 15,
  /** One player per role for every this many square metres of active zone. */
  zoneAreaPerPlayer: 50_000,
  startMoney: 50,
  /** A brisk walk; passers-by keep the same pace, or walking would not be a disguise. */
  walkSpeed: 2.4,
  runSpeed: 6.5,
  bikeSpeed: 35 / 3.6,
  /** Seconds of running until out of breath. The patrol lasts longer, otherwise nobody would ever be caught. */
  stamina: { patrol: 38, rascal: 30 },
  /** Seconds of walking until fully rested, and the speed while out of breath. */
  restSeconds: 12,
  tiredSpeed: 4,
  bikePrice: 80,
  /** Above this speed someone on foot counts as running and loses the disguise. */
  disguiseMaxSpeed: 3.2,
  recognise: { disguised: 12, running: 40, ally: 60 },
  /** From how close one can tell that somebody carries fireworks. Lighting them or running from them is obvious. */
  carryVisible: 9,
  /** Seconds after being caught during which the patrol leaves a rascal alone. */
  graceSeconds: 20,
  catchRange: 1,
  catchReward: 40,
  falseCatchFine: 10,
  escapeRadius: 100,
  /** The round takes place within this distance of its centre. */
  zoneRadius: 260,
  pickups: 3,
  launchSpots: 3,
  buyRange: 5,
  igniteRange: 6,
  /** Chance per second that a passer-by reports somebody lighting fireworks, and how vague the tip is. */
  reportChance: 0.035,
  reportBlur: 55,
  warningsForPenalty: 5,
  /** Playing time between two full-screen celebrations; launches in between use the small window. */
  celebrationCooldown: 45,
  /** Rockets per firework; they also decide how long the celebration lasts. */
  shots: { small: 3, medium: 6, large: 10 },
  penaltySeconds: 60,
  penaltyMoneyShare: 0.5,
  fireworks: {
    small: { price: 20, reward: 60, igniteSeconds: 8 },
    medium: { price: 40, reward: 120, igniteSeconds: 11 },
    large: { price: 60, reward: 200, igniteSeconds: 15 },
  },
} as const;

/** Seconds a celebration takes: the rockets, the year in the sky for the largest, and time to look. */
export const celebrationSeconds = (kind: Firework) => 0.2 + CONFIG.shots[kind] * 0.45 + (kind === "large" ? 0.5 : 0) + 2.8;

export type Firework = keyof typeof CONFIG.fireworks;
