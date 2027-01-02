import * as THREE from "three";
import { CONFIG, type Firework } from "../shared/config.ts";
import { inFront } from "../shared/cover.ts";
import { catchTrophy, distance, nextStep, priceFor, type Role, type Vec } from "../shared/rules.ts";
import { Sim, type Actor, type GameEvent, type GameMap, type GameState } from "../shared/sim.ts";
import type { Round } from "./online.ts";
import type { Marker } from "./bigmap.ts";
import { keepScore, newRoundId } from "./board.ts";
import { Crew } from "./crew.ts";
import { Guide } from "./guide.ts";
import type { Mode } from "./scene.ts";
import { endSession } from "./session.ts";
import type { Sound } from "./sound.ts";
import { $, buzz, say, headline, urgent } from "./ui.ts";

const GOLD = "#e8930c", VIOLET = "#7a3fd1", ORANGE = "#ff6a2a", RED = "#ff2f3c", BLUE = "#1f7fe0";

/** The round as this player experiences it: orders to the rules, and their results on screen. */
export class Mission {
  readonly sim: Round;
  readonly me: Actor;
  /** What to show on the maps; opponents are never told where the other side has to go. */
  markers: Marker[] = [];
  goal: Marker | null = null;
  /** Those this player is in a chase with, right where they are now. */
  chase: Marker[] = [];
  /** People on the same team. */
  mates: Marker[] = [];
  private readonly crew: Crew;
  private readonly guide: Guide;
  private readonly beacons: { mesh: THREE.Group; kind: "pickup" | "spot"; i: number }[] = [];
  /** Said once the celebration is over; nobody reads during it. */
  private afterwards: [title: string, next: string, own?: boolean] | null = null;
  private slow = 0;
  private dealers = "";
  private shownMoney = NaN;
  private act: "buy" | "light" | "catch" | "" = "";
  private time = 0;

  constructor(map: GameMap, scene: THREE.Scene, mode: Mode, private region: string, private place: string, private sound: Sound,
    setup: { role: Role; name: string; centre: Vec; wish: boolean } | { restore: GameState; id?: string } | { round: Round },
    private fireworksAt: (at: Vec, kind: Firework) => void, private nameAt: (x: number, y: number) => string) {
    this.sim = "round" in setup ? setup.round : "restore" in setup ? new Sim(map, setup) : new Sim(map, { centre: setup.centre, humans: [{ id: "me", name: setup.name, role: setup.role, wish: setup.wish }] });
    this.me = this.sim.actor("me");
    if (!("round" in setup)) {
      if ("restore" in setup && setup.id) { this.id = setup.id; this.kept = this.me.earned; } else this.id = newRoundId();
      this.keep();
    }
    if ("wish" in setup && setup.wish) {
      if (distance(this.me.pos, setup.centre) > 5) say("That place does not work for a round, so you start at a street nearby");
    }
    this.guide = new Guide(map);
    this.crew = new Crew(scene, map.surface, $("tags"), mode === "night");
    this.scene = scene;
    this.teamUp();
    this.controls();
    this.refresh();
  }
  private readonly scene: THREE.Scene;

  /** What depends on the team, which can change between online rounds. */
  teamUp() {
    const scene = this.scene;
    document.body.classList.remove("patrol", "rascal");
    document.body.classList.add(this.me.role);
    if (this.me.role === "rascal" && !this.beacons.length) for (const [kind, n] of [["pickup", CONFIG.pickups], ["spot", CONFIG.launchSpots]] as const) for (let i = 0; i < n; i++) {
      const mesh = beacon(kind === "pickup" ? GOLD : VIOLET);
      scene.add(mesh);
      this.beacons.push({ mesh, kind, i });
    }
  }

  private controls() {
    const button = $("act"), down = () => {
      if (this.act === "buy") this.openShop();
      if (this.act === "light") { this.sim.hold("me", true); buzz(20); }
      if (this.act === "catch") {
        // Pressed a moment too early: keep the hand out until the rascal is in reach.
        const to = this.sim.catchable(this.me);
        if (to && this.guilty(to)) this.sim.catch("me"); else if (this.chase.length) this.armed = CONFIG.catchEarly;
      }
    }, up = () => this.sim.hold("me", false);
    button.addEventListener("pointerdown", (e) => {
      if (this.act === "buy") return; // opens a sheet, which has to wait for the end of the tap
      button.setPointerCapture(e.pointerId);
      down();
    });
    button.addEventListener("click", () => { if (this.act === "buy") this.openShop(); });
    for (const end of ["pointerup", "pointercancel", "lostpointercapture"]) button.addEventListener(end, up);
    button.addEventListener("contextmenu", (e) => e.preventDefault());
    addEventListener("keydown", (e) => { if ((e.code === "KeyE" || e.code === "Space") && !e.repeat && !document.querySelector(".sheet:not([hidden])")) { e.preventDefault(); down(); } });
    addEventListener("keyup", (e) => { if (e.code === "KeyE" || e.code === "Space") up(); });
    addEventListener("blur", up);
    for (const b of $("shop").querySelectorAll<HTMLButtonElement>("[data-kind]")) b.onclick = () => {
      if (!this.sim.buy("me", b.dataset.kind as Firework)) return;
      $("shop").hidden = true;
      $("shop").dispatchEvent(new Event("closed"));
      this.sound.coin();
      headline("Fireworks bought", "Take them to a launch spot: follow the arrow. Walk when you see patrol", "good");
    };
  }

  private openShop() {
    for (const b of $("shop").querySelectorAll<HTMLButtonElement>("[data-kind]")) {
      const kind = b.dataset.kind as Firework, price = priceFor(this.me, kind);
      b.querySelector(".price")!.textContent = price ? `€${price}` : "Free";
      b.disabled = this.me.money < price;
    }
    $("shop-money").textContent = `You have €${this.me.money}`;
    document.exitPointerLock?.();
    $("shop").hidden = false;
  }

  /** Buy a bike, or get on and off. */
  bike() {
    if (this.sim.bike("me")) { if (this.me.onBike) say(`Full speed is ${Math.round(CONFIG.bikeSpeed * 3.6)} km/h`, 3); return; }
    if (!this.me.hasBike && this.me.money < CONFIG.bikePrice) say(`A bike costs €${CONFIG.bikePrice}. You have €${this.me.money}`);
  }

  update(dt: number, where: { x: number; y: number; z: number }, speed: number, yaw: number, camera: THREE.Camera) {
    this.time += dt;
    if (this.afterwards) { const [title, next, own] = this.afterwards; if (own) headline(title, next, "info", 2.6); else say(`${title}${/[!?]$/.test(title) ? "" : "."} ${next}`, 6); buzz(40); this.afterwards = null; }
    this.sim.move("me", where.x, where.y, where.z, speed, yaw);
    for (const e of this.sim.tick(dt)) this.happened(e);
    this.keep();
    if (this.armed > 0) {
      const to = this.sim.catchable(this.me);
      if (to && this.guilty(to)) { this.armed = 0; this.sim.catch("me"); } else this.armed -= dt;
      $("act").classList.toggle("armed", this.armed > 0);
    }
    this.chase = this.sim.tracked(this.me).map((a) => ({ ...a.pos, color: RED, label: a.name }));
    this.mates = this.sim.mates(this.me).map(({ x, y, name }) => ({ x, y, color: BLUE, label: name }));
    $("hud").classList.toggle("chased", this.chase.length > 0);
    this.crew.update(dt, this.sim, this.me, camera);
    this.crew.hunt(this.chase, this.me, camera);
    this.sound.chase(this.chase.length > 0);
    // There are dealers all over the map; only the closest ones can be seen anyway.
    const closest = (list: Vec[]) => [...list].sort((p, q) => distance(p, this.me.pos) - distance(q, this.me.pos)), near = { pickup: closest(this.sim.state.pickups), spot: closest(this.me.spots) };
    for (const b of this.beacons) {
      const at = near[b.kind][b.i];
      if (!at) { b.mesh.visible = false; continue; }
      const wanted = this.me.carrying ? "spot" : "pickup";
      b.mesh.position.set(at.x, 0, -at.y);
      b.mesh.visible = this.me.role === "rascal" && !this.me.pending && b.kind === wanted;
      b.mesh.children[1].rotation.y = this.time * 1.4;
      b.mesh.children[1].position.y = 1.3 + Math.sin(this.time * 2) * 0.15;
    }
    const { igniting, carrying } = this.me;
    $("act").style.setProperty("--done", igniting !== null && carrying ? String(igniting / CONFIG.fireworks[carrying].igniteSeconds) : "0");
    if ((this.slow -= dt) < 0) { this.slow = 0.12; this.refresh(); }
  }

  /** What to do now. The patrol also gets told what a launch or tip-off means for them. */
  private orders(): string {
    const { me, sim } = this, chase = this.nearestChase();
    if (me.role === "rascal" && !chase && me.penalty <= 0 && !me.pending) {
      if (me.carrying && me.igniting === null && !me.tracks.length && sim.state.actors.some((a) => a.role === "patrol" && distance(a.pos, me.pos) < 32 && inFront(a.pos, a.yaw, me.pos) && sim.sees(me, a))) return "The patrol looks your way. Wait behind a tree, or until they turn round";
      if (me.carrying && sim.spotNear(me)) return me.onBike ? "You are there. Get off your bike" : me.igniting !== null ? "Keep holding, and stand still!" : `You are there. Stand still and hold the button for ${CONFIG.fireworks[me.carrying].igniteSeconds} s`;
      if (!me.carrying && sim.dealerNear(me)) return "This is the dealer. Press Buy";
    }
    if (chase && me.role === "rascal") return me.pending ? `${chase.label} is after you! ${nextStep(me)}` : `${chase.label} is after you! Get ${CONFIG.chaseRange} m away`;
    if (me.role !== "patrol" || me.penalty > 0) return nextStep(me);
    const by = sim.catchable(me), reached = by && sim.sees(me, by) && !sim.rucksack(by) && !sim.suspects(me, by) ? by : null;
    const near = sim.state.actors.filter((a) => a !== me && sim.suspects(me, a)).sort((a, b) => distance(a.pos, me.pos) - distance(b.pos, me.pos))[0];
    if (near) return me.onBike ? `There is ${near.name}! Get off your bike to catch them` : `That is ${near.name}, a rascal! Get right up to them and press Catch`;
    if (reached) return `${reached.name} is a rascal but has no fireworks yet. Follow them, but not too close`;
    if (chase) return `${chase.label} is ${Math.round(distance(chase, me.pos))} m away. Follow the red dot on the map`;
    const alert = this.alert();
    if (!alert) return nextStep(me);
    const far = distance(alert.at, me.pos) > 40, street = this.nameAt(alert.at.x, alert.at.y);
    if (alert.kind === "launch") return far ? `Go to ${street} now! Whoever lit the fireworks is getting away. Follow the arrow` : `They are close, running or trying to blend in. Look for a red name`;
    return far ? `Go to ${street}! Somebody is lighting fireworks there. Follow the arrow` : "It should be around here. Look for somebody kneeling down";
  }
  /** Somebody who may be caught, as far as one can see. */
  private guilty(a: Actor) { return this.sim.rucksack(a) || this.sim.suspects(this.me, a); }
  private armed = 0;
  /** The rascal a patrol member is running after, when close enough to grab soon. */
  prey() { const c = this.me.role === "patrol" && this.me.penalty <= 0 ? this.nearestChase() : null; return c && distance(c, this.me.pos) < 14 ? c : null; }
  private nearestChase() { return this.chase.length ? this.chase.reduce((a, b) => (distance(a, this.me.pos) <= distance(b, this.me.pos) ? a : b)) : null; }
  private alert() { const { alerts } = this.sim.state; return alerts.length ? alerts[alerts.length - 1] : null; }

  private was = { fuse: false, tired: false, chased: "", left: Infinity };
  /** Point out what changed without an event of its own. */
  private changes() {
    const { me, was } = this, fuse = me.igniting !== null, chaser = this.nearestChase()?.label ?? "", { left } = this.sim.state;
    if (was.fuse && !fuse && me.carrying && !chaser) headline("The fuse went out", "Stand still at the launch spot and keep holding the button", "bad");
    if (me.tired && !was.tired) say("Out of breath! Walk for a moment and you can run again", 4);
    if (was.chased && !chaser && me.penalty <= 0) {
      if (me.role === "patrol") say(`${was.chased} is out of sight. Keep looking`, 4);
      else if (me.carrying) say("You shook them off! Now take your fireworks to a launch spot", 4);
    }
    if (left <= 60 && was.left > 60 && was.left < Infinity) say(`One minute left! ${me.role === "rascal" ? "Only money you get away with counts" : "Every catch still counts"}`, 5);
    this.was = { fuse, tired: me.tired, chased: chaser, left };
  }

  private refresh() {
    const { me, sim } = this, s = sim.state, set = (id: string, text: string) => { if ($(id).textContent !== text) $(id).textContent = text; };
    this.purse();
    set("clock", `${Math.floor(s.left / 60)}:${String(Math.floor(s.left % 60)).padStart(2, "0")}`);
    $("left").classList.toggle("last", s.left < 60);
    $("pips").dataset.n = String(me.warnings);
    set("caught", String(me.catches));
    set("task", this.orders());
    $("stamina").style.setProperty("--left", String(me.stamina));
    $("stamina").classList.toggle("tired", me.tired);

    // Whether whoever is in reach has fireworks or has just lit them. Without that there is no button: see `orders`.
    const reach = me.role === "patrol" ? sim.catchable(me) : null, proof = reach ? this.guilty(reach) : false;
    let act: Mission["act"] = "", label = "";
    if (me.penalty > 0) act = "";
    // The button is only there when there is somebody to catch, just like the one to buy.
    else if (me.role === "patrol" && (proof || this.prey() || this.armed > 0)) { act = "catch"; label = me.onBike ? "Get off first" : "Catch"; }
    else if (!me.carrying && !me.pending && sim.dealerNear(me)) { act = "buy"; label = "Buy"; }
    else if (me.carrying && sim.spotNear(me)) { act = "light"; label = me.onBike ? "Get off first" : me.igniting !== null ? "Keep holding" : "Hold to light"; }
    this.act = act;
    const button = $("act"), ready = act === "catch" ? !me.onBike && proof : Boolean(act) && !me.onBike;
    button.hidden = !act;
    button.classList.toggle("ready", ready);
    button.querySelector("use")!.setAttribute("href", act === "catch" ? "#i-badge" : act === "buy" ? "#i-bag" : "#i-spark");
    button.querySelector("b")!.textContent = label;

    this.markers = s.alerts.filter((a) => a.kind === "report" && me.role === "patrol").map((a) => ({ ...a.at, color: ORANGE, label: "Tip-off" }));
    this.goal = null;
    $("center").classList.toggle("urgent", me.role === "patrol" && s.alerts.length > 0);
    this.changes();
    // Say so when a dealer has moved on.
    const now = JSON.stringify(s.pickups), moved = this.dealers && now !== this.dealers ? s.pickups.find((p) => !this.dealers.includes(JSON.stringify(p))) : null;
    if (moved && distance(moved, me.pos) < 300 && me.role === "rascal" && !me.carrying && !me.pending) say(`A dealer moved to ${this.nameAt(moved.x, moved.y)}`);
    this.dealers = s.pickups.length ? now : "";
    if (me.role === "rascal" && !me.pending) {
      const places = me.carrying ? me.spots : s.pickups, color = me.carrying ? VIOLET : GOLD, label = me.carrying ? "Launch spot" : "Dealer";
      this.markers.push(...places.map((p) => ({ ...p, color, label })));
      if (places.length) this.goal = { ...this.guide.closest(me.pos, places, performance.now()), color, label };
    }
    if (me.role === "patrol") {
      const alert = this.alert(), chase = this.nearestChase();
      if (chase) this.goal = chase;
      else if (alert) this.goal = { ...alert.at, color: ORANGE, label: alert.kind === "launch" ? "Fireworks" : "Tip-off" };
    }
  }

  /** Count towards the real amount, and show what came in or went out. */
  private purse() {
    const { money } = this.me, el = $("purse"), gain = $("gain");
    if (Number.isNaN(this.shownMoney)) this.shownMoney = money;
    if (this.known !== money) {
      if (!Number.isNaN(this.known)) {
        const change = money - this.known, up = change > 0;
        gain.textContent = `${up ? "+" : "−"}€${Math.abs(change)}`;
        gain.className = el.className = "";
        void el.offsetWidth; // start both animations again
        gain.className = `on ${up ? "plus" : "minus"}`;
        el.className = up ? "up" : "down";
      }
      this.known = money;
    }
    const left = money - this.shownMoney;
    this.shownMoney = Math.abs(left) < 3 ? money : this.shownMoney + left * 0.4;
    const text = `€${Math.round(this.shownMoney)}`;
    if ($("money").textContent !== text) $("money").textContent = text;
  }
  private known = NaN;
  /** Show the exact amount at once, for when the game stands still. */
  settle() { if (this.shownMoney !== this.me.money) { this.shownMoney = this.me.money; this.purse(); } }

  /** What the people earned so far and have left, without computer players. Never where they are. */
  openLive() {
    const r = this.sim.board();
    this.totals($("live-totals"), r);
    $("live-players").replaceChildren(...r.players.filter((p) => !p.bot).map((p, i) => {
      const tr = document.createElement("tr");
      if (p.id === "me") tr.className = "me";
      for (const text of [String(i + 1), p.name, `€${p.earned}`, `€${p.money}`]) tr.append(Object.assign(document.createElement("td"), { textContent: text }));
      tr.children[1].prepend(Object.assign(document.createElement("span"), { className: `tag ${p.role}` }));
      return tr;
    }));
    document.exitPointerLock?.();
    $("live").hidden = false;
  }
  private totals(el: HTMLElement, r: ReturnType<Round["board"]>) {
    el.replaceChildren(...(["patrol", "rascal"] as const).map((role) => {
      const d = document.createElement("div");
      d.className = role;
      d.append(Object.assign(document.createElement("span"), { textContent: role === "patrol" ? "Patrol" : "Rascals" }), Object.assign(document.createElement("b"), { textContent: `€${r[role]}` }));
      return d;
    }));
  }

  private happened(e: GameEvent) {
    const name = (id: string) => (id === "me" ? "You" : this.sim.nameOf(id)), mine = (id: string) => id === "me";
    if (e.type === "launched") {
      this.fireworksAt(e.at, e.kind);
      const street = this.nameAt(e.at.x, e.at.y);
      if (mine(e.id)) this.afterwards = ["You did it!", `Now get ${CONFIG.escapeRadius} m away to earn €${CONFIG.fireworks[e.kind].reward}. The patrol is coming`, true];
      else if (this.me.role === "patrol") this.afterwards = [`Fireworks at ${street}!`, "Follow the arrow and catch whoever is running away"];
      else this.afterwards = [`A teammate lit fireworks at ${street}`, "The patrol is on its way there, so stay clear"];
    } else if (e.type === "escaped" && mine(e.id)) {
      this.sound.coin();
      buzz(40);
      headline(`You got away: +€${e.amount}!`, "The money is yours. Go to a dealer for the next fireworks", "good", 2.4);
    } else if (e.type === "caught") {
      if (mine(e.by)) {
        this.sound.fanfare();
        buzz(60);
        this.pop("i-trophy", catchTrophy(this.place), `+€${CONFIG.catchReward}`);
      } else if (mine(e.id)) {
        this.sound.busted();
        navigator.vibrate?.([60, 40, 60]);
        const lost = e.confiscated === "reward" ? "Your reward is gone" : "Your fireworks are gone";
        if (e.penalised) urgent("Caught for the fifth time!", `${lost}, and so is half your money. You clean up litter for ${CONFIG.penaltySeconds} s`, "bad", 3.2);
        else urgent("You were caught!", `${name(e.by)} took ${e.confiscated === "reward" ? "your reward" : "your fireworks"}. Warning ${this.me.warnings} of ${CONFIG.warningsForPenalty}. Go to a dealer for new fireworks`, "bad", 3);
        this.flash("on");
      } else say(`${name(e.by)} caught ${name(e.id)}`, 3);
    } else if (e.type === "spotted") {
      // Who else is after whom is their business; online the server does not even tell.
      if (!mine(e.id) && !mine(e.by)) return;
      this.sound.alarm();
      buzz(80);
      this.flash("alarm");
      if (mine(e.id)) urgent(`${name(e.by)} has spotted you!`, `Run round a corner! Out of sight they lose you${this.me.igniting !== null ? ". You keep your fireworks if you are not caught" : ""}`, "bad", 1.6);
      else urgent(`Rascal found: ${name(e.id)}`, "Run right up to them and press Catch", "good", 1.3);
    } else if (e.type === "report" && this.me.role === "patrol") say(`Tip-off! Somebody is lighting fireworks near ${this.nameAt(e.at.x, e.at.y)}. Follow the arrow`, 6);
    else if (e.type === "over") this.finish();
  }

  private flash(how: "on" | "alarm") {
    const el = $("flash");
    el.className = "";
    void el.offsetWidth; // start the animation again
    el.className = how;
  }
  private pop(icon: string, text: string, amount: string) {
    const el = $("trophy");
    el.querySelector("use")!.setAttribute("href", `#${icon}`);
    el.querySelector("p")!.textContent = text;
    el.querySelector("b")!.textContent = amount;
    el.classList.remove("on");
    void el.offsetWidth; // start the animation again
    el.classList.add("on");
  }

  /** The solo round on the leaderboard; empty online, where the server keeps score. */
  id = "";
  private kept: number | null = null;
  private keep() {
    if (!this.id || this.kept === this.me.earned) return;
    keepScore(this.region, this.id, this.me.earned, this.kept);
    this.kept = this.me.earned;
  }

  private finish() {
    endSession(); // nothing left to come back to
    this.results();
  }

  /** Who the player is and what comes first. */
  brief() {
    if (this.me.role === "rascal") headline("You are a rascal", "Buy fireworks from a dealer: follow the arrow. Stay away from yellow vests", "info", 3);
    else headline("You are on patrol", "Find rascals: look for a rocket sticking out of a rucksack, then get close and press Catch", "info", 3);
  }

  /** Final standings of the people; team totals count computer players too. Online the next round starts by itself after `next` seconds. */
  results(next = 0) {
    const r = this.sim.board();
    $("verdict").textContent = r.winner === null ? "It's a draw" : r.winner === this.me.role ? "Your team wins!" : r.winner === "patrol" ? "The patrol wins" : "The rascals win";
    $("again").hidden = Boolean(next);
    $("next").hidden = !next;
    if (next) {
      const end = performance.now() + next * 1000, show = () => {
        const left = Math.ceil((end - performance.now()) / 1000);
        $("next").textContent = left > 0 ? `Next round in ${left} s` : "The next round is starting";
        if (left > 0 && !$("results").hidden) setTimeout(show, 250);
      };
      $("results").hidden = false;
      show();
    }
    this.totals($("totals"), r);
    $("players").replaceChildren(...r.players.filter((p) => !p.bot).map((p, i) => {
      const tr = document.createElement("tr");
      if (p.id === "me") tr.className = "me";
      for (const text of [String(i + 1), p.name, p.role === "patrol" ? "Patrol" : "Rascal", `€${p.earned}`]) tr.append(Object.assign(document.createElement("td"), { textContent: text }));
      return tr;
    }));
    document.exitPointerLock?.();
    $("results").hidden = false;
    this.sound.bells();
  }
}

/** A soft column of light with a turning ring, visible from down the street. */
function beacon(color: string) {
  const g = new THREE.Group(), glow = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
  g.add(new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 26, 20, 1, true).translate(0, 13, 0), glow));
  g.add(new THREE.Mesh(new THREE.TorusGeometry(1.15, 0.07, 6, 28).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color })));
  g.add(new THREE.Mesh(new THREE.RingGeometry(1.1, 1.45, 32).rotateX(-Math.PI / 2).translate(0, 0.05, 0), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide })));
  return g;
}
