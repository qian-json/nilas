// A block cut out of the lake, seen from the front right by daylight: snow on top, ice, water below.
// The ice is solid down to the low (cautious) estimate. From there to the high estimate the block is
// pale and hatched, because there may be ice there or not, and says so. One red line marks 4 inches,
// the DNR minimum; the labels "Low" and "High" follow the two ends of the estimate. Snow and white ice
// have their names beside them. Everything is measured from the top surface of the ice, "0 in", cm for cm.
// When a story loads, the ice grows from freeze-up to today, night by night. A night that thinned the
// ice has a wet, darker top.
// Only the ice moves. The scene draws a frame when something changes and is idle otherwise.

import * as THREE from 'three';
import type { IceStory } from '../../core/types';
import { THRESHOLDS_CM } from '../../core/ice';
import {
  CLEAR_COLOR,
  clampDay,
  depthLinesShown,
  depthY,
  dodgeLabels,
  easeOutCubic,
  edgeLabels,
  extentFor,
  growMs,
  growthAt,
  growthLayers,
  growthSeconds,
  growthStartIndex,
  iceTotal,
  LABEL_FONT,
  labelPx,
  LAYER_LABELS,
  minimumLabel,
  nightAt,
  RANGE_LABEL,
  RANGE_MIN_CM,
  rangeLabelDepth,
  rangeSpans,
  sampleAt,
  sampleDay,
  snowSpan,
  solidSpans,
  startDayIndex,
  stateAt,
  tweenSeconds,
  WATER_LABEL,
  type Extent,
  type GrowthLayer,
  type IceSample,
  type IceState,
  type LayerKind,
} from './layout';
import * as glsl from './shaders';
import { inkCss, LABEL_INK, PALETTE, RING } from './materials';
import { blockFor, fitCamera, measureFrame, VIEW, type BlockSize, type FrameMetrics, type Framing } from './frame';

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
   * How much of the canvas the block takes, in CSS px. For layout checks and the film stills.
   */
  metrics(): FrameMetrics;
  /** What the ice is doing on the shown night: open, growing, melting, refrozen or forecast. */
  state(): IceState;
}

// The camera: see frame.ts. The block's footprint follows the season and the canvas (blockFor).
const { fov: FOV } = VIEW;
const DEG = Math.PI / 180;

// Motion
const RETARGET_MS = 400; // a setDay this soon after setStory retargets the growth instead of stopping it

// Screen
const PAD_PX = { left: 16, edge: 20 };
const LEADER_PX = 12;
const LABEL_PAD_PX = 3; // clear room round a label's text; labels have no background, so neighbours may share it
const SHADOW_SHARE = 0.11; // how far the shadow reaches past the block, per cm of the block's height

// The page's tokens (tokens.css) as numbers: --c-page, --c-stop, --c-water. A test keeps them equal.
export const COLOR = { page: 0xffffff, stop: 0xda525d, water: 0x064f6e };

interface Label {
  lines: string[];
  /** What it names: the 4 inch line, the ends of the estimate, the water surface, the ice surface, the snow or the white ice. */
  kind: 'line' | 'low' | 'high' | 'top' | 'zero' | 'snow' | 'white';
  /** Its depth in cm; the snow is above the ice, so its depth is negative. All but the line move with the estimate. */
  cm: number;
  /** World point the label points at: the left end of its line. */
  anchor: THREE.Vector3;
  mesh: THREE.Mesh;
  key: string;
  wPx: number;
  hPx: number;
}

/** One instanced mesh per kind of ice. */
const KINDS: LayerKind[] = ['clear', 'white'];

interface LayerMeshes {
  mesh: Record<LayerKind, THREE.InstancedMesh>;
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
    half: { value: new THREE.Vector2(HW, HD) },
    iceBottom: { value: 0 },
    iceThick: { value: 0 },
    low: { value: 0 },
    high: { value: 0 },
    floor: { value: -40 },
    snowTop: { value: 0 },
    wet: { value: 0 },
    surface: { value: 0 },
    px: { value: 0.1 },
    reach: { value: 1 },
  };

  const unitBox = keep(new THREE.BoxGeometry(1, 1, 1));
  const unitPlane = keep(new THREE.PlaneGeometry(1, 1));

  const water = new THREE.Mesh(
    unitBox,
    keep(
      new THREE.ShaderMaterial({
        vertexShader: glsl.plainVertex,
        fragmentShader: glsl.waterFragment,
        uniforms: { uHalf: u.half, uLow: u.low, uHigh: u.high, uFloor: u.floor, uSurface: u.surface, uPx: u.px },
      }),
    ),
  );
  scene.add(water);

  const shadow = new THREE.Mesh(
    unitPlane,
    keep(
      new THREE.ShaderMaterial({
        vertexShader: glsl.plainVertex,
        fragmentShader: glsl.shadowFragment,
        uniforms: { uHalf: u.half, uReach: u.reach },
        transparent: true,
        depthWrite: false,
      }),
    ),
  );
  shadow.rotation.x = -Math.PI / 2;
  scene.add(shadow);

  const snow = new THREE.Mesh(
    unitBox,
    keep(
      new THREE.ShaderMaterial({
        vertexShader: glsl.plainVertex,
        fragmentShader: glsl.snowFragment,
        uniforms: { uHalf: u.half, uSnowTop: u.snowTop, uWet: u.wet },
      }),
    ),
  );
  scene.add(snow);

  const layerMaterial = (fragmentShader: string) =>
    keep(
      new THREE.ShaderMaterial({
        vertexShader: glsl.layerVertex,
        fragmentShader,
        uniforms: { uHalf: u.half, uIceBottom: u.iceBottom, uIceThick: u.iceThick, uWet: u.wet },
      }),
    );
  const materials: Record<LayerKind, THREE.ShaderMaterial> = {
    clear: layerMaterial(glsl.clearFragment),
    white: layerMaterial(glsl.whiteFragment),
  };

  // The 4 inch line, measured down from the top of the ice: a white outline under a red stroke, along
  // the front cut face and round the corner. It is the only line on the block: the minimum for a person
  // on foot. The 8 inch rule for white ice is in the text. The strips are rebuilt with the block (setBlock).
  let lineGeo = stripGeometry(block, 0.24, EXT, true);
  let outlineGeo = stripGeometry(block, 0.12, EXT, true);
  const minimum = THRESHOLDS_CM.walk;
  const strokeMat = keep(new THREE.MeshBasicMaterial({ color: COLOR.stop, side: THREE.DoubleSide }));
  const outlineMat = keep(new THREE.MeshBasicMaterial({ color: COLOR.page, side: THREE.DoubleSide }));
  const stroke = new THREE.Mesh(lineGeo, strokeMat);
  const outline = new THREE.Mesh(outlineGeo, outlineMat);
  stroke.position.y = outline.position.y = depthY(minimum);
  stroke.renderOrder = 6;
  outline.renderOrder = 5;
  scene.add(outline, stroke);

  // Labels live in a pixel-space overlay, so they stay sharp and never overlap.
  const labels: Label[] = [
    { lines: minimumLabel(minimum), kind: 'line' as const, cm: minimum },
    { lines: [edgeLabels(0, 0).low], kind: 'low' as const, cm: 0 },
    { lines: [edgeLabels(0, 0).high], kind: 'high' as const, cm: 0 },
    { lines: [WATER_LABEL], kind: 'top' as const, cm: 0 },
    { lines: [LAYER_LABELS.zero], kind: 'zero' as const, cm: 0 },
    { lines: [LAYER_LABELS.snow], kind: 'snow' as const, cm: 0 },
    { lines: [LAYER_LABELS.white], kind: 'white' as const, cm: 0 },
  ].map((l) => {
    const mat = new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false });
    const mesh = new THREE.Mesh(unitPlane, mat);
    hud.add(mesh);
    return { ...l, anchor: new THREE.Vector3(), mesh, key: '', wPx: 0, hPx: 0 };
  });
  const labelOf = (kind: Label['kind']) => labels.find((l) => l.kind === kind)!;
  const leaderPos = new Float32Array(labels.length * 6);
  const leaderGeo = keep(new THREE.BufferGeometry());
  leaderGeo.setAttribute('position', new THREE.BufferAttribute(leaderPos, 3));
  const leaderMat = keep(new THREE.LineBasicMaterial({ color: COLOR.water, transparent: true, opacity: 0.6 }));
  const leaders = new THREE.LineSegments(leaderGeo, leaderMat);
  leaders.frustumCulled = false;
  hud.add(leaders);

  // The label on the range lies on the front cut face, so it leans with the block and never covers an edge.
  const zone = new THREE.Mesh(unitPlane, keep(new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false })));
  zone.renderOrder = 4;
  scene.add(zone);
  const zoneSize = { key: '', w: 1, h: 1, px: 1 };

  let story: IceStory | null = null;
  let layers: GrowthLayer[] = [];
  let meshes: LayerMeshes | null = null;
  let extent: Extent = { snowTop: 0, deepest: minimum, waterBottom: depthY(minimum) };

  /** The line's label points at the end of the line; the low and high labels point at the edge of the block. */
  function placeAnchor(l: Label): void {
    const out = l.kind === 'line' ? EXT : 0;
    l.anchor.set(-HW - out, depthY(l.cm), HD);
  }

  /** Size the block: the footprint, the red line's strips, the label anchors, the shadow and the shaders' half sizes. */
  function setBlock(b: BlockSize): void {
    block = b;
    W = b.w;
    D = b.d;
    HW = W / 2;
    HD = D / 2;
    EXT = b.ext;
    u.half.value.set(HW, HD);
    for (const l of labels) placeAnchor(l);
    const reach = SHADOW_SHARE * (extent.snowTop - extent.waterBottom);
    u.reach.value = reach;
    shadow.scale.set(W + 4 * reach, D + 4 * reach, 1);
    shadow.position.y = extent.waterBottom - 0.02;
    lineGeo.dispose();
    outlineGeo.dispose();
    stroke.geometry = lineGeo = stripGeometry(b, 0.24, EXT, true);
    outline.geometry = outlineGeo = stripGeometry(b, 0.12, EXT, true);
  }
  let shown = 0;
  let drawn = NaN;
  let pendingDay: number | null = null;
  let anim: Anim | null = null;
  let storyAt = -Infinity;
  let raf = 0;
  let disposed = false;
  let linesShown = true;
  let edgesMeet = false;
  /** Whether the shown day has ice under the "0 in" level, snow on it, and white ice in it. */
  let named = { zero: false, snow: false, white: false };
  let devList: { nilasScenes?: IceScene[] } | null = null;
  /**
   * With no ice on the shown day only the water surface keeps its label (see depthLinesShown).
   * With ice, the red line, the low end and the high end have theirs. The low label goes when the two ends meet.
   * The snow, the white ice and the surface they are measured from have theirs while they are drawn.
   * Returns true when a label appeared or went away.
   */
  function applyLineVisibility(): boolean {
    stroke.visible = outline.visible = linesShown;
    let changed = false;
    for (const l of labels) {
      const on = l.kind === 'top' ? !linesShown
        : l.kind === 'zero' || l.kind === 'snow' || l.kind === 'white' ? linesShown && named[l.kind]
        : linesShown && !(l.kind === 'low' && edgesMeet);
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
    const px = labelPx(size().w);
    const key = `${dpr}|${px}|${l.lines.join('|')}`;
    if (key === l.key) return;
    l.key = key;
    const pad = LABEL_PAD_PX;
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d');
    const font = `${l.kind === 'line' ? 700 : 600} ${px}px ${LABEL_FONT}`;
    if (ctx) ctx.font = font;
    const w = Math.max(...l.lines.map((t) => ctx?.measureText(t).width ?? t.length * px * 0.56));
    const lineH = Math.round(px * 1.25);
    l.wPx = Math.ceil(w + pad * 2);
    l.hPx = l.lines.length * lineH + pad * 2;
    c.width = Math.ceil(l.wPx * dpr);
    c.height = Math.ceil(l.hPx * dpr);
    if (ctx) {
      ctx.scale(dpr, dpr);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.font = font;
      ctx.fillStyle = inkCss(LABEL_INK);
      l.lines.forEach((line, k) => ctx.fillText(line, l.wPx - pad, pad + k * lineH + lineH / 2));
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

  /** Draws the words on the range once for each size: ink on the range's own ground, so no line crosses them. */
  function drawZone(): void {
    const dpr = renderer.getPixelRatio();
    const px = labelPx(size().w);
    zoneSize.px = px;
    const key = `${dpr}|${px}`;
    if (key === zoneSize.key) return;
    zoneSize.key = key;
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d');
    const font = `600 ${px}px ${LABEL_FONT}`;
    if (ctx) ctx.font = font;
    zoneSize.w = Math.ceil((ctx?.measureText(RANGE_LABEL).width ?? RANGE_LABEL.length * px * 0.56) + px);
    zoneSize.h = Math.round(px * 1.4);
    // Twice the size: the face is seen at an angle, so the texture is never drawn pixel for pixel.
    const k = dpr * 2;
    c.width = zoneSize.w * k;
    c.height = zoneSize.h * k;
    if (ctx) {
      ctx.scale(k, k);
      ctx.fillStyle = `rgb(${PALETTE.range.map((x) => Math.round(x * 255)).join(', ')})`;
      ctx.fillRect(0, 0, zoneSize.w, zoneSize.h);
      ctx.font = font;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = inkCss(LABEL_INK);
      ctx.fillText(RANGE_LABEL, zoneSize.w / 2, zoneSize.h / 2 + 0.5);
    }
    zone.material.map?.dispose();
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    zone.material.map = tex;
    zone.material.needsUpdate = true;
  }

  /** Puts the words in the widest free part of the range, or leaves them out where they do not fit. */
  function placeZone(range: { top: number; bottom: number } | null): void {
    const unit = u.px.value * 1.08; // the face is a little shorter on screen than it is
    const depth = rangeLabelDepth(range, minimum, (zoneSize.h + 6) * unit);
    zone.visible = depth !== null && zoneSize.w * unit < W * 0.9;
    if (depth === null) return;
    zone.scale.set(zoneSize.w * unit, zoneSize.h * unit, 1);
    zone.position.set(0, depthY(depth), HD + 0.1);
  }

  function toPx(p: THREE.Vector3, w: number, h: number): { x: number; y: number } {
    v.copy(p).project(camera);
    return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h };
  }

  /** Labels share one right edge, left of everything they point at. A label that would touch another moves; its leader follows. */
  function layoutLabels(): void {
    const { w, h } = size();
    const on = labels.filter((l) => l.mesh.visible);
    const anchors = on.map((l) => toPx(l.anchor, w, h));
    const right = Math.min(...anchors.map((a) => a.x)) - LEADER_PX;
    const ys = dodgeLabels(
      anchors.map((a) => a.y),
      on.map((l) => l.hPx - LABEL_PAD_PX),
      4,
      h - 4,
    );
    leaderPos.fill(0);
    on.forEach((l, i) => {
      l.mesh.scale.set(l.wPx, l.hPx, 1);
      l.mesh.position.set(right - l.wPx / 2, h - ys[i], 0);
      leaderPos.set([anchors[i].x, h - anchors[i].y, 0, right + 2, h - ys[i], 0], i * 6);
    });
    leaderGeo.attributes.position.needsUpdate = true;
  }

  // Camera

  /** Size the block for the canvas and frame it, leaving room on the left for the labels. */
  function fit(): void {
    const { w, h } = size();
    camera.aspect = w / h;
    hudCam.right = w;
    hudCam.top = h;
    hudCam.updateProjectionMatrix();

    applyLineVisibility();
    for (const l of labels) drawLabel(l);
    drawZone();
    const labelW = PAD_PX.left + Math.max(...labels.map((l) => l.wPx)) + LEADER_PX;
    setBlock(blockFor(extent, (w - labelW - PAD_PX.edge) / Math.max(1, h - 2 * PAD_PX.edge)));
    framing = fitCamera(camera, { w, h, labelW, pad: PAD_PX.edge, extent, block, view: VIEW });
    layoutLabels();
    // The red line stays 3 px on screen, with 1 px of white on each side.
    const unitsPerPx = (2 * framing.dist * Math.tan((FOV * DEG) / 2)) / h;
    u.px.value = unitsPerPx;
    stroke.scale.y = 3 * unitsPerPx;
    outline.scale.y = 5 * unitsPerPx;
  }

  // Ice

  function dropLayerMeshes(): void {
    if (!meshes) return;
    for (const b of KINDS) {
      const m = meshes.mesh[b];
      scene.remove(m);
      m.geometry.dispose();
      m.dispose();
    }
    meshes = null;
  }

  function buildLayers(): void {
    dropLayerMeshes();
    const slot: number[] = [];
    const seen: Record<LayerKind, number> = { clear: 0, white: 0 };
    for (const l of layers) slot.push(seen[l.kind]++);
    // A layer's shade comes from the night it formed, so a layer trimmed by a
    // thaw keeps its ring. Nights alternate within each kind of ice.
    const rank = new Map<string, number>();
    for (const l of layers) {
      const k = `${l.kind}|${l.day}`;
      if (!rank.has(k)) rank.set(k, rank.size);
    }
    const make = (b: LayerKind) => {
      const n = Math.max(1, seen[b]);
      const geo = unitBox.clone();
      const shade = new Float32Array(n);
      layers.forEach((l, li) => {
        if (l.kind !== b) return;
        const i = rank.get(`${l.kind}|${l.day}`) ?? 0;
        const r = Math.sin((l.day + 1) * 12.9898) * 43758.5453;
        shade[slot[li]] = (i % 2 === 0 ? RING.shade : -RING.shade) + (r - Math.floor(r) - 0.5) * 0.01;
      });
      geo.setAttribute('aShade', new THREE.InstancedBufferAttribute(shade, 1));
      const mesh = new THREE.InstancedMesh(geo, materials[b], n);
      mesh.count = 0;
      mesh.frustumCulled = false;
      scene.add(mesh);
      return mesh;
    };
    meshes = { mesh: { clear: make('clear'), white: make('white') }, slot };
  }

  function draw(s: IceSample): void {
    const rs = rangeSpans(s);
    const night = story ? nightAt(story, shown) : 0;
    u.wet.value = story && stateAt(story, shown) === 'melting' ? 1 : 0;
    // The solid ice ends at the low estimate; the water starts there.
    const solidCm = rs.solid ? -rs.solid.bottom : 0;
    u.iceBottom.value = depthY(solidCm);
    u.iceThick.value = solidCm;
    u.floor.value = extent.waterBottom;

    // On open water the red line and its labels are hidden, so they cannot read as ice.
    const hasIce = depthLinesShown(s);
    let relayout = false;
    if (linesShown !== hasIce) {
      linesShown = hasIce;
      relayout = applyLineVisibility() || relayout;
    }
    // The low and high labels follow the two ends of the estimate.
    if (hasIce) {
      const lowCm = solidCm;
      const highCm = Math.max(s.high, iceTotal(s));
      const text = edgeLabels(lowCm, highCm);
      for (const [kind, cm] of [['low', lowCm], ['high', highCm]] as const) {
        const l = labelOf(kind);
        if (l.cm === cm && l.lines[0] === text[kind]) continue;
        l.cm = cm;
        l.lines = [text[kind]];
        placeAnchor(l);
        drawLabel(l);
        relayout = true;
      }
      if (edgesMeet !== highCm - lowCm < 0.3) {
        edgesMeet = !edgesMeet;
        relayout = applyLineVisibility() || relayout;
      }
    }
    // Snow: the same cm as the ice, from the top of the ice up. Snow needs solid ice to lie on.
    const sn = rs.solid ? snowSpan(s) : null;
    const whiteCm = s.white * rs.scale;
    const now = { zero: rs.solid !== null, snow: sn !== null, white: whiteCm >= RANGE_MIN_CM };
    for (const [kind, cm] of [['snow', sn ? -(sn.top + sn.bottom) / 2 : 0], ['white', whiteCm / 2]] as const) {
      const l = labelOf(kind);
      if (l.cm === cm) continue;
      l.cm = cm;
      placeAnchor(l);
      relayout = true;
    }
    if (now.zero !== named.zero || now.snow !== named.snow || now.white !== named.white) {
      named = now;
      relayout = applyLineVisibility() || relayout;
    }
    if (relayout) layoutLabels();
    placeZone(rs.range);
    // With no solid ice the range shows from above too.
    u.surface.value = rs.underWater ? 1 : 0;
    u.low.value = rs.range ? -rs.range.top : 0;
    u.high.value = rs.range ? -rs.range.bottom : 0;

    snow.visible = sn !== null;
    if (sn) {
      snow.scale.set(W, sn.top - sn.bottom, D);
      snow.position.set(0, (sn.top + sn.bottom) / 2, 0);
      u.snowTop.value = sn.top;
    }

    const waterTop = depthY(solidCm);
    water.scale.set(W, Math.max(waterTop - extent.waterBottom, 0.01), D);
    water.position.set(0, (waterTop + extent.waterBottom) / 2, 0);

    if (!meshes) return;
    // A thaw ends some layers and starts others, so the layers of a night are not
    // a prefix of each mesh: every layer that does not exist tonight is hidden.
    const count: Record<LayerKind, number> = { clear: 0, white: 0 };
    m4.makeScale(0, 0, 0);
    layers.forEach((l, li) => meshes?.mesh[l.kind].setMatrixAt(meshes.slot[li], m4));
    for (const sp of solidSpans(layers, s, night)) {
      const h = Math.max(sp.top - sp.bottom, 1e-4);
      m4.makeScale(W, h, D);
      m4.setPosition(0, (sp.top + sp.bottom) / 2, 0);
      const b = sp.kind;
      meshes.mesh[b].setMatrixAt(meshes.slot[sp.layer], m4);
      count[b] = Math.max(count[b], meshes.slot[sp.layer] + 1);
    }
    for (const b of KINDS) {
      meshes.mesh[b].count = count[b];
      meshes.mesh[b].instanceMatrix.needsUpdate = true;
    }
  }

  // Loop: runs while the ice moves, then stops.

  function tick(now: number): void {
    raf = 0;
    if (disposed) return;
    if (anim) {
      const t = now - anim.start;
      if (anim.kind === 'grow') shown = growthAt(t, anim.from, anim.to, anim.ms);
      else shown = anim.from + (anim.to - anim.from) * easeOutCubic(t / anim.ms);
      if (t >= anim.ms) {
        shown = anim.to;
        anim = null;
      }
    }
    render();
    if (anim) schedule();
  }

  function render(): void {
    if (shown !== drawn) {
      draw(story ? sampleAt(story, shown) : sampleDay(undefined));
      drawn = shown;
    }
    renderer.clear();
    renderer.render(scene, camera);
    renderer.clearDepth();
    renderer.render(hud, hudCam);
  }

  function schedule(): void {
    if (!raf && !disposed) raf = requestAnimationFrame(tick);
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
    if (seconds === 0 || prefersStill()) {
      anim = null;
      shown = to;
    } else {
      anim = { kind: 'tween', from: shown, to, start: now, ms: seconds * 1000 };
    }
    schedule();
  }

  function setStory(s: IceStory): void {
    if (disposed) return;
    const now = performance.now();
    story = s;
    layers = growthLayers(s);
    extent = extentFor(s, [minimum]);
    buildLayers();
    fit();
    const to = Math.min(Math.max(0, s.days.length - 1), Math.max(0, Math.round(pendingDay ?? startDayIndex(s))));
    pendingDay = null;
    const ms = growthSeconds(s, to) * 1000;
    storyAt = now;
    drawn = NaN;
    if (prefersStill() || ms === 0) {
      anim = null;
      shown = to;
    } else {
      const from = Math.min(growthStartIndex(s), to);
      shown = from;
      anim = { kind: 'grow', from, to, start: now, ms };
    }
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

  // Labels drawn before the web font loaded used a fallback; draw them again once it is in.
  // A face the page has not used yet only loads when asked, so ask for it here.
  const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
  (fonts ? Promise.all([fonts.load(`600 14px ${LABEL_FONT}`), fonts.load(`700 14px ${LABEL_FONT}`)]) : Promise.reject(new Error('no FontFaceSet')))
    .then(() => {
      if (disposed) return;
      for (const l of labels) l.key = '';
      zoneSize.key = '';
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
    canvas.removeEventListener('webglcontextrestored', onRestored);
    dropLayerMeshes();
    for (const l of labels) {
      const mat = l.mesh.material as THREE.MeshBasicMaterial;
      mat.map?.dispose();
      mat.dispose();
    }
    zone.material.map?.dispose();
    for (const d of disposables) d.dispose();
    lineGeo.dispose();
    outlineGeo.dispose();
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
    return measureFrame(camera, w, h, extent, block);
  }

  const api: IceScene = {
    setStory,
    setDay,
    resize,
    dispose,
    metrics,
    state: () => (story ? stateAt(story, shown) : 'open'),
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
