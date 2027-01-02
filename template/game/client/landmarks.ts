import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

import type { Loose, Stand, Vaults } from "./vaults.ts";

/** Defined per region in regions/<id>.json; positions are metres from the region's origin. */
export type Landmark =
  /** Well known, but drawn like any other building: only a name on the map. */
  | { kind: "name"; name: string; at: [number, number]; footprint: [number, number][] }
  | { kind: "ring-bridge"; name: string; at: [number, number]; radius: number; width: number; deck: number; mast: number; cables: number }
  | { kind: "printed-concrete"; name: string; at: [number, number]; building: string }
  | Vaults | Stand | Loose
  /** Footprint counter-clockwise; the entrance recess is cut into the start of the second wall. */
  | { kind: "mirror"; name: string; at: [number, number]; height: number; footprint: [number, number][] };

/** A circular cable-stayed bridge around one mast, such as the Hovenring. */
export function ringBridge(l: Extract<Landmark, { kind: "ring-bridge" }>, night: boolean): THREE.Group {
  const g = new THREE.Group(), inner = l.radius - l.width / 2, outer = l.radius + l.width / 2;
  const steel = new THREE.MeshLambertMaterial({ color: "#e9ecee", side: THREE.DoubleSide, emissive: "#9fb4d8", emissiveIntensity: night ? 0.35 : 0 });
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material) => { const m = new THREE.Mesh(geo, mat); g.add(m); return m; };
  // Cross-section of the deck: thin at the outer edge, thick at the counterweight inside.
  const profile = [[inner - 0.9, -0.9], [inner - 0.2, -1.1], [outer, -0.25], [outer, 0], [inner - 0.9, 0], [inner - 0.9, -0.9]];
  add(new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, l.deck + y)), 72), steel);
  // The red of the cycle path and its white line are laid by scene.ts, as on every other bridge.
  const mast = new THREE.CylinderGeometry(0.25, 1.1, l.mast, 14).translate(0, l.mast / 2, 0);
  add(mast, steel);

  const rails: THREE.BufferGeometry[] = [];
  for (const r of [inner, outer]) {
    rails.push(new THREE.TorusGeometry(r, 0.05, 4, 72).rotateX(Math.PI / 2).translate(0, l.deck + 1.2, 0));
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * Math.PI * 2;
      rails.push(new THREE.BoxGeometry(0.06, 1.2, 0.06).translate(Math.cos(a) * r, l.deck + 0.6, Math.sin(a) * r));
    }
  }
  const strip = (geos: THREE.BufferGeometry[]) => mergeGeometries(geos.map((x) => x.toNonIndexed()))!;
  add(strip(rails), steel);

  const cables: number[] = [];
  for (let i = 0; i < l.cables; i++) {
    const a = ((i + 0.5) / l.cables) * Math.PI * 2;
    cables.push(0, l.mast * 0.83, 0, Math.cos(a) * inner, l.deck, Math.sin(a) * inner);
  }
  g.add(new THREE.LineSegments(new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(cables, 3)),
    new THREE.LineBasicMaterial({ color: night ? "#cfe0ff" : "#c4ccd4" })));

  // Pairs of slanted columns near the four approaches.
  const legs: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) for (const s of [-1, 1]) {
    const a = ((i + 0.5) / 4) * Math.PI * 2 + s * 0.09;
    legs.push(new THREE.CylinderGeometry(0.22, 0.3, l.deck - 0.6, 7).translate(Math.cos(a) * l.radius, (l.deck - 0.6) / 2, Math.sin(a) * l.radius));
  }
  add(strip(legs), steel);
  if (night) add(new THREE.TorusGeometry(inner - 0.6, 0.12, 4, 72).rotateX(Math.PI / 2).translate(0, l.deck - 1.05, 0), new THREE.MeshBasicMaterial({ color: "#eaf3ff" }));
  g.position.set(l.at[0], 0, -l.at[1]);
  return g;
}

/** Walls of 3D-printed concrete: fine horizontal layers, each slightly different. */
export function printedConcrete() {
  const el = document.createElement("canvas");
  el.width = 8; el.height = 256;
  const c = el.getContext("2d")!;
  for (let y = 0; y < 256; y += 8) {
    const v = 182 + Math.round(Math.sin(y * 12.9) * 9);
    for (let i = 0; i < 8; i++) {
      const s = v - Math.abs(i - 3) * 13; // every layer bulges a little
      c.fillStyle = `rgb(${s},${s - 3},${s - 9})`;
      c.fillRect(0, y + i, 8, 1);
    }
  }
  const map = new THREE.CanvasTexture(el);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return new THREE.MeshLambertMaterial({ map });
}

/** A house clad in mirror panels with black window frames and a dark recessed entrance. */
export function mirrorHouse(l: Extract<Landmark, { kind: "mirror" }>, glass: THREE.Material): THREE.Group {
  const g = new THREE.Group(), black = new THREE.MeshLambertMaterial({ color: "#15171a" });
  l.footprint.forEach(([ax, ay], i) => {
    const [bx, by] = l.footprint[(i + 1) % l.footprint.length], len = Math.hypot(bx - ax, by - ay);
    const wall = new THREE.Group();
    wall.position.set((ax + bx) / 2, 0, -(ay + by) / 2);
    wall.rotation.y = Math.atan2(by - ay, bx - ax);
    const face = new THREE.PlaneGeometry(len, l.height).translate(0, l.height / 2, 0);
    const uv = face.attributes.uv as THREE.BufferAttribute; // one texture tile per 1.2 m panel
    for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * Math.round(len / 1.2), uv.getY(k) * 2);
    wall.add(new THREE.Mesh(face, glass));
    const panel = (x: number, y: number, w: number, h: number) => wall.add(new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.12).translate(x, y + h / 2, 0.02), black));
    if (i === 1) panel(-len / 2 + 5, 0, 9.5, 2.9);
    for (const at of i % 2 ? [0.05, 0.3] : [-0.2, 0.25]) {
      const w = at === 0.3 ? 1.9 : 0.9;
      panel(at * len, 3.6, w, 2.6);
      wall.add(new THREE.Mesh(new THREE.PlaneGeometry(w - 0.3, 2.4).translate(at * len - 0.05, 4.9, 0.1), new THREE.MeshLambertMaterial({ color: "#56707f" })));
    }
    g.add(wall);
  });
  const roof = new THREE.Shape(l.footprint.map(([x, y]) => new THREE.Vector2(x, y)));
  g.add(new THREE.Mesh(new THREE.ShapeGeometry(roof).rotateX(-Math.PI / 2).translate(0, l.height, 0), black));
  return g;
}

function panelSeams() {
  const el = document.createElement("canvas");
  el.width = el.height = 128;
  const c = el.getContext("2d")!;
  c.fillStyle = "#fff"; c.fillRect(0, 0, 128, 128);
  c.strokeStyle = "#8d969c"; c.lineWidth = 2; c.strokeRect(0, 0, 128, 128);
  const map = new THREE.CanvasTexture(el);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 8;
  return map;
}

/** Mirror glass that reflects the real surroundings, captured once they have been built. */
export class Mirror {
  readonly material: THREE.MeshBasicMaterial;
  private readonly cube: THREE.CubeCamera;
  private wait = 1.5;

  constructor(private scene: THREE.Scene, at: THREE.Vector3) {
    const target = new THREE.WebGLCubeRenderTarget(512, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    this.cube = new THREE.CubeCamera(0.5, 400, target);
    this.cube.position.copy(at);
    scene.add(this.cube);
    this.material = new THREE.MeshBasicMaterial({ envMap: target.texture, map: panelSeams(), color: "#dfe8ee" });
  }

  /** `own` is hidden during the capture, otherwise the house would only see itself. */
  update(dt: number, renderer: THREE.WebGLRenderer, own: THREE.Object3D) {
    if (this.wait <= 0 || (this.wait -= dt) > 0) return;
    own.visible = false;
    this.cube.update(renderer, this.scene);
    own.visible = true;
  }
}
