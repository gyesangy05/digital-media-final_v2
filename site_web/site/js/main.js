// 진입점: 렌더러, 카메라, 루프, 품질 단계 (SPEC §1, §13, §14). 상태별 표현은 look/weather/trees
import { asset, readJSON, retry } from './loading.js';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { makeTrees } from './trees.js';
import { makeSection } from './section.js';
import { makeLook, edgeFade, fade } from './look.js';
import { makeWeather } from './weather.js';
import { makeTraffic } from './traffic.js';
import { state, on, step, goal, set } from './state.js';
import { initUI } from './ui.js';
import { initAudio, updateAudio } from './audio.js';

const LOW = matchMedia('(pointer:coarse)').matches || Math.min(innerWidth, innerHeight) < 700;
const DEBUG = new URLSearchParams(location.search).has('debug');
const box = document.getElementById('view');

const pct = document.getElementById('pct'), load = document.getElementById('load'), intro = document.getElementById('intro'), start = document.getElementById('start');
let failed = false;
function fail(message, err) {
  if (failed) return;
  failed = true;
  console.error(err);
  intro.classList.remove('done', 'fly');
  retry(start, message);
}
function createRenderer() {
  try { return new THREE.WebGLRenderer({ antialias: !LOW }); }
  catch (err) { fail('WebGL을 시작할 수 없습니다', err); }
}
const renderer = createRenderer();
if (renderer) await init();

async function init() {
  renderer.setPixelRatio(Math.min(devicePixelRatio, LOW ? 1.5 : 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.info.autoReset = false;
  box.append(renderer.domElement);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog('#cfd6d4', 250, 900);
  const cam = new THREE.PerspectiveCamera(40, 1, 0.5, 3000);
  // 지도식 조작(참고 사이트처럼): 끌기 = 둘러보기(이동), 오른쪽 끌기·두 손가락 = 회전, 휠 = 커서 쪽으로 확대
  const ctl = new MapControls(cam, renderer.domElement);
  Object.assign(ctl, { enableDamping: true, dampingFactor: 0.07, zoomToCursor: true, minDistance: 5, maxDistance: 700, maxPolarAngle: Math.PI * 0.48 });
  let dragging = false;
  ctl.addEventListener('start', () => { dragging = true; tween = null; });
  ctl.addEventListener('end', () => { dragging = false; });

  // 휠 확대(참고 사이트 coloniazacamil.com처럼): 커서가 가리키는 땅 쪽으로 관성 있게 다가가고,
  // 가까울수록 시선이 낮게 눕고 멀수록 내려다봄. 각도는 변화량만 더해 우클릭으로 정한 각도는 유지
  let zoomLeft = 0;
  const anchor = new THREE.Vector3(), ray = new THREE.Raycaster(), ground = new THREE.Plane(), sph = new THREE.Spherical(), off = new THREE.Vector3();
  const tiltAt = d => THREE.MathUtils.lerp(1.3, 0.85, THREE.MathUtils.clamp(Math.log(d / 15) / Math.log(400 / 15), 0, 1));
  box.addEventListener('wheel', e => {                       // 부모에서 먼저 가로채 MapControls의 즉시 확대를 막음
    if (state.mode === 'section') return;     // 단면은 중심 고정 휠
    e.preventDefault(); e.stopPropagation();
    if (!ctl.enabled) return;
    tween = null;
    const r = renderer.domElement.getBoundingClientRect();
    ray.setFromCamera({ x: (e.clientX - r.left) / r.width * 2 - 1, y: 1 - (e.clientY - r.top) / r.height * 2 }, cam);
    ground.set(cam.up, -ctl.target.y);
    if (!ray.ray.intersectPlane(ground, anchor) || anchor.distanceTo(cam.position) > 1500) anchor.copy(ctl.target);
    zoomLeft = THREE.MathUtils.clamp(zoomLeft + e.deltaY * (e.deltaMode ? 33 : 1) * 0.0015, -1.2, 1.2);
  }, { capture: true, passive: false });
  function glide(dt) {
    if (Math.abs(zoomLeft) < 0.001) return;
    const part = zoomLeft * Math.min(1, dt * 7); zoomLeft -= part;
    const d = cam.position.distanceTo(ctl.target), nd = THREE.MathUtils.clamp(d * Math.exp(part), ctl.minDistance, ctl.maxDistance), f = nd / d;
    cam.position.sub(anchor).multiplyScalar(f).add(anchor);
    ctl.target.sub(anchor).multiplyScalar(f).add(anchor);
    sph.setFromVector3(off.subVectors(cam.position, ctl.target));
    sph.phi = THREE.MathUtils.clamp(sph.phi + tiltAt(nd) - tiltAt(d), 0.1, ctl.maxPolarAngle);
    cam.position.copy(ctl.target).add(off.setFromSpherical(sph));
  }

  // 커서를 따라다니는 원 (마우스만)
  const ring = document.getElementById('ring');
  renderer.domElement.addEventListener('pointermove', e => { ring.hidden = e.pointerType !== 'mouse'; ring.style.translate = `${e.clientX}px ${e.clientY}px`; });
  renderer.domElement.addEventListener('pointerleave', () => { ring.hidden = true; });
  renderer.domElement.addEventListener('pointerdown', () => ring.classList.add('down'));
  for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, () => ring.classList.remove('down'));

  const hemi = new THREE.HemisphereLight('#eef3f6', '#8a8274', 1.1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#fff1dc', 2.2);
  sun.castShadow = true;
  const SH = 160;                                  // 그림자 범위(m), 카메라 target을 따라다님
  sun.shadow.mapSize.setScalar(LOW ? 1024 : 2048);
  Object.assign(sun.shadow.camera, { left: -SH / 2, right: SH / 2, top: SH / 2, bottom: -SH / 2, near: 1, far: 600 });
  sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.05;
  scene.add(sun, sun.target);

  // ---- 데이터 ----
  const gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);   // 모델은 gltfpack(meshopt)으로 압축
  const model = (file, progress) => asset(file, () => gltf.loadAsync('assets/model/' + file, progress));
  const failedAsset = err => fail(err.file + ' 로딩 실패', err);
  const city = model('jinheung.glb', e => {
    if (!failed && e.total) pct.textContent = Math.round(e.loaded / e.total * 100) + '%';
  }).catch(failedAsset);
  const data = await Promise.all([
    readJSON('paths.json'),
    ...['vehicles', 'people', 'tree'].map(n => model(n + '.glb')),
  ]).catch(failedAsset);
  if (failed) return;
  const [paths, vehGltf, pplGltf, treeGltf] = data;
  const trees = paths.trees.map(p => new THREE.Vector3(...p));
  const R = paths.bounds.r;
  const center = trees.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(1 / trees.length);
  { // 가로수 줄의 양 끝 = 가장자리 흐림의 기준 선분 (주축 방향으로 가장 먼 두 그루)
    let best = 0;
    for (const p of trees) for (const q of trees) { const d = p.distanceToSquared(q); if (d > best) { best = d; fade.uFadeA.value.copy(p); fade.uFadeB.value.copy(q); } }
  }
  const look = makeLook({ renderer, scene, cam, hemi, sun, low: LOW });
  const treeSet = makeTrees(scene, trees, treeGltf);
  const traffic = makeTraffic(scene, paths, LOW, vehGltf, pplGltf);
  const weather = makeWeather({ scene, renderer, cam, trees, low: LOW });
  const patchFade = o => o.material && [].concat(o.material).forEach(edgeFade);
  scene.traverse(patchFade);
  on((s, patch) => { if ('weather' in patch || 'time' in patch) weather.setEnv(goal()); });
  initUI(); initAudio();

  // ---- 모델 ----
  // 실제 장면 패스와 같은 출력 색 공간과 조명으로 컴파일. 비동기 대기 전 타깃 복구.
  function compile(object) {
    const previous = renderer.getRenderTarget();
    try {
      renderer.setRenderTarget(look.composer.readBuffer);
      if (renderer.compileAsync) return renderer.compileAsync(object, cam, scene);
      renderer.compile(object, cam, scene);
    } finally {
      renderer.setRenderTarget(previous);
    }
  }
  const idle = () => new Promise(resolve => requestAnimationFrame(() => {
    if (window.requestIdleCallback) window.requestIdleCallback(resolve, { timeout: 250 });
    else setTimeout(resolve, 0);
  }));
  let warming = false;
  async function warmModes() {
    if (warming) return;
    warming = true;
    for (const task of [
      () => section.warm(compile, idle),
      look.warmBloom,
      () => compile(weather.water()),
      () => compile(weather.rain),
      () => compile(treeSet.pulse),
    ]) {
      await idle();
      try { await task(); } catch (err) { console.warn('예열 생략', err); }
    }
  }
  // 인트로(F1.1): 알약 창 안에서 3D가 천천히 돎 → 시작하면 창이 화면 전체로 커지고, 조작 안내 뒤 전경으로
  let introOn = true, orbit = 0;
  const guide = document.getElementById('guide');
  start.onclick = () => {
    warmModes();
    intro.classList.add('fly');
    setTimeout(() => { intro.classList.add('done'); introOn = false; ctl.enabled = true; goView('air', 2); guide.hidden = false; }, 900);
    const close = () => { guide.classList.add('done'); setTimeout(() => guide.hidden = true, 600); };
    setTimeout(close, 4200); guide.onclick = close;
  };
  ctl.enabled = false;
  let compiling = false;
  city.then(async g => {
    if (!g) return;
    const hsl = {};
    g.scene.traverse(o => {
      if (!o.isMesh) return;
      const name = o.name, m = o.material, kind = m.userData.kind;
      // 그림풍: 채도 0.85배, 밝기 살짝 올림, 유리 외에는 거칠게
      if (!m.map) { m.color.getHSL(hsl); m.color.setHSL(hsl.h, hsl.s * 0.85, Math.min(1, hsl.l * 1.08 + 0.02)); }
      if (kind !== 'glass') m.roughness = Math.max(m.roughness, 0.8);
      if (m.map) m.map.anisotropy = 4;
      const ground = name.startsWith('ground_') || name.startsWith('mark');
      o.receiveShadow = true;
      o.castShadow = !ground;
      if (ground) { m.side = THREE.FrontSide; m.polygonOffset = name.startsWith('mark'); m.polygonOffsetFactor = -1; }
    });
    scene.add(g.scene);
    { const b = new THREE.Box3();                             // 모델 지면 범위 = 가장자리 흐림의 바깥 경계
      g.scene.traverse(o => { if (o.name.startsWith('far_ground')) b.expandByObject(o); });
      if (!b.isEmpty()) fade.uBox.value.set(b.min.x, b.min.z, b.max.x, b.max.z); }
    look.attach(g.scene); weather.attach(g.scene); traffic.attach(g.scene); weather.setEnv(goal());
    scene.traverse(patchFade);
    compiling = true;
    try {
      // 가려진 수면과 파동 등은 첫 장면에서 제외. 실제 부모와 가시성은 그대로 둔다.
      const visible = new THREE.Group();
      scene.traverseVisible(o => { if (o.material) visible.children.push(o); });
      await compile(visible);
    } catch (err) { console.warn('초기 예열 생략', err); }
    finally { compiling = false; }
    start.disabled = false; load.textContent = '시작하기'; start.focus();
    if (!introOn) warmModes();
  });
  if (new URLSearchParams(location.search).has('skip')) { intro.classList.add('done'); introOn = false; ctl.enabled = true; }

  // ---- 시점 (F2.3) ----
  const VIEWS = {
    air: () => [center.clone().add(new THREE.Vector3(-230, 210, 230)), center.clone()],
    s5:  () => [new THREE.Vector3(-36, 32, 13), new THREE.Vector3(0, 17, 0)],   // 도로 축(서→동)을 따라 내려다봄
    top: () => [center.clone().add(new THREE.Vector3(0, 650, 1)), center.clone()],   // 가장자리 흐림까지 한 화면에
  };
  let tween = null;
  const section = makeSection(scene, cam, ctl, renderer.domElement, trees, treeSet, paths.lanes, () => {
    tween = null; zoomLeft = 0; dragging = false;
  });
  function goView(k, dur = 1.2) {
    const [p, t] = VIEWS[k]();
    tween = { p0: cam.position.clone(), t0: ctl.target.clone(), p, t, s: performance.now(), d: dur * 1000 };
    document.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-pressed', b.dataset.view === k));
  }
  document.querySelectorAll('[data-view]').forEach(b => b.onclick = () => goView(b.dataset.view));
  const zoom = f => { tween = null; anchor.copy(ctl.target); zoomLeft = Math.log(f); };   // 버튼도 휠과 같은 움직임
  document.getElementById('zin').onclick = () => zoom(0.75);
  document.getElementById('zout').onclick = () => zoom(1.33);
  document.getElementById('north').onclick = () => {          // 카메라를 target 남쪽(+z)으로 돌려 북쪽이 화면 위로
    const d = cam.position.clone().sub(ctl.target), h = Math.hypot(d.x, d.z);
    tween = { theta: Math.atan2(d.x, d.z), h, y: d.y, t: ctl.target.clone(), s: performance.now(), d: 800 };
  };
  document.getElementById('shot').onclick = () => {           // preserveDrawingBuffer 없이: 다시 그린 직후 같은 작업 안에서 캡처
    look.composer.render();
    renderer.domElement.toBlob(b => {
      const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(b), download: `진흥로2060_${state.weather}_${state.time}.png` });
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
  };
  { const [p, t] = VIEWS.air(); cam.position.copy(p); ctl.target.copy(t); }

  // ---- 이동 범위 (F2.2): target은 가장 가까운 가로수에서 R 안. 끄는 중엔 넘을수록 무거워지고(최대 ~S m), 놓으면 부드럽게 돌아옴 ----
  const tmp = new THREE.Vector3(), S = 30;
  const soft = (over, dt) => dragging ? S * (1 - Math.exp(-over / S)) : over * Math.exp(-dt * 3);
  function clampTarget(dt) {
    const t = ctl.target; let best = null, bd = Infinity;
    for (const p of trees) { const d = (p.x - t.x) ** 2 + (p.z - t.z) ** 2; if (d < bd) { bd = d; best = p; } }
    bd = Math.sqrt(bd);
    const fix = tmp.set(0, 0, 0);
    if (bd > R) fix.set(t.x - best.x, 0, t.z - best.z).multiplyScalar((R + soft(bd - R, dt)) / bd - 1);
    const lo = best.y - 5, hi = best.y + 60;
    if (t.y < lo) fix.y = lo - soft(lo - t.y, dt) - t.y;
    if (t.y > hi) fix.y = hi + soft(t.y - hi, dt) - t.y;
    if (fix.lengthSq() > 1e-8) { t.add(fix); cam.position.add(fix); }
  }

  // ---- 루프 ----
  const size = () => {
    const w = box.clientWidth, h = box.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false); look.setSize(w, h);
    cam.aspect = w / h; cam.updateProjectionMatrix();
    section.resize();
  };
  new ResizeObserver(size).observe(box); size();
  const dbg = document.getElementById('debug'); dbg.hidden = !DEBUG;
  if (DEBUG) Object.assign(window, { ctl, cam, trees, state, scene, traffic });
  let frames = 0, last = performance.now(), slowN = 0, slowT = performance.now(), prev = performance.now();
  renderer.setAnimationLoop(now => {
    if (compiling) return;
    const dt = Math.min(0.1, (now - prev) / 1000); prev = now;
    if (introOn) {                                            // 인트로 창 안의 느린 회전
      orbit += dt * 0.06;
      ctl.target.copy(center); cam.position.set(center.x + Math.cos(orbit) * 240, center.y + 150, center.z + Math.sin(orbit) * 240); cam.lookAt(center);
    }
    if (tween) {
      const k = Math.min(1, (now - tween.s) / tween.d), e = k * k * (3 - 2 * k);
      if (tween.theta !== undefined) {
        const angle = tween.theta * (1 - e);
        ctl.target.copy(tween.t);
        cam.position.set(tween.h * Math.sin(angle), tween.y, tween.h * Math.cos(angle)).add(ctl.target);
      } else {
        cam.position.lerpVectors(tween.p0, tween.p, e); ctl.target.lerpVectors(tween.t0, tween.t, e);
      }
      if (k === 1) tween = null;
    }
    section.tick(now);
    if (state.mode === 'section') section.update(now, dt);
    else if (!introOn) { if (!tween) glide(dt); else zoomLeft = 0; ctl.update(); if (!tween) clampTarget(dt); }
    const c = step(now), t = now / 1000;
    const detail = state.mode === 'section';
    look.update(c, t, ctl.target, detail); weather.update(c, t, ctl.target, detail);
    treeSet.update(c, t, ctl.target);
    if (!detail) traffic.update(c, t, state.traffic, ctl.target);
    updateAudio(c);
    sun.target.position.copy(ctl.target); sun.position.copy(ctl.target).addScaledVector(c.sunDir, 300);
    renderer.info.reset(); look.composer.render();
    // 품질 단계 자동 낮춤 (SPEC §14): 3초 평균 30fps 미만이면 픽셀 비율을 1로
    slowN++; if (now - slowT > 3000) { if (slowN / 3 < 30 && renderer.getPixelRatio() > 1) { renderer.setPixelRatio(1); size(); } slowN = 0; slowT = now; }
    if (DEBUG && ++frames && now - last > 500) {
      dbg.textContent = `fps ${Math.round(frames * 1000 / (now - last))}\ndraw ${renderer.info.render.calls}\ntri ${renderer.info.render.triangles}\n${LOW ? 'low' : 'high'}`;
      frames = 0; last = now;
    }
  });
  window.addEventListener('keydown', e => {
    if (e.code === 'KeyE' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !introOn &&
        !document.getElementById('info').open && !e.target.isContentEditable &&
        !e.target.closest('input,textarea,select,[role="textbox"]')) section.egg();
    if (e.key === 'Escape' && !document.getElementById('info').open) { tween = null; section.exit(); }
    if (state.mode === 'section') return;
    if (e.code === 'Space' && !e.target.closest('button,input')) { e.preventDefault(); set({ traffic: !state.traffic }); }   // F7.1
  });
}
