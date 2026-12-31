import * as THREE from "three";

/** Sky with a glow around the low winter sun by day, and stars and city haze by night. */
export function sky(night: boolean, sun: THREE.Vector3) {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthTest: false, depthWrite: false, fog: false,
    uniforms: { sun: { value: sun.clone().normalize() }, low: { value: new THREE.Color(night ? "#1a2140" : "#eef0ee") }, high: { value: new THREE.Color(night ? "#050918" : "#4f94dc") }, night: { value: night ? 1 : 0 } },
    vertexShader: "varying vec3 dir; void main() { dir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: `
      varying vec3 dir; uniform vec3 sun, low, high; uniform float night;
      float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
      float puff(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); float a = hash(vec3(i, 1.0)), b = hash(vec3(i + vec2(1.0, 0.0), 1.0)), c = hash(vec3(i + vec2(0.0, 1.0), 1.0)), e = hash(vec3(i + 1.0, 1.0)); return mix(mix(a, b, f.x), mix(c, e, f.x), f.y); }
      void main() {
        vec3 d = normalize(dir);
        vec3 c = mix(low, high, pow(clamp(d.y * 1.6, 0.0, 1.0), 0.6));
        if (night > 0.5) {
          vec3 cell = floor(d * 170.0);
          float star = step(0.9965, hash(cell)) * smoothstep(0.55, 0.0, length(fract(d * 170.0) - 0.5));
          c += star * smoothstep(0.06, 0.4, d.y) * (0.4 + hash(cell + 3.0) * 0.8);
          c += vec3(0.16, 0.09, 0.03) * pow(1.0 - clamp(abs(d.y), 0.0, 1.0), 9.0);
        } else {
          float s = max(dot(d, sun), 0.0);
          // Winter clouds: flat banks low over the town, thinner higher up, lit from the side of the sun.
          if (d.y > 0.015) {
            vec2 p = d.xz / (d.y + 0.16) * 1.25;
            float n = puff(p) * 0.5 + puff(p * 2.1 + 7.0) * 0.27 + puff(p * 4.3 + 3.0) * 0.15 + puff(p * 9.0) * 0.08, cover = smoothstep(0.50, 0.72, n) * smoothstep(0.015, 0.16, d.y);
            c = mix(c, mix(vec3(0.70, 0.75, 0.82), vec3(1.0, 0.985, 0.96), smoothstep(0.52, 0.80, n) * 0.6 + s * 0.5), cover * 0.86);
          }
          c += vec3(1.0, 0.72, 0.42) * (pow(s, 7.0) * 0.32 + pow(s, 900.0) * 4.0);
        }
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(40, 32, 20), material);
  dome.renderOrder = -200;
  dome.frustumCulled = false;
  // Always centred on whichever camera is drawing.
  dome.onBeforeRender = (_r, _s, camera) => { dome.matrixWorld.makeTranslation(new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld)); };
  return dome;
}
