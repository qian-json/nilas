// GLSL for the ice block. Colors are written as display colors; no textures.
// Palette (notes/research/08-design-a.md): deep #0A1721, black-ice #2F5A6A,
// white-ice #C7D5DC, snow #F2F6F8, rime #93A9B5, flare #FF7A33.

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
`;

/** Night layers: instanced boxes, one per night of growth. */
export const layerVertex = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vShade;
  varying float vFromBottom;
  attribute float aShade;
  void main() {
    vec4 p = instanceMatrix * vec4(position, 1.0);
    vShade = aShade;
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
  uniform float uIceBottom;
  uniform float uIceThick;
  uniform float uHalfDepth;
  // 1 for observed nights; the forecast opacity (0.3) for forecast nights.
  uniform float uAlpha;
  // Hairline where each night's layer begins, on the cut faces only.
  float seam() {
    float w = max(fwidth(vFromBottom) * 1.2, 1e-4);
    return (1.0 - smoothstep(0.0, w, vFromBottom)) * (1.0 - isTop());
  }
  // Forecast nights: see-through at uAlpha, each night's seam drawn as a dashed rime line.
  vec4 finish(vec3 col) {
    if (uAlpha > 0.99) return vec4(col, 1.0);
    float s = seam() * step(0.5, fract(along() / 2.2));
    return vec4(mix(col, RIME, s), mix(uAlpha, 0.85, s));
  }
  float depthIn() { return clamp(-vWorld.y / max(uIceThick, 0.001), 0.0, 1.0); }
`;

/** Clear (black) ice: dark and glassy, long vertical crystals, a sheen, a bright underside. */
export const clearFragment = /* glsl */ `
  ${layerHead}
  void main() {
    float u = along();
    vec3 col = mix(vec3(0.215, 0.395, 0.455), vec3(0.120, 0.255, 0.315), pow(depthIn(), 0.85));
    float columns = 0.5 + 0.5 * sin(u * 1.9 + sin(u * 0.31) * 2.8);
    col *= 0.92 + 0.08 * columns;
    float sheen = smoothstep(0.82, 1.0, sin(u * 0.11 - vWorld.y * 0.22 + 0.9));
    col += vec3(0.10, 0.15, 0.17) * sheen;
    col *= 1.0 + vShade;
    col = mix(col, RIME, seam() * 0.4);
    if (isTop() > 0.5) {
      float back = clamp((uHalfDepth - vWorld.z) / (2.0 * uHalfDepth), 0.0, 1.0);
      col = mix(vec3(0.20, 0.34, 0.40), vec3(0.32, 0.46, 0.52), back) + 0.03 * vnoise(vWorld.xz * 0.15);
    }
    float w = max(fwidth(vWorld.y) * 1.6, 1e-4);
    float underside = (1.0 - smoothstep(0.0, w, vWorld.y - uIceBottom)) * (1.0 - isTop());
    col *= light();
    col = mix(col, vec3(0.70, 0.84, 0.90), underside * 0.75);
    gl_FragColor = finish(col);
  }
`;

/** White (snow) ice: milky and opaque, with trapped bubbles. */
export const whiteFragment = /* glsl */ `
  ${layerHead}
  void main() {
    float u = along();
    float down = clamp(-vWorld.y / max(uIceThick, 0.001), 0.0, 1.0);
    vec3 col = mix(vec3(0.780, 0.835, 0.862), vec3(0.690, 0.755, 0.790), down);
    col += 0.055 * step(0.93, hash(floor(vec2(u * 2.6, vWorld.y * 3.4))));
    col -= 0.035 * vnoise(vec2(u * 0.35, vWorld.y * 0.9));
    col *= 1.0 + vShade * 0.6;
    col = mix(col, col * 0.84, seam() * 0.6);
    if (isTop() > 0.5) col = vec3(0.80, 0.85, 0.88) - 0.03 * vnoise(vWorld.xz * 0.2);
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
  void main() {
    float u = along();
    vec3 col;
    if (isTop() > 0.5) {
      float back = clamp((uHalfDepth - vWorld.z) / (2.0 * uHalfDepth), 0.0, 1.0);
      col = vec3(0.900, 0.925, 0.940);
      col -= 0.045 * vnoise(vWorld.xz * 0.12) + 0.02 * vnoise(vWorld.xz * 0.9);
      col = mix(col, vec3(0.78, 0.84, 0.88), back * 0.3);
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

/** Water under the ice: dark, deepening, fading into the night at the bottom of the block. */
export const waterFragment = /* glsl */ `
  ${common}
  uniform float uIceBottom;
  uniform float uFloor;
  uniform float uIceThick;
  void main() {
    float down = clamp((uIceBottom - vWorld.y) / max(uIceBottom - uFloor, 0.001), 0.0, 1.0);
    vec3 col = mix(vec3(0.050, 0.120, 0.160), DEEP, pow(down, 0.6));
    float through = exp(-uIceThick * 0.05);
    float shaft = pow(max(0.0, sin(along() * 0.09 + vWorld.y * 0.05 + sin(along() * 0.023) * 2.0)), 12.0);
    col += vec3(0.04, 0.08, 0.10) * shaft * (1.0 - down) * through;
    col *= light();
    float alpha = 1.0 - smoothstep(0.45, 1.0, down);
    if (isTop() > 0.5) {
      // Open water: a dark surface with a faint ripple.
      col = vec3(0.075, 0.150, 0.195) + 0.035 * sin(vWorld.x * 0.35 + sin(vWorld.z * 0.21) * 2.4);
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
      // diagonal hatch (in screen pixels) so it reads as a range of ice, not as water or as the opaque ice above it.
      float t = clamp((d - uLow) / max(uHigh - uLow, 0.001), 0.0, 1.0);
      vec3 col = mix(vec3(0.74, 0.85, 0.91), vec3(0.62, 0.76, 0.84), t) * light();
      float hatch = 1.0 - smoothstep(0.6, 1.4, abs(mod(gl_FragCoord.x + gl_FragCoord.y, 9.0) - 4.5) * 2.0);
      float a = (mix(0.40, 0.28, t) + 0.14 * hatch) * step(d, uHigh);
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
