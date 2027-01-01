/** Shows a spot of a map in a real browser: `view(region, x, y, height, yaw, pitch, day|night)`. Used by hand, through the Vite server, to look at materials. */
import * as THREE from "three";
import { Scenery } from "../template/game/client/scene.ts";
import { loadWorld } from "../template/game/client/world.ts";

let made: { key: string; scenery: any } | null = null;
export async function view(region: string, x: number, y: number, h: number, yaw: number, pitch: number, mode: "day" | "night", width: number, height: number, later = 0) {
  const canvas = document.querySelector("canvas")!, renderer = ((window as any).renderer ??= new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true }));
  renderer.setSize(width, height, false);
  if (made?.key !== region + mode) made = { key: region + mode, scenery: new Scenery(await loadWorld(region), mode) };
  if (!(made as any).photos) { (made as any).photos = true; made.scenery.photos(); await new Promise((r) => setTimeout(r, 2500)); }
  const s = made.scenery, camera = new THREE.PerspectiveCamera(70, width / height, 0.1, 1500);
  while (s.buildNext(x, y, 260));
  for (let i = 0; i < 40; i++) s.update(x, y);
  s.reflect(3 + later, renderer);
  s.shadows?.(true); renderer.shadowMap.enabled = true; renderer.toneMapping = THREE.NeutralToneMapping;
  camera.position.set(x, h, -y); camera.rotation.order = "YXZ"; camera.rotation.set((pitch * Math.PI) / 180, (yaw * Math.PI) / 180, 0);
  renderer.render(s.scene, camera);
  return renderer.info.render.calls;
}

/** The same spot with everybody who walks, rides and drives there, after `t` seconds around a player at `px, py`. */
export async function street(region: string, x: number, y: number, h: number, yaw: number, pitch: number, px: number, py: number, t: number, mode: "day" | "night", width: number, height: number) {
  await view(region, x, y, h, yaw, pitch, mode, width, height);
  const { Traffic } = await import("../template/game/client/traffic.ts"), { toGameMap } = await import("../template/game/client/mapdata.ts"), { scenery } = made!, world = await loadWorld(region);
  const traffic = new Traffic(scenery.scene, world, toGameMap(world), mode), me = { x: px, y: py, z: 0 };
  for (let i = 0; i < t * 20; i++) traffic.update(1 / 20, me);
  await new Promise((r) => setTimeout(r, 1500)); traffic.update(1 / 20, me);
  await view(region, x, y, h, yaw, pitch, mode, width, height);
  for (const o of [...scenery.scene.children]) if (o.isInstancedMesh && o.frustumCulled === false) scenery.scene.remove(o);
}

/** One kind of fireworks, `t` seconds after launch. */
export async function firework(effect: string, t: number, width: number, height: number, mode: "day" | "night" = "night") {
  const { EFFECTS, Fireworks } = await import("../template/game/client/fireworks.ts"), { shape, style, colors } = (EFFECTS as any)[effect];
  const canvas = document.querySelector("canvas")!, renderer = ((window as any).renderer ??= new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true }));
  renderer.setSize(width, height, false);
  const scene = new THREE.Scene(), show = new Fireworks(scene, mode === "day"), camera = new THREE.PerspectiveCamera(55, width / height, 0.5, 2000);
  scene.background = new THREE.Color(mode === "day" ? "#9cc4e8" : "#080b1e");
  camera.position.set(0, 30, 105); camera.lookAt(0, 48, 0);
  show.launch(0, 0, 60, 0.95, colors[0], shape(), style, effect as any);
  for (let i = 0; i < t * 60; i++) show.update(1 / 60);
  renderer.render(scene, camera);
}

/** The whole show of the game above a real street, `t` seconds after it began. */
export async function show(region: string, x: number, y: number, size: "small" | "medium" | "large", t: number, mode: "day" | "night", width: number, height: number) {
  const { Celebration } = await import("../template/game/client/celebration.ts"), quiet: any = new Proxy({}, { get: () => () => {} });
  const canvas = document.querySelector("canvas")!, renderer = ((window as any).renderer ??= new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true }));
  renderer.setSize(width, height, false); renderer.toneMapping = THREE.NeutralToneMapping; renderer.toneMappingExposure = mode === "night" ? 1.55 : 1;
  const scenery = new Scenery(await loadWorld(region), mode), party = new Celebration(scenery, quiet, () => ({ x, y, yaw: 0 }), document.createElement("div"));
  while (scenery.buildNext(x, y, 260));
  for (let i = 0; i < 40; i++) scenery.update(x, y);
  party.start({ x, y }, size, "", 2027, "full");
  for (let i = 0; i < t * 60; i++) party.update(1 / 60);
  party.render(renderer);
}

/** All kinds of winter trees next to each other. */
export async function trees(width: number, height: number) {
  const { TREES, winterTree, barkTint } = await import("../template/game/client/trees.ts");
  const canvas = document.querySelector("canvas")!, renderer = ((window as any).renderer ??= new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true }));
  renderer.setSize(width, height, false);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(30, width / height, 0.1, 500); scene.background = new THREE.Color("#a9c6e6");
  scene.add(new THREE.HemisphereLight("#dde5ee", "#9a8c78", 2)); const sun = new THREE.DirectionalLight("#ffe6c0", 5); sun.position.set(0.6, 0.5, 0.7); scene.add(sun);
  TREES.forEach((k, i) => [0, 1].forEach((v) => { const m = new THREE.Mesh(winterTree(k, v), new THREE.MeshLambertMaterial({ color: barkTint("", k, i).multiply(new THREE.Color("#7d7468")) })); m.position.set((i - 3) * 1.05, v ? 0 : 1.12, 0); scene.add(m); }));
  camera.position.set(0, 1.05, 7.6 * (16 / 9) / (width / height) * 0.72); camera.lookAt(0, 1.08, 0); renderer.render(scene, camera);
}

/** A tram near a place, with its rails: the traffic runs until one is close. */
export async function tram(region: string, x: number, y: number, yaw: number, mode: "day" | "night", width: number, height: number) {
  await view(region, x, y, 2, yaw, -4, mode, width, height);
  const { Traffic } = await import("../template/game/client/traffic.ts"), { toGameMap } = await import("../template/game/client/mapdata.ts"), world = await loadWorld(region), s = made!.scenery;
  const traffic: any = new Traffic(s.scene, world, toGameMap(world), mode), me = { x, y, z: 0 }; let best = 1e9;
  const a = (yaw * Math.PI) / 180, front = (b: any) => { const dx = b.x - x, dy = b.y - y; return -dx * Math.sin(a) + dy * Math.cos(a) > 8; };
  for (let i = 0; i < 9000; i++) { traffic.update(1 / 30, me); const near = traffic.trams.bodies().filter(front).map((b: any) => Math.hypot(b.x - x, b.y - y)); best = Math.min(9999, ...near); if (i > 200 && best < 24) break; }
  const renderer = (window as any).renderer, camera = new THREE.PerspectiveCamera(70, width / height, 0.1, 1500);
  camera.position.set(x, 2, -y); camera.rotation.order = "YXZ"; camera.rotation.set(-0.06, a, 0); renderer.render(s.scene, camera);
  return best;
}
