// Draws the globe with WebGL 2: first the earth as frozen land in dark water, from one small picture of where
// land is (public/land.webp, made from the map's own tiles), then the map tiles over it as the eye comes near.
// On the way to the lake screen the colours turn to the ones of the map there (map/tone.ts).
import { compile, rgb } from '../ice/gl';
import { HASH, VERT } from '../ice/shader';
import { pattern } from '../ice/gl';
import { EARTH_IN, type Climb } from '../ice/camera';
import { CLIMB } from './climb';
import { EARTH_LOOK, SHARED } from './look';
import { frameOf, tileGrid, toScreen, type Eye, type TileAt, type Vec } from './sphere';
import type { Pt } from '../map/geo';

export interface GlobeFrame {
  eye: Eye;
  /** Where the point under the eye is on the screen, px. */
  at: Pt;
  /** 0: the colours of the first screen. 1: the ones of the lake screen's map. */
  day: number;
  /** The tiles to draw, the ones from further out first. */
  tiles: readonly { at: TileAt; image: HTMLImageElement; alpha: number }[];
  time: number;
}

export interface GlobeDraw {
  size(width: number, height: number, ratio: number): void;
  draw(f: GlobeFrame): void;
  /** Draws each kind of picture once, very small, so that the first real one does not wait for the shaders. */
  warm(c: Climb): void;
  /** A picture of the flight from the ice to the globe. eye: the place under it. tiles: of the map it left, where on puts them. */
  climb(c: Climb, eye: Eye, at: Pt, time: number, tiles?: GlobeFrame['tiles'], on?: (v: Vec) => Pt & { z: number }): void;
  /** Forgets the tiles that keep does not know any more. */
  sweep(keep: (t: TileAt) => boolean): void;
  dispose(): void;
}

const COLOURS = { cReed: '--c-reed', cWater: '--c-water', cIce: '--c-ice', cInk: '--c-ink', cFrost: '--c-frost', cPage: '--c-page' } as const;


const EARTH = `#version 300 es
precision highp float;
uniform vec3 uE, uN, uU;
uniform float uRatio;
out vec4 o;
${HASH}
${SHARED}
${EARTH_LOOK}
void main() {
  vec2 s = vec2(gl_FragCoord.x / uRatio, uRes.y - gl_FragCoord.y / uRatio);
  vec2 q = vec2(s.x - uAt.x, uAt.y - s.y) / uR;
  float d = length(q);
  vec3 c = space(s, q, max(0.0, d - 1.0));
  float edge = clamp((1.0 - d) * uR * uRatio + 0.5, 0.0, 1.0);
  if (edge > 0.0) {
    vec2 k = d > 0.9999 ? q * 0.9999 / d : q;
    vec3 v = normalize(k.x * uE + k.y * uN + sqrt(1.0 - dot(k, k)) * uU);
    float land;
    vec3 e = earth(v, 2.0 * PI * uR * uRatio * sqrt(max(0.02, 1.0 - v.z * v.z)) / float(textureSize(uLand, 0).x), land);
    // The quiet map of the lake screen, from far away.
    e = mix(e, mix(vec3(0.735, 0.866, 0.902), vec3(0.965), land), uDay);
    e = rim(e * mix(light(q), 1.0, uDay), q);
    c = mix(c, e, edge);
  }
  o = vec4(c + (h21(gl_FragCoord.xy) - 0.5) / 255.0, 1.0);
}`;

const TILE_VERT = `#version 300 es
layout(location = 0) in vec3 aAt;
layout(location = 1) in vec2 aUv;
uniform vec2 uRes;
out vec2 vUv;
out vec3 vAt;
void main() { vUv = aUv; vAt = aAt; gl_Position = vec4(aAt.x / uRes.x * 2.0 - 1.0, 1.0 - aAt.y / uRes.y * 2.0, 0.0, 1.0); }`;

const TILE_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
in vec3 vAt;
uniform sampler2D uTile;
uniform float uAlpha;
out vec4 o;
${SHARED}
void main() {
  if (vAt.z <= 0.0) discard;
  vec3 t = texture(uTile, vUv).rgb;
  // The same as quietPixels in map/tone.ts.
  float w = t.b >= t.g ? clamp((t.b - t.r) * 4.811, 0.0, 1.0) : 0.0;
  float grey = dot(t, vec3(0.299, 0.587, 0.114));
  float green = clamp((t.g - max(t.r, t.b)) * 12.75, 0.0, 1.0) * 0.7;
  vec3 land = mix(mix(t, vec3(grey), 0.85) * 0.65 + 0.35, vec3(0.9686), green);
  vec3 quiet = mix(land, t * 0.8 + 0.2, w);
  // Frozen land and dark lakes. What is written on them stays.
  float ink = clamp((0.97 - dot(land, vec3(0.333))) * 1.5, 0.0, 1.0);
  vec3 cold = mix(mix(mix(cFrost, cPage, 0.35), cWater, ink), mix(cInk, cWater, 0.8) + (1.0 - smoothstep(0.55, 0.8, grey)) * 0.25, w);
  vec2 q = vec2(vAt.x - uAt.x, uAt.y - vAt.y) / uR;
  vec3 c = rim(mix(cold * light(q), quiet, uDay), q);
  o = vec4(c, uAlpha);
}`;

/** Null without WebGL 2. land: the address of the picture of the land. */
export async function createGlobeDraw(canvas: HTMLCanvasElement, land: string, onLost: () => void): Promise<GlobeDraw | null> {
  const picture = new Image();
  picture.src = land;
  await picture.decode();
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false });
  if (!gl) return null;
  const earth = compile(gl, VERT, EARTH);
  const tile = compile(gl, TILE_VERT, TILE_FRAG);
  const flight = compile(gl, VERT, CLIMB);
  // The same fractures and snow as in the picture the flight starts from (ice/stage.ts).
  gl.activeTexture(gl.TEXTURE1);
  pattern(gl, canvas.clientWidth > 900 || innerWidth > 900 ? 2048 : 1024);
  gl.activeTexture(gl.TEXTURE0);
  const spots = new Map<string, WebGLUniformLocation | null>();
  const u = (p: WebGLProgram, name: string) => {
    const key = (p === earth ? 'e' : p === tile ? 't' : 'f') + name;
    if (!spots.has(key)) spots.set(key, gl.getUniformLocation(p, name));
    return spots.get(key)!;
  };
  const css = getComputedStyle(document.documentElement);
  for (const p of [earth, tile, flight]) {
    gl.useProgram(p);
    for (const [name, token] of Object.entries(COLOURS)) gl.uniform3fv(u(p, name), rgb(css.getPropertyValue(token)));
  }
  const smooth = (mip: boolean, across: number) => {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, across);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  };
  const landTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, landTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, picture);
  gl.generateMipmap(gl.TEXTURE_2D);
  smooth(true, gl.REPEAT);

  // The corners of one tile, sent again for each tile and each frame: they are worked out in double precision.
  const most = 13 * 13;
  const corners = new Float32Array(most * 5);
  const vao = gl.createVertexArray();
  const buffer = gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, corners.byteLength, gl.STREAM_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 12);
  const order = new Map<number, { buffer: WebGLBuffer; count: number }>();
  /** The triangles of a tile cut into n by n parts. */
  function sides(n: number): { buffer: WebGLBuffer; count: number } {
    const old = order.get(n);
    if (old) return old;
    const at: number[] = [];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i;
      at.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2);
    }
    const b = gl!.createBuffer();
    gl!.bindBuffer(gl!.ELEMENT_ARRAY_BUFFER, b);
    gl!.bufferData(gl!.ELEMENT_ARRAY_BUFFER, new Uint16Array(at), gl!.STATIC_DRAW);
    const made = { buffer: b, count: at.length };
    order.set(n, made);
    return made;
  }

  interface Kept { tex: WebGLTexture; at: TileAt; n: number; grid: { v: Vec; s: number; t: number }[] }
  const kept = new Map<string, Kept>();
  const keyOf = (t: TileAt) => `${t.z}/${t.x}/${t.y}`;
  function keep(t: TileAt, image: HTMLImageElement): Kept {
    const old = kept.get(keyOf(t));
    if (old) return old;
    const tex = gl!.createTexture();
    gl!.bindTexture(gl!.TEXTURE_2D, tex);
    gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGB8, gl!.RGB, gl!.UNSIGNED_BYTE, image);
    gl!.generateMipmap(gl!.TEXTURE_2D);
    smooth(true, gl!.CLAMP_TO_EDGE);
    const n = t.z < 6 ? 12 : t.z < 8 ? 6 : 2;
    const made = { tex, at: t, n, grid: tileGrid(t, n) };
    kept.set(keyOf(t), made);
    return made;
  }

  let [w, h, ratio] = [1, 1, 1];
  const lost = (e: Event) => { e.preventDefault(); onLost(); };
  canvas.addEventListener('webglcontextlost', lost);

  function shared(p: WebGLProgram, r: number, at: Pt, day: number, time: number): void {
    gl!.useProgram(p);
    gl!.uniform2f(u(p, 'uRes'), w, h);
    gl!.uniform2f(u(p, 'uAt'), at.x, at.y);
    for (const [name, v] of [['uR', r], ['uDay', day], ['uTime', time]] as const) gl!.uniform1f(u(p, name), v);
    gl!.activeTexture(gl!.TEXTURE0);
  }
  /** Sets up a drawing of the whole screen that shows the earth. */
  function whole(p: WebGLProgram, eye: Eye, at: Pt, day: number, time: number): void {
    const f = frameOf(eye);
    gl!.viewport(0, 0, canvas.width, canvas.height);
    shared(p, eye.r, at, day, time);
    gl!.disable(gl!.BLEND);
    gl!.uniform3fv(u(p, 'uE'), f.e);
    gl!.uniform3fv(u(p, 'uN'), f.n);
    gl!.uniform3fv(u(p, 'uU'), f.u);
    gl!.uniform1f(u(p, 'uRatio'), ratio);
    gl!.uniform1i(u(p, 'uLand'), 0);
    gl!.bindTexture(gl!.TEXTURE_2D, landTex);
    gl!.bindVertexArray(null);
  }

  /** The map tiles, over what is there. on: where a point of the earth is on the screen. */
  function lay(tiles: GlobeFrame['tiles'], on: (v: Vec) => Pt & { z: number }, r: number, at: Pt, day: number, time: number): void {
    if (!tiles.length) return;
    shared(tile, r, at, day, time);
    gl!.enable(gl!.BLEND);
    gl!.blendFunc(gl!.SRC_ALPHA, gl!.ONE_MINUS_SRC_ALPHA);
    gl!.bindVertexArray(vao);
    for (const t of tiles) {
      const k = keep(t.at, t.image);
      k.grid.forEach((c, i) => {
        const s = on(c.v);
        corners.set([s.x, s.y, s.z, c.s, c.t], i * 5);
      });
      gl!.bindBuffer(gl!.ARRAY_BUFFER, buffer);
      gl!.bufferSubData(gl!.ARRAY_BUFFER, 0, corners, 0, k.grid.length * 5);
      const { buffer: ids, count } = sides(k.n);
      gl!.bindBuffer(gl!.ELEMENT_ARRAY_BUFFER, ids);
      gl!.bindTexture(gl!.TEXTURE_2D, k.tex);
      gl!.uniform1f(u(tile, 'uAlpha'), t.alpha);
      gl!.drawElements(gl!.TRIANGLES, count, gl!.UNSIGNED_SHORT, 0);
    }
    gl!.bindVertexArray(null);
  }

  const self: GlobeDraw = {
    warm(c) {
      self.size(64, 40, 1);
      const eye = { lat: 46, lon: -95, r: 20 };
      self.climb(c, eye, { x: 32, y: 20 }, 0);
      self.climb({ ...c, height: 4e6 }, eye, { x: 32, y: 20 }, 0);
      self.draw({ eye, at: { x: 32, y: 20 }, day: 0, tiles: [], time: 0 });
      gl.finish();
    },
    climb(c, eye, at, time, tiles = [], on) {
      if (gl.isContextLost()) return;
      whole(flight, { ...eye, r: c.radius }, at, 0, time);
      gl.uniform1i(u(flight, 'uTex'), 1);
      gl.uniform2f(u(flight, 'uSun'), -0.34, 0.05);
      gl.uniform1f(u(flight, 'uSnow'), 0);
      gl.uniform1f(u(flight, 'uDeep'), 0);
      gl.uniform1f(u(flight, 'uLake'), c.lake ?? 1);
      // Over the lake the wall is behind the eye.
      gl.uniform1f(u(flight, 'uCut'), c.height < 100 ? c.cut : 1e9);
      gl.uniform3f(u(flight, 'uCam'), c.cam[0], c.height, c.cam[2]);
      gl.uniform4f(u(flight, 'uLens'), Math.cos(c.pitch), Math.sin(c.pitch), c.half, c.shift);
      gl.uniform1f(u(flight, 'uPan'), c.pan ?? 0);
      gl.uniform1f(u(flight, 'uHigh'), c.height / EARTH_IN);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (on) lay(tiles, on, c.radius, at, 0, time);
    },
    size(width, height, r) {
      [w, h, ratio] = [width, height, r];
      const [pw, ph] = [Math.round(width * r), Math.round(height * r)];
      if (canvas.width !== pw || canvas.height !== ph) [canvas.width, canvas.height] = [pw, ph];
    },
    draw({ eye, at, day, tiles, time }) {
      if (gl.isContextLost()) return;
      const f = frameOf(eye);
      whole(earth, eye, at, day, time);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      lay(tiles, (v) => toScreen(f, eye.r, at, v), eye.r, at, day, time);
    },
    sweep(stays) {
      for (const [key, k] of kept) {
        if (stays(k.at)) continue;
        gl.deleteTexture(k.tex);
        kept.delete(key);
      }
    },
    dispose() {
      canvas.removeEventListener('webglcontextlost', lost);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
  return self;
}
