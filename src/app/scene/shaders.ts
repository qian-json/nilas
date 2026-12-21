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
  varying float vGhost;
  varying float vFromBottom;
  attribute float aShade;
  attribute float aGhost;
  void main() {
    vec4 p = instanceMatrix * vec4(position, 1.0);
    vShade = aShade;
    vGhost = aGhost;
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
  varying float vGhost;
  varying float vFromBottom;
  uniform float uIceBottom;
  uniform float uIceThick;
  uniform float uHalfDepth;
  // Hairline where each night's layer begins, on the cut faces only.
  float seam() {
    float w = max(fwidth(vFromBottom) * 1.2, 1e-4);
    return (1.0 - smoothstep(0.0, w, vFromBottom)) * (1.0 - isTop());
  }
  // Forecast nights: faded toward the night and hatched.
  vec3 ghosted(vec3 col) {
    if (vGhost < 0.5) return col;
    float hatch = step(0.62, fract((gl_FragCoord.x - gl_FragCoord.y) / 9.0));
    return mix(col, DEEP, 0.62) + RIME * 0.09 * hatch;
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
    gl_FragColor = vec4(ghosted(col), 1.0);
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
    gl_FragColor = vec4(ghosted(col), 1.0);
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

/** Snow on top of the ice: bright, grainy, a little blue toward the back. */
export const snowFragment = /* glsl */ `
  ${common}
  uniform float uSnowTop;
  uniform float uHalfDepth;
  void main() {
    float u = along();
    vec3 col;
    if (isTop() > 0.5) {
      float back = clamp((uHalfDepth - vWorld.z) / (2.0 * uHalfDepth), 0.0, 1.0);
      col = vec3(0.949, 0.965, 0.973);
      col -= 0.05 * vnoise(vWorld.xz * 0.12) + 0.025 * vnoise(vWorld.xz * 0.9);
      col = mix(col, vec3(0.80, 0.86, 0.90), back * 0.28);
    } else {
      float up = clamp(vWorld.y / max(uSnowTop, 0.001), 0.0, 1.0);
      col = mix(vec3(0.80, 0.85, 0.89), vec3(0.90, 0.93, 0.95), up);
      col += 0.035 * (hash(floor(vec2(u * 3.0, vWorld.y * 3.0))) - 0.5);
      // Contact shadow where the snow meets the ice, so the top of the ice reads.
      col *= 0.80 + 0.20 * smoothstep(0.0, min(1.4, uSnowTop), vWorld.y);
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
 * Overlays on the two cut faces. Mode 0: the spread between the cautious and
 * the generous estimate, as a faint mist peaking at the drawn ice. Mode 1:
 * the ice the forecast nights would add, as a hatched ghost with a dashed edge.
 */
export const overlayFragment = /* glsl */ `
  ${common}
  uniform float uMode;
  uniform float uLow;
  uniform float uMid;
  uniform float uHigh;
  void main() {
    float d = -vWorld.y; // depth below the top of the ice
    if (uMode < 0.5) {
      float a = d < uMid ? smoothstep(uLow, uMid, d) : 1.0 - smoothstep(uMid, uHigh, d);
      float fine = 0.75 + 0.25 * step(0.5, fract(gl_FragCoord.y / 3.0));
      gl_FragColor = vec4(vec3(0.80, 0.88, 0.93), a * 0.16 * fine);
    } else {
      float hatch = step(0.6, fract((gl_FragCoord.x - gl_FragCoord.y) / 9.0));
      float w = max(fwidth(d) * 1.5, 1e-4);
      float edge = 1.0 - smoothstep(0.0, w, uHigh - d);
      float dash = step(0.5, fract(along() / 2.2));
      float a = 0.08 + 0.12 * hatch + edge * dash * 0.55;
      gl_FragColor = vec4(RIME, a);
    }
  }
`;
