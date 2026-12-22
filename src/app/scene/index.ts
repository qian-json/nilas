// A block cut out of the lake, seen from above at three quarters: snow on top,
// the night layers of ice on the cut faces, dark water below. The ice is solid
// down to the low (cautious) estimate; from there to the high estimate it is a
// see-through range with the middle estimate as a dashed line. Every reference
// line, and the snow, is measured from the top surface of the ice, to the same
// scale as the ice. When a story loads, the ice grows from freeze-up to today,
// night by night. The block shows what the ice does on the shown night (see
// stateAt): open water has a calm surface and the lines are measured from it;
// a night that thinned the ice has a wet, darker top; ice that grew back after
// a thaw has a melt seam where it starts; forecast nights are one see-through
// volume with one dashed line where they meet the ice up to today. A depth line
// stays dim until an edge of the estimate reaches it; when the high edge or the
// solid ice crosses it, the line pulses once and stays the flare colour (no
// pulse under reduced motion). Renders only when something changes, plus a slow
// camera drift while idle.

import * as THREE from 'three';
import type { IceStory } from '../../core/types';
import { THRESHOLDS_CM } from '../../core/ice';
import {
  CLEAR_COLOR,
  clampDay,
  COMPACT_LABELS_BELOW_PX,
  depthLabelShown,
  depthLinesShown,
  depthY,
  dodgeLabels,
  driftAngles,
  easeOutCubic,
  extentFor,
  FORECAST_OPACITY,
  forecastEdges,
  forecastReach,
  growMs,
  growthAt,
  growthLayers,
  growthSeconds,
  growthStartIndex,
  iceTotal,
  LABEL_FONT,
  labelLines,
  lineCrossings,
  lineReached,
  newlyReached,
  nightAt,
  PULSE_GAIN,
  PULSE_MS,
  pulseAt,
  rangeSpans,
  sampleAt,
  sampleDay,
  snowSpan,
  solidSpans,
  startDayIndex,
  stateAt,
  thresholdLabel,
  thresholdNote,
  TOP_LABEL,
  tweenSeconds,
  WATER_LABEL,
  wrapLines,
  type Extent,
  WATER_BELOW_CM,
  type GrowthLayer,
  type IceSample,
  type IceState,
  type LineCrossing,
  type LineEdge,
} from './layout';
import * as glsl from './shaders';
import { RING } from './materials';
import { blockFor, FIT_SPARE, fitCamera, measureFrame, placeCamera, VIEW, type BlockSize, type FrameMetrics, type Framing } from './frame';

export interface SetDayOptions {
  /**
   * Jump to the day on this frame, with no tween. Use it while the person
   * drags the scrubber or the slab, so the ice follows the pointer 1:1. The
   * day may be fractional; the scene then draws the ice between two nights.
   */
  immediate?: boolean;
}

export interface IceScene {
  setStory(s: IceStory): void;
  /** Show day `i` of the story. Without options, eases there over at most 0.4 s. */
  setDay(i: number, opts?: SetDayOptions): void;
  resize(): void;
  dispose(): void;
  /**
   * How much of the canvas the block takes in the resting camera position
   * (no drift), in CSS px. For layout checks and the film stills.
   */
  metrics(): FrameMetrics;
  /** What the ice is doing on the shown night: open, growing, melting, refrozen or forecast. */
  state(): IceState;
  /** The depth lines as drawn now: which edge of the estimate has reached each, and its pulse (0 to 1). */
  lines(): DepthLineState[];
  /** The nights on which an edge of the estimate crosses a depth line in the loaded story (see lineCrossings). */
  crossings(): LineCrossing[];
}

export interface DepthLineState {
  cm: number;
  /** 'low' when the solid ice reaches the line, 'high' when only the high edge does, null when neither. */
  reached: LineEdge | null;
  /** 0 to 1: how far into its pulse the line is. Always 0 under reduced motion. */
  pulse: number;
  /** False on open water, when the depth lines are hidden. */
  visible: boolean;
}

// The camera: see frame.ts. The block's footprint follows the season (blockFor).
const { fov: FOV, az: AZ, el: EL } = VIEW;
const DEG = Math.PI / 180;

// Motion
const IDLE_DELAY_MS = 1500;
const DRIFT_PERIOD_S = 26;
const DRIFT_RAMP_MS = 2500;
const DRIFT_FRAME_MS = 1000 / 30;
const RETARGET_MS = 400; // a setDay this soon after setStory retargets the growth instead of stopping it

// Screen
const PAD_PX = 14;
const LABEL_PX = 12;
const NOTE_PX = 11;
const LEADER_PX = 10;
const NOTES_MIN_W = 820;
const NOTE_MAX_PX = 250; // notes wrap onto lines no wider than this
const LABEL_PAD_PX = 3; // clear room round a label's text; labels have no background, so neighbours may share it

const RANGE_EDGE_CM = 3; // the range overlay runs this far past the high estimate, room for its edge line at any zoom
const NO_EDGE = 1e4; // world y for "no forecast edge": far above the block

const COLOR = { deep: CLEAR_COLOR, flare: 0xff7a33, rime: 0x93a9b5, spark: 0xffe2cc };

// Depth lines: dim until an edge reaches them, then the flare colour; a crossing pulses the line.
const LINE_DIM = { stroke: 0.32, outline: 0.45, label: 0.55 };
const LINE_LIT = { primary: 1, other: 0.85 };
const PULSE_WIDEN = 2.2; // the stroke is this much wider at the height of a full pulse
const PULSE_SPARK = 0.75; // and this far toward the spark colour

interface Label {
  text: string;
  /** The depth of its line in cm; null for the top line. */
  cm: number | null;
  note: string | null;
  /** World point the label points at: the left end of its line. */
  anchor: THREE.Vector3;
  primary: boolean;
  /** The label of the top line: "Top of the ice", or "Water surface" on open water. */
  top: boolean;
  mesh: THREE.Mesh;
  key: string;
  wPx: number;
  hPx: number;
}

/** One instanced mesh per kind of ice, for observed nights and for forecast nights. */
type Bucket = 'clear' | 'white' | 'clearGhost' | 'whiteGhost';
const BUCKETS: Bucket[] = ['clear', 'white', 'clearGhost', 'whiteGhost'];
const bucketOf = (l: GrowthLayer): Bucket => (l.forecast ? `${l.kind}Ghost` : l.kind);

interface LayerMeshes {
  mesh: Record<Bucket, THREE.InstancedMesh>;
  bucket: Bucket[]; // layer index -> its mesh
  slot: number[]; // layer index -> instance index within its mesh
}

type Anim = { kind: 'grow' | 'tween'; from: number; to: number; start: number; ms: number };

function prefersStill(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** A thin strip along the front cut face of block `b` and round the corner along the side, at y = 0, 1 unit tall. */
function stripGeometry(b: BlockSize, out: number, ext: number, wrap: boolean): THREE.BufferGeometry {
  const HW = b.w / 2;
  const HD = b.d / 2;
  const x0 = -HW - ext;
  const pos: number[] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[]) => pos.push(...a, ...b, ...c, ...a, ...c, ...d);
  const zf = HD + out;
  const xEnd = wrap ? HW + out : -HW;
  quad([x0, -0.5, zf], [xEnd, -0.5, zf], [xEnd, 0.5, zf], [x0, 0.5, zf]);
  if (wrap) {
    const xs = HW + out;
    quad([xs, -0.5, zf], [xs, -0.5, -HD], [xs, 0.5, -HD], [xs, 0.5, zf]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

export function createIceScene(canvas: HTMLCanvasElement): IceScene {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(CLEAR_COLOR, 1);
  renderer.autoClear = false;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 10, 4000);
  const hud = new THREE.Scene();
  const hudCam = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1);

  // Block size in cm (y = 0 is the top surface of the ice). Set per season by setBlock.
  let block: BlockSize = blockFor({ snowTop: 0, deepest: 0, waterBottom: 0 });
  let W = block.w;
  let D = block.d;
  let HW = W / 2;
  let HD = D / 2;
  let EXT = block.ext;

  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(x: T): T => {
    disposables.push(x);
    return x;
  };

  const u = {
    iceBottom: { value: 0 },
    iceThick: { value: 0 },
    floor: { value: -40 },
    snowTop: { value: 0 },
    halfDepth: { value: HD },
    aspect: { value: 1 },
    wet: { value: 0 },
    surface: { value: 0 },
  };

  const unitBox = keep(new THREE.BoxGeometry(1, 1, 1));
  const unitPlane = keep(new THREE.PlaneGeometry(1, 1));

  // Background: a screen-filling quad drawn behind everything.
  const background = new THREE.Mesh(
    unitPlane,
    keep(
      new THREE.ShaderMaterial({
        vertexShader: glsl.backgroundVertex,
        fragmentShader: glsl.backgroundFragment,
        uniforms: { uAspect: u.aspect },
        depthTest: false,
        depthWrite: false,
      }),
    ),
  );
  background.frustumCulled = false;
  background.renderOrder = -10;
  scene.add(background);

  const water = new THREE.Mesh(
    unitBox,
    keep(
      new THREE.ShaderMaterial({
        vertexShader: glsl.plainVertex,
        fragmentShader: glsl.waterFragment,
        uniforms: { uIceBottom: u.iceBottom, uFloor: u.floor, uIceThick: u.iceThick, uSurface: u.surface, uHalfDepth: u.halfDepth },
        transparent: true,
      }),
    ),
  );
  water.renderOrder = 1;
  scene.add(water);

  const snow = new THREE.Mesh(
    unitBox,
    keep(
      new THREE.ShaderMaterial({
        vertexShader: glsl.plainVertex,
        fragmentShader: glsl.snowFragment,
        uniforms: { uSnowTop: u.snowTop, uHalfDepth: u.halfDepth, uWet: u.wet },
      }),
    ),
  );
  scene.add(snow);

  // Forecast nights are see-through. They still write depth, and each mesh draws
  // its nights in order, so the hidden top face of a forecast night of clear ice
  // never shows through the forecast night above it. uEdge is where the forecast
  // ice meets the ice up to today; far above the block when there is none.
  const layerMaterial = (fragmentShader: string, alpha: number) =>
    keep(
      new THREE.ShaderMaterial({
        vertexShader: glsl.layerVertex,
        fragmentShader,
        uniforms: { uIceBottom: u.iceBottom, uIceThick: u.iceThick, uHalfDepth: u.halfDepth, uAlpha: { value: alpha }, uWet: u.wet, uEdge: { value: NO_EDGE } },
        transparent: alpha < 1,
      }),
    );
  const materials: Record<Bucket, THREE.ShaderMaterial> = {
    clear: layerMaterial(glsl.clearFragment, 1),
    white: layerMaterial(glsl.whiteFragment, 1),
    clearGhost: layerMaterial(glsl.clearFragment, FORECAST_OPACITY),
    whiteGhost: layerMaterial(glsl.whiteFragment, FORECAST_OPACITY),
  };

  // Overlays on the two cut faces: the range of the estimate, and the forecast ghost.
  function overlay(mode: number, out: number) {
    const uniforms = { uMode: { value: mode }, uLow: { value: 0 }, uMid: { value: 0 }, uHigh: { value: 0 }, uOpacity: { value: FORECAST_OPACITY } };
    const mat = keep(
      new THREE.ShaderMaterial({
        vertexShader: glsl.plainVertex,
        fragmentShader: glsl.overlayFragment,
        uniforms,
        transparent: true,
        depthWrite: false,
      }),
    );
    const front = new THREE.Mesh(unitPlane, mat);
    const side = new THREE.Mesh(unitPlane, mat);
    side.rotation.y = Math.PI / 2;
    const group = new THREE.Group();
    group.add(front, side);
    group.renderOrder = 3;
    front.renderOrder = side.renderOrder = 3;
    group.visible = false;
    scene.add(group);
    /** Covers depths low..high (cm below the top of the ice) on both cut faces, plus `below` cm under high for an edge line. */
    const place = (low: number, high: number, below = 0) => {
      const h = Math.max(high + below - low, 1e-3);
      const y = depthY((low + high + below) / 2);
      front.scale.set(W, h, 1);
      front.position.set(0, y, HD + out);
      side.scale.set(D, h, 1);
      side.position.set(HW + out, y, 0);
    };
    return { group, uniforms, place };
  }
  const range = overlay(0, 0.1);
  const ghost = overlay(1, 0.06);

  // Reference lines, measured down from the top of the ice. Each is a dark
  // outline under an orange stroke, along the front cut face and round the corner.
  // The strips are rebuilt when the block's footprint changes (setBlock).
  let lineGeo = stripGeometry(block, 0.24, EXT, true);
  let outlineGeo = stripGeometry(block, 0.12, EXT + 0.4, true);
  let topGeo = stripGeometry(block, 0.24, EXT, false);
  const topMat = keep(new THREE.MeshBasicMaterial({ color: COLOR.rime, side: THREE.DoubleSide, transparent: true, opacity: 0.8 }));

  const thresholds = [...new Set(Object.values(THRESHOLDS_CM))].sort((a, b) => a - b);
  // Each line has its own materials, so it can be dim, lit or pulsing on its own.
  const lines = thresholds.map((cm, i) => {
    const primary = i === 0;
    const strokeMat = keep(new THREE.MeshBasicMaterial({ color: COLOR.flare, side: THREE.DoubleSide, transparent: true }));
    const outlineMat = keep(new THREE.MeshBasicMaterial({ color: COLOR.deep, side: THREE.DoubleSide, transparent: true }));
    const stroke = new THREE.Mesh(lineGeo, strokeMat);
    const outline = new THREE.Mesh(outlineGeo, outlineMat);
    stroke.position.y = outline.position.y = depthY(cm);
    stroke.renderOrder = 6;
    outline.renderOrder = 5;
    scene.add(outline, stroke);
    return { cm, stroke, outline, strokeMat, outlineMat, primary, reached: null as LineEdge | null, pulseStart: -Infinity, pulseGain: 0 };
  });
  const sparkColor = new THREE.Color(COLOR.spark);
  const flareColor = new THREE.Color(COLOR.flare);
  const topLine = new THREE.Mesh(topGeo, topMat);
  topLine.renderOrder = 6;
  scene.add(topLine);

  // Labels live in a pixel-space overlay, so they stay sharp and never overlap.
  const labelFont = LABEL_FONT;
  const labels: Label[] = [
    ...thresholds.map((cm, i) => ({ text: thresholdLabel(cm), cm, note: thresholdNote(cm), anchor: new THREE.Vector3(-HW - EXT, depthY(cm), HD), primary: i === 0, top: false })),
    { text: TOP_LABEL, cm: null, note: null, anchor: new THREE.Vector3(-HW - EXT, 0, HD), primary: false, top: true },
  ].map((l) => {
    const mat = new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false });
    const mesh = new THREE.Mesh(unitPlane, mat);
    hud.add(mesh);
    return { ...l, mesh, key: '', wPx: 0, hPx: 0 };
  });
  const topLabel = labels[labels.length - 1];
  const leaderPos = new Float32Array(labels.length * 6);
  const leaderGeo = keep(new THREE.BufferGeometry());
  leaderGeo.setAttribute('position', new THREE.BufferAttribute(leaderPos, 3));
  const leaderMat = keep(new THREE.LineBasicMaterial({ color: COLOR.rime, transparent: true, opacity: 0.55 }));
  const leaders = new THREE.LineSegments(leaderGeo, leaderMat);
  leaders.frustumCulled = false;
  hud.add(leaders);

  let story: IceStory | null = null;
  let layers: GrowthLayer[] = [];
  let meshes: LayerMeshes | null = null;
  let extent: Extent = { snowTop: 0, deepest: Math.max(...thresholds), waterBottom: depthY(Math.max(...thresholds) + WATER_BELOW_CM) };

  /** Size the block for a season: the footprint, the line strips, the label anchors and the shaders' half depth. */
  function setBlock(b: BlockSize): void {
    const same = b.w === block.w && b.d === block.d && b.ext === block.ext;
    block = b;
    W = b.w;
    D = b.d;
    HW = W / 2;
    HD = D / 2;
    EXT = b.ext;
    u.halfDepth.value = HD;
    for (const l of labels) l.anchor.set(-HW - EXT, l.cm === null ? 0 : depthY(l.cm), HD);
    if (same) return;
    lineGeo.dispose();
    outlineGeo.dispose();
    topGeo.dispose();
    lineGeo = stripGeometry(b, 0.24, EXT, true);
    outlineGeo = stripGeometry(b, 0.12, EXT + 0.4, true);
    topGeo = stripGeometry(b, 0.24, EXT, false);
    for (const l of lines) {
      l.stroke.geometry = lineGeo;
      l.outline.geometry = outlineGeo;
    }
    topLine.geometry = topGeo;
  }
  setBlock(blockFor(extent));
  let shown = 0;
  let drawn = NaN;
  let pendingDay: number | null = null;
  let anim: Anim | null = null;
  let storyAt = -Infinity;
  let lastActive = 0;
  let lastFrame = 0;
  let lastRender = 0;
  let phase = 0;
  let onScreen = true;
  let raf = 0;
  let idleTimer = 0;
  let disposed = false;
  let showNotes = false;
  let linesShown = true;
  let devList: { nilasScenes?: IceScene[] } | null = null;
  // The sample and day of the last draw, to find the lines an edge crossed since.
  let lastSample: IceSample | null = null;
  let lastDay = NaN;
  let unitsPerPx = 0;
  let crossingList: LineCrossing[] = [];

  /**
   * Depth lines and their labels: hidden on open water (see depthLinesShown);
   * on a phone only the 4 and 8 inch lines keep labels (see depthLabelShown).
   * Returns true when a label appeared or went away.
   */
  function applyLineVisibility(): boolean {
    const w = size().w;
    for (const l of lines) l.stroke.visible = l.outline.visible = linesShown;
    let changed = false;
    for (const l of labels) {
      const on = l.cm === null || (linesShown && depthLabelShown(l.cm, w));
      if (l.mesh.visible !== on) changed = true;
      l.mesh.visible = on;
    }
    return changed;
  }

  let framing: Framing = { center: new THREE.Vector3(), dist: 400, sx: 0, sy: 0 };
  const m4 = new THREE.Matrix4();
  const v = new THREE.Vector3();

  function size(): { w: number; h: number } {
    return { w: canvas.clientWidth || canvas.width || 1, h: canvas.clientHeight || canvas.height || 1 };
  }

  // Labels

  function drawLabel(l: Label): void {
    const dpr = renderer.getPixelRatio();
    const note = showNotes ? l.note : null;
    const canvasW = size().w;
    const compact = canvasW < COMPACT_LABELS_BELOW_PX;
    const key = `${dpr}|${compact}|${l.text}|${note ?? ''}`;
    if (key === l.key) return;
    l.key = key;
    const pad = LABEL_PAD_PX;
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d');
    const mainFont = `${l.primary ? 600 : 500} ${LABEL_PX}px ${labelFont}`;
    const noteFont = `450 ${NOTE_PX}px ${labelFont}`;
    const measure = (font: string, guess: number) => (t: string) => {
      if (!ctx) return t.length * guess;
      ctx.font = font;
      return ctx.measureText(t).width;
    };
    const measureMain = measure(mainFont, LABEL_PX * 0.56);
    const measureNote = measure(noteFont, NOTE_PX * 0.52);
    const mainLines = labelLines(l.text, canvasW, measureMain);
    const w = Math.max(0, ...mainLines.map(measureMain));
    const noteLines = note ? wrapLines(note, NOTE_MAX_PX, measureNote) : [];
    const nw = Math.max(0, ...noteLines.map(measureNote));
    // A wrapped label (phone) sets its lines tighter, so it fits the 10 cm between the 4 and 8 inch lines.
    const lineH = LABEL_PX * (mainLines.length > 1 ? 1.2 : 1.35);
    const noteH = NOTE_PX * 1.35;
    l.wPx = Math.ceil(Math.max(w, nw) + pad * 2);
    l.hPx = Math.ceil(mainLines.length * lineH + noteLines.length * noteH + pad * 2);
    c.width = Math.ceil(l.wPx * dpr);
    c.height = Math.ceil(l.hPx * dpr);
    if (ctx) {
      ctx.scale(dpr, dpr);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      const isTop = l.top;
      ctx.font = mainFont;
      ctx.fillStyle = isTop ? 'rgba(147, 169, 181, 0.95)' : l.primary ? '#ffb48a' : 'rgba(242, 246, 248, 0.88)';
      mainLines.forEach((line, k) => ctx.fillText(line, l.wPx - pad, pad + k * lineH + lineH / 2));
      const notesTop = pad + mainLines.length * lineH;
      ctx.font = noteFont;
      ctx.fillStyle = 'rgba(147, 169, 181, 0.95)';
      noteLines.forEach((line, k) => ctx.fillText(line, l.wPx - pad, notesTop + k * noteH + noteH / 2));
    }
    const mat = l.mesh.material as THREE.MeshBasicMaterial;
    mat.map?.dispose();
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    mat.map = tex;
    mat.needsUpdate = true;
  }

  function toPx(p: THREE.Vector3, w: number, h: number): { x: number; y: number } {
    v.copy(p).project(camera);
    return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h };
  }

  function layoutLabels(): void {
    const { w, h } = size();
    const shownLabels = labels.filter((l) => l.mesh.visible);
    const anchors = shownLabels.map((l) => toPx(l.anchor, w, h));
    const tallest = Math.max(0, ...shownLabels.map((l) => l.hPx - 2 * LABEL_PAD_PX));
    const ys = dodgeLabels(
      anchors.map((a) => a.y),
      tallest,
      4,
      h - 4,
    );
    leaderPos.fill(0);
    shownLabels.forEach((l, i) => {
      const a = anchors[i];
      const right = a.x - LEADER_PX;
      l.mesh.scale.set(l.wPx, l.hPx, 1);
      l.mesh.position.set(right - l.wPx / 2, h - ys[i], 0);
      leaderPos.set([a.x, h - a.y, 0, right + 2, h - ys[i], 0], i * 6);
    });
    leaderGeo.attributes.position.needsUpdate = true;
  }

  // Camera

  /** Fit the block and its lines in the canvas, leaving room on the left for the labels. */
  function fit(): void {
    const { w, h } = size();
    camera.aspect = w / h;
    u.aspect.value = w / h;
    hudCam.right = w;
    hudCam.top = h;
    hudCam.updateProjectionMatrix();

    showNotes = w >= NOTES_MIN_W && h >= 360;
    applyLineVisibility();
    for (const l of labels) drawLabel(l);
    const labelW = Math.max(...labels.map((l) => l.wPx)) + LEADER_PX + PAD_PX;
    framing = fitCamera(camera, { w, h, labelW, pad: PAD_PX, extent, block, view: VIEW, spare: FIT_SPARE });
    placeDrift();
  }

  function placeDrift(): void {
    const d = driftAngles(phase);
    placeCamera(camera, framing, AZ + d.az, EL + d.el);
    layoutLabels();
    // Lines keep about 2 px on screen (outline about 4 px) at the distance of the block.
    const { h } = size();
    unitsPerPx = (2 * framing.dist * Math.tan((FOV * DEG) / 2)) / h;
    styleLines(performance.now());
    topLine.scale.y = 1.2 * unitsPerPx;
  }

  /** A line's pulse at `now`, 0 to 1, scaled by the edge that crossed it. */
  const pulseOf = (l: (typeof lines)[number], now: number) => (l.pulseGain > 0 ? pulseAt(now - l.pulseStart) * l.pulseGain : 0);
  /** True from the crossing until the pulse ends (the pulse is 0 on its first frame). */
  const pulseLive = (l: (typeof lines)[number], now: number) => l.pulseGain > 0 && now - l.pulseStart < PULSE_MS;

  /**
   * Width, colour and opacity of each depth line at `now`: dim until an edge
   * reaches it, then the flare colour, wider and paler while it pulses.
   * Returns true while any line is pulsing.
   */
  function styleLines(now: number): boolean {
    let pulsing = false;
    for (const l of lines) {
      const p = pulseOf(l, now);
      if (pulseLive(l, now)) pulsing = true;
      else l.pulseGain = 0;
      const lit = l.reached !== null;
      const widen = 1 + PULSE_WIDEN * p;
      l.stroke.scale.y = (l.primary ? 2 : 1.5) * unitsPerPx * widen;
      l.outline.scale.y = ((l.primary ? 4 : 3.5) + (l.primary ? 2 : 1.5) * PULSE_WIDEN * p) * unitsPerPx;
      l.strokeMat.color.copy(flareColor).lerp(sparkColor, PULSE_SPARK * p);
      l.strokeMat.opacity = lit ? (l.primary ? LINE_LIT.primary : LINE_LIT.other) : LINE_DIM.stroke;
      l.outlineMat.opacity = lit ? 1 : LINE_DIM.outline;
    }
    for (const lb of labels) {
      if (lb.cm === null) continue;
      const line = lines.find((l) => l.cm === lb.cm);
      (lb.mesh.material as THREE.MeshBasicMaterial).opacity = line?.reached ? 1 : LINE_DIM.label;
    }
    return pulsing;
  }

  /**
   * Which edge reaches each line in sample `s`. When the shown day moved
   * forward since the last draw and motion is allowed, every line an edge
   * went down past starts its pulse at `now`.
   */
  function markCrossings(s: IceSample, now: number): void {
    const forward = lastSample !== null && Number.isFinite(lastDay) && shown > lastDay;
    if (forward && lastSample && !still()) {
      for (const c of newlyReached(lastSample, s, thresholds)) {
        const l = lines.find((x) => x.cm === c.cm);
        if (!l) continue;
        l.pulseStart = now;
        l.pulseGain = PULSE_GAIN[c.edge];
      }
    }
    for (const l of lines) l.reached = lineReached(s, l.cm);
    lastSample = s;
    lastDay = shown;
  }

  // Ice

  function dropLayerMeshes(): void {
    if (!meshes) return;
    for (const b of BUCKETS) {
      const m = meshes.mesh[b];
      scene.remove(m);
      m.geometry.dispose();
      m.dispose();
    }
    meshes = null;
  }

  function buildLayers(): void {
    dropLayerMeshes();
    const bucket = layers.map(bucketOf);
    const slot: number[] = [];
    const seen: Record<Bucket, number> = { clear: 0, white: 0, clearGhost: 0, whiteGhost: 0 };
    for (const b of bucket) slot.push(seen[b]++);
    // A layer's shade comes from the night it formed, so a layer trimmed by a
    // thaw keeps its ring. Nights alternate within each kind of ice.
    const rank = new Map<string, number>();
    for (const l of layers) {
      const k = `${l.kind}|${l.day}`;
      if (!rank.has(k)) rank.set(k, rank.size);
    }
    const make = (b: Bucket) => {
      const n = Math.max(1, seen[b]);
      const geo = unitBox.clone();
      const shade = new Float32Array(n);
      const seam = new Float32Array(n);
      layers.forEach((l, li) => {
        if (bucket[li] !== b) return;
        const i = rank.get(`${l.kind}|${l.day}`) ?? 0;
        const r = Math.sin((l.day + 1) * 12.9898) * 43758.5453;
        shade[slot[li]] = (i % 2 === 0 ? RING.shade : -RING.shade) + (r - Math.floor(r) - 0.5) * 0.01;
        seam[slot[li]] = l.seam ? (l.kind === 'clear' ? 1 : 2) : 0;
      });
      geo.setAttribute('aShade', new THREE.InstancedBufferAttribute(shade, 1));
      geo.setAttribute('aSeam', new THREE.InstancedBufferAttribute(seam, 1));
      const mesh = new THREE.InstancedMesh(geo, materials[b], n);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.renderOrder = 2;
      scene.add(mesh);
      return mesh;
    };
    meshes = {
      mesh: { clear: make('clear'), white: make('white'), clearGhost: make('clearGhost'), whiteGhost: make('whiteGhost') },
      bucket,
      slot,
    };
  }

  function draw(s: IceSample, now: number): void {
    markCrossings(s, now);
    const total = iceTotal(s);
    const rs = rangeSpans(s);
    const night = story ? nightAt(story, shown) : 0;
    u.wet.value = story && stateAt(story, shown) === 'melting' ? 1 : 0;
    // The solid ice ends at the low estimate; the water starts there.
    const solidCm = rs.solid ? -rs.solid.bottom : 0;
    u.iceBottom.value = depthY(solidCm);
    u.iceThick.value = solidCm;
    u.floor.value = extent.waterBottom;

    // With no ice anywhere in the estimate the top line is the water surface.
    // On open water the depth lines and their labels are hidden, so they cannot read as ice.
    const hasIce = depthLinesShown(s);
    const topText = hasIce ? TOP_LABEL : WATER_LABEL;
    let relayout = false;
    if (topLabel.text !== topText) {
      topLabel.text = topText;
      drawLabel(topLabel);
      relayout = true;
    }
    if (linesShown !== hasIce) {
      linesShown = hasIce;
      relayout = applyLineVisibility() || relayout;
    }
    if (relayout) layoutLabels();
    // The top of the water is pale new ice when the estimate reaches down from it.
    u.surface.value = rs.underWater ? 1 : 0;

    // Snow: the same cm as the ice, from the top of the ice up. Snow needs solid ice to lie on.
    const sn = rs.solid ? snowSpan(s) : null;
    snow.visible = sn !== null;
    if (sn) {
      snow.scale.set(W, sn.top - sn.bottom, D);
      snow.position.set(0, (sn.top + sn.bottom) / 2, 0);
      u.snowTop.value = sn.top;
    }

    const waterTop = depthY(solidCm);
    water.scale.set(W, Math.max(waterTop - extent.waterBottom, 0.01), D);
    water.position.set(0, (waterTop + extent.waterBottom) / 2, 0);

    range.group.visible = rs.range !== null;
    if (rs.range) {
      const low = -rs.range.top;
      const high = -rs.range.bottom;
      range.uniforms.uLow.value = low;
      range.uniforms.uMid.value = rs.mid === null ? -1 : -rs.mid;
      range.uniforms.uHigh.value = high;
      range.place(low, high, RANGE_EDGE_CM);
    }

    // The forecast ghost starts under the range, so the two never overlap.
    const ghostTop = Math.max(total, rs.range ? -rs.range.bottom : 0);
    const reach = story ? forecastReach(story, shown) : 0;
    ghost.group.visible = reach > ghostTop + 0.05;
    if (ghost.group.visible) {
      ghost.uniforms.uLow.value = ghostTop;
      ghost.uniforms.uHigh.value = reach;
      ghost.place(ghostTop, reach);
    }

    if (!meshes) return;
    // A thaw ends some layers and starts others, so the layers of a night are not
    // a prefix of each mesh: every layer that does not exist tonight is hidden.
    const count: Record<Bucket, number> = { clear: 0, white: 0, clearGhost: 0, whiteGhost: 0 };
    m4.makeScale(0, 0, 0);
    layers.forEach((_, li) => meshes?.mesh[meshes.bucket[li]].setMatrixAt(meshes.slot[li], m4));
    const spans = solidSpans(layers, s, night);
    const edges = forecastEdges(layers, spans);
    materials.clearGhost.uniforms.uEdge.value = edges.clear ?? NO_EDGE;
    materials.whiteGhost.uniforms.uEdge.value = edges.white ?? NO_EDGE;
    for (const sp of spans) {
      const h = Math.max(sp.top - sp.bottom, 1e-4);
      m4.makeScale(W, h, D);
      m4.setPosition(0, (sp.top + sp.bottom) / 2, 0);
      const b = meshes.bucket[sp.layer];
      meshes.mesh[b].setMatrixAt(meshes.slot[sp.layer], m4);
      count[b] = Math.max(count[b], meshes.slot[sp.layer] + 1);
    }
    for (const b of BUCKETS) {
      meshes.mesh[b].count = count[b];
      meshes.mesh[b].instanceMatrix.needsUpdate = true;
    }
  }

  // Loop: runs while the ice moves or the camera drifts, then stops.

  const still = () => prefersStill();
  const canDrift = () => !!story && !still() && onScreen && !anim;

  function tick(now: number): void {
    raf = 0;
    if (disposed) return;
    const dt = Math.min(100, lastFrame ? now - lastFrame : 0);
    lastFrame = now;

    let moved = pulsingAt(now);
    if (anim) {
      const t = now - anim.start;
      if (anim.kind === 'grow') shown = growthAt(t, anim.from, anim.to, anim.ms);
      else shown = anim.from + (anim.to - anim.from) * easeOutCubic(t / anim.ms);
      if (t >= anim.ms) {
        shown = anim.to;
        anim = null;
        quiet(now);
      }
      moved = true;
    }

    const idleFor = now - lastActive - IDLE_DELAY_MS;
    const drifting = canDrift() && idleFor >= 0;
    if (drifting) {
      const ramp = Math.min(1, idleFor / DRIFT_RAMP_MS);
      phase += (dt / 1000) * ((2 * Math.PI) / DRIFT_PERIOD_S) * ramp;
      if (!moved && now - lastRender < DRIFT_FRAME_MS) {
        schedule();
        return;
      }
      placeDrift();
    }

    render(now);
    if (anim || drifting || pulsingAt(now)) schedule();
  }

  const pulsingAt = (now: number) => lines.some((l) => pulseLive(l, now));

  function render(now: number): void {
    if (shown !== drawn) {
      draw(story ? sampleAt(story, shown) : sampleDay(undefined), now);
      drawn = shown;
    }
    styleLines(now);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.clearDepth();
    renderer.render(hud, hudCam);
    lastRender = now;
  }

  function schedule(): void {
    if (!raf && !disposed) raf = requestAnimationFrame(tick);
  }

  /** Something just changed: hold the drift, then resume it after a pause. */
  function quiet(now: number): void {
    lastActive = now;
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = window.setTimeout(() => {
      idleTimer = 0;
      if (canDrift()) {
        lastFrame = 0;
        schedule();
      }
    }, IDLE_DELAY_MS + 20);
  }

  function setDay(i: number, opts?: SetDayOptions): void {
    if (disposed) return;
    if (!story) {
      pendingDay = i;
      return;
    }
    const now = performance.now();
    const immediate = opts?.immediate === true;
    const to = clampDay(story, i, immediate);
    if (immediate) {
      // The app syncing its slider to the day the growth is heading for: let it grow.
      if (anim?.kind === 'grow' && to === anim.to && now - storyAt < RETARGET_MS) return;
      // Scrubbing: follow the pointer on the next frame, with no tween.
      anim = null;
      shown = to;
      quiet(now);
      schedule();
      return;
    }
    if (anim?.kind === 'grow' && (to === anim.to || now - storyAt < RETARGET_MS)) {
      // The app syncing its slider right after a new story: keep growing, toward this day.
      if (to >= anim.from) {
        anim.to = to;
        anim.ms = growMs(to - anim.from);
        return;
      }
    }
    const seconds = tweenSeconds(shown, to);
    if (seconds === 0 || still()) {
      anim = null;
      shown = to;
    } else {
      anim = { kind: 'tween', from: shown, to, start: now, ms: seconds * 1000 };
    }
    quiet(now);
    schedule();
  }

  function setStory(s: IceStory): void {
    if (disposed) return;
    const now = performance.now();
    story = s;
    layers = growthLayers(s);
    crossingList = lineCrossings(s, thresholds);
    // A new story starts with no lines reached and no pulses.
    lastSample = null;
    lastDay = NaN;
    for (const l of lines) {
      l.reached = null;
      l.pulseGain = 0;
    }
    extent = extentFor(s, thresholds);
    setBlock(blockFor(extent));
    buildLayers();
    phase = 0;
    fit();
    const to = Math.min(Math.max(0, s.days.length - 1), Math.max(0, Math.round(pendingDay ?? startDayIndex(s))));
    pendingDay = null;
    const ms = growthSeconds(s, to) * 1000;
    storyAt = now;
    drawn = NaN;
    if (still() || ms === 0) {
      anim = null;
      shown = to;
    } else {
      const from = Math.min(growthStartIndex(s), to);
      shown = from;
      anim = { kind: 'grow', from, to, start: now, ms };
    }
    quiet(now);
    schedule();
  }

  function resize(): void {
    if (disposed) return;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    fit();
    drawn = NaN;
    schedule();
  }

  let io: IntersectionObserver | null = null;
  if (typeof IntersectionObserver === 'function') {
    io = new IntersectionObserver((entries) => {
      onScreen = entries.some((e) => e.isIntersecting);
      if (onScreen) schedule();
    });
    io.observe(canvas);
  }

  // Labels drawn before the web font loaded used a fallback; draw them again once it is in.
  // A face the page has not used yet only loads when asked, so ask for it here.
  const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
  (fonts ? Promise.all([fonts.load(`600 ${LABEL_PX}px ${LABEL_FONT}`), fonts.load(`450 ${NOTE_PX}px ${LABEL_FONT}`)]) : Promise.reject(new Error('no FontFaceSet')))
    .then(() => {
      if (disposed) return;
      for (const l of labels) l.key = '';
      fit();
      schedule();
    })
    .catch(() => {});

  const onRestored = () => {
    drawn = NaN;
    schedule();
  };
  canvas.addEventListener('webglcontextrestored', onRestored);

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    if (idleTimer) clearTimeout(idleTimer);
    io?.disconnect();
    canvas.removeEventListener('webglcontextrestored', onRestored);
    dropLayerMeshes();
    for (const l of labels) {
      const mat = l.mesh.material as THREE.MeshBasicMaterial;
      mat.map?.dispose();
      mat.dispose();
    }
    for (const d of disposables) d.dispose();
    lineGeo.dispose();
    outlineGeo.dispose();
    topGeo.dispose();
    scene.clear();
    hud.clear();
    renderer.dispose();
    story = null;
    layers = [];
    if (devList?.nilasScenes) devList.nilasScenes = devList.nilasScenes.filter((x) => x !== api);
  }

  resize();
  if (!canvas.clientWidth || !canvas.clientHeight) fit();
  schedule();

  function metrics(): FrameMetrics {
    const { w, h } = size();
    const rest = camera.clone();
    placeCamera(rest, framing, AZ, EL);
    return measureFrame(rest, w, h, extent, block);
  }

  function lineStates(): DepthLineState[] {
    const now = performance.now();
    return lines.map((l) => ({ cm: l.cm, reached: l.reached, pulse: pulseOf(l, now), visible: l.stroke.visible }));
  }

  const api: IceScene = {
    setStory,
    setDay,
    resize,
    dispose,
    metrics,
    state: () => (story ? stateAt(story, shown) : 'open'),
    lines: lineStates,
    crossings: () => crossingList.map((c) => ({ ...c })),
  };
  // Dev server only (the build drops it): the live scenes, for layout checks from the console,
  // e.g. window.nilasScenes[0].metrics() in the app.
  if (import.meta.env.DEV && typeof window !== 'undefined') {
    const dev = window as unknown as { nilasScenes?: IceScene[] };
    (dev.nilasScenes ??= []).push(api);
    devList = dev;
  }
  return api;
}
