// GLSL for the ice on the landing page. Lengths are inches: x to the right, y up from the top of the ice,
// z toward the viewer. The ice fills z < uCut; the plane z = uCut is the cut face. Colours come from
// tokens.css as uniforms.

export const VERT = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

/** Tile size of the pattern texture, inches. */
export const TILE = 96;

export const HASH = `
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec2 h22(vec2 p) { float n = h21(p); return vec2(n, h21(p + n * 17.0 + 3.1)); }
`;

/**
 * The pattern texture, made once. It repeats without a seam.
 * r: distance to the long fractures; g: distance to the short ones; b: soft noise; a: fine noise.
 */
export const PATTERN_FRAG = `#version 300 es
precision highp float;
uniform float uSize;
out vec4 o;
${HASH}
float vn(vec2 p, float per) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  float a = h21(mod(i, per)), b = h21(mod(i + vec2(1, 0), per)), c = h21(mod(i + vec2(0, 1), per)), d = h21(mod(i + 1.0, per));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbm(vec2 u, float per, int n) {
  float s = 0.0, a = 0.5, t = 0.0;
  for (int i = 0; i < n; i++) { s += a * vn(u * per + float(i) * 7.0, per); t += a; a *= 0.5; per *= 2.0; }
  return s / t;
}
// A fracture runs along dir.x * x + dir.y * y = phase. Whole numbers in dir make it meet itself at the edge.
float line(vec2 u, vec2 dir, float phase, float seed, float bend) {
  float w = (fbm(u + seed, 3.0, 5) - 0.5) * bend + (fbm(u + seed * 1.7, 14.0, 3) - 0.5) * 0.045;
  float d = abs(fract(dot(u, dir) + phase + w) - 0.5) / length(dir);
  float gone = smoothstep(0.46, 0.60, fbm(u + seed * 2.3, 4.0, 2));
  return d + gone * 0.05;
}
void main() {
  vec2 u = gl_FragCoord.xy / uSize;
  float a = line(u, vec2(1, 0), 0.13, 0.17, 0.42);
  a = min(a, line(u, vec2(1, 2), 0.71, 0.53, 0.5));
  a = min(a, line(u, vec2(2, -1), 0.32, 0.29, 0.46));
  a = min(a, line(u, vec2(0, 1), 0.9, 0.83, 0.3));
  float b = line(u, vec2(3, 1), 0.2, 0.61, 0.9);
  b = min(b, line(u, vec2(-2, 3), 0.55, 0.37, 1.0));
  b = min(b, line(u, vec2(4, -3), 0.05, 0.11, 1.2));
  b = min(b, line(u, vec2(1, 5), 0.4, 0.77, 1.1));
  o = vec4(clamp(a / 0.05, 0.0, 1.0), clamp(b / 0.03, 0.0, 1.0), fbm(u, 4.0, 5), fbm(u, 32.0, 4));
}`;

/** Sky, shore, the frozen top and the water. It needs uTex, uSun, uSnow, uCam, uDeep and the colours; the flight to the globe uses it too (globe/climb.ts). */
export const ICE_PARTS = `const float TILE = ${TILE}.0;
vec4 tx(vec2 p) { return texture(uTex, p / TILE); }
vec4 tl(vec2 p, float l) { return textureLod(uTex, p / TILE, l); }
float jit() { return fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))); }

vec3 sky(vec3 rd) {
  float y = max(rd.y, 0.0);
  vec3 c = mix(mix(cPage, cReed, 0.32), mix(cIce, cPage, 0.45), smoothstep(0.0, 0.16, y));
  c = mix(c, cIce, smoothstep(0.12, 0.6, y));
  float g = exp(-length(vec2((rd.x - uSun.x) * 1.1, rd.y - 0.035)) * 7.0);
  return mix(c, mix(cPage, cReed, 0.12), g);
}
// The far shore: spruce on low hills.
vec4 shore(vec3 rd) {
  float x = rd.x / -rd.z * 260.0;
  float hill = 0.010 + 0.012 * tl(vec2(x * 0.11, 9.0), 0.0).b;
  float k = x * 1.15, i = floor(k), f = abs(fract(k) - 0.5) * 2.0, r = h21(vec2(i, 4.0));
  float k2 = x * 0.72 + 0.4, i2 = floor(k2), f2 = abs(fract(k2) - 0.5) * 2.0, r2 = h21(vec2(i2, 9.0));
  float grove = smoothstep(0.35, 0.65, tl(vec2(x * 0.23, 33.0), 0.0).b);
  float t = max((0.002 + 0.007 * r) * (1.0 - f), (0.002 + 0.010 * r2) * (1.0 - f2)) * (0.35 + 0.9 * grove);
  float e = fwidth(rd.y) + 0.0004;
  float m = smoothstep(hill + t + e, hill + t - e, rd.y);
  return vec4(mix(mix(cWater, cIce, 0.66), mix(cWater, cIce, 0.22), smoothstep(hill * 0.4, hill + t, rd.y)), m);
}

float sheet(float d, float w) { return smoothstep(w, 0.0, d); }
// A thin line where a fracture meets a surface: at least one pixel wide, so it never breaks into dashes.
float hair(float d, float wide, float reach, float px) { float x = d * reach; float w = max(wide, px * 1.3); return smoothstep(w, w * 0.25, x) * min(1.0, wide / px + 0.35); }

// Gas bubbles that froze in as the ice grew: flat white discs, one under the other.
float bubbles(vec2 p, vec2 slope, float thick) {
  float s = 0.0;
  for (int l = 0; l < 6; l++) {
    float d = 0.6 + float(l) * 1.3 + 0.12 * float(l * l);
    if (d > thick) break;
    vec2 q = p + slope * d;
    for (int k = 0; k < 2; k++) {
      float cell = k == 0 ? 9.0 : 4.3;
      vec2 c = q / cell + float(k) * 3.7, i = floor(c);
      vec2 r = h22(i + 11.0 * float(k));
      float many = smoothstep(0.50, 0.66, tl(i * cell + 20.0, 5.0).b);
      if (r.x > 0.10 + 0.62 * many) continue;
      vec2 o2 = (fract(c) - 0.5 - (h22(i + 5.0) - 0.5) * 0.42) * cell;
      float vary = h21(i + float(l) * 7.7);
      float rad = cell * (0.06 + 0.15 * r.y) * (0.35 + 0.8 * vary) * (vary < 0.38 ? 0.0 : 1.0);
      o2 += (tl(q * 3.0, 0.0).ba - 0.5) * rad * 0.9 + (h22(i + float(l) * 3.3) - 0.5) * rad * 0.7;
      float dist = length(o2);
      float disc = smoothstep(rad, rad * 0.82, dist);
      s += disc * (0.34 + 0.4 * smoothstep(rad * 0.45, rad * 0.95, dist)) * exp(-d * 0.17) * (1.0 - s);
    }
  }
  return min(s, 1.0);
}

// lamp: how much light there is under the ice here.
vec3 iceTop(vec3 p, vec3 rd, float thick, float calm, float lamp) {
  vec4 t = tx(p.xz);
  vec2 g = vec2(tx(p.xz + vec2(0.5, 0)).b - t.b, tx(p.xz + vec2(0, 0.5)).b - t.b);
  vec3 n = normalize(vec3(-g.x * 1.4, 1.0, -g.y * 1.4));
  vec3 r = refract(rd, n, 0.763);
  vec2 slope = r.xz / max(-r.y, 0.25);
  float far = smoothstep(40.0, 260.0, length(p - uCam));

  // Water under the ice, then the light the ice itself scatters back.
  float deep = tl(p.xz * 0.31 + slope * 7.0, 2.0).b;
  vec3 c = mix(mix(cInk, cWater, 0.42), cWater, smoothstep(0.25, 0.72, deep));
  float glow = clamp(0.5 + dot(p.xz - vec2(0.0, 8.0), vec2(0.0085, -0.0125)), 0.0, 1.0);
  c = mix(c, mix(cWater, cIce, 0.62), glow * glow * 0.9 + glow * 0.12);
  c = mix(c, mix(cInk, cWater, 0.18), calm * 0.86);

  c = mix(c, mix(cWater, cIce, 0.75), lamp * 0.34 * (1.0 - 0.8 * calm));

  float j = jit(), veil = 0.0, reach = min(thick, 11.0);
  const int N = 14;
  for (int i = 0; i < N; i++) {
    float k = (float(i) + j) / float(N), d = k * reach;
    vec2 q = p.xz + slope * d;
    float fall = 1.0 - k * 0.85;
    float a = sheet(tl(q + vec2(0.34, 0.21) * d, 1.0).r, 0.055) * (0.35 + 0.9 * tl(q * 2.6 + d, 1.0).a);
    float b = sheet(tl(q * 1.0 - vec2(0.18, 0.4) * d + 31.0, 1.0).g, 0.05) * smoothstep(4.5, 0.0, d);
    float e = sheet(tl(q.yx * 0.47 + vec2(0.1, 0.3) * d + 53.0, 1.0).g, 0.03) * smoothstep(7.0, 0.0, d);
    veil += (a * 0.43 + b * 0.215 + e * 0.19) * fall * (1.0 - veil);
  }
  float quiet = 1.0 - 0.86 * calm;
  c = mix(c, mix(cIce, cPage, 0.35), min(1.0, veil * (1.0 + 0.8 * lamp)) * quiet * (1.0 - far));
  c = mix(c, mix(cIce, cPage, 0.72), bubbles(p.xz, slope, thick) * quiet * (1.0 - far));
  // Where a fracture meets the top.
  float px = length(fwidth(p.xz)) * 0.6;
  float lip = max(hair(tl(p.xz, 0.0).r, 0.12, 4.8, px), max(0.7 * hair(tl(p.xz + 31.0, 0.0).g, 0.14, 2.9, px), 0.5 * hair(tl(p.zx * 0.47 + 53.0, 0.0).g, 0.14, 6.1, px)));
  c = mix(c, cPage, lip * 0.9 * quiet * (1.0 - far));

  // The top reflects the sky, more at a low angle.
  float f = 0.02 + 0.98 * pow(1.0 - max(dot(-rd, n), 0.0), 5.0);
  c = mix(c, sky(reflect(rd, n)), min(f, 0.72) * (1.0 - 0.7 * calm));

  // Snow the wind left. Far off, where many repeats of the pattern would show in rows, it is bent out of them.
  float away = smoothstep(130.0, 900.0, length(p - uCam));
  vec2 at = p.xz + (tl(p.zx * 0.043 + 7.0, 3.0).ba - 0.5) * vec2(190.0, 110.0) * away + (tl(p.xz * 0.0093, 3.0).ba - 0.5) * 520.0 * away;
  float drift = tx(at * vec2(0.42, 0.95) + 13.0).b * 0.78 + tx(at * vec2(0.7, 2.6)).a * 0.17 + t.a * 0.05;
  float bare = mix(0.545, 0.05, smoothstep(0.1, 1.6, uSnow)) + calm * 0.5 - glow * 0.05;
  float s = smoothstep(bare, bare + 0.045, drift);
  float lit = clamp(0.62 + (drift - tx((at + vec2(1.1, 1.3)) * vec2(0.42, 0.95) + 13.0).b * 0.78 - 0.11) * 5.0, 0.0, 1.0);
  vec3 snow = mix(mix(cIce, cFrost, 0.45), cPage, lit);
  return mix(c, snow, s * (0.86 + 0.14 * smoothstep(bare + 0.05, bare + 0.2, drift)));
}
vec3 iceTop(vec3 p, vec3 rd, float thick, float calm) { return iceTop(p, rd, thick, calm, 0.0); }
// The lake under the ice, seen from the side.
vec3 water(float x, float y) {
  vec3 c = mix(mix(cWater, cIce, 0.20), cWater, smoothstep(0.0, 9.0, -y));
  float beam = tl(vec2(x * 0.8 + y * 0.22, 40.0), 1.0).b * 0.6 + tl(vec2(x * 2.3 + y * 0.6, 71.0), 1.0).b * 0.4;
  c = mix(c, mix(cInk, cWater, 0.12), uDeep * smoothstep(1.0, 13.0, -y));
  return mix(c, mix(cWater, cIce, 0.5), smoothstep(0.5, 0.78, beam) * 0.35 * exp(y * mix(0.16, 0.09, uDeep)));
}
`;

export const ICE_FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform vec3 uCam;       // position
uniform vec4 uLens;      // cos pitch, sin pitch, half height at distance 1, shift
uniform float uPan;      // moves the picture sideways without turning the eye
uniform float uCut, uTop; // z of the cut face; how thick the ice is where only its top shows
uniform vec4 uSides;      // low and high estimate left of the middle, then right of it
uniform float uMid;       // where the middle of the lake is on the screen, 0 to 1
uniform float uDeep;      // how dark the deep water is
uniform float uSnow;
uniform float uMin, uMark; // 4 inches, and how much of its line shows
uniform vec2 uSun;
uniform vec3 uLamp;       // the light at the pointer: x, y in pixels, strength
uniform float uBroke;     // how much of the break shows
uniform vec2 uBreak;      // x where the number went through; how far the crack has run, 0 to 1
uniform float uLow;       // how low the sun of the season is, 0 to 1
uniform vec4 uCalm;      // the part of the screen under the text: x, y, radius, strength
uniform vec3 cWater, cIce, cInk, cFrost, cReed, cStop, cPage;
uniform sampler2D uTex;
out vec4 o;
${HASH}
${ICE_PARTS}
// The cracks in the top: five of them run out from the break, thinner the further they get.
vec3 crackTop(vec3 c, vec2 q) {
  float near = uBroke * exp(-length(q * vec2(1.0, 0.45)) / 5.0) * uBreak.y;
  // Water comes up through the break and wets the snow.
  c = mix(c, mix(cInk, cWater, 0.75), near * 0.62);
  float dark = 0.0, lip = 0.0;
  for (int i = 0; i < 5; i++) {
    float n = float(i), a = 0.10 + n * 0.72 + 0.16 * h21(vec2(n, 2.0));
    vec2 dir = vec2(cos(a), sin(a));
    float run = dot(q, dir), end = uBreak.y * (26.0 + 16.0 * h21(vec2(n, 7.0)));
    float bend = (tl(vec2(run * 0.9, n * 19.0), 0.0).b - 0.5) * 5.0 + (tl(vec2(run * 3.0, n * 11.0), 0.0).a - 0.5) * 0.3;
    float off = q.y * dir.x - q.x * dir.y + bend * smoothstep(0.0, 6.0, run);
    float px = fwidth(off), left = smoothstep(end, end * 0.5, run) * smoothstep(-0.2, 0.2, run);
    float wide = 0.22 * left + px * 0.6;
    dark = max(dark, smoothstep(wide + px, wide - px * 0.5, abs(off)) * left);
    lip = max(lip, smoothstep(px * 1.6, 0.0, abs(off - wide - px)) * left);
  }
  c = mix(c, cPage, lip * 0.5 * uBroke);
  return mix(c, mix(cInk, cWater, 0.55), dark * 0.85 * uBroke);
}
// Ice breaks in short straight pieces: how far a crack is off its line at height y.
float zig(float y, float seed) {
  float k = y * 2.3 + seed, i = floor(k), l = y * 6.1 + seed, j = floor(l);
  return mix(h21(vec2(i, seed)), h21(vec2(i + 1.0, seed)), k - i) - 0.5 + 0.3 * (mix(h21(vec2(j, seed)), h21(vec2(j + 1.0, seed)), l - j) - 0.5);
}
// The same cracks where they meet the cut face, x from the break. Near the break they go down through the ice, further off only a part of the way.
vec3 crackFace(vec3 c, vec2 q, float thick, vec3 under) {
  float px = fwidth(q.x), dark = 0.0, white = 0.0;
  for (int i = 0; i < 8; i++) {
    float side = (i & 1) == 0 ? 1.0 : -1.0, n = float(i / 2 + 1), r = h21(vec2(float(i), 13.0)), r2 = h21(vec2(float(i), 29.0));
    float x = 1.9 * pow(n, 1.45) * (0.7 + 0.6 * r), there = smoothstep(x, x * 1.25 + 1.0, 26.0 * uBreak.y);
    float at = q.x - side * x - zig(q.y, float(i) + 3.0) * 0.55 - q.y * (r2 - 0.5) * 1.4;
    float deep = n < 1.5 ? 1.2 : 0.35 + 0.8 * r2;
    there *= smoothstep(deep, deep - 0.25, -q.y / thick) * (1.0 - 0.14 * n);
    dark = max(dark, smoothstep(px * 1.6, px * 0.4, abs(at)) * there);
    white = max(white, smoothstep(px * 2.0, 0.0, abs(at - px * 2.4)) * there);
  }
  c = mix(c, cPage, white * 0.6 * uBroke);
  c = mix(c, mix(cWater, cIce, 0.15), dark * 0.75 * uBroke);
  // The break itself is open, wider at the top.
  float gap = abs(q.x + zig(q.y, 1.0) * 0.7) - (0.20 + 0.04 * q.y) * uBreak.y * uBroke;
  c = mix(c, cPage, smoothstep(px * 3.0, px, abs(gap - px)) * 0.8 * uBroke);
  return mix(c, under, smoothstep(px, -px, gap) * smoothstep(0.0, 0.05, uBreak.y) * uBroke);
}
// The sky of the day: in December the sun stands low at noon and the blue is deeper.
vec3 lowSky(vec3 rd) {
  float y = max(rd.y, 0.0);
  vec3 c = mix(mix(cPage, cReed, 0.42), mix(cIce, cWater, 0.16), smoothstep(0.015, 0.15, y));
  return mix(c, mix(cPage, cReed, 0.16), exp(-length(vec2((rd.x - uSun.x) * 0.8, rd.y - 0.07)) * 9.0) * 0.6);
}
vec3 daySky(vec3 rd) { return mix(sky(rd), lowSky(rd), uLow * 0.7); }
vec3 dayLight(vec3 c) { return c * mix(vec3(1.0), mix(cIce, cPage, 0.42), uLow * 0.4); }
vec3 cutIce(vec2 p, vec3 rd) {
  float d = -p.y;
  vec3 c = mix(mix(cIce, cPage, 0.38), mix(cWater, cIce, 0.40), smoothstep(-1.0, 15.0, d));
  // Lake ice grows down in columns.
  float col = tl(vec2(p.x * 2.4, d * 0.10 + 5.0), 0.0).a * 0.6 + tl(vec2(p.x * 6.1, d * 0.22), 0.0).a * 0.4;
  c = mix(c, mix(cWater, cIce, 0.55), smoothstep(0.46, 0.66, col) * 0.30);
  c = mix(c, cPage, smoothstep(0.54, 0.36, col) * 0.26);
  // Fractures behind the face show as pale sheets.
  float j = jit(), veil = 0.0;
  for (int i = 0; i < 12; i++) {
    float k = (float(i) + j) / 12.0, s = k * 10.0;
    vec2 q = vec2(p.x + rd.x / -rd.z * s + 0.34 * d, uCut - s + 0.21 * d);
    veil += sheet(tl(q, 1.0).r, 0.16) * 0.22 * (1.0 - k * 0.8) * (1.0 - veil);
  }
  c = mix(c, cPage, veil);
  float lip = hair(tl(vec2(p.x + 0.34 * d, uCut + 0.21 * d), 0.0).r, 0.09, 4.8, fwidth(p.x));
  c = mix(c, cPage, lip * 0.85);
  // Bubbles in the cut: thin, flat, one under the other.
  for (int k = 0; k < 2; k++) {
    vec2 cell = k == 0 ? vec2(5.2, 1.15) : vec2(2.1, 0.8);
    vec2 q = p / cell + float(k) * 9.1, i = floor(q);
    float r = h21(vec2(i.x, 3.0 + float(k))), v = h21(i + 2.0);
    if (r > 0.42 || v < 0.45) continue;
    vec2 b = (fract(q) - vec2(0.5 + (r - 0.2) * 0.8 + (h21(i + 6.0) - 0.5) * 0.12, 0.3 + 0.4 * h21(i + 4.0))) * cell;
    float w = cell.x * (0.07 + 0.2 * v * r * 2.0);
    float e = length(b / vec2(w, 0.085 + 0.05 * v));
    c = mix(c, cPage, smoothstep(1.0, 0.7, e) * 0.72);
  }
  // Cloudy crust at the top.
  float crust = 0.55 + (tl(vec2(p.x, 3.0), 0.0).b - 0.5) * 1.6;
  return mix(c, mix(cIce, cPage, 0.82), smoothstep(crust + 0.35, crust - 0.25, d) * 0.85);
}

void main() {
  vec2 uIce = gl_FragCoord.x < uRes.x * uMid ? uSides.xy : uSides.zw;
  vec2 v = (gl_FragCoord.xy * 2.0 - uRes) / uRes.y;
  vec3 l = vec3(v.x * uLens.z - uPan, v.y * uLens.z + uLens.w, -1.0);
  vec3 dir = vec3(l.x, l.y * uLens.x + l.z * uLens.y, -l.y * uLens.y + l.z * uLens.x);
  vec3 rd = normalize(dir);
  vec2 s01 = gl_FragCoord.xy / uRes;
  float calm = uCalm.w * smoothstep(1.0, 0.35, length((s01 - uCalm.xy) / vec2(uCalm.z, uCalm.z * 0.72)));
  vec2 off = (gl_FragCoord.xy - uLamp.xy) / uRes.y;
  float lamp = uLamp.z * exp(-dot(off, off) * 20.0);

  float tf = (uCut - uCam.z) / rd.z;
  vec3 f = uCam + rd * tf;
  float ripple = (tl(vec2(f.x * 0.6, 17.0), 0.0).b - 0.5);
  // The broken ice sinks a little where the number went through.
  float sag = uBroke > 0.0 ? 0.24 * uBroke * uBreak.y * exp(-abs(f.x - uBreak.x) / 4.5) : 0.0;
  float top = uSnow * (0.82 + 0.5 * ripple) - sag;
  vec3 c;
  if (f.y > top || uCut > uCam.z) {
    if (rd.y < -0.0005) {
      vec3 p = uCam + rd * ((top - uCam.y) / rd.y);
      c = iceTop(p, rd, uTop, calm, lamp);
      if (uBroke > 0.0) c = crackTop(c, vec2(p.x - uBreak.x, uCut - p.z));
      c = dayLight(c);
      c = mix(mix(cWater, daySky(vec3(rd.x, -rd.y, rd.z)), 0.45), c, smoothstep(0.0, 0.4, uIce.y));
      c = mix(c, daySky(vec3(rd.x, 0.02, rd.z)), smoothstep(120.0, 1500.0, -p.z) * 0.8);
    } else {
      c = daySky(rd);
      vec4 t = shore(rd);
      c = mix(c, t.rgb, t.a);
    }
  } else {
    float px = fwidth(f.y);
    float lo = -sag - uIce.x + (uIce.x > 0.0 ? ripple * 0.35 : 0.0), hi = -sag - uIce.y + ripple * 0.35;
    // The shafts of light are behind the face, so they move against it when the eye moves.
    c = water(f.x - uCam.x * 0.4, f.y);
    vec3 under = c;
    if (uIce.y > 0.02 && f.y > hi) {
      vec3 ice = cutIce(f.xy, rd);
      // From the low to the high estimate: the ice can end anywhere here, so it is drawn as hatching.
      float hat = abs(fract((f.x + f.y) / 1.25) - 0.5) * 1.25;
      float w = fwidth(f.x + f.y);
      vec3 mayBe = mix(c, ice, 0.38 + 0.50 * smoothstep(0.17 + w, 0.17 - w, hat));
      c = mix(mayBe, ice, smoothstep(lo - px, lo + px, f.y));
      if (uIce.x > 0.02) c = mix(c, cPage, smoothstep(px * 1.8, px * 0.8, abs(f.y - lo)) * 0.9);
      c = mix(c, mix(cIce, cPage, 0.6), smoothstep(px * 1.8, px * 0.8, abs(f.y - hi)) * 0.8);
      if (uBroke > 0.0) c = crackFace(c, vec2(f.x - uBreak.x, f.y + sag), uIce.y, under);
    }
    if (f.y > 0.0) c = mix(cPage, mix(cIce, cPage, 0.5), smoothstep(top * 0.7, 0.0, f.y) * 0.75 + tl(f.xy * 4.0, 0.0).a * 0.12);

    // 4 inches.
    c = mix(c, cPage, smoothstep(px * 3.4, px * 2.6, abs(f.y + uMin)) * uMark);
    c = mix(c, cStop, smoothstep(px * 2.3, px * 1.5, abs(f.y + uMin)) * uMark);
    // The next part of the page starts in this blue.
    c = mix(c, cWater, smoothstep(0.10, 0.0, s01.y) * (1.0 - uDeep));
  }
  o = vec4(c + (h21(gl_FragCoord.xy) - 0.5) / 255.0, 1.0);
}`;
