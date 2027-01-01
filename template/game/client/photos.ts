import * as THREE from "three";
import { overgrown } from "./edges.ts";
import { NOISE } from "./noise.ts";

/** Pictures of real surfaces from ambientCG (CC0), made by template/pipeline/materials.py. Metres that one picture covers. */
const FILES = {
  brick: [new URL("./photos/brick.webp", import.meta.url).href, 1.38, 1.38], tiles: [new URL("./photos/tiles.webp", import.meta.url).href, 4.2, 4.2],
  clinker: [new URL("./photos/clinker.webp", import.meta.url).href, 1.65, 1.65], slabs: [new URL("./photos/slabs.webp", import.meta.url).href, 1.8, 0.9],
  parking: [new URL("./photos/parking.webp", import.meta.url).href, 2.1, 2.1], asphalt: [new URL("./photos/asphalt.webp", import.meta.url).href, 2.6, 2.6],
  bark: [new URL("./photos/bark.webp", import.meta.url).href, 1, 1], gravel: [new URL("./photos/gravel.webp", import.meta.url).href, 1.6, 1.6], setts: [new URL("./photos/setts.webp", import.meta.url).href, 1.5, 1.5],
  grass: [new URL("./photos/grass.webp", import.meta.url).href, 2.3, 2.3], moss: [new URL("./photos/moss.webp", import.meta.url).href, 3.1, 3.1],
} as const;
const HEIGHTS = {
  bark: new URL("./photos/bark-height.webp", import.meta.url).href,
  clinker: new URL("./photos/clinker-height.webp", import.meta.url).href, slabs: new URL("./photos/slabs-height.webp", import.meta.url).href, parking: new URL("./photos/parking-height.webp", import.meta.url).href,
  gravel: new URL("./photos/gravel-height.webp", import.meta.url).href, setts: new URL("./photos/setts-height.webp", import.meta.url).href,
  asphalt: new URL("./photos/asphalt-height.webp", import.meta.url).href, grass: new URL("./photos/grass-height.webp", import.meta.url).href, moss: new URL("./photos/moss-height.webp", import.meta.url).href,
} as const;
type Name = keyof typeof FILES;
/** Which picture lies on which ground, tinted, with how much depth, and how much lighter than the photo. */
const LAID: Record<string, [keyof typeof HEIGHTS, string, number, number?]> = {
  brickroad: ["clinker", "#cfe4ec", 2.4, 1.22], footway: ["slabs", "#e8e2d8", 1.6], paving: ["slabs", "#dcd5ca", 1.6], parking: ["parking", "#dccfc2", 2, 1.15], yard: ["slabs", "#cfc6b8", 1.4],
  asphalt: ["asphalt", "#fffaf2", 0.7, 1.35], busway: ["asphalt", "#fff2ea", 0.7, 1.45], cycleway: ["asphalt", "#e89a8a", 0.6, 1.5], grass: ["grass", "#dbe6c0", 3], woods: ["moss", "#a59a78", 3],
};
/** The same material looks the same on a road and on a pavement; written after the dot in the name of the ground. */
const MADE: Record<string, [keyof typeof HEIGHTS, string, number, number?]> = {
  gravel: ["gravel", "#e2d3b4", 2.2, 0.95], tar: ["asphalt", "#f4f1ec", 0.7, 1.4], brick: ["clinker", "#cbdde4", 2.4, 1.24], stone: ["parking", "#e2d6c9", 2, 1.18], sett: ["setts", "#d9d6d2", 3], slab: ["slabs", "#e2dbd0", 1.6], grass: ["parking", "#a9b483", 2.2],
  rough: ["moss", "#cdbd98", 3.2, 1.3],
};
const RED: typeof MADE = { slab: ["slabs", "#c98f80", 1.6, 1], brick: ["clinker", "#dcc8c2", 2.4, 1.15] };
const laid = (kind: string) => { const [role, made] = kind.split("."); return made ? (role === "cycleway" && RED[made]) || MADE[made] : LAID[kind]; };
export interface Set { verge?: THREE.MeshLambertMaterial; leaves?: THREE.MeshLambertMaterial; walls: Record<string, THREE.MeshLambertMaterial>; roof: THREE.MeshLambertMaterial; ground: Record<string, THREE.MeshLambertMaterial>; slope: Record<string, THREE.MeshLambertMaterial>; brickwall: THREE.MeshLambertMaterial; base: THREE.MeshLambertMaterial; bark: THREE.MeshLambertMaterial }

/** Walls and roofs keep the colour of the building: the picture says how high and how light a spot is, and where the mortar runs. */
const own = (rise: number) => (shader: THREE.WebGLProgramParametersWithUniforms) => {
  shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vSpot;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvSpot = (modelMatrix * vec4(position, 1.0)).xyz;");
  shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>\nvarying vec3 vSpot;\n${NOISE}`)
    .replace("#include <map_fragment>", "vec3 made = texture2D(map, vMapUv).rgb;")
    .replace("#include <color_fragment>", `#include <color_fragment>
      // Mortar takes on some of the colour around it: next to dark brick it is not white.
      vec3 joint = mix(vec3(0.52, 0.49, 0.45), diffuseColor.rgb * 1.5 + 0.05, 0.62);
      diffuseColor.rgb = mix(diffuseColor.rgb * made.g * 2.0 + 0.012, joint * made.g * 1.5, made.b);
      // Rain and dirt: no wall is the same colour everywhere.
      diffuseColor.rgb *= 0.88 + 0.24 * puff(vec2(vSpot.x + vSpot.z, vSpot.y * 0.6) * 0.45);
      ${rise ? `diffuseColor.rgb *= mix(${(1 - rise).toFixed(2)}, 1.0, smoothstep(-0.2, 2.6, vSpot.y));` : ""}`);
};
/** Ground: patches of wear, larger than the picture, so that nobody sees it repeat. */
const worn = (amount: number) => (shader: THREE.WebGLProgramParametersWithUniforms) => {
  shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vSpot;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvSpot = (modelMatrix * vec4(position, 1.0)).xyz;");
  shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>\nvarying vec3 vSpot;\n${NOISE}`)
    .replace("#include <color_fragment>", `#include <color_fragment>
      diffuseColor.rgb *= ${(1 - amount / 2).toFixed(3)} + ${amount.toFixed(3)} * (puff(vSpot.xz * 0.11) * 0.55 + puff(vSpot.xz * 0.43 + 9.0) * 0.45);`);
};

let loading: Promise<Record<string, THREE.Texture>> | null = null;
function load() {
  const one = (url: string, colour: boolean, wide: number, high: number) => new THREE.TextureLoader().loadAsync(url).then((t) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; t.repeat.set(1 / wide, 1 / high);
    t.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    return t;
  });
  return (loading ??= Promise.all([
    // The uv of walls and roofs counts in steps of two metres, that of the ground in metres.
    ...(Object.entries(FILES) as [Name, readonly [string, number, number]][]).map(([k, [url, w, h]]) => one(url, k !== "brick" && k !== "tiles", k === "brick" || k === "tiles" ? w / 2 : w, k === "brick" || k === "tiles" ? h / 2 : h).then((t) => [k, t] as const)),
    ...(Object.entries(HEIGHTS) as [keyof typeof HEIGHTS, string][]).map(([k, url]) => one(url, false, FILES[k][1], FILES[k][2]).then((t) => [`${k}-height`, t] as const)),
  ]).then((all) => Object.fromEntries(all)));
}

/** Put the photos on the materials once they are in. Until then, and when they cannot be loaded, the painted ones stay. */
export async function photograph(mats: Set & { car?: THREE.Material }, night: boolean): Promise<void> {
  const pic = await load(), change = (m: THREE.MeshLambertMaterial, map: THREE.Texture, height: THREE.Texture, depth: number, shader: THREE.Material["onBeforeCompile"], key: string) => {
    m.map = map; m.bumpMap = height; m.bumpScale = depth; m.userData.depth = depth; m.userData.height = height; m.onBeforeCompile = shader; m.customProgramCacheKey = () => key; m.needsUpdate = true;
  };
  const rise = night ? 0.28 : 0.34;
  change(mats.walls.brick, pic.brick, pic.brick, 2.6, own(rise), `brick${rise}`);
  change(mats.brickwall, pic.brick, pic.brick, 2.6, own(0), "brick0");
  change(mats.roof, pic.tiles, pic.tiles, 3, own(0), "brick0");
  for (const set of [mats.ground, mats.slope]) for (const kind of Object.keys(set)) {
    if (!laid(kind)) continue;
    const [name, tint, depth, light = 1.1] = laid(kind);
    set[kind].color.set(tint).multiplyScalar(light);
    const wear = kind.startsWith("grass") || kind === "woods" ? 0.5 : 0.28;
    change(set[kind], pic[name], pic[`${name}-height`], depth, worn(wear), `worn${wear}`);
  }
  // The grass that grows over an edge is the same grass as next to it.
  for (const [m, kind] of [[mats.verge, "grass"], [mats.leaves, "woods"]] as const) if (m) {
    const [name, tint, depth, light = 1.1] = LAID[kind];
    m.color.set(tint).multiplyScalar(light);
    change(m, pic[name], pic[`${name}-height`], depth, worn(0.5), "worn0.5");
    overgrown(m, kind === "grass");
  }
  const { bark } = mats;
  bark.map = pic.bark; bark.bumpMap = pic["bark-height"]; bark.bumpScale = 4; bark.color.set(night ? "#a3a09c" : "#aaa7a4"); bark.needsUpdate = true;
  const { base } = mats, big = pic.grass;
  base.color.set(LAID.grass[1]).multiplyScalar(1.1);
  change(base, big, pic["grass-height"], 3, worn(0.5), "worn0.5");
}
