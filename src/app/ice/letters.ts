// The first screen: the letters of the logo as blocks of ice that hang into the water, drawn with one
// WebGL 2 shader. The shapes come from src/logo.ts. A texture holds the distance to their edges, once for
// each window size; the shader follows each line of sight through it, so the blocks have real sides.
// Lengths are the units of the logo: x to the right, y down from the top of the ice, z away from the eye.
import { LINE, LOGO_WIDE, logoLoops, STEM } from '../../logo';
import { compile, pattern, rgb, VERT_SRC } from './gl';

export interface LettersPlace {
  /** Pixels for one unit, and where the top left corner of the N is, CSS px. */
  scale: number;
  x: number;
  y: number;
  /** Depth of the last letter, units. */
  deep: number;
}

/** Where the letters stand in a window of this size. The page puts its text around them. */
export function placeLetters(w: number, h: number): LettersPlace {
  const wide = w >= 1024;
  const side = wide ? Math.max(48, (w - 1680) / 2) : Math.max(16, (w - 640) / 2);
  const scale = (w - 2 * side) / LOGO_WIDE;
  const y = wide ? Math.max(56, h * 0.09) : Math.max(48, h * 0.062);
  const most = wide ? h * 0.75 - y : h * 0.41;
  const deep = Math.max(STEM * 5.2, wide ? Math.min(236, most / scale) : most / scale);
  return { scale, x: side, y, deep };
}

/** The line of the 4 inches, CSS px from the top. */
export const lineAt = (p: LettersPlace): number => p.y + p.deep * LINE * p.scale;

const MAX_EDGES = 64;
/** Room around the letters in the distance texture, units. */
const PAD = 44;

const EDGE_FRAG = `#version 300 es
precision highp float;
uniform vec4 uEdge[${MAX_EDGES}];
uniform int uCount;
uniform vec4 uBox; // x, y, width, height in units
uniform vec2 uSize;
out vec4 o;
void main() {
  vec2 p = uBox.xy + gl_FragCoord.xy / uSize * uBox.zw;
  float d = 1e9, s = 1.0;
  for (int i = 0; i < uCount; i++) {
    vec2 a = uEdge[i].xy, b = uEdge[i].zw, e = b - a, w = p - a;
    vec2 q = w - e * clamp(dot(w, e) / dot(e, e), 0.0, 1.0);
    d = min(d, dot(q, q));
    bvec3 c = bvec3(p.y >= a.y, p.y < b.y, e.x * w.y > e.y * w.x);
    if (all(c) || all(not(c))) s = -s;
  }
  o = vec4(s * sqrt(d), 0.0, 0.0, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform vec4 uPlace;   // x, y of the N, px from the top left; px for one unit; depth of the S
uniform vec4 uBox;
uniform vec2 uEye;     // the point straight ahead of the eye, units
uniform float uFront;  // how far the ice has grown, 0 to 1
uniform float uTime;   // seconds; the light and the bubbles move with it
uniform vec3 uLamp;    // the light at the pointer: x, y, strength
uniform float uSheen;  // where the gleam that crosses the letters is, units
uniform float uLine;
uniform vec3 cWater, cIce, cInk, cFrost, cReed, cStop, cPage;
uniform sampler2D uTex, uDist;
out vec4 o;
const float AWAY = 640.0, THICK = 170.0;
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec4 tl(vec2 p, float l) { return textureLod(uTex, p / 96.0, l); }
float shape(vec2 p) { return textureLod(uDist, (p - uBox.xy) / uBox.zw, 0.0).r; }
// Where the ice ends at x while it grows, from the N on.
float depth(float x) { return 3.0 + (uPlace.w + 4.0) * clamp(uFront * 1.5 - 0.5 * x / ${LOGO_WIDE}.0, 0.0, 1.0); }
// The freezing edge runs ahead of that in needles, as new ice does.
float front(float x) {
  float g = clamp(uFront * 1.5 - 0.5 * x / ${LOGO_WIDE}.0, 0.0, 1.0), k = x / 5.5;
  float needle = (1.0 - abs(fract(k) - 0.5) * 2.0) * (4.0 + 20.0 * h21(vec2(floor(k), 7.0)));
  return depth(x) + needle * smoothstep(0.0, 0.10, g) * smoothstep(1.0, 0.88, g);
}
// The sides of the blocks, without the needles, which are too thin to follow a line of sight through.
float body(vec2 p) { return uFront < 1.0 ? max(shape(p), p.y - depth(p.x)) : shape(p); }
// The letters end where the ice ends now.
float dist(vec2 p) { return uFront < 1.0 ? max(shape(p), p.y - front(p.x)) : shape(p); }
vec2 slope(vec2 p) { vec2 e = vec2(0.7, 0.0); return normalize(vec2(dist(p + e.xy) - dist(p - e.xy), dist(p + e.yx) - dist(p - e.yx)) + 1e-5); }

// The water, and the underside of the frozen lake overhead.
vec3 water(vec2 p) {
  vec2 v = p - uEye;
  float down = clamp((p.y + 10.0) / (uPlace.w * 1.15), 0.0, 1.0);
  vec3 c = mix(mix(cWater, cIce, 0.10), mix(cInk, cWater, 0.30), smoothstep(0.0, 0.75, down));
  // Light comes through the ice in shafts that spread from one place over the lake.
  float a = atan(p.x - 330.0, p.y + 260.0);
  float ray = tl(vec2(a * 150.0 + uTime * 0.9, 17.0), 1.0).b * 0.65 + tl(vec2(a * 420.0 - uTime * 1.6, 57.0), 1.0).b * 0.35;
  c = mix(c, mix(cWater, cIce, 0.55), smoothstep(0.40, 0.70, ray) * 0.85 * exp(-down * 1.5));
  vec2 l = p - uLamp.xy;
  c = mix(c, mix(cWater, cIce, 0.75), uLamp.z * 0.34 * exp(-dot(l, l) / 5200.0));
  if (v.y < -0.5) {
    float far = uEye.y / -v.y;
    vec2 q = vec2(uEye.x + v.x * far, (far - 1.0) * AWAY);
    float px = far * far * 0.012;
    float dim = exp(-(far - 1.0) * 1.15);
    float s = tl(q * vec2(0.22, 0.22), px * 3.0).b;
    vec3 lid = mix(mix(cWater, cIce, 0.40), mix(cIce, cPage, 0.30), smoothstep(0.34, 0.70, s));
    float crack = smoothstep(0.30, 0.0, tl(q * 0.30, px * 2.0).r);
    lid = mix(lid, cPage, crack * 0.75);
    c = mix(c, lid, dim * 0.92);
  }
  return c;
}
// Small bubbles that rise through the water, in three sizes.
float motes(vec2 p) {
  float m = 0.0;
  for (int i = 0; i < 3; i++) {
    float f = float(i), size = 30.0 - 8.0 * f;
    vec2 g = vec2(p.x + sin(uTime * 0.5 + p.y * 0.04 + f * 2.0) * 3.0, p.y + uTime * (4.0 + 3.5 * f)) / size + f * 5.3, id = floor(g);
    if (h21(id + 1.0) > 0.30) continue;
    vec2 b = (fract(g) - 0.3 - 0.4 * vec2(h21(id + 2.0), h21(id + 5.0))) * size;
    float r = 0.45 + 0.95 * h21(id + 8.0), d = length(b);
    m += smoothstep(r, r * 0.4, d) * (0.25 + 0.6 * h21(id + 3.0));
  }
  return min(m, 1.0) * smoothstep(3.0, 26.0, p.y);
}
vec3 sky(vec2 p) {
  float up = -p.y;
  vec3 c = mix(mix(cPage, cReed, 0.22), mix(cIce, cPage, 0.42), smoothstep(0.0, 34.0, up));
  float x = p.x * 0.42;
  float hill = 5.0 + 5.0 * tl(vec2(x * 0.3, 9.0), 0.0).b;
  float k = x * 1.5, f = abs(fract(k) - 0.5) * 2.0, r = h21(vec2(floor(k), 4.0));
  float t = hill + (0.8 + 4.2 * r) * (1.0 - f) * smoothstep(0.35, 0.6, tl(vec2(x * 0.5, 33.0), 0.0).b);
  float e = 1.0 / uPlace.z;
  c = mix(c, mix(mix(cWater, cIce, 0.70), mix(cWater, cIce, 0.34), up / t), smoothstep(t + e, t - e, up));
  float snow = 2.6 + 1.6 * tl(vec2(x, 71.0), 0.0).b;
  return mix(c, mix(cPage, cFrost, smoothstep(snow, 0.0, up)), smoothstep(snow + e, snow - e, up));
}

// Ice seen through one of its faces. at: a point on the face; n: the slope of the nearest edge.
vec3 ice(vec2 at, float deep, float lit) {
  float col = tl(vec2(at.x * 0.62, at.y * 0.045 + 5.0), 0.0).a * 0.6 + tl(vec2(at.x * 1.7, at.y * 0.09), 0.0).a * 0.4;
  vec3 c = mix(mix(cIce, cPage, 0.55), mix(cWater, cIce, 0.86), smoothstep(0.0, 1.0, deep));
  c = mix(c, mix(cWater, cIce, 0.66), smoothstep(0.47, 0.66, col) * 0.32);
  c = mix(c, cPage, smoothstep(0.53, 0.36, col) * 0.34);
  return mix(mix(c, cWater, 0.80), mix(c, cPage, 0.35), lit);
}

void main() {
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 p = (px - uPlace.xy) / uPlace.z;
  float one = 1.0 / uPlace.z;
  vec3 c;
  if (p.y < 0.0) c = sky(p);
  else {
    c = water(p);
    vec2 v = p - uEye;
    float d = dist(p);
    if (d > 0.0) c = mix(c, mix(cIce, cPage, 0.6), motes(p) * 0.7);
    // The sides: follow the line of sight back until it meets a letter.
    float speed = length(v) / AWAY, z = 0.0, hit = -1.0;
    vec2 w = p;
    if (d > 0.0) {
      float dd = body(p);
      for (int i = 0; i < 26; i++) {
        z += max(dd / max(speed, 0.02), 1.2);
        if (z > THICK) break;
        w = p + v * (z / AWAY);
        dd = body(w);
        if (dd < 0.12) { hit = z; break; }
      }
      // Light that the ice gives back to the water round it.
      c = mix(c, mix(cWater, cIce, 0.42), exp(-d * 0.085) * 0.34);
      if (hit > 0.0 && w.y > 0.2) {
        vec2 n = slope(w);
        float lit = clamp(0.34 - 0.50 * n.y - 0.26 * n.x, 0.0, 1.0);
        float along = dot(w, vec2(-n.y, n.x));
        vec3 s = ice(vec2(hit * 0.8 + 31.0, along), 0.35 + 0.65 * w.y / uPlace.w, lit * 0.92);
        s = mix(s, cPage, smoothstep(5.0, 0.0, hit) * 0.35);
        c = mix(s, c, smoothstep(0.0, THICK, hit) * 0.66);
      }
    }
    float in01 = smoothstep(one * 0.7, -one * 0.7, d);
    if (in01 > 0.0) {
      vec2 n = slope(p);
      // Into the block: fractures and bubbles behind the face, and the far edges through it.
      float j = fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(0.0671, 0.00584)))), veil = 0.0, gone = 0.0, edge = 0.0;
      for (int i = 0; i < 12; i++) {
        float k = (float(i) + j) / 12.0;
        vec2 q = p + v * (k * THICK * 0.72 / AWAY);
        float dq = dist(q);
        gone += step(0.0, dq) / 12.0;
        edge += smoothstep(1.6, 0.0, abs(dq)) * (1.0 - k) * 0.16;
        float a = smoothstep(0.17, 0.0, tl(q * 0.34 + vec2(0.0, k * 24.0), 1.0).r);
        veil += a * 0.17 * (1.0 - k * 0.7) * (1.0 - veil);
      }
      float deep = p.y / uPlace.w;
      vec3 f = ice(p, 0.10 + 0.75 * deep, 0.74 - 0.42 * gone);
      // Clear ice: the middle of a block lets the water through, more so further down.
      vec3 behind = mix(water(p * 0.9 + 12.0), cIce, 0.10);
      f = mix(f, behind, (0.20 + 0.34 * deep) * smoothstep(-1.0, -13.0, d) * (0.55 + 0.45 * gone));
      f = mix(f, cPage, min(0.5, edge) + veil * 0.9);
      float lip = smoothstep(0.075, 0.015, tl(p * 0.34, 0.0).r);
      f = mix(f, cPage, lip * 0.7);
      vec2 cell = vec2(15.0, 5.0), g = p / cell, id = floor(g);
      float r = h21(id + 2.0), some = h21(vec2(id.x, 3.0));
      if (some < 0.4 && r > 0.45 + 0.4 * tl(vec2(id.x * 9.0, p.y * 0.7), 3.0).b) {
        vec2 b = (fract(g) - vec2(0.3 + 0.4 * some / 0.4 + 0.16 * (h21(id + 8.0) - 0.5), 0.25 + 0.5 * h21(id + 5.0))) * cell;
        float wide = 0.7 + 2.9 * (r - 0.45);
        f = mix(f, cPage, smoothstep(1.0, 0.55, length(b / vec2(wide, 0.32 + 0.2 * wide))) * 0.75);
      }
      // Cloudy ice at the top, where the first snow froze in.
      f = mix(f, cPage, smoothstep(13.0, 2.0, p.y + (tl(vec2(p.x, 3.0), 0.0).b - 0.5) * 14.0) * 0.72);
      // The cut edge: light from above and from the left.
      float lit = -0.86 * n.y - 0.5 * n.x;
      float rim = smoothstep(-2.7, -1.1, d);
      f = mix(f, lit > 0.0 ? cPage : mix(cWater, cIce, 0.45), rim * min(1.0, 0.25 + abs(lit) * 0.8));
      // The light at the pointer, and the gleam: both show most on the edges and in the fractures.
      vec2 l = p - uLamp.xy;
      float lamp = uLamp.z * exp(-dot(l, l) / 6400.0), s = (p.x + p.y * 0.45 - uSheen) / 24.0;
      f = mix(f, cPage, min(0.92, (lamp + 0.9 * exp(-s * s)) * (0.24 + 0.6 * rim + 1.1 * veil + 0.5 * lip)));
      c = mix(c, f, in01);
    }
    if (uFront < 1.0) {
      // The freezing edge gives off light, and it flares where it meets the line.
      float raw = shape(p), at = front(p.x), live = smoothstep(0.0, 0.05, uFront) * smoothstep(1.0, 0.92, uFront), off = abs(p.y - at);
      c = mix(c, cPage, live * smoothstep(2.5, -2.0, raw) * exp(-off / 6.0) * 0.96);
      c = mix(c, mix(cIce, cPage, 0.45), live * exp(-max(raw, 0.0) / 15.0 - off / 30.0) * 0.5);
      float meet = live * exp(-abs(at - uLine) / 15.0) * exp(-max(raw, 0.0) / 18.0 - abs(p.y - uLine) / 13.0);
      c = mix(c, mix(cStop, cPage, 0.55), min(0.95, meet * 1.25));
    }
    // 4 inches, in front of everything.
    float at = abs(p.y - uLine);
    c = mix(c, cStop, smoothstep(2.0 + one, 2.0, at));
  }
  // The page under this screen starts in the same colour.
  o = vec4(c + (h21(gl_FragCoord.xy) - 0.5) / 255.0, 1.0);
}`;

export interface LettersFrame {
  /** Where the viewer looks from, each axis -1 to 1. */
  eye: readonly [number, number];
  /** How far the ice has grown, 0 to 1. */
  grown: number;
  /** Seconds; the light and the bubbles move with it. */
  time?: number;
  /** The light at the pointer: CSS px from the top left of the picture, and its strength. */
  lamp?: readonly [number, number, number];
  /** How far the gleam has crossed the letters, 0 to 1; null for none. */
  sheen?: number | null;
}

export interface LettersStage {
  /** whole: with what is past the sides of the screen, because the picture moves. */
  draw(f: LettersFrame, whole?: boolean): void;
  resize(): void;
  dispose(): void;
}

const MAX_PIXELS = 2_200_000;
/**
 * The picture goes on past both sides of the screen by this part of its width (landing.css). When the camera moves
 * away from the letters, that is the water beside them.
 */
export const SIDES = 0.12;

/** Null when the browser cannot draw it; the page then shows the flat logo. */
export function createLetters(canvas: HTMLCanvasElement, onLost: () => void): LettersStage | null {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'high-performance' });
  if (!gl || !gl.getExtension('EXT_color_buffer_float')) return null;
  let prog: WebGLProgram;
  let edges: WebGLProgram;
  try {
    prog = compile(gl, VERT_SRC, FRAG);
    edges = compile(gl, VERT_SRC, EDGE_FRAG);
  } catch (e) {
    console.warn(e);
    return null;
  }
  const u = (p: WebGLProgram, name: string) => gl.getUniformLocation(p, name);
  const tex = pattern(gl, 1024);
  const far = gl.createTexture();
  const css = getComputedStyle(document.documentElement);
  gl.useProgram(prog);
  for (const c of ['Water', 'Ice', 'Ink', 'Frost', 'Reed', 'Stop', 'Page']) gl.uniform3fv(u(prog, `c${c}`), rgb(css.getPropertyValue(`--c-${c.toLowerCase()}`)));
  gl.uniform1i(u(prog, 'uTex'), 0);
  gl.uniform1i(u(prog, 'uDist'), 1);

  let place: LettersPlace | null = null;
  let ratio = 1;
  let last: LettersFrame = { eye: [0, 0], grown: 0 };
  let all = false;

  /** Draws the distance to the edges of the letters at this depth. */
  function shapes(deep: number): void {
    if (!gl) return;
    const flat: number[] = [];
    for (const loop of logoLoops(deep)) loop.forEach((a, i) => flat.push(...a, ...loop[(i + 1) % loop.length]!));
    const box = [-PAD, -PAD, LOGO_WIDE + 2 * PAD, deep + 2 * PAD] as const;
    const w = 1536;
    const h = Math.min(1536, Math.round((w * box[3]) / box[2]));
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, far);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, w, h, 0, gl.RED, gl.HALF_FLOAT, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, k, v);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, far, 0);
    gl.useProgram(edges);
    gl.uniform4fv(u(edges, 'uEdge'), new Float32Array(flat));
    gl.uniform1i(u(edges, 'uCount'), flat.length / 4);
    gl.uniform4f(u(edges, 'uBox'), ...box);
    gl.uniform2f(u(edges, 'uSize'), w, h);
    gl.viewport(0, 0, w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fb);
    gl.useProgram(prog);
    gl.uniform4f(u(prog, 'uBox'), ...box);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
  }

  function resize(): void {
    const [w, h] = [canvas.clientWidth, canvas.clientHeight];
    if (!gl || !w || !h) return;
    const seen = w / (1 + 2 * SIDES);
    const at = placeLetters(seen, h);
    const next = { ...at, x: at.x + seen * SIDES };
    ratio = Math.min(devicePixelRatio || 1, 2, Math.sqrt(MAX_PIXELS / (seen * h)));
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
    if (!place || Math.abs(place.deep - next.deep) > 0.5) shapes(next.deep);
    place = next;
    // A new size clears the canvas, so it is drawn again before the browser shows it.
    paint();
  }

  function paint(): void {
    if (!gl || !place || gl.isContextLost()) return;
    const { eye, grown, time = 0, lamp = [0, 0, 0], sheen = null } = last;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(u(prog, 'uRes'), canvas.width, canvas.height);
    gl.uniform4f(u(prog, 'uPlace'), place.x * ratio, place.y * ratio, place.scale * ratio, place.deep);
    gl.uniform2f(u(prog, 'uEye'), LOGO_WIDE * (0.40 + 0.34 * eye[0]), place.deep * (0.50 + 0.22 * eye[1]));
    gl.uniform1f(u(prog, 'uFront'), grown);
    gl.uniform1f(u(prog, 'uTime'), time);
    gl.uniform3f(u(prog, 'uLamp'), (lamp[0] - place.x) / place.scale, (lamp[1] - place.y) / place.scale, lamp[2]);
    gl.uniform1f(u(prog, 'uSheen'), sheen === null ? -999 : -80 + (LOGO_WIDE + place.deep * 0.45 + 160) * sheen);
    gl.uniform1f(u(prog, 'uLine'), place.deep * LINE);
    const edge = all ? 0 : Math.floor((canvas.width * SIDES) / (1 + 2 * SIDES));
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(edge, 0, canvas.width - 2 * edge, canvas.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.SCISSOR_TEST);
  }
  const lost = (e: Event) => { e.preventDefault(); onLost(); };
  canvas.addEventListener('webglcontextlost', lost);
  resize();

  return {
    draw(f, whole = false) {
      [last, all] = [f, whole];
      paint();
    },
    resize,
    dispose() {
      canvas.removeEventListener('webglcontextlost', lost);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
