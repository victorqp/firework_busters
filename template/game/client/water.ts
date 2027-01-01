import * as THREE from "three";

/** Seconds since the start, shared by all water. */
export const TIDE = { value: 0 };

/**
 * Turns a plain material into water: small waves that keep moving, and the sky and the lit windows of the far side
 * mirrored in them. That is what tells a dark canal from a dark street.
 */
export function ripple<T extends THREE.Material>(material: T, night: boolean): T {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.tide = TIDE;
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vSpot;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvSpot = (modelMatrix * vec4(position, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>
varying vec3 vSpot;
uniform float tide;
float speck(vec2 p) { vec3 q = fract(vec3(p.xyx + 7.0) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 swell(vec2 p, vec2 way, float each, float speed, float steep) { return way * cos(dot(p, way) * each + tide * speed) * steep; }`)
      .replace("#include <opaque_fragment>", `
{
  vec3 toEye = cameraPosition - vSpot;
  float far = length(toEye);
  vec3 eye = toEye / far;
  vec2 p = vSpot.xz;
  // Waves of several sizes; the small ones fade with distance, where they would only flicker.
  vec2 tilt = swell(p, vec2(0.80, 0.60), 1.1, 0.9, 0.050) + swell(p, vec2(-0.45, 0.89), 1.9, 1.3, 0.045) + swell(p + tilt0(p), vec2(0.96, -0.28), 3.7, 1.9, 0.050) * smoothstep(70.0, 15.0, far)
    + swell(p, vec2(-0.71, -0.70), 7.3, 2.7, 0.045) * smoothstep(35.0, 6.0, far) + swell(p, vec2(0.31, 0.95), 12.1, 3.9, 0.035) * smoothstep(16.0, 3.0, far);
  vec3 up = normalize(vec3(-tilt.x, 1.0, -tilt.y)), back = reflect(-eye, up);
  float glance = ${night ? "0.10 + 0.90" : "0.05 + 0.80"} * pow(1.0 - clamp(dot(eye, up), 0.0, 1.0), ${night ? "3.0" : "4.0"});
  float rise = max(back.y, 0.0), turn = atan(back.z, back.x);
  vec3 sky = ${night ? "mix(vec3(0.115, 0.085, 0.150), vec3(0.030, 0.050, 0.130), smoothstep(0.0, 0.55, rise))" : "mix(vec3(0.72, 0.78, 0.82), vec3(0.36, 0.54, 0.74), smoothstep(0.0, 0.6, rise))"};
  // Houses on the far side: dark, with a light on here and there, drawn out into streaks by the waves.
  vec2 pane = vec2(floor(turn * 26.0), floor(rise * 11.0));
  float house = smoothstep(0.46, 0.34, rise), lamp = smoothstep(0.60, 0.95, speck(pane)) * smoothstep(0.5, 0.0, abs(fract(turn * 26.0) - 0.5)) * smoothstep(0.5, 0.1, abs(fract(rise * 11.0) - 0.5));
  sky = mix(sky, ${night ? "vec3(0.020, 0.022, 0.038) + vec3(1.0, 0.66, 0.30) * lamp * 1.5" : "vec3(0.33, 0.27, 0.24) + vec3(0.18) * lamp"}, house * ${night ? "0.9" : "0.55"});
  vec3 deep = ${night ? "vec3(0.004, 0.020, 0.036)" : "vec3(0.030, 0.062, 0.050)"};
  // The crest of a wave catches some light, near the feet as well.
  float crest = pow(clamp((tilt.x + tilt.y) * 5.0 + 0.25, 0.0, 1.0), 3.0);
  outgoingLight = mix(deep, sky, glance) + ${night ? "vec3(0.030, 0.062, 0.092)" : "vec3(0.045, 0.060, 0.060)"} * crest;
}
#include <opaque_fragment>`)
      .replace("vec2 swell(vec2 p,", "vec2 tilt0(vec2 p) { return 0.35 * vec2(sin(p.y * 0.7 + tide * 0.4), cos(p.x * 0.6 - tide * 0.3)); }\nvec2 swell(vec2 p,");
  };
  material.customProgramCacheKey = () => `water${night}`;
  return material;
}
