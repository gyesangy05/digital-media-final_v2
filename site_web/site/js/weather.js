// 비, 물, 젖은 노면, 균열, 온도 경고, 쿨링 포그 (SPEC §6)
import * as THREE from 'three';
import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js';
import { edgeFade, skyShader } from './look.js';

// ---- 비: 카메라(또는 시점 중심)를 감싼 상자 안에서 떨어지는 줄기. 상자가 따라다녀서 어디서 봐도 화면에 비가 보임 ----
function rainLayer(count, box, len, width, alpha) {
  const geo = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1));
  const seed = new Float32Array(count * 4);
  for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
  geo.instanceCount = count;
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uC: { value: new THREE.Vector3() }, uBox: { value: box }, uOp: { value: 0 },
      uLen: { value: len }, uW: { value: width }, uA: { value: alpha }, uCol: { value: new THREE.Color('#e4ecf2') } },
    vertexShader: `
      attribute vec4 aSeed; uniform float uTime, uBox, uLen, uW; uniform vec3 uC; varying float vA, vY;
      void main(){
        vec3 vel = vec3(2.2, -16. * (.8 + .4 * aSeed.w), 1.1);
        vec3 lo = uC - uBox * .5;
        vec3 p = mod(aSeed.xyz * uBox + vel * uTime - lo, uBox) + lo;
        vec3 dir = normalize(vel), view = normalize(cameraPosition - p);
        vec3 side = normalize(cross(dir, view));
        vec3 wp = p + dir * position.y * uLen + side * position.x * uW;
        float dist = length(p - cameraPosition);
        vY = position.y;                                       // 줄기 양끝 흐림은 픽셀 단계에서(꼭짓점은 모두 양끝이라)
        vA = smoothstep(.6, 2.5, dist) * (1. - smoothstep(uBox * .3, uBox * .5, length(p - uC)));
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.);
      }`,
    fragmentShader: `uniform float uOp, uA; uniform vec3 uCol; varying float vA, vY; void main(){ gl_FragColor = vec4(uCol, uOp * uA * vA * (1. - abs(vY * 2.))); }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,   // 빌보드 방향이 뒤집혀도 보이게
  });
  const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; m.renderOrder = 10;
  return m;
}

// ---- 물결 노멀맵 ----
function rippleNormal() {
  const S = 128, d = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const a = 2 * Math.PI / S, nx = Math.cos(x * a * 3 + Math.sin(y * a * 2) * 2) * 0.5, ny = Math.cos(y * a * 4 + Math.sin(x * a * 3)) * 0.5;
    const v = new THREE.Vector3(nx, ny, 2).normalize(), i = (y * S + x) * 4;
    d[i] = (v.x * .5 + .5) * 255; d[i + 1] = (v.y * .5 + .5) * 255; d[i + 2] = (v.z * .5 + .5) * 255; d[i + 3] = 255;
  }
  const t = new THREE.DataTexture(d, S, S); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(0.15, 0.15); t.needsUpdate = true;
  return t;
}

// ---- 균열 텍스처: 비틀린 보로노이 경계 = 아스팔트 거북등 균열. 가운데 촘촘, 가장자리로 갈수록 끊기며 사라짐 ----
function* crackTexture(seed) {
  const S = 512, rnd = (() => { let a = seed * 9973 + 7; return () => ((a = (a * 16807) % 2147483647) / 2147483647); })();
  const h = (x, y) => { const v = Math.sin(x * 127.1 + y * 311.7 + seed * 17.3) * 43758.5453; return v - Math.floor(v); };
  const noise = (x, y) => {                                     // 값 노이즈 0~1
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = h(xi, yi), b = h(xi + 1, yi), c = h(xi, yi + 1), d = h(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  const N = 9, cell = S / N, pts = [];                          // 흔들린 격자점 (한 칸 ≈ 1.5m)
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) pts.push([(i + .15 + rnd() * .7) * cell, (j + .15 + rnd() * .7) * cell]);
  const img = new ImageData(S, S), D = img.data;
  const lobes = Array.from({ length: 5 }, () => rnd() * 6.28);  // 불규칙한 외곽
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    if (!x) yield;
    const dx = x / S - .5, dy = y / S - .5, ang = Math.atan2(dy, dx);
    const R = .36 + .08 * lobes.reduce((a, l, n) => a + Math.sin(ang * (n + 1) + l) / (n + 1), 0);
    const mask = Math.max(0, 1 - Math.hypot(dx, dy) / R);
    const o = (y * S + x) * 4;
    D[o] = 26; D[o + 1] = 18; D[o + 2] = 12;
    if (!mask) continue;
    const wx = x + (noise(x / 40, y / 40) - .5) * 26 + (noise(x / 9, y / 9) - .5) * 5;   // 선을 구불구불하게
    const wy = y + (noise(x / 40 + 9, y / 40) - .5) * 26 + (noise(x / 9 + 9, y / 9) - .5) * 5;
    let d1 = 1e9, d2 = 1e9, i1 = 0, i2 = 0;
    const ci = Math.floor(wx / cell), cj = Math.floor(wy / cell);
    for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
      const ii = ci + di, jj = cj + dj; if (ii < 0 || jj < 0 || ii >= N || jj >= N) continue;
      const k = jj * N + ii, p = pts[k], d = Math.hypot(wx - p[0], wy - p[1]);
      if (d < d1) { d2 = d1; i2 = i1; d1 = d; i1 = k; } else if (d < d2) { d2 = d; i2 = k; }
    }
    const keep = h(Math.min(i1, i2), Math.max(i1, i2)) > .32 - mask * .6;               // 바깥쪽 경계는 많이 끊김
    const w = (2.5 + 5 * noise(x / 22, y / 22)) * (.35 + mask);                         // 굵기 변화
    const line = keep ? Math.min(1, 1.6 * Math.max(0, 1 - (d2 - d1) / w)) : 0;
    const stain = .12 * Math.min(1, mask * 2) * noise(x / 30 + 3, y / 30);              // 주변이 살짝 그을린 느낌
    const a = Math.min(1, line * Math.min(1, mask * 3) + stain);
    D[o + 3] = a * 255;
  }
  const c = document.createElement('canvas'); c.width = c.height = S; c.getContext('2d').putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

// ---- 쿨링 포그: 모든 가로수의 노즐에서 퍼지는 입자. 가로수 위치는 입자마다 속성으로 박아 둠 ----
function fogPoints(trees, per) {
  const n = trees.length * per, seed = new Float32Array(n * 4), tp = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < 4; j++) seed[i * 4 + j] = Math.random();
    const t = trees[Math.floor(i / per)]; tp[i * 3] = t.x; tp[i * 3 + 1] = t.y; tp[i * 3 + 2] = t.z;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(tp, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uSpray: { value: 0 }, uScale: { value: 600 }, uCol: { value: new THREE.Color('#f4f7f8') } },
    vertexShader: `
      attribute vec4 aSeed; uniform float uTime, uScale, uSpray; varying float vA;
      void main(){
        float life = fract(uTime * (.18 + .08 * aSeed.w) + aSeed.x), a = aSeed.y * 6.2832;
        vec3 o = vec3(cos(a), 0., sin(a));
        vec3 p = position + vec3(0., 6.1, 0.) + o * (1.5 + life * (2. + aSeed.z * 2.5)) + vec3(.6, -life * life * 4.2, .3) * life;
        vec4 mv = viewMatrix * vec4(p, 1.);
        gl_PointSize = (1.2 + life * 5.) * uScale / -mv.z;
        vA = uSpray * sin(life * 3.1416) * .12;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `uniform vec3 uCol; varying float vA;
      void main(){ float d = length(gl_PointCoord - .5); gl_FragColor = vec4(uCol, vA * (1. - smoothstep(.1, .5, d))); }`,
    transparent: true, depthWrite: false,
  });
  const p = new THREE.Points(geo, mat); p.frustumCulled = false; p.renderOrder = 9;
  return p;
}

// 한 번에 몇 행 또는 삼각형 묶음만 처리한다. 바쁜 프레임에도 최소 한 묶음은 진행.
function prepare(work) {
  function schedule() {
    if (window.requestIdleCallback) window.requestIdleCallback(run, { timeout: 50 });
    else setTimeout(run, 0);
  }
  function run(deadline) {
    const end = performance.now() + 4;
    do {
      if (work.next().done) return;
    } while (performance.now() < end && (!deadline || deadline.didTimeout || deadline.timeRemaining() > 1));
    schedule();
  }
  schedule();
}

// 원본 순서대로 투영 상자 또는 수직 광선과 XZ 범위가 겹치는 삼각형만 복사.
// 도로의 최대 반대각선은 15 * sqrt(2) / 2 < 11m. 다른 표면은 광선만 검사.
function* localMesh(src, p, radius) {
  const g = src.geometry, pos = g.attributes.position, idx = g.index.array;
  const ids = [], x0 = p.x - radius, x1 = p.x + radius, z0 = p.z - radius, z1 = p.z + radius;
  for (let i = 0; i < idx.length; i += 3) {
    if (i % 12288 === 0) yield;
    const a = idx[i], b = idx[i+1], c = idx[i+2];
    const x = pos.getX(a), y = pos.getX(b), z = pos.getX(c);
    if (Math.max(x,y,z) < x0 || Math.min(x,y,z) > x1) continue;
    const u = pos.getZ(a), v = pos.getZ(b), w = pos.getZ(c);
    if (Math.max(u,v,w) >= z0 && Math.min(u,v,w) <= z1) ids.push(a,b,c);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', pos);
  geo.setAttribute('normal', g.attributes.normal);
  geo.setIndex(ids);
  geo.boundingSphere = g.boundingSphere; // 전체 정점 재검사 방지
  return new THREE.Mesh(geo, src.material);
}

export function makeWeather({ scene, renderer, cam, trees, low }) {
  const near = rainLayer(low ? 2500 : 8000, 36, 1.1, 0.02, 0.55);     // 카메라 주변: 화면 앞을 지나는 비
  const far = rainLayer(low ? 2000 : 6000, 160, 3.2, 0.09, 0.5);       // 시점 중심 주변: 장면 속 비
  scene.add(near, far);
  const fog = fogPoints(trees, low ? 30 : 80); scene.add(fog);

  const warn = document.getElementById('warn');
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envSky = new THREE.Mesh(new THREE.SphereGeometry(10, 16, 8), new THREE.ShaderMaterial({ ...skyShader, uniforms: THREE.UniformsUtils.clone(skyShader.uniforms), side: THREE.BackSide }));
  envScene.add(envSky);
  let env = null, wetMats = [], waters = [], decals = null, readyAt = 0;
  const ripple = rippleNormal();

  function setEnv(g) {                       // 상태가 바뀔 때 하늘색으로 반사 환경 다시 만듦
    if (!waters.length && !wetMats.length) return;
    const { uTop, uBot } = envSky.material.uniforms;
    if (env && uTop.value.equals(g.skyTop) && uBot.value.equals(g.skyBot)) return;
    envSky.material.uniforms.uTop.value.copy(g.skyTop); envSky.material.uniforms.uBot.value.copy(g.skyBot);
    const old = env; env = pmrem.fromScene(envScene, 0.02);
    for (const w of wetMats) { w.m.envMap = env.texture; w.m.needsUpdate = true; }
    for (const w of waters) { w.material.envMap = env.texture; w.material.needsUpdate = true; }
    old && old.dispose();
  }

  function attach(model) {
    const byName = {};
    model.traverse(o => { if (o.isMesh) (byName[o.name.split('__')[0]] ||= []).push(o); });
    for (const o of [...(byName.ground_road || []), ...(byName.ground_walk || []), ...(byName.ground_terrain || []), ...(byName.ground_curb || []), ...(byName.mark || [])])
      wetMats.push({ get m() { return o.material; }, r: o.material.roughness, c: o.material.color.clone() });
    const water = (src, kind) => src.map(o => {
      const m = new THREE.Mesh(o.geometry, new THREE.MeshStandardMaterial({ color: kind === 'road' ? '#3c5054' : '#5a5543',
        roughness: 0.06, metalness: 0.15, transparent: true, opacity: kind === 'road' ? 0.8 : 0.9, normalMap: ripple,
        normalScale: new THREE.Vector2(0.25, 0.25), envMapIntensity: 1.2 }));
      m.userData.kind = kind; m.visible = false; m.renderOrder = 2; scene.add(m); return m;
    });
    waters = [...water(byName.ground_road || [], 'road'), ...water([...(byName.ground_walk || []), ...(byName.ground_terrain || [])], 'walk')];
    // 균열 데칼: 설치 지점 120m 안, 가로수 14m 안 차도 위 무작위 14곳
    const road = (byName.ground_road || [])[0];
    if (road) prepare(buildCracks(road, byName));
  }

  function* buildCracks(road, byName) {
    const pos = road.geometry.attributes.position, pick = [];
    for (let i = 0; i < pos.count; i += 3) {
      if (i % 768 === 0) yield;
      const x = pos.getX(i), z = pos.getZ(i);
      if (x * x + z * z > 120 * 120) continue;
      if (trees.some(t => (t.x - x) ** 2 + (t.z - z) ** 2 < 14 * 14)) pick.push(new THREE.Vector3(x, pos.getY(i), z));   // 본도로(가로수 옆)만
    }
    const mats = [];
    for (const k of [1, 2, 3]) {
      const mat = new THREE.MeshStandardMaterial({ map: yield* crackTexture(k), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, opacity: 0, roughness: 1 });
      edgeFade(mat);
      mats.push(mat);
    }
    const group = new THREE.Group();
    const used = [], ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0);
    const cover = [road, ...(byName.ground_walk || []), ...(byName.ground_curb || [])];
    for (const p of pick.sort(() => Math.random() - .5)) {          // 서로 15m 이상 떨어지게 14곳
      if (used.length >= 14) break;
      if (used.some(q => q.distanceToSquared(p) < 15 * 15)) continue;
      ray.set(new THREE.Vector3(p.x, p.y + 30, p.z), down);         // 위에서 봤을 때 차도 윗면인 곳만 (보도 밑·솔리드 옆면 제외)
      const local = [];
      for (const m of cover) local.push(yield* localMesh(m, p, m === road ? 11 : 0.001));
      const hit = ray.intersectObjects(local, false)[0];
      if (!hit || hit.object !== local[0] || Math.abs(hit.point.y - p.y) > 0.3) continue;
      used.push(p);
      const s = 8 + Math.random() * 7;
      yield;
      group.add(new THREE.Mesh(new DecalGeometry(local[0], p, new THREE.Euler(-Math.PI / 2, 0, Math.random() * 6.28), new THREE.Vector3(s, s * (.6 + Math.random() * .4), 1.2)), mats[used.length % 3]));
    }
    group.visible = false;
    readyAt = performance.now() / 1000;
    decals = group;
    scene.add(group);
  }

  function update(c, t, target, detail) {
    for (const [L, ctr] of [[near, cam.position], [far, target]]) {
      L.visible = c.rain > 0.01;
      Object.assign(L.material.uniforms.uTime, { value: t }); L.material.uniforms.uC.value.copy(ctr);
      L.material.uniforms.uOp.value = Math.min(1, c.rain) * (1 - 0.45 * c.night);   // 밤에는 빗줄기가 덜 하얗게
    }
    for (const w of wetMats) {
      w.m.roughness = THREE.MathUtils.lerp(w.r, 0.28, c.wet);
      w.m.color.copy(w.c).multiplyScalar(1 - 0.35 * c.wet);
      w.m.envMapIntensity = 0.7 * c.wet;
    }
    ripple.offset.set(t * 0.01, t * 0.013);
    for (const w of waters) {
      const lv = w.userData.kind === 'road' ? c.roadWater : c.walkWater;
      w.visible = lv > 0.01; w.position.y = lv;
    }
    if (decals) {
      const opacity = Math.min(c.crack, THREE.MathUtils.clamp(t - readyAt, 0, 1));
      decals.visible = opacity > 0.01;
      for (const d of decals.children) d.material.opacity = opacity;
    }
    warn.hidden = c.crack < 0.3; warn.style.opacity = c.crack;
    fog.visible = !detail && c.spray > 0.01 && c.treesOn > 0.5;
    fog.material.uniforms.uTime.value = t; fog.material.uniforms.uSpray.value = c.spray;
    fog.material.uniforms.uScale.value = renderer.domElement.height * 0.6;
  }
  return { attach, update, setEnv, rain: near, water: () => waters[0] };
}
