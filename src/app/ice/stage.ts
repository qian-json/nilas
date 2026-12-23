// Draws the ice of the landing page on one canvas with WebGL 2: a single full-screen shader, no library.
// It draws a frame only when something changed.
import { THRESHOLDS_CM } from '../../core/ice/params';
import { ease, type Shown, type View } from './camera';
import { ICE_FRAG, PATTERN_FRAG, VERT } from './shader';

export interface IceFrame {
  view: View;
  shown: Shown;
  /** Leaves out the 4 inch line, for the still pictures in public/ (dev/land.html). */
  plain?: boolean;
}

export interface IceStage {
  draw(f: IceFrame): void;
  dispose(): void;
}

/** Side of the pattern texture, px. Phones get the smaller one. */
const PATTERN = { phone: 1024, wide: 2048 } as const;
/** Most pixels in one frame; larger windows are drawn smaller and scaled up. */
const MAX_PIXELS = 2_000_000;
const MAX_RATIO = 1.75;
/** A frame slower than this, ms, lowers the resolution one step. */
const SLOW_MS = 22;
/** A six inch auger. */
const HOLE_RADIUS_IN = 3;
const COLOURS = { cWater: '--c-water', cIce: '--c-ice', cInk: '--c-ink', cFrost: '--c-frost', cReed: '--c-reed', cStop: '--c-stop', cPage: '--c-page' } as const;

function program(gl: WebGL2RenderingContext, frag: string): WebGLProgram {
  const prog = gl.createProgram();
  for (const [kind, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, frag]] as const) {
    const s = gl.createShader(kind)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    gl.attachShader(prog, s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
    gl.deleteShader(s);
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(prog) ?? 'program');
  return prog;
}

/** "#a7d4e4" as three numbers from 0 to 1. */
export function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.trim().replace('#', ''), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** The repeating pattern of fractures and noise, drawn once into a texture. */
function pattern(gl: WebGL2RenderingContext, side: number): WebGLTexture {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texStorage2D(gl.TEXTURE_2D, Math.log2(side) + 1, gl.RGBA8, side, side);
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  const prog = program(gl, PATTERN_FRAG);
  gl.useProgram(prog);
  gl.uniform1f(gl.getUniformLocation(prog, 'uSize'), side);
  gl.viewport(0, 0, side, side);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteFramebuffer(fb);
  gl.deleteProgram(prog);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  return tex;
}

/** Returns null when the browser has no WebGL 2; the page then keeps its still picture. onLost: the picture is gone. */
export function createIceStage(canvas: HTMLCanvasElement, onLost: () => void): IceStage | null {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'high-performance' });
  if (!gl) return null;
  let prog: WebGLProgram;
  try {
    pattern(gl, canvas.clientWidth > 900 ? PATTERN.wide : PATTERN.phone);
    prog = program(gl, ICE_FRAG);
  } catch (e) {
    console.warn(e);
    return null;
  }
  gl.useProgram(prog);
  const at = new Map<string, WebGLUniformLocation | null>();
  const u = (name: string) => {
    if (!at.has(name)) at.set(name, gl.getUniformLocation(prog, name));
    return at.get(name)!;
  };
  const css = getComputedStyle(document.documentElement);
  for (const [name, token] of Object.entries(COLOURS)) gl.uniform3fv(u(name), rgb(css.getPropertyValue(token)));
  gl.uniform1f(u('uMin'), THRESHOLDS_CM.walk / 2.54);
  gl.uniform2f(u('uSun'), -0.34, 0.05);

  let last: IceFrame | null = null;
  let queued = 0;
  let quality = 1;
  let before = 0;
  let slow = 0;

  function paint(now: number): void {
    queued = 0;
    if (!last || !gl || gl.isContextLost()) return;
    // Frames that follow each other tell how fast this device draws.
    if (now - before < 200 && now - before > SLOW_MS) slow++;
    else slow = Math.max(0, slow - 1);
    before = now;
    if (slow > 6 && quality > 0.5) {
      quality *= 0.75;
      slow = 0;
      size();
    }
    const { view, shown } = last;
    const wide = canvas.width > canvas.height;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(u('uRes'), canvas.width, canvas.height);
    gl.uniform3fv(u('uCam'), view.cam);
    gl.uniform4f(u('uLens'), Math.cos(view.pitch), Math.sin(view.pitch), view.half, view.shift);
    gl.uniform1f(u('uCut'), view.cut);
    gl.uniform1f(u('uTop'), 10);
    gl.uniform2f(u('uIce'), shown.low, shown.high);
    gl.uniform1f(u('uSnow'), shown.snow * ease((shown.cut - 0.5) / 0.5));
    // On wide screens the hole is right of the middle, clear of the depth labels.
    gl.uniform4f(u('uHole'), wide ? 10 : 1.5, HOLE_RADIUS_IN, shown.drill * (shown.low + (shown.high - shown.low) * 0.5), 0);
    gl.uniform1f(u('uMark'), last.plain ? 0 : ease((shown.cut - 0.7) / 0.3));
    const calm = 1 - ease(shown.cut / 0.6);
    if (wide) gl.uniform4f(u('uCalm'), 0.34, 0.26, 0.85, calm);
    else gl.uniform4f(u('uCalm'), 0.42, 0.3, 1.0, calm);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  const ask = () => { if (!queued) queued = requestAnimationFrame(paint); };

  function size(): void {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    const ratio = Math.min(devicePixelRatio || 1, MAX_RATIO, Math.sqrt(MAX_PIXELS / (w * h))) * quality;
    const [pw, ph] = [Math.round(w * ratio), Math.round(h * ratio)];
    if (canvas.width === pw && canvas.height === ph) return;
    canvas.width = pw;
    canvas.height = ph;
    ask();
  }
  const seen = new ResizeObserver(size);
  seen.observe(canvas);
  size();
  const lost = (e: Event) => { e.preventDefault(); onLost(); };
  canvas.addEventListener('webglcontextlost', lost);

  return {
    draw(f) {
      last = f;
      ask();
    },
    dispose() {
      cancelAnimationFrame(queued);
      seen.disconnect();
      canvas.removeEventListener('webglcontextlost', lost);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
