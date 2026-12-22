// Camera framing for the ice block: where the camera sits, how far away, and
// how much of the canvas the block and its cut faces take. Uses only three.js
// math (no WebGL), so it runs in node for the layout tests.

import { PerspectiveCamera, Matrix4, Vector3 } from 'three';
import { depthY, type Extent } from './layout';

const DEG = Math.PI / 180;

/** Block size in cm. y = 0 is the top surface of the ice. */
export interface BlockSize {
  /** Width along the front cut face (x). */
  w: number;
  /** Depth along the side cut face (z). */
  d: number;
  /** How far the red line runs out past the left edge of the block. */
  ext: number;
}

/** Camera direction in degrees: azimuth from the front face toward the right, elevation above the horizon. */
export interface View {
  az: number;
  el: number;
  fov: number;
}

export interface FitInput {
  /** Canvas size in CSS px. */
  w: number;
  h: number;
  /** Room kept free on the left for the labels, in CSS px (label, leader and padding). */
  labelW: number;
  /** Margin kept free on the right, the top and the bottom, in CSS px. */
  pad: number;
  extent: Extent;
  block: BlockSize;
  view: View;
}

export interface Framing {
  center: Vector3;
  dist: number;
  /** Shift of the projected image, in normalised device units. */
  sx: number;
  sy: number;
}

/** Three-quarter view from the front right, a little above the ice: the cut faces fill most of the picture and the top still shows. */
export const VIEW: View = { az: 27, el: 16, fov: 24 };

/** The block's depth, front to back, per cm of its height. */
export const DEPTH_SHARE = 0.75;
/** The narrowest and the widest block: width per cm of its height. */
export const WIDTH_SHARE = { min: 0.85, max: 1.9 } as const;
/** How far the red line runs out past the left edge, per cm of the block's height. */
const EXT_SHARE = 0.07;

/**
 * The block for one season, in the room it has. Its height is the season's snow, ice and water, cm
 * for cm. Its width is chosen so that the drawing has the proportions of the room (`aspect`, width
 * over height): a wide slab on a desktop, a squarer one on a phone. Only the footprint changes with
 * the room, never the vertical scale.
 */
export function blockFor(e: Extent, aspect = 1): BlockSize {
  const height = Math.max(1, blockTop(e) - e.waterBottom);
  const d = DEPTH_SHARE * height;
  const [sa, ca] = [Math.sin(VIEW.az * DEG), Math.cos(VIEW.az * DEG)];
  const [se, ce] = [Math.sin(VIEW.el * DEG), Math.cos(VIEW.el * DEG)];
  // Without perspective the drawing is w ca + d sa wide and height ce + (w sa + d ca) se tall.
  const w = (aspect * (height * ce + d * ca * se) - d * sa) / Math.max(0.05, ca - aspect * sa * se);
  return { w: Math.min(WIDTH_SHARE.max * height, Math.max(WIDTH_SHARE.min * height, w)), d, ext: EXT_SHARE * height };
}

const v = new Vector3();
const shift = new Matrix4();

export function placeCamera(camera: PerspectiveCamera, f: Pick<Framing, 'center' | 'dist'>, az: number, el: number): void {
  const a = az * DEG;
  const e = el * DEG;
  const { center, dist } = f;
  camera.position.set(center.x + dist * Math.cos(e) * Math.sin(a), center.y + dist * Math.sin(e), center.z + dist * Math.cos(e) * Math.cos(a));
  camera.lookAt(center);
  camera.updateMatrixWorld();
}

export function setProjection(camera: PerspectiveCamera, f: Pick<Framing, 'dist' | 'sx' | 'sy'>): void {
  camera.near = Math.max(5, f.dist - 250);
  camera.far = f.dist + 400;
  camera.updateProjectionMatrix();
  shift.makeTranslation(f.sx, f.sy, 0);
  camera.projectionMatrix.premultiply(shift);
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}

/** Top of the block in world y: the season's deepest snow, plus a hair. */
export const blockTop = (e: Extent) => e.snowTop + 0.5;

/** The eight corners of the block, from the season's highest snow to the bottom of the water. */
function corners(e: Extent, b: BlockSize): Vector3[] {
  const pts: Vector3[] = [];
  const hw = b.w / 2;
  const hd = b.d / 2;
  for (const x of [-hw, hw]) for (const y of [blockTop(e), e.waterBottom]) for (const z of [-hd, hd]) pts.push(new Vector3(x, y, z));
  return pts;
}

/** Everything that must fit in the canvas: the block and the left end of the red line. */
function fitPoints(e: Extent, b: BlockSize): Vector3[] {
  const x = -b.w / 2 - b.ext;
  return [...corners(e, b), new Vector3(x, 0, b.d / 2), new Vector3(x, depthY(e.deepest), b.d / 2)];
}

function ndcBounds(camera: PerspectiveCamera, pts: Vector3[]) {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const p of pts) {
    v.copy(p).project(camera);
    x0 = Math.min(x0, v.x);
    x1 = Math.max(x1, v.x);
    y0 = Math.min(y0, v.y);
    y1 = Math.max(y1, v.y);
  }
  return { x0, x1, y0, y1 };
}

/**
 * Fit the block and its lines in the canvas, leaving room on the left for the
 * labels. Places and projects `camera` and returns the framing it used.
 */
export function fitCamera(camera: PerspectiveCamera, input: FitInput): Framing {
  const { w, h, labelW, pad, extent, block, view } = input;
  camera.fov = view.fov;
  camera.aspect = w / h;
  const top = blockTop(extent);
  const f: Framing = { center: new Vector3(0, (top + extent.waterBottom) / 2, 0), dist: 400, sx: 0, sy: 0 };
  const pts = fitPoints(extent, block);

  const x0 = Math.min(-1 + (2 * labelW) / w, 0.2);
  const x1 = 1 - (2 * pad) / w;
  const y0 = -1 + (2 * pad) / h;
  const y1 = 1 - (2 * pad) / h;

  for (let k = 0; k < 6; k++) {
    setProjection(camera, f);
    placeCamera(camera, f, view.az, view.el);
    const b = ndcBounds(camera, pts);
    const need = Math.max((b.x1 - b.x0) / (x1 - x0), (b.y1 - b.y0) / (y1 - y0));
    if (!Number.isFinite(need) || need <= 0) break;
    f.dist = Math.min(4000, Math.max(60, f.dist * need));
  }
  setProjection(camera, f);
  placeCamera(camera, f, view.az, view.el);
  const b = ndcBounds(camera, pts);
  f.sx = (x0 + x1) / 2 - (b.x0 + b.x1) / 2;
  f.sy = (y0 + y1) / 2 - (b.y0 + b.y1) / 2;
  setProjection(camera, f);
  return f;
}

/** A vertical or horizontal span on screen, in CSS px from the top or left of the canvas. */
export interface PxSpan {
  from: number;
  to: number;
  px: number;
}

export interface FrameMetrics {
  canvas: { w: number; h: number };
  /** Horizontal span of the block's corners. */
  blockX: PxSpan;
  /** Vertical span of the block's corners, snow top to the bottom of the water. */
  blockY: PxSpan;
  /** Vertical span of the top face (snow or ice or water seen from above). */
  topFace: PxSpan;
  /** Vertical span of the two cut faces, from the top of the block to the bottom of the water, slant included. */
  cutFaces: PxSpan;
  /**
   * The ice and the reference lines measured on the front corner, the edge
   * nearest the viewer: from the top of the ice down to the deepest line or
   * estimate of the season. This is how tall the ice reads on screen.
   */
  iceEdge: PxSpan;
  /** blockX.px / canvas width. */
  blockWidthShare: number;
  /** iceEdge.px / canvas height. */
  iceShare: number;
  /** topFace.px / blockY.px. */
  topFaceShare: number;
}

function pxSpan(camera: PerspectiveCamera, pts: Vector3[], w: number, h: number, axis: 'x' | 'y'): PxSpan {
  const b = ndcBounds(camera, pts);
  if (axis === 'x') {
    const from = ((b.x0 + 1) / 2) * w;
    const to = ((b.x1 + 1) / 2) * w;
    return { from, to, px: to - from };
  }
  const from = ((1 - b.y1) / 2) * h;
  const to = ((1 - b.y0) / 2) * h;
  return { from, to, px: to - from };
}

/** The visible cut faces (front z = +d/2 and right side x = +w/2) between two world heights. */
function cutFacePoints(b: BlockSize, yTop: number, yBottom: number): Vector3[] {
  const hw = b.w / 2;
  const hd = b.d / 2;
  const pts: Vector3[] = [];
  for (const y of [yTop, yBottom]) pts.push(new Vector3(-hw, y, hd), new Vector3(hw, y, hd), new Vector3(hw, y, -hd));
  return pts;
}

/** How much of a w x h canvas the block takes, as the camera now stands. */
export function measureFrame(camera: PerspectiveCamera, w: number, h: number, extent: Extent, block: BlockSize): FrameMetrics {
  const c = corners(extent, block);
  const top = blockTop(extent);
  const blockX = pxSpan(camera, c, w, h, 'x');
  const blockY = pxSpan(camera, c, w, h, 'y');
  const topFace = pxSpan(camera, c.filter((p) => p.y === top), w, h, 'y');
  const cutFaces = pxSpan(camera, cutFacePoints(block, top, extent.waterBottom), w, h, 'y');
  const corner = (y: number) => new Vector3(block.w / 2, y, block.d / 2);
  const iceEdge = pxSpan(camera, [corner(0), corner(depthY(extent.deepest))], w, h, 'y');
  return {
    canvas: { w, h },
    blockX,
    blockY,
    topFace,
    cutFaces,
    iceEdge,
    blockWidthShare: blockX.px / w,
    iceShare: iceEdge.px / h,
    topFaceShare: topFace.px / blockY.px,
  };
}
