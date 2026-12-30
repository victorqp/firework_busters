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
