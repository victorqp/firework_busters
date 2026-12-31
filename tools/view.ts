/** Shows a spot of a map in a real browser: `view(region, x, y, height, yaw, pitch, day|night)`. Used by hand, through the Vite server, to look at materials. */
import * as THREE from "three";
import { Scenery } from "../template/game/client/scene.ts";
import { loadWorld } from "../template/game/client/world.ts";

let made: { key: string; scenery: any } | null = null;
export async function view(region: string, x: number, y: number, h: number, yaw: number, pitch: number, mode: "day" | "night", width: number, height: number, later = 0) {
  const canvas = document.querySelector("canvas")!, renderer = ((window as any).renderer ??= new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true }));
  renderer.setSize(width, height, false);
  if (made?.key !== region + mode) made = { key: region + mode, scenery: new Scenery(await loadWorld(region), mode) };
  const s = made.scenery, camera = new THREE.PerspectiveCamera(70, width / height, 0.1, 1500);
  while (s.buildNext(x, y, 260));
  for (let i = 0; i < 40; i++) s.update(x, y);
  s.reflect(3 + later, renderer);
  camera.position.set(x, h, -y); camera.rotation.order = "YXZ"; camera.rotation.set((pitch * Math.PI) / 180, (yaw * Math.PI) / 180, 0);
  renderer.render(s.scene, camera);
  return renderer.info.render.calls;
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
