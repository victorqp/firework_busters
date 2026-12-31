import * as THREE from "three";

/** Joints between bricks and tiles catch the light: the picture of a surface also says how high it is. */
export function emboss(m: THREE.MeshLambertMaterial, depth: number) { m.bumpMap = m.map; m.bumpScale = depth; m.userData.depth = depth; return m; }

/** Walls are darker close to the ground, where little of the sky reaches them. That is what makes a house stand on the street. */
export function grounded<T extends THREE.Material>(m: T, amount = 0.34): T {
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying float vRise;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvRise = (modelMatrix * vec4(position, 1.0)).y;");
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vRise;")
      .replace("#include <color_fragment>", `#include <color_fragment>\ndiffuseColor.rgb *= mix(${(1 - amount).toFixed(2)}, 1.0, smoothstep(-0.2, 2.6, vRise));`);
  };
  m.customProgramCacheKey = () => `grounded${amount}`;
  return m;
}
