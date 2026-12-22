// GLSL for the ice block. Colors are written as display colors; no textures.
// The colors and pattern sizes of each kind of ice live in materials.ts.
// Palette (notes/design.md): Pale King's Blue #A7D4E4 for the ice, Vandar Poel's Blue #064F6E for the
// water, Eugenia Red B #DA525D for the 4 inch line, frost #EAF5F9 behind.

import { BLACK_DARKEN_PER_CM, float, HATCH, PALETTE, RING, vec3 } from './materials';

const common = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vNormal;
  // Half the block's width and half its depth, cm.
  uniform vec2 uHalf;
  const vec3 DEEP = vec3(0.024, 0.310, 0.431);
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 s = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), s.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), s.x), s.y);
  }
  // Which face: 1 for the cut face toward the viewer (front), the cut side, the top.
  float isFront() { return step(0.5, vNormal.z); }
  float isSide() { return step(0.5, vNormal.x); }
  float isTop() { return step(0.5, vNormal.y); }
  // Distance along the face, so patterns wrap round the corner.
  float along() { return isFront() > 0.5 ? vWorld.x : -vWorld.z; }
  // Daylight from above and front-left: the top and the front are lit, the side is in shade.
  float light() { return isSide() > 0.5 ? 0.86 : 1.0; }
  // 0 at the front of the top face, 1 at the back.
  float back() { return clamp((uHalf.y - vWorld.z) / (2.0 * uHalf.y), 0.0, 1.0); }
  // The cut edge nearest the viewer catches the light: 1 on the corner, 0 a little way along each face.
  float corner() {
    float d = isFront() > 0.5 ? uHalf.x - vWorld.x : uHalf.y - vWorld.z;
    float px = max(fwidth(along()), 1e-4);
    return (1.0 - smoothstep(px * 0.5, px * 2.0, d)) * (1.0 - isTop());
  }
  // On a cut face: how far the face coordinates (along(), y) move per cm into the
  // ice along the view ray. A pattern sampled at p + intoFace() * k sits k cm
  // inside the ice and shifts against the face as the view turns.
  vec2 intoFace() {
    vec3 v = normalize(vWorld - cameraPosition);
    float n = isFront() > 0.5 ? -v.z : -v.x;
    float t = isFront() > 0.5 ? v.x : -v.z;
    return vec2(t, v.y) / max(n, 0.15);
  }
`;

/** Night layers: instanced boxes, one per night of growth. */
export const layerVertex = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vShade;
  varying float vFromBottom;
  varying float vLayerH;
  attribute float aShade;
  void main() {
    vec4 p = instanceMatrix * vec4(position, 1.0);
    vShade = aShade;
    vLayerH = instanceMatrix[1][1];
    vFromBottom = (position.y + 0.5) * instanceMatrix[1][1];
    vec4 w = modelMatrix * p;
    vWorld = w.xyz;
    vNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

const layerHead = /* glsl */ `
  ${common}
  varying float vShade;
  varying float vFromBottom;
  varying float vLayerH;
  uniform float uIceBottom;
  uniform float uIceThick;
  // 1 on a night that thinned the ice: the top is wet and darker.
  uniform float uWet;
  // Hairline where each night's layer begins, on the cut faces only.
  float seam() {
    float w = max(fwidth(vFromBottom) * 1.2, 1e-4);
    return (1.0 - smoothstep(0.0, w, vFromBottom)) * (1.0 - isTop());
  }
  // Wet top on a thawing night: darker, with a soft sheen toward the back.
  vec3 wetTop(vec3 col) {
    if (uWet < 0.01 || isTop() < 0.5) return col;
    vec3 wet = col * 0.82 + vec3(0.05, 0.08, 0.10) * smoothstep(0.35, 1.0, back());
    return mix(col, wet, uWet);
  }
  vec4 finish(vec3 col) { return vec4(col, 1.0); }
  // Night rings fade out when a night's layer is too short on screen to read as
  // a band of its own, so many thin nights never draw a barcode. The hairline
  // needs a taller layer than the shade does.
  float layerPx() { return vLayerH / max(fwidth(vWorld.y), 1e-4); }
  // Each night's shade and the hairline where it begins, faded by the layer's height on screen.
  vec3 rings(vec3 col, float hairline) {
    float h = layerPx();
    float r = smoothstep(${float(RING.hidePx)}, ${float(RING.showPx)}, h);
    col *= 1.0 + vShade * r;
    return mix(col, DEEP, seam() * hairline * smoothstep(${float(RING.hairHidePx)}, ${float(RING.hairShowPx)}, h));
  }
`;

/**
 * Clear ice. Daylight comes in from the top, so it is pale there and bluer the
 * deeper you look. Faint vertical
 * crystals run down the cut faces; a few bubbles sit at three depths inside
 * the ice and shift against the face as the view turns, which reads as depth.
 * The underside, where the ice meets the water, is a pale line.
 */
export const clearFragment = /* glsl */ `
  ${layerHead}
  // Faint vertical crystals: noise stretched 20 times along y, so it reads as long
  // columns of slightly different shade, not as lines. Fades out when a column is under 3 to 6 px.
  float crystals(float u, float y) {
    vec2 q = vec2(u * 0.8, y * 0.04);
    float px = max(fwidth(q.x), 1e-4);
    return (vnoise(q) - 0.5) * smoothstep(3.0, 6.0, 1.0 / px);
  }
  // Sparse bubbles in cells of size cell (cm), a little taller than wide. 0 or 1.
  float bubbles(vec2 p, float cell, float density, float r, float seed) {
    vec2 c = floor(p / cell);
    if (hash(c + seed) > density) return 0.0;
    vec2 o = (vec2(hash(c + seed + 3.1), hash(c + seed + 7.7)) * 0.5 + 0.25) * cell;
    vec2 q = p - c * cell - o;
    q.y *= 0.55;
    float rr = r * (0.6 + 0.8 * hash(c + seed + 1.3));
    float px = max(fwidth(p.x), 1e-4);
    return 1.0 - smoothstep(rr - px * 0.5, rr + px * 0.5, length(q));
  }
  // One long crack in the top face: a straight line at angle a, c cm from the middle, a little ragged. 0 or 1.
  float crack(vec2 p, float a, float c) {
    vec2 n = vec2(sin(a), cos(a));
    float t = dot(p, vec2(n.y, -n.x));
    float e = dot(p, n) - c + 1.6 * (vnoise(vec2(t * 0.16, c)) - 0.5) + 0.5 * (vnoise(vec2(t * 0.7, c + 9.0)) - 0.5);
    float w = max(fwidth(e), 1e-4);
    return 1.0 - smoothstep(w * 0.4, w * 1.3, abs(e));
  }
  void main() {
    float u = along();
    float d = -vWorld.y;
    vec3 col;
    if (isTop() > 0.5) {
      // No snow on it: the sky reflects toward the back, and a few long cracks run through it.
      col = mix(${vec3(PALETTE.blackSurfaceFront)}, ${vec3(PALETTE.blackSurfaceBack)}, smoothstep(0.1, 1.0, back()));
      vec2 q = vWorld.xz / uHalf.y;
      float c = max(crack(vWorld.xz, 0.35, 0.35 * uHalf.y), crack(vWorld.xz, -0.5, -0.3 * uHalf.y) * step(q.x, 0.9));
      col = mix(col, vec3(1.0), 0.7 * c);
      col = wetTop(col);
      gl_FragColor = finish(col * light());
      return;
    }
    col = mix(${vec3(PALETTE.blackTop)}, ${vec3(PALETTE.blackDeep)}, 1.0 - exp(-d * ${float(BLACK_DARKEN_PER_CM)}));
    col *= 1.0 + 0.065 * crystals(u, vWorld.y);
    vec2 p = vec2(u, vWorld.y);
    vec2 into = intoFace();
    float b = 0.0;
    // A bubble k cm inside the ice is drawn only if that point is still above the bottom of the ice.
    b += bubbles(p + into * 1.5, 3.2, 0.06, 0.20, 0.0) * 0.75 * step(uIceBottom, vWorld.y + into.y * 1.5);
    b += bubbles(p + into * 5.0, 2.7, 0.05, 0.16, 17.0) * 0.5 * step(uIceBottom, vWorld.y + into.y * 5.0);
    b += bubbles(p + into * 11.0, 2.3, 0.04, 0.13, 41.0) * 0.3 * step(uIceBottom, vWorld.y + into.y * 11.0);
    col = mix(col, vec3(1.0), min(b, 0.75));
    col = rings(col, ${float(RING.hairline)});
    float w = max(fwidth(vWorld.y) * 1.6, 1e-4);
    float underside = 1.0 - smoothstep(0.0, w, vWorld.y - uIceBottom);
    col *= light();
    col = mix(col, vec3(1.0), max(underside * 0.9, corner() * 0.55));
    gl_FragColor = finish(col);
  }
`;

/**
 * White (snow) ice: opaque and milky, made of small grains, each its own
 * shade, and dense fine bubbles. Greyer than the snow
 * above it and paler than the clear ice below it. Grains fade to an
 * even tone when they are under a few px on screen.
 */
export const whiteFragment = /* glsl */ `
  ${layerHead}
  // Grains: a cell pattern. Returns the id (0 to 1) of the nearest grain.
  float grains(vec2 p) {
    vec2 i = floor(p);
    vec2 f = p - i;
    float f1 = 8.0;
    float id = 0.0;
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec2 g = vec2(float(x), float(y));
        vec2 o = vec2(hash(i + g), hash(i + g + 19.19)) * 0.8 + 0.1;
        float dd = length(g + o - f);
        if (dd < f1) { f1 = dd; id = hash(i + g + 7.3); }
      }
    }
    return id;
  }
  vec3 granular(vec3 col, vec2 p) {
    float grain = 0.7;
    vec2 q = p / grain;
    float px = max(fwidth(q.x), 1e-4);
    float lod = smoothstep(2.5, 6.0, 1.0 / px);
    float g = grains(q);
    col *= 1.0 + (g - 0.5) * 0.045 * lod;
    col += 0.05 * step(0.955, hash(floor(p * 2.6))) * lod;
    col -= 0.04 * vnoise(p * 0.32);
    return col;
  }
  void main() {
    float u = along();
    float frac = clamp(-vWorld.y / max(uIceThick, 0.001), 0.0, 1.0);
    vec3 col;
    if (isTop() > 0.5) {
      col = granular(${vec3(PALETTE.whiteTop)} + vec3(0.02), vWorld.xz);
      col = wetTop(col);
      gl_FragColor = finish(col * light());
      return;
    }
    col = mix(${vec3(PALETTE.whiteTop)}, ${vec3(PALETTE.whiteBottom)}, frac);
    col = granular(col, vec2(u, vWorld.y));
    col = rings(col, ${float(RING.hairline)} * 1.5);
    col *= light();
    gl_FragColor = finish(mix(col, vec3(1.0), corner() * 0.55));
  }
`;

export const plainVertex = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vNormal;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

/**
 * Snow on top of the ice: the box is exactly as tall as the snow, in the same
 * cm as the ice. White and even, with a soft shade where it rests on the ice,
 * so a few cm of snow reads as a layer of its own.
 */
export const snowFragment = /* glsl */ `
  ${common}
  uniform float uSnowTop;
  // 1 on a night that thinned the ice: the snow on top is wet and grey.
  uniform float uWet;
  void main() {
    vec3 col;
    if (isTop() > 0.5) {
      // Low drifts: wide, soft and shallow.
      col = vec3(1.0) - vec3(0.055, 0.03, 0.02) * smoothstep(0.35, 0.8, vnoise(vWorld.xz * vec2(0.05, 0.13)));
      col = mix(col, ${vec3(PALETTE.snowBottom)}, back() * 0.5);
      col = mix(col, col * vec3(0.80, 0.86, 0.90), uWet);
    } else {
      float up = clamp(vWorld.y / max(uSnowTop, 0.001), 0.0, 1.0);
      col = mix(${vec3(PALETTE.snowBottom)}, ${vec3(PALETTE.snowTop)}, up);
      if (isSide() > 0.5) col *= ${vec3(PALETTE.snowShade)};
      float px = max(fwidth(vWorld.y), 1e-4);
      float foot = 1.0 - smoothstep(0.0, min(5.0 * px, 0.6 * uSnowTop), vWorld.y);
      col = mix(col, DEEP, foot * 0.22);
    }
    gl_FragColor = vec4(col, 1.0);
  }
`;

/**
 * The water, from the bottom of the solid ice down, and the range of the
 * estimate in it. From the low to the high estimate there may be ice or not,
 * so that part is paler than any ice and hatched with thin slanted lines. It
 * ends in a line at the high estimate; the water starts there.
 * The top of this box shows only when no solid ice lies on it: open water
 * (uSurface 0), or the range from above (uSurface 1, low estimate 0).
 */
export const waterFragment = /* glsl */ `
  ${common}
  uniform float uLow;
  // The high estimate, cm below the top of the ice. 0: no range.
  uniform float uHigh;
  uniform float uFloor;
  uniform float uSurface;
  // One px at the middle of the block, cm.
  uniform float uPx;
  // The range: slanted lines on a pale ground. p: a point on the face, cm.
  vec3 range(vec2 p) {
    float gap = ${float(HATCH.gapPx)} * uPx * 1.4142;
    float s = (p.x + p.y) / gap;
    float w = max(fwidth(s), 1e-4);
    float d = abs(fract(s) - 0.5);
    float line = 1.0 - smoothstep(0.0, w, d - 0.5 * ${float(HATCH.linePx / HATCH.gapPx)});
    return mix(${vec3(PALETTE.range)}, ${vec3(PALETTE.rangeLine)}, line);
  }
  void main() {
    float d = -vWorld.y;
    vec3 col;
    if (isTop() > 0.5) {
      vec3 open = mix(${vec3(PALETTE.waterTop)}, ${vec3(PALETTE.waterSky)}, smoothstep(0.0, 1.0, back()));
      gl_FragColor = vec4(mix(open, range(vec2(vWorld.x, -vWorld.z * 0.78)), uSurface), 1.0);
      return;
    }
    col = mix(${vec3(PALETTE.waterTop)}, ${vec3(PALETTE.waterDeep)}, clamp((d - uHigh) / max(-uFloor - uHigh, 0.001), 0.0, 1.0));
    float edge = corner() * 0.25;
    if (uHigh > uLow) {
      float px = max(fwidth(d), 1e-4);
      float inside = 1.0 - smoothstep(uHigh - px * 0.5, uHigh + px * 0.5, d);
      // The top and the side are seen at a slant: the factors keep the lines as far apart on screen as on the front.
      vec3 maybe = range(vec2(along() * (isSide() > 0.5 ? 0.5 : 1.0), vWorld.y));
      if (isSide() > 0.5) maybe *= ${vec3(PALETTE.snowShade)} / light();
      // The water surface, where no ice lies on the range: a line round the top edge.
      maybe = mix(maybe, ${vec3(PALETTE.rangeLine)}, uSurface * (1.0 - smoothstep(px, px * 2.0, d)));
      col = mix(col, maybe, inside);
      edge = mix(edge, corner(), inside);
    }
    col *= light();
    gl_FragColor = vec4(mix(col, vec3(1.0), edge), 1.0);
  }
`;

/** The block's shadow on the ground: the footprint, moved away from the light and blurred. */
export const shadowFragment = /* glsl */ `
  varying vec3 vWorld;
  uniform vec2 uHalf;
  // How far the shadow moves and how far it blurs, cm.
  uniform float uReach;
  void main() {
    vec2 q = abs(vWorld.xz - vec2(uReach * 0.35, -uReach * 0.35)) - uHalf;
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
    float a = 1.0 - smoothstep(-uReach * 0.5, uReach, d);
    gl_FragColor = vec4(0.024, 0.310, 0.431, 0.34 * a * a);
  }
`;
