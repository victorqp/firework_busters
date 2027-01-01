/** Filled in while building, see vite.config.ts. */
declare const __TEST_TOOLS__: boolean;

/** Every tunable number of the game. Distances in metres, times in seconds, money in euros. */
export const CONFIG = {
  title: "Firework Busters",
  /** Public repository, shown on the About page as the way to reach the maker. Empty hides it. */
  sourceUrl: "https://github.com/victorqp/firework_busters",
  /** Region that opens without ?region= in the address: the id of a file in regions/. */
  defaultRegion: "meerhoven",
  /** Under this name the server keeps nicknames, PINs and the leaderboard, for all regions together. Changing it starts an empty one. */
  leaderboard: "meerhoven",
  /**
   * Diving from the map to any spot and the fireworks preview, to look at the model. Off in every normal
   * build, because it would be cheating; `npm start` turns it on for solo rounds on your own computer.
   */
  testTools: typeof __TEST_TOOLS__ !== "undefined" && __TEST_TOOLS__,
  roundSeconds: 10 * 60,
  minPerRole: 5,
  maxPerRole: 15,
  /** One player per role for every this many square metres of active zone. */
  zoneAreaPerPlayer: 50_000,
  startMoney: 60,
  /** A brisk walk; passers-by keep the same pace, or walking would not be a disguise. */
  walkSpeed: 2.9,
  runSpeed: 7.8,
  bikeSpeed: 35 / 3.6,
  /** Seconds of running until out of breath. The patrol lasts longer, otherwise nobody would ever be caught. */
  stamina: { patrol: 38, rascal: 30 },
  /** Seconds of walking until fully rested, and the speed while out of breath. */
  restSeconds: 12,
  tiredSpeed: 4.8,
  bikePrice: 100,
  /** Above this speed someone on foot counts as running and loses the disguise. */
  disguiseMaxSpeed: 3.7,
  recognise: { disguised: 12, running: 40, ally: 60 },
  /**
   * Nobody has eyes in the back of their head, bot or person. Opponents are seen within `width` degrees in front; somebody
   * who runs or lights fireworks is heard from `hear` metres, and within `touch` metres one is always noticed.
   */
  eyes: { width: 130, hear: 9, touch: 2.5 },
  /** Standing or walking close behind (`behind` metres) the trunk of a tree of at least `tall` metres hides you; `trunk` is how far off the line of sight it may be. */
  cover: { tall: 6, behind: 1.6, trunk: 0.45, /** Hedges, walls and bushes from this height block the view. */ screen: 1.6 },
  /** From how close one can tell that somebody carries fireworks. Lighting them or running from them is obvious. */
  carryVisible: 9,
  /** Seconds after being caught during which the patrol leaves a rascal alone. */
  graceSeconds: 20,
  /** Once a rascal is spotted, both sides see each other on the round map until they are this far apart. */
  chaseRange: 80,
  /** How far from a player somebody new appears. */
  nearby: { from: 65, to: 140 },
  /**
   * Both teams are as strong in every part of the map. Within `reach` metres of anybody, bot or person, there are `ratio`
   * opponents for every one of their own team. When there are too few for `wait` seconds one who is not needed elsewhere
   * comes, unseen. For a person a new bot joins when nobody is free, always one for each team, up to `most`.
   */
  company: { reach: 190, ratio: 0.9, wait: 6, most: 4 },
  /** Seconds between being found out by a bot and the bot starting to run, so that there is a chance to get away. */
  headStart: 2.2,
  /**
   * Bots that chase a player are only human. Out of sight they stop to look around for a moment (seconds), sometimes
   * take the wrong turn (chance), and give up when they have not seen the player for `forget` seconds. Each of them
   * runs at its own share of full speed, after a while (`breath`) needs `puff` seconds to catch their breath, and
   * needs a moment to `press` Catch. They make these mistakes with everybody, bot or person.
   */
  mistakes: { look: { least: 0.5, most: 1.6 }, wrongWay: 0.4, forget: 6, pace: { least: 0.896, most: 0.989 }, breath: { least: 12, most: 20 }, puff: 3, press: { least: 0.25, most: 0.6 } },
  /** An arm and a step. Everybody needs a moment to press, so the other may be gone by then. */
  catchReach: 2.2,
  /** Seconds a press on Catch keeps counting, for whoever presses just before getting close. */
  catchEarly: 1.5,
  catchReward: 85,
  escapeRadius: 80,
  /** The round takes place within this distance of its centre. */
  zoneRadius: 260,
  pickups: 3,
  launchSpots: 3,
  /** Dealers on the rest of the map, for whoever goes exploring: metres between them, and how many in all. */
  outposts: { apart: 260, most: 30 },
  /** Seconds a dealer stays in one place: between these two. */
  dealerStays: { least: 150, most: 240 },
  /** Whoever buys fireworks gets launch spots of their own, this far from the dealer. Close by, or a round has too few tries in it. */
  spotAway: { from: 70, to: 140 },
  buyRange: 5,
  igniteRange: 6,
  /** Chance per second that a passer-by reports somebody lighting fireworks, and how vague the tip is. */
  reportChance: 0.035,
  reportBlur: 55,
  warningsForPenalty: 5,
  /** Playing time between two full-screen celebrations; launches in between are only up in the sky. */
  celebrationCooldown: 45,
  /** Only fireworks this close to somebody fill the screen; others are seen in the sky and heard. */
  celebrationRange: 200,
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
