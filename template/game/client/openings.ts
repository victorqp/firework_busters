import * as THREE from "three";
import { Floats } from "./mesher.ts";

/** What an opening is: a window with so many panes side by side and above each other, or a door. */
export interface Opening { across?: number; rows?: number; door?: boolean; lit?: boolean; cloth?: number; seed: number }

/** Windows and doors that lie back in the wall. Each is one flat rectangle; how deep one looks into it is worked out for every pixel. */
export class Openings {
  pos = new Floats(); nor = new Floats(); spot = new Floats(); size = new Floats(); kind = new Floats(); frame = new Floats(); pane = new Floats(); wall = new Floats();
  /** Corners from the lower left, seen from outside. */
  add(p: THREE.Vector3[], n: THREE.Vector3, w: number, h: number, o: Opening, frame: THREE.Color, pane: THREE.Color, wall: THREE.Color) {
    for (const i of [0, 1, 2, 0, 2, 3]) {
      this.pos.add3(p[i].x, p[i].y, p[i].z); this.nor.add3(n.x, n.y, n.z); this.spot.add2(i === 1 || i === 2 ? w : 0, i > 1 ? h : 0); this.size.add2(w, h);
      this.kind.add2(o.door ? -1 : (o.across ?? 1), o.rows ?? 1); this.kind.add2(o.lit ? 1 : 0, (o.cloth ?? 0) + (o.seed % 97) / 100);
      this.frame.add3(frame.r, frame.g, frame.b); this.pane.add3(pane.r, pane.g, pane.b); this.wall.add3(wall.r, wall.g, wall.b);
    }
  }
  /** In steps, as the lists are long. */
  *geometry(): Generator<void, THREE.BufferGeometry> {
    const g = new THREE.BufferGeometry();
    for (const [name, list, n] of [["position", this.pos, 3], ["normal", this.nor, 3], ["spot", this.spot, 2], ["size", this.size, 2], ["kind", this.kind, 4], ["frame", this.frame, 3], ["pane", this.pane, 3], ["wall", this.wall, 3]] as const) { yield; g.setAttribute(name, list.attribute(n)); }
    return g;
  }
}

export function openingMaterial(night: boolean, around: THREE.Texture) {
  const m = new THREE.MeshLambertMaterial({ polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.around = { value: around };
    shader.vertexShader = shader.vertexShader.replace("#include <common>", `#include <common>
attribute vec2 spot, size; attribute vec4 kind; attribute vec3 frame, pane, wall;
varying vec2 vSpot, vSize; varying vec4 vKind; varying vec3 vFrame, vPane, vWall, vEye, vOut;`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
vSpot = spot; vSize = size; vKind = kind; vFrame = frame; vPane = pane; vWall = wall; vOut = normal;
{ vec3 to = cameraPosition - (modelMatrix * vec4(position, 1.0)).xyz; vEye = vec3(dot(to, vec3(normal.z, 0.0, -normal.x)), to.y, dot(to, normal)); }`);
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>
uniform samplerCube around;
varying vec2 vSpot, vSize; varying vec4 vKind; varying vec3 vFrame, vPane, vWall, vEye, vOut;
float shineOf = 0.0; float glowOf = 0.0;
float line(float at, float half_, float soft) { return 1.0 - smoothstep(half_ - soft, half_ + soft, abs(at)); }`)
      .replace("#include <color_fragment>", `#include <color_fragment>
{
  bool door = vKind.x < 0.0;
  float across = vKind.x; bool shop = across > 49.0; if (shop) across -= 50.0;
  float deep = door ? 0.17 : shop ? 0.75 : 0.13, soft = max(fwidth(vSpot.x), fwidth(vSpot.y)) * 0.7 + 0.002;
  vec2 go = -vEye.xy / max(vEye.z, 0.02), at = vSpot + go * deep, size = vSize;
  vec3 c;
  if (at.x < 0.0 || at.y < 0.0 || at.x > size.x || at.y > size.y) {
    // The side of the hole: wall, darker further in; the sill at the bottom catches the light.
    float tx = go.x > 0.0 ? (size.x - vSpot.x) / go.x : go.x < 0.0 ? -vSpot.x / go.x : 9.0, ty = go.y > 0.0 ? (size.y - vSpot.y) / go.y : go.y < 0.0 ? -vSpot.y / go.y : 9.0;
    float in_ = clamp(min(tx, ty) / deep, 0.0, 1.0);
    c = tx < ty ? vWall * mix(0.78, 0.46, in_) : go.y > 0.0 ? vWall * mix(0.42, 0.24, in_) : vec3(0.52, 0.50, 0.46) * mix(1.0, 0.62, in_);
  } else {
    float edge = min(min(at.x, size.x - at.x), min(at.y, size.y - at.y));
    // Under the top of the hole and along the side of the sun it is darker.
    float shade = mix(0.46, 1.0, smoothstep(0.0, 0.24, size.y - at.y)) * mix(0.7, 1.0, smoothstep(0.0, 0.12, at.x)) * mix(0.82, 1.0, smoothstep(0.0, 0.06, size.x - at.x));
    if (door) {
      float rim = 0.075;
      c = vFrame;
      if (edge > rim || at.y < rim) {
        vec2 q = vec2((at.x - rim) / (size.x - 2.0 * rim), at.y / (size.y - rim));
        c = vPane * 0.96;
        // A window at eye level, two panels below it, a letterbox and a handle.
        vec2 a = abs(q - vec2(0.5, 0.77)) - vec2(0.27, 0.115), b = abs(q - vec2(0.5, 0.30)) - vec2(0.33, 0.19);
        float pane = max(a.x * size.x, a.y * size.y), panel = max(b.x * size.x, b.y * size.y);
        c *= 1.0 - 0.45 * line(panel, 0.012, soft) - 0.10 * step(panel, 0.0);
        c = mix(c, c * 0.5, line(pane, 0.014, soft));
        if (pane < 0.0) { c = vec3(0.05, 0.065, 0.08); shineOf = 0.9; if (vKind.z > 0.5) { c = vec3(1.0, 0.74, 0.40); glowOf = 0.85; shineOf = 0.1; } }
        float slot = max(abs(q.x - 0.5) * size.x - 0.13, abs(q.y - 0.565) * size.y - 0.02), grip = length((q - vec2(vKind.w > 0.5 ? 0.1 : 0.9, 0.46)) * size) - 0.03;
        c = mix(c, vec3(0.62, 0.62, 0.60), max(1.0 - smoothstep(-soft, soft, slot), 1.0 - smoothstep(-soft, soft, grip)));
        c *= mix(0.55, 1.0, smoothstep(0.0, 0.05, edge < rim ? 0.05 : edge - rim));
      }
    } else {
      float rim = 0.062, cellw = size.x / across, cellh = size.y / vKind.y;
      float bars = 0.0;
      if (across > 1.5) bars = max(bars, line(at.x - cellw * clamp(floor(at.x / cellw + 0.5), 1.0, across - 1.0), vKind.y > 1.5 ? 0.018 : 0.032, soft));
      if (vKind.y > 1.5) bars = max(bars, line(at.y - cellh * clamp(floor(at.y / cellh + 0.5), 1.0, vKind.y - 1.0), vKind.y > 2.5 ? 0.018 : 0.03, soft));
      float wood = max(bars, 1.0 - smoothstep(rim - soft, rim + soft, edge));
      // The glass lies a little further back than the frame, which throws a thin shadow on it.
      vec2 far = vSpot + go * (deep + 0.045), rest = min(far, size - far);
      vec3 glass = vPane; float cloth = floor(vKind.w);
      shineOf = 1.0 - wood;
      if (vKind.z > 0.5) { glowOf = 1.0 - wood; shineOf *= 0.15; glass *= mix(0.82, 1.06, smoothstep(0.0, size.y, far.y)); }
      if (cloth > 0.5) {
        float fold = 0.86 + 0.14 * sin(far.x * 46.0), side = min(far.x, size.x - far.x);
        float hung = cloth < 1.5 ? 1.0 - smoothstep(size.x * 0.15, size.x * 0.15 + 0.012, side) : smoothstep(size.y * 0.52, size.y * 0.52 + 0.01, far.y);
        vec3 stuff = cloth < 1.5 ? vec3(0.80, 0.76, 0.68) * fold : vec3(0.80, 0.78, 0.74) * (0.9 + 0.1 * sin(far.y * 90.0));
        glass = mix(glass, vKind.z > 0.5 ? glass * stuff : stuff * 0.62, hung); shineOf *= 1.0 - 0.55 * hung;
      }
      glass *= mix(0.55, 1.0, smoothstep(rim, rim + 0.05, min(rest.x, rest.y)));
      c = mix(glass, vFrame, wood);
    }
    c *= glowOf > 0.5 ? 1.0 : shade;
    shineOf *= mix(0.45, 1.0, shade);
  }
  diffuseColor.rgb = c;
}`)
      .replace("#include <opaque_fragment>", `
{
  vec3 t = vec3(vOut.z, 0.0, -vOut.x), look = -normalize(t * vEye.x + vec3(0.0, vEye.y, 0.0) + vOut * vEye.z), back = reflect(look, vOut);
  float slant = pow(1.0 - clamp(-dot(look, vOut), 0.0, 1.0), 3.0);
  outgoingLight = mix(outgoingLight, textureCube(around, vec3(-back.x, back.yz)).rgb, shineOf * (${night ? "0.10 + 0.40" : "0.30 + 0.55"} * slant));
  outgoingLight = mix(outgoingLight, diffuseColor.rgb, glowOf);
}
#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => `opening${night}`;
  return m;
}
