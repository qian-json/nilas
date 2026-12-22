// GLSL for the ice block. Colors are written as display colors; no textures.
// The colors and pattern sizes of each kind of ice live in materials.ts.
// Palette (notes/research/08-design-a.md): deep #0A1721, black-ice #2F5A6A,
// white-ice #C7D5DC, snow #F2F6F8, rime #93A9B5, flare #FF7A33.

import { BLACK_DARKEN_PER_CM, float, HATCH, PALETTE, RING, vec3 } from './materials';

const common = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vNormal;
  const vec3 DEEP = vec3(0.039, 0.090, 0.129);
  const vec3 RIME = vec3(0.576, 0.663, 0.710);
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
  // Key light from above and front-left: the top is brightest, the side darkest.
  float light() { return isTop() > 0.5 ? 1.0 : isFront() > 0.5 ? 0.9 : 0.72; }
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
  varying float vFromTop;
  varying float vSeam;
  varying float vLayerH;
  attribute float aShade;
  attribute float aSeam;
  void main() {
    vec4 p = instanceMatrix * vec4(position, 1.0);
    vShade = aShade;
    vLayerH = instanceMatrix[1][1];
    vSeam = aSeam;
    vFromBottom = (position.y + 0.5) * instanceMatrix[1][1];
    vFromTop = (0.5 - position.y) * instanceMatrix[1][1];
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
  varying float vFromTop;
  varying float vSeam;
  varying float vLayerH;
  uniform float uIceBottom;
  uniform float uIceThick;
  uniform float uHalfDepth;
  // 1 for observed nights; the forecast opacity (0.3) for forecast nights.
  uniform float uAlpha;
  // 1 on a night that thinned the ice: the top is wet and darker.
  uniform float uWet;
  // Forecast nights: world y where the forecast ice meets the ice up to today.
  uniform float uEdge;
  bool ghost() { return uAlpha < 0.99; }
  // Hairline where each night's layer begins, on the cut faces only. None inside the forecast ice.
  float seam() {
    if (ghost()) return 0.0;
    float w = max(fwidth(vFromBottom) * 1.2, 1e-4);
    return (1.0 - smoothstep(0.0, w, vFromBottom)) * (1.0 - isTop());
  }
  // The melt seam: where the ice grew back after a thaw. aSeam 1 puts it at the top
  // of the layer (clear ice grows back below it), 2 at the bottom (white ice grows back above it).
  float meltSeam() {
    if (vSeam < 0.5 || ghost()) return 0.0;
    float d = vSeam < 1.5 ? vFromTop : vFromBottom;
    float w = max(fwidth(d), 1e-4);
    return (1.0 - smoothstep(w * 1.5, w * 2.5, d)) * (1.0 - isTop());
  }
  // Wet top on a thawing night: darker, with a soft sheen toward the back.
  vec3 wetTop(vec3 col) {
    if (uWet < 0.01 || isTop() < 0.5) return col;
    float back = clamp((uHalfDepth - vWorld.z) / (2.0 * uHalfDepth), 0.0, 1.0);
    vec3 wet = col * 0.62 + vec3(0.05, 0.08, 0.10) * smoothstep(0.35, 1.0, back);
    return mix(col, wet, uWet);
  }
  // Forecast nights: one see-through volume in a single shade, with one dashed rime
  // line where the forecast ice meets the ice up to today.
  vec4 finish(vec3 col) {
    col = mix(col, vec3(0.86, 0.94, 0.98), meltSeam() * 0.85);
    if (!ghost()) return vec4(col, 1.0);
    float w = max(fwidth(vWorld.y) * 1.2, 1e-4);
    float edge = (1.0 - smoothstep(w, w * 2.0, abs(vWorld.y - uEdge))) * step(0.5, fract(along() / 2.2)) * (1.0 - isTop());
    return vec4(mix(col, RIME, edge), mix(uAlpha, 0.85, edge));
  }
  float depthIn() { return clamp(-vWorld.y / max(uIceThick, 0.001), 0.0, 1.0); }
  // Night rings fade out when a night's layer is too short on screen to read as
  // a band of its own, so many thin nights never draw a barcode. The hairline
  // needs a taller layer than the shade does.
  float layerPx() { return vLayerH / max(fwidth(vWorld.y), 1e-4); }
  // Each night's shade and the hairline where it begins, faded by the layer's height on screen.
  vec3 rings(vec3 col, float hairline) {
    if (ghost()) return col;
    float h = layerPx();
    float r = smoothstep(${float(RING.hidePx)}, ${float(RING.showPx)}, h);
    col *= 1.0 + vShade * r;
    return mix(col, RIME, seam() * hairline * smoothstep(${float(RING.hairHidePx)}, ${float(RING.hairShowPx)}, h));
  }
`;

/**
 * Clear (black) ice. You see into it and past it to the dark water, so it is
 * dark, and darker the deeper below the top of the ice. Faint vertical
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
  void main() {
    float u = along();
    float d = -vWorld.y;
    vec3 col;
    if (isTop() > 0.5) {
      // Black ice with no snow on it: dark water seen through clear ice, a soft reflection toward the back.
      float back = clamp((uHalfDepth - vWorld.z) / (2.0 * uHalfDepth), 0.0, 1.0);
      col = mix(${vec3(PALETTE.blackSurfaceFront)}, ${vec3(PALETTE.blackSurfaceBack)}, smoothstep(0.1, 1.0, back)) + 0.02 * vnoise(vWorld.xz * 0.15);
      col = wetTop(col);
      gl_FragColor = finish(col * light());
      return;
    }
    col = mix(${vec3(PALETTE.blackTop)}, ${vec3(PALETTE.blackDeep)}, 1.0 - exp(-d * ${float(BLACK_DARKEN_PER_CM)}));
    if (!ghost()) {
      col *= 1.0 + 0.16 * crystals(u, vWorld.y);
      vec2 p = vec2(u, vWorld.y);
      vec2 into = intoFace();
      float b = 0.0;
      // A bubble k cm inside the ice is drawn only if that point is still above the bottom of the ice.
      b += bubbles(p + into * 1.5, 3.2, 0.10, 0.17, 0.0) * 0.55 * step(uIceBottom, vWorld.y + into.y * 1.5);
      b += bubbles(p + into * 5.0, 2.7, 0.08, 0.14, 17.0) * 0.36 * step(uIceBottom, vWorld.y + into.y * 5.0);
      b += bubbles(p + into * 11.0, 2.3, 0.07, 0.12, 41.0) * 0.22 * step(uIceBottom, vWorld.y + into.y * 11.0);
      col = mix(col, vec3(0.58, 0.70, 0.76), min(b, 0.6));
    }
    float sheen = smoothstep(0.86, 1.0, sin(u * 0.11 - vWorld.y * 0.22 + 0.9));
    col += vec3(0.05, 0.08, 0.09) * sheen;
    col = rings(col, ${float(RING.hairline)});
    float w = max(fwidth(vWorld.y) * 1.6, 1e-4);
    float underside = 1.0 - smoothstep(0.0, w, vWorld.y - uIceBottom);
    col *= light();
    col = mix(col, vec3(0.62, 0.76, 0.82), underside * 0.6);
    gl_FragColor = finish(col);
  }
`;

/**
 * White (snow) ice: opaque and milky, made of small grains, each its own
 * shade with a darker boundary, and dense fine bubbles. Greyer than the snow
 * above it and much brighter than the black ice below it. Grains fade to an
 * even tone when they are under a few px on screen.
 */
export const whiteFragment = /* glsl */ `
  ${layerHead}
  // Grains: a cell pattern. Returns (distance to the nearest grain centre, gap to the second, grain id).
  vec3 grains(vec2 p) {
    vec2 i = floor(p);
    vec2 f = p - i;
    float f1 = 8.0;
    float f2 = 8.0;
    float id = 0.0;
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec2 g = vec2(float(x), float(y));
        vec2 o = vec2(hash(i + g), hash(i + g + 19.19)) * 0.8 + 0.1;
        float dd = length(g + o - f);
        if (dd < f1) { f2 = f1; f1 = dd; id = hash(i + g + 7.3); }
        else if (dd < f2) { f2 = dd; }
      }
    }
    return vec3(f1, f2 - f1, id);
  }
  vec3 granular(vec3 col, vec2 p) {
    float grain = 0.7;
    vec2 q = p / grain;
    float px = max(fwidth(q.x), 1e-4);
    float lod = smoothstep(2.5, 6.0, 1.0 / px);
    vec3 g = grains(q);
    col *= 1.0 + (g.z - 0.5) * 0.08 * lod;
    col *= 1.0 - 0.05 * (1.0 - smoothstep(px * 0.6, px * 1.8 + 0.06, g.y)) * lod;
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
    if (!ghost()) col = granular(col, vec2(u, vWorld.y));
    col = rings(col, ${float(RING.hairline)} * 1.5);
    col *= light();
    gl_FragColor = finish(col);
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
 * cm as the ice. On the cut faces the snow is brighter than the white ice
 * below it, with a dark hairline at the top of the ice and a light rim at the
 * top of the snow, so a few cm of snow reads as a thin layer of its own.
 */
export const snowFragment = /* glsl */ `
  ${common}
  uniform float uSnowTop;
  uniform float uHalfDepth;
  // 1 on a night that thinned the ice: the snow on top is wet and grey.
  uniform float uWet;
  void main() {
    float u = along();
    vec3 col;
    if (isTop() > 0.5) {
      float back = clamp((uHalfDepth - vWorld.z) / (2.0 * uHalfDepth), 0.0, 1.0);
      col = vec3(0.900, 0.925, 0.940);
      col -= 0.045 * vnoise(vWorld.xz * 0.12) + 0.02 * vnoise(vWorld.xz * 0.9);
      col = mix(col, vec3(0.78, 0.84, 0.88), back * 0.3);
      col = mix(col, col * vec3(0.70, 0.74, 0.77), uWet);
    } else {
      float up = clamp(vWorld.y / max(uSnowTop, 0.001), 0.0, 1.0);
      col = mix(vec3(0.90, 0.925, 0.94), vec3(0.949, 0.965, 0.973), up);
      col += 0.03 * (hash(floor(vec2(u * 3.0, vWorld.y * 3.0))) - 0.5);
      // Screen-space widths, so the lines stay about 1.5 px at any zoom and never eat thin snow.
      float px = max(fwidth(vWorld.y), 1e-4);
      float lineW = min(1.5 * px, 0.3 * uSnowTop);
      float hair = 1.0 - smoothstep(lineW, lineW + px, vWorld.y);
      float rim = smoothstep(uSnowTop - lineW - px, uSnowTop - lineW, vWorld.y);
      col = mix(col, vec3(1.0), rim * 0.6);
      col *= 0.92 + 0.08 * smoothstep(0.0, min(1.0, uSnowTop), vWorld.y);
      col *= light();
      col = mix(col, DEEP, hair * 0.85);
      gl_FragColor = vec4(col, 1.0);
      return;
    }
    col *= light();
    gl_FragColor = vec4(col, 1.0);
  }
`;

/**
 * Water under the ice: dark, deepening, fading into the night at the bottom of
 * the block. Its top shows only when no ice is drawn above it: open water
 * (uSurface 0) is a calm dark surface with a soft reflection toward the back
 * and no pattern finer than the block, so it cannot alias; under an estimate
 * whose low end is 0 (uSurface 1) the top is pale new ice.
 */
export const waterFragment = /* glsl */ `
  ${common}
  uniform float uIceBottom;
  uniform float uFloor;
  uniform float uIceThick;
  uniform float uSurface;
  uniform float uHalfDepth;
  void main() {
    float down = clamp((uIceBottom - vWorld.y) / max(uIceBottom - uFloor, 0.001), 0.0, 1.0);
    vec3 col = mix(vec3(0.050, 0.120, 0.160), DEEP, pow(down, 0.6));
    float through = exp(-uIceThick * 0.05);
    float shaft = pow(max(0.0, sin(along() * 0.09 + vWorld.y * 0.05 + sin(along() * 0.023) * 2.0)), 12.0);
    col += vec3(0.04, 0.08, 0.10) * shaft * (1.0 - down) * through;
    col *= light();
    float alpha = 1.0 - smoothstep(0.45, 1.0, down);
    if (isTop() > 0.5) {
      float back = clamp((uHalfDepth - vWorld.z) / (2.0 * uHalfDepth), 0.0, 1.0);
      vec3 open = mix(vec3(0.060, 0.125, 0.165), vec3(0.120, 0.205, 0.250), smoothstep(0.1, 1.0, back));
      vec3 skim = mix(vec3(0.56, 0.68, 0.75), vec3(0.66, 0.77, 0.83), back) - 0.025 * vnoise(vWorld.xz * 0.12);
      col = mix(open, skim, uSurface);
      alpha = 1.0;
    }
    gl_FragColor = vec4(col, alpha);
  }
`;

/** The night behind the block: deep, a touch lighter behind it. */
export const backgroundVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = position.xy + 0.5;
    gl_Position = vec4(position.xy * 2.0, 0.9999, 1.0);
  }
`;

export const backgroundFragment = /* glsl */ `
  varying vec2 vUv;
  uniform float uAspect;
  void main() {
    vec2 p = (vUv - vec2(0.56, 0.6)) * vec2(uAspect, 1.0);
    float r = length(p);
    vec3 col = mix(vec3(0.070, 0.135, 0.180), vec3(0.039, 0.090, 0.129), smoothstep(0.05, 0.9, r));
    gl_FragColor = vec4(col, 1.0);
  }
`;

/**
 * Overlays on the two cut faces. Mode 0: the range of the estimate, from the
 * low estimate (uLow, the bottom of the solid ice, or 0 under open water) to
 * the high estimate (uHigh), as a see-through volume with a solid edge at the
 * high estimate and the middle estimate (uMid, < 0 for none) as a dashed
 * line. Mode 1: the ice the forecast nights would add, as black ice at
 * uOpacity (0.3) with a dashed lower edge.
 */
export const overlayFragment = /* glsl */ `
  ${common}
  uniform float uMode;
  uniform float uLow;
  uniform float uMid;
  uniform float uHigh;
  uniform float uOpacity;
  void main() {
    float d = -vWorld.y; // depth below the top of the ice
    if (uMode < 0.5) {
      // Screen-space widths, so the edge and the dashes stay about 2 px at any zoom.
      float px = max(fwidth(d), 1e-4);
      if (d < uLow - px * 0.5 || d > uHigh + px * 2.5) discard;
      // The volume: pale frosted ice, a little denser near the low estimate, with a fine
      // diagonal hatch so it reads as a range of ice, not as water or as the opaque ice above it.
      // The hatch is drawn in cm on the cut face, so it stays fixed to the block as the view turns.
      float t = clamp((d - uLow) / max(uHigh - uLow, 0.001), 0.0, 1.0);
      vec3 col = mix(vec3(0.74, 0.85, 0.91), vec3(0.62, 0.76, 0.84), t) * light();
      float hc = (along() + d) / ${float(HATCH.periodCm)};
      float hpx = max(fwidth(hc), 1e-4); // periods per screen px
      float hd = abs(fract(hc + 0.5) - 0.5);
      float hline = 1.0 - smoothstep(hpx * 0.4, hpx * 1.2, hd);
      // Lines closer than a few px fade to their average cover, so the hatch cannot alias.
      float hatch = mix(0.25, hline, smoothstep(${float(HATCH.hidePx)}, ${float(HATCH.showPx)}, 1.0 / hpx));
      float a = (mix(0.55, 0.40, t) + ${float(HATCH.gain)} * hatch) * step(d, uHigh);
      // The high estimate: an opaque edge round both cut faces.
      float edge = 1.0 - smoothstep(px * 1.0, px * 2.0, abs(d - uHigh));
      // The middle estimate: a dashed line.
      float dash = step(0.45, fract(along() / 3.0));
      float midLine = uMid >= 0.0 ? (1.0 - smoothstep(px * 0.8, px * 1.8, abs(d - uMid))) * dash : 0.0;
      float line = max(edge, midLine);
      gl_FragColor = vec4(mix(col, vec3(0.93, 0.96, 0.97), line), max(a, line * 0.95));
    } else {
      float w = max(fwidth(d) * 1.5, 1e-4);
      float edge = (1.0 - smoothstep(0.0, w, uHigh - d)) * step(0.5, fract(along() / 2.2));
      vec3 col = vec3(0.184, 0.353, 0.416) * light(); // black-ice #2F5A6A
      gl_FragColor = vec4(mix(col, RIME, edge), mix(uOpacity, 0.85, edge));
    }
  }
`;
