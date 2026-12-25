// GLSL that every picture of the globe shares: its light, the dark around it, and the frozen earth.

/** The light on the globe, and the dark around it. */
export const SHARED = `
uniform vec2 uRes;        // px
uniform vec2 uAt;         // the point under the eye, px from the top left
uniform float uR, uDay, uTime;
uniform vec3 cWater, cIce, cInk, cFrost, cPage;
vec3 deep(vec2 s) { return mix(mix(cInk, cWater, 0.30), cInk * 0.62, smoothstep(0.0, 1.0, length((s - uAt) / uRes.y) * 0.9)); }
// Light from the upper left. Near the ground there is no light and no edge, only the map.
float light(vec2 q) {
  float z = sqrt(max(0.0, 1.0 - dot(q, q)));
  float near = smoothstep(900.0, 5000.0, uR);
  float l = 0.30 + 0.86 * max(0.0, dot(vec3(q, z), normalize(vec3(-0.5, 0.52, 0.72))));
  return mix(l, 1.0, near);
}
vec3 rim(vec3 c, vec2 q) {
  float d = length(q), sun = 0.45 + 0.55 * clamp(dot(q, normalize(vec2(-0.5, 0.52))) + 0.35, 0.0, 1.0);
  return c + cIce * pow(d, 7.0) * 0.62 * sun * (1.0 - smoothstep(900.0, 5000.0, uR));
}`;

/** The earth from space. v: the place, north is z. zoomed: screen pixels for one pixel of the picture of the land. */
export const EARTH_LOOK = `
uniform sampler2D uLand;
const float PI = 3.14159265;
vec3 earth(vec3 v, float zoomed, out float land) {
  float lat = asin(clamp(v.z, -1.0, 1.0)), deg = abs(lat) * 180.0 / PI;
  vec2 uv = vec2(atan(v.y, v.x) / (2.0 * PI) + 0.5, 0.5 - log(tan(PI / 4.0 + clamp(lat, -1.4835, 1.4835) / 2.0)) / (2.0 * PI));
  float lod = max(0.0, -log2(max(zoomed, 1e-3)));
  land = textureLod(uLand, uv, lod).r;
  float w = clamp(0.34 / max(zoomed, 0.6), 0.02, 0.45);
  float shelf = textureLod(uLand, uv, 4.0).r;
  float rough = textureLod(uLand, uv * vec2(7.0, 9.0), 2.0).r;
  land = smoothstep(0.5 - w, 0.5 + w, land);
  if (deg > 84.5) land = lat < 0.0 ? 1.0 : 0.0;
  // Where winter freezes the lakes the land is white. Nearer the equator it is bare.
  float cold = smoothstep(33.0, 57.0, deg + (rough - 0.5) * 7.0);
  vec3 ground = mix(mix(cWater, cIce, 0.42), mix(cFrost, cPage, 0.35), cold);
  ground *= 0.94 + 0.10 * shelf;
  vec3 sea = mix(mix(cInk, cWater, 0.62), mix(cWater, cIce, 0.20), smoothstep(0.05, 0.75, shelf));
  sea = mix(sea, mix(cIce, cFrost, 0.5), smoothstep(73.0, 80.0, deg + (rough - 0.5) * 5.0) * 0.8);
  return mix(sea, ground, land);
}
// Snow in the dark, and the air around the earth. far: how far over the ground the look passes, in radii.
vec3 space(vec2 s, vec2 q, float far) {
  vec3 c = deep(s);
  vec2 cell = floor(s / 46.0), in46 = fract(s / 46.0) - 0.5;
  float pick = h21(cell);
  vec2 off = vec2(h21(cell + 3.1), h21(cell + 7.7)) - 0.5;
  c += cIce * step(0.72, pick) * smoothstep(1.5, 0.3, length((in46 - off * 0.8) * 46.0)) * (0.16 + 0.4 * h21(cell + 1.3)) * smoothstep(0.0, 0.1, far);
  float sunny = 0.35 + 0.65 * clamp(dot(normalize(q + 1e-5), normalize(vec2(-0.5, 0.52))) + 0.35, 0.0, 1.0);
  return c + mix(cWater, cIce, 0.55) * exp(-far * 9.0) * 0.55 * sunny + cIce * exp(-far * 46.0) * 0.38 * sunny;
}`;
