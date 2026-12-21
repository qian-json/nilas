// A block cut out of the lake, seen from above at three quarters: snow on top,
// the night layers of ice on the cut faces, dark water below. Every reference
// line is measured down from the top surface of the ice, to the same scale as
// the ice. When a story loads, the ice grows from freeze-up to today, night by
// night. Renders only when something changes, plus a slow camera drift while idle.

import * as THREE from 'three';
import type { IceStory } from '../../core/types';
import { THRESHOLDS_CM } from '../../core/ice';
import {
  depthY,
  dodgeLabels,
  driftAngles,
  easeOutCubic,
  extentFor,
  forecastReach,
  growMs,
  growthAt,
  growthLayers,
  growthSeconds,
  growthStartIndex,
  iceTotal,
  sampleAt,
  sampleDay,
  spansFor,
  startDayIndex,
  thresholdLabel,
  thresholdNote,
  TOP_LABEL,
  tweenSeconds,
  type Extent,
  type GrowthLayer,
  type IceSample,
  type LayerKind,
} from './layout';
import * as glsl from './shaders';

export interface IceScene {
  setStory(s: IceStory): void;
  setDay(i: number): void;
  resize(): void;
  dispose(): void;
}

// Block size in cm. y = 0 is the top surface of the ice.
const W = 80;
const D = 90;
const HW = W / 2;
const HD = D / 2;
const EXT = 9; // how far the reference lines run out past the left edge of the block

// Camera: three-quarter view from the front right, above.
const FOV = 30;
const AZ = 34;
const EL = 25;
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

const COLOR = { deep: 0x0a1721, flare: 0xff7a33, rime: 0x93a9b5 };

interface Label {
  text: string;
  note: string | null;
  /** World point the label points at: the left end of its line. */
  anchor: THREE.Vector3;
  primary: boolean;
  mesh: THREE.Mesh;
  key: string;
  wPx: number;
  hPx: number;
}

interface LayerMeshes {
  clear: THREE.InstancedMesh;
  white: THREE.InstancedMesh;
  slot: number[]; // layer index -> instance index within its kind
}

type Anim = { kind: 'grow' | 'tween'; from: number; to: number; start: number; ms: number };

function prefersStill(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** A thin strip along the front cut face and round the corner along the side, at y = 0, 1 unit tall. */
function stripGeometry(out: number, ext: number, wrap: boolean): THREE.BufferGeometry {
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
  renderer.setClearColor(COLOR.deep, 1);
  renderer.autoClear = false;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 10, 4000);
  const hud = new THREE.Scene();
  const hudCam = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1);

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
        uniforms: { uIceBottom: u.iceBottom, uFloor: u.floor, uIceThick: u.iceThick },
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
        uniforms: { uSnowTop: u.snowTop, uHalfDepth: u.halfDepth },
      }),
    ),
  );
  scene.add(snow);

  const layerMaterial = (fragmentShader: string) =>
    keep(
      new THREE.ShaderMaterial({
        vertexShader: glsl.layerVertex,
        fragmentShader,
        uniforms: { uIceBottom: u.iceBottom, uIceThick: u.iceThick, uHalfDepth: u.halfDepth },
      }),
    );
  const clearMat = layerMaterial(glsl.clearFragment);
  const whiteMat = layerMaterial(glsl.whiteFragment);

  // Overlays on the two cut faces: the estimate's spread, and the forecast ghost.
  function overlay(mode: number, out: number) {
    const uniforms = { uMode: { value: mode }, uLow: { value: 0 }, uMid: { value: 0 }, uHigh: { value: 0 } };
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
    /** Covers depths low..high (cm below the top of the ice) on both cut faces. */
    const place = (low: number, high: number) => {
      const h = Math.max(high - low, 1e-3);
      const y = depthY((low + high) / 2);
      front.scale.set(W, h, 1);
      front.position.set(0, y, HD + out);
      side.scale.set(D, h, 1);
      side.position.set(HW + out, y, 0);
    };
    return { group, uniforms, place };
  }
  const haze = overlay(0, 0.1);
  const ghost = overlay(1, 0.06);

  // Reference lines, measured down from the top of the ice. Each is a dark
  // outline under an orange stroke, along the front cut face and round the corner.
  const lineGeo = keep(stripGeometry(0.24, EXT, true));
  const outlineGeo = keep(stripGeometry(0.12, EXT + 0.4, true));
  const topGeo = keep(stripGeometry(0.24, EXT, false));
  const strokeMat = keep(new THREE.MeshBasicMaterial({ color: COLOR.flare, side: THREE.DoubleSide }));
  const strokeSoftMat = keep(new THREE.MeshBasicMaterial({ color: COLOR.flare, side: THREE.DoubleSide, transparent: true, opacity: 0.7 }));
  const outlineMat = keep(new THREE.MeshBasicMaterial({ color: COLOR.deep, side: THREE.DoubleSide }));
  const topMat = keep(new THREE.MeshBasicMaterial({ color: COLOR.rime, side: THREE.DoubleSide, transparent: true, opacity: 0.8 }));

  const thresholds = [...new Set(Object.values(THRESHOLDS_CM))].sort((a, b) => a - b);
  const lines = thresholds.map((cm, i) => {
    const primary = i === 0;
    const stroke = new THREE.Mesh(lineGeo, primary ? strokeMat : strokeSoftMat);
    const outline = new THREE.Mesh(outlineGeo, outlineMat);
    stroke.position.y = outline.position.y = depthY(cm);
    stroke.renderOrder = 6;
    outline.renderOrder = 5;
    scene.add(outline, stroke);
    return { cm, stroke, outline, primary };
  });
  const topLine = new THREE.Mesh(topGeo, topMat);
  topLine.renderOrder = 6;
  scene.add(topLine);

  // Labels live in a pixel-space overlay, so they stay sharp and never overlap.
  const labelFont = (() => {
    try {
      return getComputedStyle(canvas).fontFamily || 'system-ui, sans-serif';
    } catch {
      return 'system-ui, sans-serif';
    }
  })();
  const labels: Label[] = [
    ...thresholds.map((cm, i) => ({ text: thresholdLabel(cm), note: thresholdNote(cm), anchor: new THREE.Vector3(-HW - EXT, depthY(cm), HD), primary: i === 0 })),
    { text: TOP_LABEL, note: null, anchor: new THREE.Vector3(-HW - EXT, 0, HD), primary: false },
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
  let extent: Extent = { snowTop: 0, deepest: Math.max(...thresholds), waterBottom: depthY(Math.max(...thresholds) + 16) };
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

  const center = new THREE.Vector3();
  let dist = 400;
  const shift = new THREE.Matrix4();
  const m4 = new THREE.Matrix4();
  const v = new THREE.Vector3();

  function size(): { w: number; h: number } {
    return { w: canvas.clientWidth || canvas.width || 1, h: canvas.clientHeight || canvas.height || 1 };
  }

  // Labels

  function drawLabel(l: Label): void {
    const dpr = renderer.getPixelRatio();
    const note = showNotes ? l.note : null;
    const key = `${dpr}|${note ?? ''}`;
    if (key === l.key) return;
    l.key = key;
    const pad = 3;
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d');
    const mainFont = `${l.primary ? 600 : 500} ${LABEL_PX}px ${labelFont}`;
    const noteFont = `450 ${NOTE_PX}px ${labelFont}`;
    let w = l.text.length * LABEL_PX * 0.56;
    let nw = note ? note.length * NOTE_PX * 0.52 : 0;
    if (ctx) {
      ctx.font = mainFont;
      w = ctx.measureText(l.text).width;
      if (note) {
        ctx.font = noteFont;
        nw = ctx.measureText(note).width;
      }
    }
    l.wPx = Math.ceil(Math.max(w, nw) + pad * 2);
    l.hPx = Math.ceil(LABEL_PX * 1.35 + (note ? NOTE_PX * 1.35 : 0) + pad * 2);
    c.width = Math.ceil(l.wPx * dpr);
    c.height = Math.ceil(l.hPx * dpr);
    if (ctx) {
      ctx.scale(dpr, dpr);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      const isTop = l.text === TOP_LABEL;
      ctx.font = mainFont;
      ctx.fillStyle = isTop ? 'rgba(147, 169, 181, 0.95)' : l.primary ? '#ffb48a' : 'rgba(242, 246, 248, 0.88)';
      ctx.fillText(l.text, l.wPx - pad, pad + (LABEL_PX * 1.35) / 2);
      if (note) {
        ctx.font = noteFont;
        ctx.fillStyle = 'rgba(147, 169, 181, 0.95)';
        ctx.fillText(note, l.wPx - pad, pad + LABEL_PX * 1.35 + (NOTE_PX * 1.35) / 2);
      }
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
    const tallest = Math.max(0, ...shownLabels.map((l) => l.hPx));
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

  function placeCamera(az: number, el: number): void {
    const a = az * DEG;
    const e = el * DEG;
    camera.position.set(center.x + dist * Math.cos(e) * Math.sin(a), center.y + dist * Math.sin(e), center.z + dist * Math.cos(e) * Math.cos(a));
    camera.lookAt(center);
    camera.updateMatrixWorld();
  }

  function setProjection(sx: number, sy: number): void {
    camera.near = Math.max(5, dist - 250);
    camera.far = dist + 400;
    camera.updateProjectionMatrix();
    shift.makeTranslation(sx, sy, 0);
    camera.projectionMatrix.premultiply(shift);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  }

  /** Fit the block and its lines in the canvas, leaving room on the left for the labels. */
  function fit(): void {
    const { w, h } = size();
    camera.aspect = w / h;
    u.aspect.value = w / h;
    hudCam.right = w;
    hudCam.top = h;
    hudCam.updateProjectionMatrix();

    showNotes = w >= NOTES_MIN_W && h >= 360;
    for (const l of labels) drawLabel(l);
    const labelW = Math.max(...labels.map((l) => l.wPx)) + LEADER_PX + PAD_PX;

    const top = extent.snowTop + 0.5;
    const bottom = extent.waterBottom;
    center.set(0, (top + bottom) / 2, 0);
    const pts: THREE.Vector3[] = [];
    for (const x of [-HW, HW]) for (const y of [top, bottom]) for (const z of [-HD, HD]) pts.push(new THREE.Vector3(x, y, z));
    pts.push(new THREE.Vector3(-HW - EXT, 0, HD), new THREE.Vector3(-HW - EXT, depthY(extent.deepest), HD));

    const x0 = Math.min(-1 + (2 * labelW) / w, 0.2);
    const x1 = 1 - (2 * PAD_PX) / w;
    const y0 = -1 + (2 * PAD_PX) / h;
    const y1 = 1 - (2 * PAD_PX) / h;

    const bounds = () => {
      let bx0 = Infinity;
      let bx1 = -Infinity;
      let by0 = Infinity;
      let by1 = -Infinity;
      for (const p of pts) {
        v.copy(p).project(camera);
        bx0 = Math.min(bx0, v.x);
        bx1 = Math.max(bx1, v.x);
        by0 = Math.min(by0, v.y);
        by1 = Math.max(by1, v.y);
      }
      return { bx0, bx1, by0, by1 };
    };

    dist = 400;
    for (let k = 0; k < 6; k++) {
      setProjection(0, 0);
      placeCamera(AZ, EL);
      const b = bounds();
      // 5% to spare, so the drift never pushes an edge out of the canvas.
      const need = 1.05 * Math.max((b.bx1 - b.bx0) / (x1 - x0), (b.by1 - b.by0) / (y1 - y0));
      if (!Number.isFinite(need) || need <= 0) break;
      dist = Math.min(4000, Math.max(60, dist * need));
    }
    setProjection(0, 0);
    placeCamera(AZ, EL);
    const b = bounds();
    setProjection((x0 + x1) / 2 - (b.bx0 + b.bx1) / 2, (y0 + y1) / 2 - (b.by0 + b.by1) / 2);
    placeDrift();
  }

  function placeDrift(): void {
    const d = driftAngles(phase);
    placeCamera(AZ + d.az, EL + d.el);
    layoutLabels();
    // Lines keep about 2 px on screen (outline about 4 px) at the distance of the block.
    const { h } = size();
    const unitsPerPx = (2 * dist * Math.tan((FOV * DEG) / 2)) / h;
    for (const l of lines) {
      l.stroke.scale.y = (l.primary ? 2 : 1.5) * unitsPerPx;
      l.outline.scale.y = (l.primary ? 4 : 3.5) * unitsPerPx;
    }
    topLine.scale.y = 1.2 * unitsPerPx;
  }

  // Ice

  function buildLayers(): void {
    if (meshes) {
      for (const m of [meshes.clear, meshes.white]) {
        scene.remove(m);
        m.geometry.dispose();
        m.dispose();
      }
      meshes = null;
    }
    const make = (kind: LayerKind, mat: THREE.ShaderMaterial) => {
      const own = layers.filter((l) => l.kind === kind);
      const n = Math.max(1, own.length);
      const geo = unitBox.clone();
      const shade = new Float32Array(n);
      const ghosts = new Float32Array(n);
      own.forEach((l, i) => {
        const r = Math.sin((i + 1) * 12.9898) * 43758.5453;
        shade[i] = (i % 2 === 0 ? 0.03 : -0.025) + (r - Math.floor(r)) * 0.015;
        ghosts[i] = l.forecast ? 1 : 0;
      });
      geo.setAttribute('aShade', new THREE.InstancedBufferAttribute(shade, 1));
      geo.setAttribute('aGhost', new THREE.InstancedBufferAttribute(ghosts, 1));
      const mesh = new THREE.InstancedMesh(geo, mat, n);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.renderOrder = 2;
      scene.add(mesh);
      return mesh;
    };
    const slot: number[] = [];
    const seen = { clear: 0, white: 0 };
    for (const l of layers) slot.push(seen[l.kind]++);
    meshes = { clear: make('clear', clearMat), white: make('white', whiteMat), slot };
  }

  function draw(s: IceSample): void {
    const total = iceTotal(s);
    u.iceBottom.value = depthY(total);
    u.iceThick.value = total;
    u.floor.value = extent.waterBottom;

    // With no ice there is no top surface to point at.
    const hasIce = total > 0.05;
    if (topLine.visible !== hasIce) {
      topLine.visible = hasIce;
      topLabel.mesh.visible = hasIce;
      layoutLabels();
    }

    snow.visible = s.snow > 0.3;
    if (snow.visible) {
      snow.scale.set(W, s.snow, D);
      snow.position.set(0, s.snow / 2, 0);
      u.snowTop.value = s.snow;
    }

    const waterTop = depthY(total);
    water.scale.set(W, Math.max(waterTop - extent.waterBottom, 0.01), D);
    water.position.set(0, (waterTop + extent.waterBottom) / 2, 0);

    haze.group.visible = total > 0.05 && s.high - s.low > 0.3;
    if (haze.group.visible) {
      const low = Math.min(s.low, total - 0.05);
      const high = Math.max(s.high, total + 0.05);
      haze.uniforms.uLow.value = low;
      haze.uniforms.uMid.value = total;
      haze.uniforms.uHigh.value = high;
      haze.place(low, high);
    }

    const reach = story ? forecastReach(story, shown) : 0;
    ghost.group.visible = reach > total + 0.05;
    if (ghost.group.visible) {
      ghost.uniforms.uLow.value = total;
      ghost.uniforms.uHigh.value = reach;
      ghost.place(total, reach);
    }

    if (!meshes) return;
    let nClear = 0;
    let nWhite = 0;
    for (const sp of spansFor(layers, s)) {
      const h = Math.max(sp.top - sp.bottom, 1e-4);
      m4.makeScale(W, h, D);
      m4.setPosition(0, (sp.top + sp.bottom) / 2, 0);
      const mesh = sp.kind === 'clear' ? meshes.clear : meshes.white;
      mesh.setMatrixAt(meshes.slot[sp.layer], m4);
      if (sp.kind === 'clear') nClear++;
      else nWhite++;
    }
    meshes.clear.count = nClear;
    meshes.white.count = nWhite;
    meshes.clear.instanceMatrix.needsUpdate = true;
    meshes.white.instanceMatrix.needsUpdate = true;
  }

  // Loop: runs while the ice moves or the camera drifts, then stops.

  const still = () => prefersStill();
  const canDrift = () => !!story && !still() && onScreen && !anim;

  function tick(now: number): void {
    raf = 0;
    if (disposed) return;
    const dt = Math.min(100, lastFrame ? now - lastFrame : 0);
    lastFrame = now;

    let moved = false;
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
    if (anim || drifting) schedule();
  }

  function render(now: number): void {
    if (shown !== drawn) {
      draw(story ? sampleAt(story, shown) : sampleDay(undefined));
      drawn = shown;
    }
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

  function setDay(i: number): void {
    if (disposed) return;
    if (!story) {
      pendingDay = i;
      return;
    }
    const now = performance.now();
    const last = Math.max(0, story.days.length - 1);
    const to = Math.min(last, Math.max(0, Math.round(i)));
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
    extent = extentFor(s, thresholds);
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
  document.fonts?.ready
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
    if (meshes) {
      for (const m of [meshes.clear, meshes.white]) {
        m.geometry.dispose();
        m.dispose();
      }
      meshes = null;
    }
    for (const l of labels) {
      const mat = l.mesh.material as THREE.MeshBasicMaterial;
      mat.map?.dispose();
      mat.dispose();
    }
    for (const d of disposables) d.dispose();
    scene.clear();
    hud.clear();
    renderer.dispose();
    story = null;
    layers = [];
  }

  resize();
  if (!canvas.clientWidth || !canvas.clientHeight) fit();
  schedule();

  return { setStory, setDay, resize, dispose };
}
