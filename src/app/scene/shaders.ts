// GLSL for the cross-section. Colors are written as display colors; no textures.

const common = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vNormal;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float soft(vec3 n) {
    vec3 l = normalize(vec3(-0.35, 0.85, 0.45));
    return 0.78 + 0.22 * max(dot(n, l), 0.0);
  }
`;

/** Shared by every box: world position, normal, and per-layer values when instanced. */
export const boxVertex = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vShade;
  varying float vGhost;
  varying float vFromBottom;
  attribute float aShade;
  attribute float aGhost;
  void main() {
    vec4 p = vec4(position, 1.0);
    vec3 n = normal;
    float h = 1.0;
    #ifdef USE_INSTANCING
      p = instanceMatrix * p;
      n = mat3(instanceMatrix) * n;
      h = instanceMatrix[1][1];
    #endif
    vShade = aShade;
    vGhost = aGhost;
    vFromBottom = (position.y + 0.5) * h;
    vec4 w = modelMatrix * p;
    vWorld = w.xyz;
    vNormal = normalize(n);
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

const layerHead = /* glsl */ `
  ${common}
  varying float vShade;
  varying float vGhost;
  varying float vFromBottom;
  uniform float uIceTop;
  uniform float uIceBottom;
  vec3 ghosted(vec3 col) {
    if (vGhost < 0.5) return col;
    float hatch = step(0.5, fract((gl_FragCoord.x + gl_FragCoord.y) / 7.0));
    vec3 mist = vec3(0.42, 0.52, 0.60);
    return mix(col, mist, 0.42 + 0.06 * hatch);
  }
  float growthLine() {
    float w = fwidth(vFromBottom) * 1.3;
    return (1.0 - smoothstep(0.0, w, vFromBottom)) * step(0.5, vNormal.z);
  }
`;

/** Clear ice: dark and glassy, a slow sheen across the cut like light bending through it. */
export const clearFragment = /* glsl */ `
  ${layerHead}
  void main() {
    float span = max(uIceTop - uIceBottom, 0.001);
    float down = clamp((uIceTop - vWorld.y) / span, 0.0, 1.0);
    vec3 glass = vec3(0.105, 0.215, 0.285);
    vec3 deep = vec3(0.030, 0.075, 0.110);
    vec3 col = mix(glass, deep, pow(down, 0.8));
    float bend = sin(vWorld.x * 0.045 + vWorld.y * 0.55 + sin(vWorld.x * 0.012) * 2.6);
    col += vec3(0.035, 0.065, 0.085) * smoothstep(0.55, 1.0, bend);
    float columns = 0.5 + 0.5 * sin(vWorld.x * 0.85 + sin(vWorld.x * 0.21) * 3.0);
    col *= 0.965 + 0.035 * columns;
    col *= 1.0 + vShade;
    if (vNormal.y > 0.5) col = mix(col, vec3(0.30, 0.42, 0.50), 0.35);
    col = mix(col, col * 1.35 + 0.025, growthLine() * 0.45);
    col *= soft(vNormal);
    gl_FragColor = vec4(ghosted(col), 1.0);
  }
`;

/** White ice: milky, with a fine scatter of trapped bubbles. */
export const whiteFragment = /* glsl */ `
  ${layerHead}
  void main() {
    float span = max(uIceTop - uIceBottom, 0.001);
    float down = clamp((uIceTop - vWorld.y) / span, 0.0, 1.0);
    vec3 col = mix(vec3(0.66, 0.73, 0.78), vec3(0.52, 0.60, 0.67), down);
    float b = hash(floor(vWorld.xy * vec2(2.2, 3.0)));
    col += 0.05 * step(0.94, b);
    col -= 0.025 * hash(floor(vWorld.xy * vec2(0.6, 1.4)));
    col *= 1.0 + vShade * 0.6;
    if (vNormal.y > 0.5) col = mix(col, vec3(0.80, 0.86, 0.90), 0.4);
    col = mix(col, col * 0.86, growthLine() * 0.5);
    col *= soft(vNormal);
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

/** Snow: soft, bright, a little blue in the shade. */
export const snowFragment = /* glsl */ `
  ${common}
  uniform float uSnowTop;
  void main() {
    float up = clamp(vWorld.y / max(uSnowTop, 0.001), 0.0, 1.0);
    vec3 col = mix(vec3(0.74, 0.81, 0.87), vec3(0.90, 0.94, 0.97), up);
    col += 0.03 * (hash(floor(vWorld.xy * 4.0)) - 0.5);
    if (vNormal.y > 0.5) col = vec3(0.93, 0.96, 0.985) - 0.02 * hash(floor(vWorld.xz * 2.0));
    col *= soft(vNormal);
    gl_FragColor = vec4(col, 1.0);
  }
`;

/** Water: dark, deepening, with faint light falling through whatever ice is above. */
export const waterFragment = /* glsl */ `
  ${common}
  uniform float uIceBottom;
  uniform float uFloor;
  uniform float uIceThick;
  void main() {
    float down = clamp((uIceBottom - vWorld.y) / max(uIceBottom - uFloor, 0.001), 0.0, 1.0);
    vec3 col = mix(vec3(0.055, 0.155, 0.205), vec3(0.012, 0.035, 0.055), pow(down, 0.7));
    float through = exp(-uIceThick * 0.035);
    float shaft = pow(max(0.0, sin(vWorld.x * 0.028 + vWorld.y * 0.012 + sin(vWorld.x * 0.007) * 2.0)), 10.0);
    col += vec3(0.05, 0.10, 0.12) * shaft * (1.0 - down) * through * 0.7;
    if (vNormal.y > 0.5) {
      col = vec3(0.10, 0.17, 0.22) + 0.04 * sin(vWorld.x * 0.08 + sin(vWorld.z * 0.2) * 2.0);
    }
    gl_FragColor = vec4(col, 1.0);
  }
`;

/** Sky behind the far edge: a cold, quiet dusk. */
export const skyFragment = /* glsl */ `
  uniform float uViewH;
  void main() {
    float g = clamp(gl_FragCoord.y / max(uViewH, 1.0), 0.0, 1.0);
    vec3 col = mix(vec3(0.36, 0.47, 0.55), vec3(0.11, 0.16, 0.22), smoothstep(0.55, 1.0, g));
    gl_FragColor = vec4(col, 1.0);
  }
`;

export const skyVertex = /* glsl */ `
  void main() { gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0); }
`;

/** The spread between the cautious and the generous guess, as a faint mist. */
export const rangeFragment = /* glsl */ `
  varying vec3 vWorld;
  uniform float uLow;
  uniform float uMid;
  uniform float uHigh;
  void main() {
    float y = -vWorld.y;
    float a = y < uMid
      ? smoothstep(uLow, uMid, y)
      : 1.0 - smoothstep(uMid, uHigh, y);
    float fine = 0.75 + 0.25 * step(0.5, fract(gl_FragCoord.y / 3.0));
    gl_FragColor = vec4(vec3(0.78, 0.88, 0.95), a * 0.13 * fine);
  }
`;

export const rangeVertex = /* glsl */ `
  varying vec3 vWorld;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;
