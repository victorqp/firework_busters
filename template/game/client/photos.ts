import * as THREE from "three";

/** Pictures of real surfaces from ambientCG (CC0), made by template/pipeline/materials.py. Metres that one picture covers. */
const FILES = {
  brick: [new URL("./photos/brick.webp", import.meta.url).href, 1.38, 1.38], tiles: [new URL("./photos/tiles.webp", import.meta.url).href, 4.2, 4.2],
  clinker: [new URL("./photos/clinker.webp", import.meta.url).href, 1.65, 1.65], slabs: [new URL("./photos/slabs.webp", import.meta.url).href, 1.8, 0.9],
  parking: [new URL("./photos/parking.webp", import.meta.url).href, 2.1, 2.1], asphalt: [new URL("./photos/asphalt.webp", import.meta.url).href, 2.6, 2.6],
  bark: [new URL("./photos/bark.webp", import.meta.url).href, 1, 1], grass: [new URL("./photos/grass.webp", import.meta.url).href, 2.3, 2.3], moss: [new URL("./photos/moss.webp", import.meta.url).href, 3.1, 3.1],
} as const;
const HEIGHTS = {
  bark: new URL("./photos/bark-height.webp", import.meta.url).href,
  clinker: new URL("./photos/clinker-height.webp", import.meta.url).href, slabs: new URL("./photos/slabs-height.webp", import.meta.url).href, parking: new URL("./photos/parking-height.webp", import.meta.url).href,
  asphalt: new URL("./photos/asphalt-height.webp", import.meta.url).href, grass: new URL("./photos/grass-height.webp", import.meta.url).href, moss: new URL("./photos/moss-height.webp", import.meta.url).href,
} as const;
type Name = keyof typeof FILES;
/** Which picture lies on which ground, tinted, with how much depth, and how much lighter than the photo. */
const LAID: Record<string, [keyof typeof HEIGHTS, string, number, number?]> = {
  brickroad: ["clinker", "#f2e6e0", 2.4], footway: ["slabs", "#e8e2d8", 1.6], paving: ["slabs", "#dcd5ca", 1.6], parking: ["parking", "#d6cbc4", 2], yard: ["slabs", "#cfc6b8", 1.4],
  asphalt: ["asphalt", "#fffaf2", 0.7, 1.35], busway: ["asphalt", "#fff2ea", 0.7, 1.45], cycleway: ["asphalt", "#ff7f68", 0.6, 1.75], grass: ["grass", "#dbe6c0", 3], woods: ["moss", "#a59a78", 3],
};
export interface Set { walls: Record<string, THREE.MeshLambertMaterial>; roof: THREE.MeshLambertMaterial; ground: Record<string, THREE.MeshLambertMaterial>; slope: Record<string, THREE.MeshLambertMaterial>; brickwall: THREE.MeshLambertMaterial; base: THREE.MeshLambertMaterial; bark: THREE.MeshLambertMaterial }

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
const NOISE = `float rnd(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float puff(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(rnd(i), rnd(i + vec2(1.0, 0.0)), f.x), mix(rnd(i + vec2(0.0, 1.0)), rnd(i + 1.0), f.x), f.y); }`;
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
  for (const set of [mats.ground, mats.slope]) for (const [kind, [name, tint, depth, light = 1.1]] of Object.entries(LAID)) if (set[kind]) {
    set[kind].color.set(tint).multiplyScalar(light);
    const wear = kind === "grass" || kind === "woods" ? 0.5 : 0.28;
    change(set[kind], pic[name], pic[`${name}-height`], depth, worn(wear), `worn${wear}`);
  }
  const { bark } = mats;
  bark.map = pic.bark; bark.bumpMap = pic["bark-height"]; bark.bumpScale = 4; bark.color.set(night ? "#a3a09c" : "#aaa7a4"); bark.needsUpdate = true;
  const { base } = mats, big = pic.grass;
  base.color.set(LAID.grass[1]).multiplyScalar(1.1);
  change(base, big, pic["grass-height"], 3, worn(0.5), "worn0.5");
}
