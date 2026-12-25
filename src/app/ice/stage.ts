// Draws the ice of the landing page on one canvas with WebGL 2: a single full-screen shader, no library.
// It draws a frame only when something changed.
import { THRESHOLDS_CM } from '../../core/ice/params';
import { ease, type Shown, type View } from './camera';
import { compile, pattern, rgb } from './gl';
import { ICE_FRAG, VERT } from './shader';

export interface IceFrame {
  view: View;
  shown: Shown;
  /** Leaves out the 4 inch line, for the still pictures in public/ (dev/land.html). */
  plain?: boolean;
  /** Only this part of the height, from the top, is drawn; the rest is empty until the next whole frame. */
  upTo?: number;
}

export interface IceStage {
  draw(f: IceFrame): void;
  /** Draws at once, for a caller that is in an animation frame and moves other things with the picture. */
  drawNow(f: IceFrame): void;
  dispose(): void;
}

/** Side of the pattern texture, px. Phones get the smaller one. */
const PATTERN = { phone: 1024, wide: 2048 } as const;
/** Most pixels in one frame; larger windows are drawn smaller and scaled up. */
const MAX_PIXELS = 2_000_000;
const MAX_RATIO = 1.75;
/** A frame slower than this, ms, lowers the resolution one step. */
const SLOW_MS = 22;
const COLOURS = { cWater: '--c-water', cIce: '--c-ice', cInk: '--c-ink', cFrost: '--c-frost', cReed: '--c-reed', cStop: '--c-stop', cPage: '--c-page' } as const;

/** Returns null when the browser has no WebGL 2; the page then keeps its still picture. onLost: the picture is gone. */
export function createIceStage(canvas: HTMLCanvasElement, onLost: () => void): IceStage | null {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'high-performance' });
  if (!gl) return null;
  let prog: WebGLProgram;
  try {
    pattern(gl, canvas.clientWidth > 900 ? PATTERN.wide : PATTERN.phone);
    prog = compile(gl, VERT, ICE_FRAG);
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
  let paced = 0;
  let slow = 0;

  /**
   * How long the frame drawn at now takes until the next one. The time between two drawings says nothing:
   * a slow scroll does not need a drawing for every frame.
   */
  function pace(now: number): void {
    cancelAnimationFrame(paced);
    paced = requestAnimationFrame((then) => {
      slow = then - now > SLOW_MS ? slow + 1 : Math.max(0, slow - 1);
      if (slow <= 6 || quality <= 0.5) return;
      quality *= 0.75;
      slow = 0;
      size();
    });
  }

  function paint(now: number): void {
    queued = 0;
    if (!last || !gl || gl.isContextLost()) return;
    pace(now);
    const { view, shown } = last;
    const wide = canvas.width > canvas.height;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(u('uRes'), canvas.width, canvas.height);
    // To one side: just so far that the middle of the lake leaves the screen.
    const aside = (view.aside ?? 0) * 1.1;
    gl.uniform3f(u('uCam'), view.cam[0] + aside * view.half * view.cam[2] * (canvas.width / canvas.height), view.cam[1], view.cam[2]);
    gl.uniform1f(u('uPan'), view.pan ?? view.cam[0] / view.cam[2]);
    gl.uniform1f(u('uMid'), 0.5 - aside / 2);
    gl.uniform1f(u('uDeep'), view.deep ?? 0);
    gl.uniform4f(u('uLens'), Math.cos(view.pitch), Math.sin(view.pitch), view.half, view.shift);
    gl.uniform1f(u('uCut'), view.cut);
    gl.uniform1f(u('uTop'), 10);
    gl.uniform4f(u('uSides'), shown.low, shown.high, shown.right ?? shown.low, shown.right ?? shown.high);
    gl.uniform1f(u('uSnow'), shown.snow * ease((shown.cut - 0.5) / 0.5));
    gl.uniform1f(u('uMark'), last.plain ? 0 : ease((shown.cut - 0.7) / 0.3));
    // Dark, quiet ice under the question at the top left, while the camera looks down.
    const calm = ease((view.pitch - 0.45) / 0.4);
    if (wide) gl.uniform4f(u('uCalm'), 0.2, 0.95, 0.72, calm);
    else gl.uniform4f(u('uCalm'), 0.42, 0.98, 1.05, calm);
    const rows = Math.ceil(canvas.height * Math.min(1, last.upTo ?? 1));
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, canvas.height - rows, canvas.width, rows);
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
    // A new size clears the canvas, so it is drawn again before the browser shows it.
    if (last) {
      cancelAnimationFrame(queued);
      paint(performance.now());
    }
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
    drawNow(f) {
      last = f;
      cancelAnimationFrame(queued);
      paint(performance.now());
    },
    dispose() {
      cancelAnimationFrame(queued);
      cancelAnimationFrame(paced);
      seen.disconnect();
      canvas.removeEventListener('webglcontextlost', lost);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
