import * as THREE from "three";
import { CONFIG, type Firework } from "../shared/config.ts";
import { PlacePage } from "./place.ts";
import { BigMap } from "./bigmap.ts";
import { Intro } from "./intro.ts";
import { DIVE_SECONDS, divePose, heightFor, type DivePlan } from "../shared/dive.ts";
import { insideRing, snapToWay, type Pt } from "../shared/places.ts";
import { onRadar } from "../shared/stick.ts";
import { Bicycle } from "./bicycle.ts";
import { Celebration, newYear } from "./celebration.ts";
import { toGameMap } from "./mapdata.ts";
import { Mission } from "./mission.ts";
import { OnlineRound, claimName, findRoom, newRoomCode, savePin } from "./online.ts";
import type { Role } from "../shared/rules.ts";
import { Guide } from "./guide.ts";
import { mapOf } from "./mapimage.ts";
import { Controls } from "./controls.ts";
import { Scenery, type Mode } from "./scene.ts";
import { gather, keepLobby, loadLobby } from "./lobby.ts";
import { endSession, keepSession, loadSession, type Session } from "./session.ts";
import { Sound } from "./sound.ts";
import { tools, visiting } from "./tester.ts";
import { visit } from "./visit.ts";
import { Traffic } from "./traffic.ts";
import { openBoard, sendScores } from "./board.ts";
import { $, buzz, catchBack, choice, cleanName, closeTop, immerse, markLongSheets, sheetOpen, isTouch, saveSettings, say, settings, type Quality } from "./ui.ts";
import { MAPS, loadWorld, points, type World } from "./world.ts";

const region = new URLSearchParams(location.search).get("region") ?? CONFIG.defaultRegion;
document.title = CONFIG.title;
if (isTouch) document.body.classList.add("touch");
// The title is in the page itself, to be there before the program is; this only matters when it was renamed.
if ($("start").querySelector("h1")!.textContent !== CONFIG.title.replaceAll(" ", "")) $("start").querySelector("h1")!.replaceChildren(...CONFIG.title.split(" ").map((word) => Object.assign(document.createElement("span"), { textContent: word })));
markLongSheets();
const TIPS = ["Walk to blend in. Running gives you away.", "A rocket sticking out of a rucksack? That is a rascal.", "Yellow vest, cap and blue light: that is the patrol.", "The patrol has no eyes in the back of its head. Wait behind a tree until they turn round.", "Being chased? Run round a corner. Out of sight, the patrol loses you.", "Rascals tire sooner than the patrol.", "A bike is fast, but you cannot light or catch from it.", "The more festive the house, the easier to find it again."];
let tip = Math.floor(Math.random() * TIPS.length);
const nextTip = () => { $("tip").textContent = TIPS[tip++ % TIPS.length]; };
if (/^https:\/\/github\.com\/[\w.-]+(\/[\w.-]+)?$/.test(CONFIG.sourceUrl)) {
  $("contact").querySelector("a")!.href = CONFIG.sourceUrl;
  $("contact").hidden = false;
}
nextTip();
const tips = setInterval(nextTip, 2600);
const view = $<HTMLCanvasElement>("view");
const renderer = new THREE.WebGLRenderer({ canvas: view, antialias: true });
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
/** Sharpness per graphics setting; `ease` lowers it further when a phone cannot keep up. */
const SHARP: Record<Quality, number> = { low: 1, medium: 1.5, high: 2 };
let ease = 1;
const sharpen = () => renderer.setPixelRatio(Math.max(0.7, Math.min(devicePixelRatio, SHARP[settings.quality]) * ease));
sharpen();

/** One step back; the running game replaces it with its own. */
let back: () => boolean = closeTop;
catchBack(() => back());

/** Number of addresses in a neighbourhood. */
function homes(this: void, n: World["neighbourhoods"][number]): number {
  const ring = points(n.rings[0]);
  return Object.values(loaded!.chunks).flatMap((c) => c.buildings).filter((b) => b.n && insideRing([b.o[0] / 100, b.o[1] / 100], ring)).length;
}
let loaded: World | null = null;

/** Where to stand for a wanted spot; without one, the middle of the most built-up neighbourhood. */
function spawn(world: World, wanted: Pt | null) {
  let target = wanted;
  if (!target) {
    const ring = points([...world.neighbourhoods].sort((a, b) => homes(b) - homes(a))[0].rings[0]);
    target = [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length];
  }
  return snapToWay(target, world.ways.filter((w) => w[0] === "foot" || w[0] === "car").map((w) => points(w[3])));
}

const TYPED = "firework-busters.typed";
/** The nickname somebody was typing before choosing another neighbourhood. */
const typed = () => { try { return sessionStorage.getItem(TYPED); } catch { return null; } };
/** The start screen of a region. */
const home = (id: string) => { const q = new URLSearchParams({ ...(id === CONFIG.defaultRegion ? {} : { region: id }), ...(visiting ? { tester: "1" } : {}) }).toString(); return location.pathname + (q && `?${q}`); };
const OFFLINE = "Online play is not available right now. You can still play solo.";
/** Send the link to a room. Returns what to tell the player, or nothing when the phone took over. */
async function share(room: string): Promise<string> {
  const link = new URL(location.pathname, location.href);
  link.searchParams.set("room", room);
  if (region !== CONFIG.defaultRegion) link.searchParams.set("region", region);
  try {
    if (navigator.share) { await navigator.share({ title: CONFIG.title, text: `Join me in ${CONFIG.title}!`, url: link.href }); return ""; }
    await navigator.clipboard.writeText(link.href);
    return "Link copied. Send it to your friends";
  } catch (err) {
    return err instanceof Error && err.name === "AbortError" ? "" : `Send this link: ${link.href}`;
  }
}

/** Two frames, so that what was just changed on the page can be seen before the program gets busy. */
const painted = () => new Promise<void>((ok) => { if (typeof requestAnimationFrame === "undefined") ok(); else { requestAnimationFrame(() => requestAnimationFrame(() => ok())); setTimeout(ok, 200); } });

function play(world: World, mode: Mode, intro: Intro | null, start: Pt | null, role: Role, resume: Session | null = null, online: OnlineRound | null = null) {
  intro?.stop();
  const sound = new Sound();
  sound.mute(!settings.sound);
  sound.music(settings.music);
  sound.unlock();
  void sendScores(); // solo winnings from when there was no connection
  // After resuming there was no tap yet, and browsers keep sound off until there is one.
  addEventListener("pointerdown", () => sound.unlock());
  $("start").hidden = true;
  $("hud").hidden = false;
  const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 1500);
  camera.rotation.order = "YXZ";
  const resize = () => { renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); };
  addEventListener("resize", resize);
  resize();

  // The opening already built part of the night map; keep it when it is the one being played.
  const ready = intro?.scenery.mode === mode ? intro.scenery : null;
  if (!ready) intro?.scenery.dispose();
  const scenery = ready ??  new Scenery(world, mode), controls = new Controls(view, $("stick"), $("ball"));
  controls.sensitivity = settings.look;
  const me = { ...spawn(world, start), z: 0 };
  const gameMapData = toGameMap(world), surface = gameMapData.surface;
  me.z = surface.height(me.x, me.y, 10) ?? 0;
  controls.yaw = me.yaw;
  if (resume) {
    Object.assign(me, { x: resume.x, y: resume.y, z: resume.z });
    controls.yaw = resume.yaw;
    controls.pitch = resume.pitch;
  }
  for (let i = 0; i < 6; i++) scenery.buildNext(me.x, me.y);

  const map = mapOf(world), mini = $<HTMLCanvasElement>("map").getContext("2d")!;
  const big = new BigMap($("bigmap"), $("map"), map, world, () => ({ x: me.x, y: me.y, yaw: controls.yaw }));
  big.onClose = () => { if (!dive) controls.grab(view); };
  let dive: { plan: DivePlan; t: number; fog: { near: number; far: number } } | null = null;
  const land = () => {
    if (!dive) return;
    Object.assign(scenery.scene.fog as THREE.Fog, dive.fog);
    dive = null;
    camera.fov = 70;
    camera.far = 1500;
    camera.updateProjectionMatrix();
    controls.grab(view);
  };
  if (tools && !online) (globalThis as any).teleport = (x: number, y: number) => { Object.assign(me, { x, y }); me.z = surface.height(x, y, 0) ?? 0; };
  if (visiting) (globalThis as any).where = () => ({ x: me.x, y: me.y });
  if (tools && !online) (globalThis as any).dive = (to: { x: number; y: number }) => big.onDive?.(to, { ...to, metres: 400 });
  if (tools && !online) big.onDive = (to, shown) => {
    land();
    const spot = spawn(world, [to.x, to.y]);
    // The player is there at once, so houses, cars and people around the landing spot get ready on the way down.
    Object.assign(me, traffic.aside(spot.x, spot.y)); // not in front of a car
    scenery.obstacles.resolve(me, 0.4);
    me.z = surface.height(me.x, me.y, 10) ?? 0;
    eye = me.z;
    controls.yaw = spot.yaw;
    controls.pitch = 0.06;
    const fog = scenery.scene.fog as THREE.Fog;
    // Come in from whichever end of the street needs the smaller turn from north.
    const along = Math.cos(spot.along) < 0 ? spot.along + Math.PI : spot.along;
    const plan = { from: { x: shown.x, y: shown.y, height: Math.min(1600, heightFor(shown.metres)) }, to: { x: me.x, y: me.y, eye: eye + (riding ? 1.8 : 1.65) }, along, facing: spot.yaw };
    dive = { plan, t: 0, fog: { near: fog.near, far: fog.far } };
    camera.far = 4000;
    for (let i = 0; i < 9; i++) scenery.buildNext(me.x, me.y);
    scenery.update(me.x, me.y);
    sound.whoosh(DIVE_SECONDS);
    const root = $("bigmap");
    root.classList.add("fading");
    setTimeout(() => { root.classList.remove("fading"); big.toggle(false); }, 450);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) land();
  };
  view.addEventListener("pointerdown", () => { if (dive && dive.t > 0.15) land(); });
  const names = Object.values(world.chunks).flatMap((c) => c.props.name ?? []) as [number, number, string][];
  const traffic = new Traffic(scenery.scene, world, gameMapData, mode);
  const party = new Celebration(scenery, sound, () => ({ x: me.x, y: me.y, yaw: controls.yaw }), $("banner"));
  const nearestName = (x: number, y: number) => {
    let near = "", d = 80;
    for (const [nx, ny, n] of names) { const e = Math.hypot(nx / 100 - x, ny / 100 - y); if (e < d) { d = e; near = n; } }
    return near || world.shortName;
  };
  const doors = Object.values(world.chunks).flatMap((c) => c.buildings).filter((b) => b.n && b.q >= 0);
  /** Address of the house right here, otherwise the street. */
  const whereabouts = (x: number, y: number) => {
    let near = null, d = 16;
    for (const b of doors) { const e = Math.hypot(b.o[0] / 100 - x, b.o[1] / 100 - y); if (e < d) { d = e; near = b; } }
    return near ? `${world.names[near.q]} ${near.n}` : nearestName(x, y);
  };
  /** What every client does when fireworks go off anywhere. */
  const fireworksAt = (at: { x: number; y: number }, size: Firework, view?: "full" | "sky") => {
    party.start(at, size, nearestName(at.x, at.y), newYear(), view);
    if (party.view) big.toggle(false);
    // Only the patrol has to go there. On the map of a rascal it would just look like one more dealer.
    if (role === "rascal") return;
    const mark = { ...at, color: "#ff7a1a", label: "Fireworks" };
    big.markers.push(mark);
    setTimeout(() => { big.markers.splice(big.markers.indexOf(mark), 1); }, 60_000);
  };
  // Phones may take the graphics memory back while the game is in the background.
  view.addEventListener("webglcontextlost", (e) => { e.preventDefault(); location.reload(); });
  let riding = false, eye = me.z, shore = -1e9;
  const bicycle = new Bicycle(mode === "night");
  scenery.scene.add(bicycle.group);
  // Start with a view down the street, not with the nose against a wall.
  if (!resume) {
    const open = (yaw: number) => { let far = 0; for (const side of [-0.35, 0, 0.35]) { let d = 2; while (d < 90 && gameMapData.walls.clear([me.x, me.y], [me.x - Math.sin(yaw + side) * d, me.y + Math.cos(yaw + side) * d])) d += 4; far += side ? d * 0.5 : d; } return far; };
    controls.yaw = Array.from({ length: 16 }, (_, i) => (i * Math.PI) / 8).map((yaw) => [open(yaw), yaw]).sort((a, b) => b[0] - a[0])[0][1];
  }
  document.body.classList.toggle("visiting", visiting);
  const mission = visiting ? visit(me) : new Mission(gameMapData, scenery.scene, mode, region, world.shortName, sound,
    online ? { round: online } : resume?.game ? { restore: resume.game, id: resume.round } : { role, name: settings.name, centre: { x: me.x, y: me.y }, wish: Boolean(start) }, (at, kind) => { if (!online) fireworksAt(at, kind); }, nearestName);
  if (online) {
    online.onParty = (at, kind, view) => fireworksAt(at, kind, view);
    online.onPut = ([x, y, z]) => { Object.assign(me, { x, y, z }); };
    online.onNewRound = () => {
      $("results").hidden = true;
      mission.teamUp();
      mission.brief();
    };
    online.onOver = (_, next) => { document.exitPointerLock?.(); mission.results(next); };
    online.onTrouble = (text, final) => { say(text, final ? 60 : 6); if (final) { endSession(); setTimeout(() => location.reload(), 4000); } };
    addEventListener("pagehide", () => { if (leaving) online.leave(); });
  }
  if (!resume || online) {
    Object.assign(me, online ? mission.me.pos : traffic.aside(mission.me.pos.x, mission.me.pos.y));
    me.z = surface.height(me.x, me.y, 10) ?? 0;
    eye = me.z;
    for (let i = 0; i < 6; i++) scenery.buildNext(me.x, me.y);
  }
  big.round = () => mission.markers;
  big.people = () => [...mission.mates, ...mission.chase];
  $("bike").onclick = () => mission.bike();
  $("purse").onclick = () => { $("company").textContent = online ? (online.humans > 1 ? `${online.humans} people in this room, the others are bots` : "You are the first person here. The others are bots") : "Solo round with bots"; mission.openLive(); };
  const showBike = () => {
    $("bike").classList.toggle("on", riding);
    $("bike").querySelector("use")!.setAttribute("href", riding ? "#i-foot" : "#i-bike");
    $("bike").querySelector("b")!.textContent = riding ? "Get off" : mission.me.hasBike ? "Bike" : `Bike €${CONFIG.bikePrice}`;
  };
  showBike();
  let owned = mission.me.hasBike;
  const showBikePrice = () => { if (owned !== mission.me.hasBike) { owned = mission.me.hasBike; showBike(); } };
  $("again").onclick = () => { leaving = true; endSession(); location.reload(); };

  const applyQuality = () => {
    scenery.detailRange = { low: 150, medium: 220, high: 300 }[settings.quality];
    if (settings.quality !== "low") scenery.photos();
    scenery.fine(settings.quality !== "low");
    scenery.shadows(settings.quality !== "low", settings.quality === "high" ? 2048 : 1024);
    sharpen();
    resize();
  };
  applyQuality();
  const menu = $("menu"), guide = $("guide");
  const pause = (on: boolean) => {
    if (menu.hidden !== on) return;
    menu.hidden = !on;
    if (on) document.exitPointerLock?.(); else if (guide.hidden) controls.grab(view);
  };
  if (!resume) controls.grab(view);
  // Esc frees the mouse, which on a computer means the player wants the menu.
  document.addEventListener("pointerlockchange", () => {
    if (!document.pointerLockElement && $("bigmap").hidden && !sheetOpen() && !dive && !document.hidden) pause(true);
  });
  // However a sheet was closed, the mouse goes back to steering once the last one is gone.
  for (const sheet of document.querySelectorAll(".sheet")) sheet.addEventListener("closed", () => { if (!sheetOpen()) controls.grab(view); });
  $("pause").onclick = () => pause(true);
  $("resume").onclick = () => closeTop();
  $("rules").onclick = () => { guide.hidden = false; };
  $("ranking").onclick = $("all-time").onclick = $("tester-board").onclick = () => { void openBoard(region); };
  $("tester-board").hidden = !visiting;
  $("invite").onclick = () => {
    if (!online) return say("You are playing solo. Choose Friends on the start screen to play together");
    void share(online.room).then((copied) => { if (copied) say(copied); });
  };
  $("go-map").onclick = () => { menu.hidden = true; big.toggle(true); };
  back = () => {
    if (closeTop()) return true;
    if (!$("bigmap").hidden) big.toggle(false); else pause(true);
    return true;
  };
  // The whole street is built for one kind of light, so the page loads again and carries on with the same round.
  let light = mode;
  renderer.toneMappingExposure = mode === "night" ? 1.55 : 1; // dark, but one has to see where to walk
  choice("light", mode, (v) => {
    if (v === mode) return;
    light = v as Mode;
    saveSettings({ light });
    say(light === "day" ? "The sun is coming up…" : "It is getting dark…", 6);
    setTimeout(() => location.reload(), 150);
  });
  choice("quality", settings.quality, (v) => { saveSettings({ quality: v as Quality }); ease = 1; applyQuality(); });
  choice("music", settings.music ? "on" : "off", (v) => { saveSettings({ music: v === "on" }); sound.music(v === "on"); });
  choice("sound", settings.sound ? "on" : "off", (v) => { saveSettings({ sound: v === "on" }); sound.mute(v === "off"); });
  const sense = $<HTMLInputElement>("sense");
  sense.value = String(settings.look);
  sense.oninput = () => { saveSettings({ look: Number(sense.value) }); controls.sensitivity = settings.look; };
  big.waypoint = resume?.waypoint?.label ? resume.waypoint : null;
  let leaving = false;
  keepSession(() => ({ region, mode: light, x: me.x, y: me.y, z: me.z, yaw: controls.yaw, pitch: controls.pitch, game: online ? null : mission.sim.state, room: online?.room ?? null, role: mission.me.role, round: mission.id || undefined, waypoint: big.waypoint }), () => leaving || (!online && mission.sim.state.over));
  $("leave").onclick = () => { $("confirm").hidden = false; };
  $("really").onclick = () => { leaving = true; endSession(); online?.leave(); location.href = home(region); };
  // Until the missions exist, this button previews the effect 60 m ahead: small, medium, large in turn.
  let preview = 0;
  $("preview").hidden = !tools || Boolean(online);
  $("preview").onclick = () => {
    pause(false);
    if (party.view) return;
    const size = (["large", "small", "medium"] as const)[preview++ % 3];
    fireworksAt({ x: me.x - Math.sin(controls.yaw) * 60, y: me.y + Math.cos(controls.yaw) * 60 }, size);
  };
  addEventListener("keydown", (e) => {
    if (e.repeat) return;
    if (e.code === "Tab") { e.preventDefault(); if ($("live").hidden && !sheetOpen()) $("purse").click(); else if (!$("live").hidden) closeTop(); }
    if (e.code === "KeyB" && !sheetOpen()) $("bike").click();
    if (e.code === "KeyP" && !dive) { if (sheetOpen()) closeTop(); else pause(true); }
    if (e.code === "Escape") closeTop();
  });
  const compass = new Guide(gameMapData);
  const goal = $("goal"), goalText = goal.querySelector("span")!, goalArrow = goal.querySelector("svg")!, speed = $("speed"), speedText = speed.querySelector("span")!;
  let moved = 0, last = performance.now(), slow = 0, frames = 0, since = 0, zone = "";
  if (!resume) mission.brief();
  if (visiting) say("Open the map and tap any place to dive there", 6);
  else if (!resume) say(isTouch ? `Welcome, ${settings.name}! A little push on the stick walks, a full push runs` : `Welcome, ${settings.name}! Walk with W A S D, hold Shift to run`, 7);

  renderer.setAnimationLoop((now) => {
    const dt = Math.max(0, Math.min(0.1, (now - last) / 1000));
    last = now;
    // Lower the sharpness step by step when the device cannot keep up.
    frames++;
    if ((since += dt) > 3) {
      const rate = frames / since;
      if (!document.hidden && rate < 28 && ease > 0.55) { ease *= 0.82; sharpen(); resize(); }
      frames = since = 0;
    }
    controls.frozen = Boolean(dive) || sheetOpen() || party.view === "full";
    if (riding !== mission.me.onBike) { riding = mission.me.onBike; showBike(); }
    const yawBefore = controls.yaw, input = controls.read(dt, { walk: CONFIG.walkSpeed, run: Math.max(CONFIG.walkSpeed, mission.sim.topSpeed(mission.me)), bike: riding ? CONFIG.bikeSpeed : undefined }), sin = Math.sin(controls.yaw), cos = Math.cos(controls.yaw);
    // With the thumb off the stick, a patrol member in a chase runs on towards the rascal for a moment, to have a hand free.
    const prey = mission.prey();
    controls.coast = prey && !riding ? 1.6 : 0;
    if (prey && controls.coasting) {
      const turn = Math.atan2(-(prey.x - me.x), prey.y - me.y) - controls.yaw, by = Math.atan2(Math.sin(turn), Math.cos(turn));
      controls.yaw += Math.sign(by) * Math.min(Math.abs(by), 4 * dt);
    }
    // Small steps, so a runner cannot pass through a wall on a slow device.
    const steps = Math.max(1, Math.ceil((input.speed * dt) / 0.2));
    for (let i = 0; i < steps; i++) {
      const bank = surface.step(me, ((input.x * cos - input.y * sin) * input.speed * dt) / steps, ((input.x * sin + input.y * cos) * input.speed * dt) / steps, (p) => scenery.obstacles.resolve(p, 0.35));
      if (bank && now - shore > 6000) { shore = now; say("You cannot walk through water. Look for a bridge", 4); }
    }
    // One sound per step; running steps are longer.
    const stride = input.speed > CONFIG.disguiseMaxSpeed ? 1.25 : 0.78;
    if (!riding && Math.floor((moved + input.speed * dt) / stride) > Math.floor(moved / stride)) sound.step(stride > 1);
    moved += input.speed * dt;
    // Which pace this is matters: walking blends in, running gives you away.
    const pace = !input.speed ? "" : riding ? "RIDE" : input.speed > CONFIG.disguiseMaxSpeed ? "RUN" : "WALK";
    if (pace !== zone) {
      if (pace === "RUN" || (zone === "RUN" && pace === "WALK")) buzz(8);
      zone = pace;
      speed.classList.toggle("on", Boolean(pace));
      document.body.classList.toggle("fast", pace === "RUN" || pace === "RIDE");
    }
    const label = riding ? `${Math.round(input.speed * 3.6)} km/h` : pace;
    if (pace && speedText.textContent !== label) speedText.textContent = label;
    eye += (me.z - eye) * Math.min(1, dt * 14);
    camera.position.set(me.x, eye + (riding ? 1.8 : 1.65 + Math.sin(moved * 4.5) * 0.02), -me.y);
    camera.rotation.set(controls.pitch, controls.yaw, 0);
    bicycle.update(dt, me.x, me.y, eye, controls.yaw, input.speed * dt, (controls.yaw - yawBefore) / Math.max(dt, 1e-3));
    camera.updateMatrixWorld();
    // Menus stop the clock in a solo round. Online it runs on, and the server stops it for shared celebrations.
    if (!dive && party.view !== "full" && (online || !sheetOpen())) { mission.update(dt, me, input.speed, controls.yaw, camera); showBikePrice(); } else mission.settle();
    if (dive) {
      dive.t += dt / DIVE_SECONDS;
      const p = divePose(dive.plan, Math.min(1, dive.t)), fog = scenery.scene.fog as THREE.Fog, k = Math.min(1, p.height / 120);
      camera.position.set(p.x, p.height, -p.y);
      camera.rotation.set(p.pitch + controls.pitch * Math.max(0, dive.t - 0.8) * 5, p.yaw, 0);
      camera.fov = p.fov;
      camera.updateProjectionMatrix();
      // Clear air from high up, the normal haze near the ground.
      fog.near = dive.fog.near + (1200 - dive.fog.near) * k;
      fog.far = dive.fog.far + (3600 - dive.fog.far) * k;
      scenery.buildNext(me.x, me.y, Infinity, 10);
      if (dive.t >= 1) { say(whereabouts(me.x, me.y), 3); land(); }
    }
    bicycle.group.visible = riding && !dive;
    scenery.buildNext(me.x, me.y, 720, 4);
    if ((slow -= dt) < 0) {
      slow = 0.25;
      scenery.update(me.x, me.y);
      $("street").textContent = whereabouts(me.x, me.y);
    }
    const [px, py] = map.at(me.x, me.y);
    mini.setTransform(4 / 3, 0, 0, 4 / 3, 0, 0);
    mini.save();
    mini.fillStyle = "#b9cf9c"; mini.fillRect(0, 0, 180, 180);
    mini.translate(90, 90); mini.rotate(controls.yaw); mini.scale(1.2, 1.2);
    map.stamp(mini, px, py);
    mini.restore();
    // What lies ahead is lit up, like a torch beam.
    const beam = mini.createRadialGradient(90, 90, 8, 90, 90, 62);
    beam.addColorStop(0, "#ffb01f99"); beam.addColorStop(1, "#ffb01f00");
    mini.fillStyle = beam; mini.beginPath(); mini.moveTo(90, 90); mini.arc(90, 90, 62, -Math.PI / 2 - 0.55, -Math.PI / 2 + 0.55); mini.fill();
    mini.lineWidth = 3; mini.lineJoin = "round"; mini.strokeStyle = "#fff"; mini.fillStyle = "#1f3fae";
    mini.beginPath(); mini.moveTo(90, 78); mini.lineTo(99, 100); mini.lineTo(90, 95); mini.lineTo(81, 100); mini.closePath(); mini.stroke(); mini.fill();
    const targets = big.targets(), shown = big.target(mission.goal), way = shown && compass.towards(me, shown, now);
    // At the edge of the round map only the three closest of each kind, or it would be full of arrows.
    const rank = new Map<string, number>(), closest = [...targets].sort((p, q) => Math.hypot(p.x - me.x, p.y - me.y) - Math.hypot(q.x - me.x, q.y - me.y)).filter((t) => { const n = (rank.get(t.label) ?? 0) + 1; rank.set(t.label, n); return n <= 3; });
    for (const t of closest) {
      const spot = onRadar(t.x - me.x, t.y - me.y, controls.yaw, 0.6, 76);
      mini.save();
      mini.translate(90 + spot.x, 90 + spot.y);
      mini.beginPath();
      if (spot.pinned) { mini.rotate(spot.angle); mini.moveTo(0, -12); mini.lineTo(10, 8); mini.lineTo(-10, 8); mini.closePath(); }
      else mini.arc(0, 0, 8, 0, Math.PI * 2);
      mini.fillStyle = t.color; mini.strokeStyle = "#fff"; mini.stroke(); mini.fill();
      mini.restore();
    }
    for (const t of mission.mates) {
      const spot = onRadar(t.x - me.x, t.y - me.y, controls.yaw, 0.6, 76);
      mini.beginPath(); mini.arc(90 + spot.x, 90 + spot.y, 8, 0, Math.PI * 2);
      mini.fillStyle = t.color; mini.strokeStyle = "#fff"; mini.stroke(); mini.fill();
      mini.font = "700 11px Fredoka, sans-serif"; mini.textAlign = "center"; mini.textBaseline = "middle"; mini.fillStyle = "#fff";
      mini.fillText(t.label.slice(0, 1).toUpperCase(), 90 + spot.x, 90.5 + spot.y);
    }
    // Whoever is in a chase with the player beats like a heart.
    for (const t of mission.chase) {
      const spot = onRadar(t.x - me.x, t.y - me.y, controls.yaw, 0.6, 76), beat = 0.5 + 0.5 * Math.sin(performance.now() / 110);
      mini.beginPath(); mini.arc(90 + spot.x, 90 + spot.y, 10 + beat * 7, 0, Math.PI * 2);
      mini.fillStyle = `${t.color}55`; mini.fill();
      mini.beginPath(); mini.arc(90 + spot.x, 90 + spot.y, 8, 0, Math.PI * 2);
      mini.fillStyle = t.color; mini.strokeStyle = "#fff"; mini.stroke(); mini.fill();
    }
    const north = onRadar(0, 1e4, controls.yaw, 0.6, 78);
    mini.fillStyle = "#16204a"; mini.beginPath(); mini.arc(90 + north.x, 90 + north.y, 9, 0, Math.PI * 2); mini.fill();
    mini.font = "700 13px Fredoka, sans-serif"; mini.textAlign = "center"; mini.textBaseline = "middle"; mini.fillStyle = "#ffd24f";
    mini.fillText("N", 90 + north.x, 90.5 + north.y);
    if (goal.hidden === Boolean(shown)) goal.hidden = !shown;
    if (shown) {
      const east = way!.x - me.x, up = way!.y - me.y, text = `${shown.label} ${Math.round(way!.metres)} m`;
      if (goalText.textContent !== text) goalText.textContent = text;
      goalArrow.style.transform = `rotate(${onRadar(east, up, controls.yaw, 1, 1).angle}rad)`;
      goal.style.setProperty("--mark", shown.color);
    }
    if (big.waypoint && Math.hypot(big.waypoint.x - me.x, big.waypoint.y - me.y) < 10) big.waypoint = null;
    big.draw();
    if (party.view !== "full") { traffic.update(dt, me); if (!dive) { traffic.push(me); scenery.obstacles.resolve(me, 0.35); } }
    scenery.reflect(dt, renderer);
    party.update(dt);
    $("hud").classList.toggle("cinema", Boolean(dive) || party.view === "full");
    if (party.view !== "full") renderer.render(scenery.scene, camera);
    party.render(renderer);
  });
}

// The font is painted onto signs, so it has to be there first; do not wait long for it.
const font = Promise.race([Promise.resolve(document.fonts?.load?.("600 40px Fredoka")).catch(() => {}), new Promise((r) => setTimeout(r, 1500))]);
/** The bar glides to `part` in `seconds`. The browser moves it by itself, also while the program is busy unpacking. */
const fuse = (part: number, seconds: number) => { $("fuse").style.setProperty("--part", part.toFixed(3)); $("fuse").style.setProperty("--glide", `${seconds}s`); };
fuse(0.12, 2.5);
Promise.all([loadWorld(region, (part) => { if (part < 1) fuse(0.12 + part * 0.6, 0.7); else fuse(0.95, 2.2); }), font]).then(async ([world]) => {
  // Building the streets takes a moment too; the bar fills up meanwhile.
  fuse(1, 1.2);
  await new Promise((r) => setTimeout(r, 60));
  loaded = world;
  clearInterval(tips);
  $("region").textContent = world.name;
  for (const el of document.querySelectorAll(".place")) el.textContent = world.name;
  for (const el of document.querySelectorAll<HTMLElement>("[data-city]")) el.hidden = el.dataset.city !== world.city;
  // Somebody shared this room. That goes before a game this browser still remembers.
  const invited = new URLSearchParams(location.search).get("room")?.toLowerCase() ?? "", room = !visiting && /^(pub-)?[a-z0-9]{4,8}$/.test(invited) ? invited : "";
  const last = visiting ? null : loadSession(region), saved = room && last?.room !== room ? null : last;
  if (saved?.game) return play(world, saved.mode ?? "night", null, null, saved.role, saved);
  if (saved?.room) {
    $("region").textContent = "Back to your game…";
    return OnlineRound.connect(region, saved.room, { name: settings.name, role: saved.role, wish: null })
      .then((round) => play(world, saved.mode ?? "night", null, null, round.me.role, saved, round), () => { endSession(); location.reload(); });
  }
  const intro = new Intro(renderer, new Scenery(world, "night"), spawn(world, null), $("start"));
  let start: Pt | null = null, places: PlacePage | null = null;
  const placePage = () => (places ??= new PlacePage(mapOf(world), world));
  // Prepare the map while the player reads the menu, a few milliseconds at a time, so that it opens at once.
  const prepare = () => { if (mapOf(world).work(5)) placePage(); else setTimeout(prepare, 24); };
  setTimeout(prepare, 1200);
  const nickname = $<HTMLInputElement>("nickname");
  nickname.value = typed() ?? settings.name;
  // Another neighbourhood is another map, so the page opens anew with it. Friends are already somewhere.
  const areas = $<HTMLSelectElement>("areas"), all = Object.entries(MAPS).sort(([a, x], [b, y]) => Number(b === CONFIG.defaultRegion) - Number(a === CONFIG.defaultRegion) || x[2].localeCompare(y[2]));
  areas.replaceChildren(...all.map(([id, [, , name]]) => Object.assign(document.createElement("option"), { value: id, textContent: name, selected: id === region })));
  $("area").hidden = all.length < 2 || Boolean(room);
  areas.onchange = () => {
    try { sessionStorage.setItem(TYPED, nickname.value); } catch { /* type it again */ }
    location.href = home(areas.value);
  };
  $("own-name").hidden = !settings.name;
  $("own-name").onclick = () => { $("pin-name").textContent = settings.name; $("pin-note").textContent = ""; $("keep").hidden = false; $("new-pin").focus(); };
  $<HTMLFormElement>("pin-form").onsubmit = async (e) => {
    e.preventDefault();
    const pin = $<HTMLInputElement>("new-pin").value.trim();
    if (!/^\d{4}$/.test(pin)) { $("pin-note").textContent = "A PIN has four digits"; return; }
    const saved = await savePin(region, settings.name, pin);
    $("pin-note").textContent = saved ? `Done! On another device or browser, enter ${settings.name} and this PIN.` : "That did not work. Check your connection and try again.";
    if (saved) $<HTMLInputElement>("new-pin").value = "";
  };
  nickname.oninput = () => {
    $("pin-row").hidden = true; nickname.closest(".field")!.classList.remove("wrong"); notice(""); };
  $("help").onclick = () => { $("guide").hidden = false; };
  const card = $<HTMLFormElement>("card"), notice = (text: string, bad = false) => { $("notice").textContent = text; $("notice").hidden = !text; $("notice").classList.toggle("bad", bad); };
  // With an invitation the large button joins the friends; playing alone remains possible.
  if (room) {
    $<HTMLButtonElement>("go").value = "online";
    $("go").querySelector("span")!.replaceChildren("Join your friends");
    $("friends").hidden = true;
    $<HTMLButtonElement>("online").value = "solo";
    $("online").querySelector("span")!.replaceChildren("Play solo");
  }
  if (visiting) {
    // Nothing but the map: no name, no others.
    nickname.closest<HTMLElement>(".field")!.hidden = true;
    for (const id of ["roles", "friends", "online", "own-name", "help"]) $(id).hidden = true;
    $("go").querySelector("span")!.replaceChildren("Look around", Object.assign(document.createElement("small"), { textContent: "Just the map, no game" }));
  }
  card.onsubmit = async (e) => {
    e.preventDefault();
    if (visiting) { const page = placePage(); back = () => page.back() || closeTop(); intro.resting = true; start = await page.ask("Tap the map to choose a place"); back = closeTop; if (!start) { intro.resting = false; return; } await painted(); play(world, settings.light, intro, start, "rascal"); page.close(); return; }
    if (card.classList.contains("busy")) return;
    const name = cleanName(nickname.value), field = nickname.closest<HTMLElement>(".field")!;
    const again = (why: string) => { field.classList.remove("wrong"); void field.offsetWidth; field.classList.add("wrong"); notice(why, true); nickname.focus(); };
    const form = new FormData(card), mode: Mode = settings.light, role = form.get("role") as Role, how = (e.submitter as HTMLButtonElement | null)?.value || $<HTMLButtonElement>("go").value;
    // Everybody needs a name before the first game.
    if (!name) return again("Pick a nickname first. Letters and numbers work best.");
    const pin = $<HTMLInputElement>("pin"), asked = claimName(region, name, $("pin-row").hidden ? "" : pin.value.trim()), choosing = !room || how === "solo";
    // A name this browser had before is all but certain to be fine: open the map at once and hear the answer meanwhile.
    const known = name === settings.name && $("pin-row").hidden && choosing;
    const choose = async () => {
      (document.activeElement as HTMLElement | null)?.blur();
      const page = placePage();
      back = () => page.back() || closeTop();
      intro.resting = true;
      start = await page.ask(how === "online" ? "Tap the map. If a round is going on already, you join it there" : "Tap the map to choose a place");
      back = closeTop;
      if (!start) intro.resting = false;
      return Boolean(start);
    };
    notice("");
    if (known && !(await choose())) return;
    card.classList.add("busy");
    const answer = await asked;
    card.classList.remove("busy");
    if (answer !== "ok") { places?.close(); intro.resting = false; }
    $("pin-row").hidden = answer !== "locked" && answer !== "wrong" && answer !== "wait";
    if (answer === "taken") return again(`Somebody is already called ${name}. Is it you, in another browser? Set a PIN there first. Otherwise pick another nickname.`);
    if (answer !== "ok") {
      again(answer === "locked" ? `${name} is taken. If that is you, enter your PIN. Otherwise pick another nickname.` : answer === "wrong" ? "That is not the right PIN" : "Too many tries, or no connection. Please try again later.");
      pin.focus();
      return;
    }
    void navigator.storage?.persist?.().catch(() => {}); // ask the browser not to clear the name by itself
    notice("");
    saveSettings({ name });
    // Whoever joins friends starts where they are.
    if (choosing && !known && !(await choose())) return;
    immerse(); // soon enough after a tap, and the change of size is hidden behind the map
    if (how === "solo") { await painted(); play(world, mode, intro, start, role); places?.close(); return; }
    const at = start && spawn(world, start), wish = at && { x: at.x, y: at.y };
    notice(how === "friends" ? "Opening your room…" : "Looking for players…");
    card.classList.add("busy");
    const code = how === "friends" ? newRoomCode() : room || (await findRoom(region).catch(() => ""));
    if (!code) { places?.close(); intro.resting = false; card.classList.remove("busy"); return notice(OFFLINE, true); }
    await enter(code, name, role, wish);
  };
  const enter = async (code: string, name: string, role: Role, wish: { x: number; y: number } | null) => {
    card.classList.add("busy");
    let current: OnlineRound | null = null;
    const left = new Promise<never>((_, no) => { $("lobby").addEventListener("closed", () => { current?.leave(); no(new Error("left")); }, { once: true }); });
    left.catch(() => {});
    try {
      const round = await Promise.race([left, OnlineRound.connect(region, code, { name, role, wish }, (r, people) => {
        current = r;
        places?.close(); // the room comes next, not the game
        intro.resting = false;
        keepLobby({ region, room: code, role, wish });
        gather(people, () => r.begin(), () => share(code));
      })]);
      keepLobby(null);
      $("lobby").hidden = true;
      play(world, settings.light, intro, wish && [wish.x, wish.y], round.me.role, null, round);
      places?.close();
    } catch (err) {
      keepLobby(null);
      $("lobby").hidden = true;
      card.classList.remove("busy");
      places?.close();
      intro.resting = false;
      const why = err instanceof Error ? err.message : "";
      notice(why === "left" ? "" : why && !(err instanceof TypeError) ? why : OFFLINE, true);
    }
  };
  // The phone may have dropped the page while the link was being sent; the friends are still expected in the same room.
  const before = visiting ? null : loadLobby(region);
  if (before && settings.name && (!room || room === before.room)) void enter(before.room, settings.name, before.role, before.wish);
}, (err) => { clearInterval(tips); $("fuse").hidden = true; $("region").textContent = "The map could not be loaded"; $("tip").textContent = `${err.message}. Check your connection and reload the page.`; });
