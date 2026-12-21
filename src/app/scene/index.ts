// A cut-through of the lake: water below, the ice slab built up night by night, snow on top.
// Renders only when something changes.

import * as THREE from 'three';
import type { IceStory } from '../../core/types';
import { THRESHOLDS_CM } from '../../core/ice';
import {
  easeInOutCubic,
  frameFor,
  growthLayers,
  sampleAt,
  sampleDay,
  spansFor,
  startDayIndex,
  thresholdLabel,
  tweenSeconds,
  type Frame,
  type GrowthLayer,
  type LayerKind,
} from './layout';
import * as glsl from './shaders';

export interface IceScene {
  setStory(s: IceStory): void;
  setDay(i: number): void;
  resize(): void;
  dispose(): void;
}

const DEPTH = 60; // how far back the slab runs, cm
const WIDE = 6000; // wider than any view, so the slab has no side edges
const FRONT = 0.25; // the ice face sits a hair in front of the water face
const TILT = (9 * Math.PI) / 180;
const LABEL_PX = 11;
const LABEL_MARGIN_PX = 14;

interface Label {
  mesh: THREE.Mesh;
  cm: number;
  side: 1 | -1;
  wPx: number;
  hPx: number;
}

interface LayerMeshes {
  clear: THREE.InstancedMesh;
  white: THREE.InstancedMesh;
  slot: number[]; // layer index -> instance index within its kind
}

function prefersStill(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function createIceScene(canvas: HTMLCanvasElement): IceScene {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x0a141c, 1);

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 3000);

  const u = {
    iceTop: { value: 0 },
    iceBottom: { value: 0 },
    iceThick: { value: 0 },
    floor: { value: -100 },
    snowTop: { value: 0 },
    viewH: { value: 1 },
    low: { value: 0 },
    mid: { value: 0 },
    high: { value: 0 },
  };

  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const unitPlane = new THREE.PlaneGeometry(1, 1);

  const sky = new THREE.Mesh(
    unitPlane,
    new THREE.ShaderMaterial({ vertexShader: glsl.skyVertex, fragmentShader: glsl.skyFragment, uniforms: { uViewH: u.viewH }, depthWrite: false }),
  );
  sky.scale.set(WIDE, 2000, 1);
  sky.position.set(0, 1000 - 40, -DEPTH - 2);
  sky.renderOrder = -1;
  scene.add(sky);

  const water = new THREE.Mesh(
    unitBox,
    new THREE.ShaderMaterial({
      vertexShader: glsl.plainVertex,
      fragmentShader: glsl.waterFragment,
      uniforms: { uIceBottom: u.iceBottom, uFloor: u.floor, uIceThick: u.iceThick },
    }),
  );
  scene.add(water);

  const snow = new THREE.Mesh(
    unitBox,
    new THREE.ShaderMaterial({ vertexShader: glsl.plainVertex, fragmentShader: glsl.snowFragment, uniforms: { uSnowTop: u.snowTop } }),
  );
  scene.add(snow);

  const range = new THREE.Mesh(
    unitPlane,
    new THREE.ShaderMaterial({
      vertexShader: glsl.rangeVertex,
      fragmentShader: glsl.rangeFragment,
      uniforms: { uLow: u.low, uMid: u.mid, uHigh: u.high },
      transparent: true,
      depthWrite: false,
    }),
  );
  range.renderOrder = 5;
  scene.add(range);

  const layerMaterial = (fragmentShader: string) =>
    new THREE.ShaderMaterial({
      vertexShader: glsl.boxVertex,
      fragmentShader,
      uniforms: { uIceTop: u.iceTop, uIceBottom: u.iceBottom },
    });
  const clearMat = layerMaterial(glsl.clearFragment);
  const whiteMat = layerMaterial(glsl.whiteFragment);

  // Reference lines and their labels.
  const lineMat = new THREE.LineDashedMaterial({ color: 0xd4e6f1, dashSize: 1.1, gapSize: 1.3, transparent: true, opacity: 0.4, depthTest: false });
  const lineGeos: THREE.BufferGeometry[] = [];
  const labels: Label[] = [];
  Object.entries(THRESHOLDS_CM)
    .sort((a, b) => a[1] - b[1])
    .forEach(([name, cm], i) => {
      const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-WIDE / 2, -cm, 0.8), new THREE.Vector3(WIDE / 2, -cm, 0.8)]);
      lineGeos.push(geo);
      const line = new THREE.Line(geo, lineMat);
      line.computeLineDistances();
      line.renderOrder = 10;
      scene.add(line);
      labels.push(makeLabel(thresholdLabel(name, cm), cm, i % 2 === 0 ? 1 : -1));
    });
  for (const l of labels) scene.add(l.mesh);

  let story: IceStory | null = null;
  let layers: GrowthLayer[] = [];
  let meshes: LayerMeshes | null = null;
  let frame: Frame = { top: 14, bottom: -34 };
  let shown = 0;
  let pendingDay: number | null = null;
  let tween: { from: number; to: number; start: number; seconds: number } | null = null;
  let raf = 0;
  let disposed = false;
  const m4 = new THREE.Matrix4();

  function makeLabel(text: string, cm: number, side: 1 | -1): Label {
    const scale = 2;
    const font = `500 ${LABEL_PX * scale}px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif`;
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d');
    let wPx = text.length * LABEL_PX * 0.6;
    if (ctx) {
      ctx.font = font;
      wPx = ctx.measureText(text).width / scale;
    }
    const pad = 6;
    wPx = Math.ceil(wPx + pad * 2);
    const hPx = LABEL_PX + pad * 2;
    c.width = wPx * scale;
    c.height = hPx * scale;
    if (ctx) {
      ctx.font = font;
      ctx.textBaseline = 'middle';
      ctx.textAlign = side === 1 ? 'right' : 'left';
      ctx.shadowColor = 'rgba(4, 12, 20, 0.75)';
      ctx.shadowBlur = 4 * scale;
      ctx.fillStyle = 'rgba(218, 233, 243, 0.82)';
      ctx.fillText(text, side === 1 ? c.width - pad * scale : pad * scale, c.height / 2);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false });
    const mesh = new THREE.Mesh(unitPlane, mat);
    mesh.renderOrder = 11;
    return { mesh, cm, side, wPx, hPx };
  }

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
      const ghost = new Float32Array(n);
      own.forEach((l, i) => {
        const r = Math.sin((i + 1) * 12.9898) * 43758.5453;
        const jitter = r - Math.floor(r);
        shade[i] = (i % 2 === 0 ? 0.03 : -0.025) + jitter * 0.015;
        ghost[i] = l.forecast ? 1 : 0;
      });
      geo.setAttribute('aShade', new THREE.InstancedBufferAttribute(shade, 1));
      geo.setAttribute('aGhost', new THREE.InstancedBufferAttribute(ghost, 1));
      const mesh = new THREE.InstancedMesh(geo, mat, n);
      mesh.count = 0;
      mesh.frustumCulled = false;
      scene.add(mesh);
      return mesh;
    };
    const slot: number[] = [];
    const seen = { clear: 0, white: 0 };
    for (const l of layers) slot.push(seen[l.kind]++);
    meshes = { clear: make('clear', clearMat), white: make('white', whiteMat), slot };
  }

  function applyFrame(): void {
    u.floor.value = frame.bottom; // the gradient reaches its deepest at the bottom of the view
    const top = -0.02;
    const floor = frame.bottom - 60;
    water.scale.set(WIDE, top - floor, DEPTH);
    water.position.set(0, (top + floor) / 2, -DEPTH / 2);
    layoutCamera();
  }

  function layoutCamera(): void {
    const w = canvas.clientWidth || canvas.width || 1;
    const h = canvas.clientHeight || canvas.height || 1;
    const cy = (frame.top + frame.bottom) / 2;
    const halfH = ((frame.top - frame.bottom) / 2) * Math.cos(TILT);
    const halfW = halfH * (w / h);
    camera.left = -halfW;
    camera.right = halfW;
    camera.top = halfH;
    camera.bottom = -halfH;
    camera.position.set(0, cy + Math.sin(TILT) * 800, Math.cos(TILT) * 800);
    camera.lookAt(0, cy, 0);
    camera.updateProjectionMatrix();
    u.viewH.value = h * renderer.getPixelRatio();

    const unitsPerPx = (2 * halfH) / h;
    for (const l of labels) {
      const lw = l.wPx * unitsPerPx;
      const lh = (l.hPx * unitsPerPx) / Math.cos(TILT);
      const edge = halfW - LABEL_MARGIN_PX * unitsPerPx;
      l.mesh.scale.set(lw, lh, 1);
      l.mesh.position.set(l.side * (edge - lw / 2), -l.cm + lh / 2 - 2 * unitsPerPx, 0.9);
    }
  }

  function update(): void {
    const s = story ? sampleAt(story, shown) : sampleDay(undefined);
    const total = s.clear + s.white;
    u.iceTop.value = 0;
    u.iceBottom.value = -total;
    u.iceThick.value = total;

    snow.visible = s.snow > 0.05;
    if (snow.visible) {
      snow.scale.set(WIDE, s.snow, DEPTH + FRONT * 2);
      snow.position.set(0, s.snow / 2, -DEPTH / 2 + FRONT);
      u.snowTop.value = s.snow;
    }

    const mid = total;
    range.visible = total > 0.05 && s.high - s.low > 0.3;
    if (range.visible) {
      const low = Math.min(s.low, mid - 0.05);
      const high = Math.max(s.high, mid + 0.05);
      u.low.value = low;
      u.mid.value = mid;
      u.high.value = high;
      range.scale.set(WIDE, high - low, 1);
      range.position.set(0, -(low + high) / 2, 0.6);
    }

    if (!meshes) return;
    let nClear = 0;
    let nWhite = 0;
    for (const sp of spansFor(layers, s)) {
      const h = Math.max(sp.top - sp.bottom, 1e-4);
      m4.makeScale(WIDE, h, DEPTH + FRONT * 2);
      m4.setPosition(0, (sp.top + sp.bottom) / 2, -DEPTH / 2 + FRONT);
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

  function tick(now: number): void {
    raf = 0;
    if (disposed) return;
    if (tween) {
      const k = (now - tween.start) / (tween.seconds * 1000);
      shown = tween.from + (tween.to - tween.from) * easeInOutCubic(k);
      if (k >= 1) {
        shown = tween.to;
        tween = null;
      }
    }
    update();
    renderer.render(scene, camera);
    if (tween) schedule();
  }

  function schedule(): void {
    if (!raf && !disposed) raf = requestAnimationFrame(tick);
  }

  function setDay(i: number): void {
    if (disposed) return;
    if (!story) {
      pendingDay = i;
      return;
    }
    const last = Math.max(0, story.days.length - 1);
    const to = Math.min(last, Math.max(0, Math.round(i)));
    const seconds = tweenSeconds(shown, to);
    if (seconds === 0 || prefersStill()) {
      tween = null;
      shown = to;
    } else {
      tween = { from: shown, to, start: performance.now(), seconds };
    }
    schedule();
  }

  function setStory(s: IceStory): void {
    if (disposed) return;
    story = s;
    layers = growthLayers(s);
    frame = frameFor(s, Object.values(THRESHOLDS_CM));
    buildLayers();
    applyFrame();
    shown = 0;
    tween = null;
    const start = pendingDay ?? startDayIndex(s);
    pendingDay = null;
    setDay(start);
  }

  function resize(): void {
    if (disposed) return;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    layoutCamera();
    schedule();
  }

  const onRestored = () => schedule();
  canvas.addEventListener('webglcontextrestored', onRestored);

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    canvas.removeEventListener('webglcontextrestored', onRestored);
    if (meshes) {
      meshes.clear.geometry.dispose();
      meshes.white.geometry.dispose();
      meshes.clear.dispose();
      meshes.white.dispose();
      meshes = null;
    }
    for (const l of labels) {
      const mat = l.mesh.material as THREE.MeshBasicMaterial;
      mat.map?.dispose();
      mat.dispose();
    }
    for (const g of lineGeos) g.dispose();
    lineMat.dispose();
    for (const mesh of [sky, water, snow, range]) (mesh.material as THREE.Material).dispose();
    clearMat.dispose();
    whiteMat.dispose();
    unitBox.dispose();
    unitPlane.dispose();
    scene.clear();
    renderer.dispose();
    story = null;
    layers = [];
  }

  applyFrame();
  resize();
  update();
  schedule();

  return { setStory, setDay, resize, dispose };
}
