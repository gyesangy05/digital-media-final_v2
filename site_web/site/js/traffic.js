// 차 · 사람 · 신호 (SPEC §7). 경로는 paths.json의 lanes(우측통행, 중앙선 기준) / walks / crossings,
// 날씨별 배율은 state.js 프리셋(carSpeed, people, umbrella, gather, walkSpeed, sink)
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// 경로 = 점 목록 + 누적 거리. at(s) → 위치와 진행 방향
function track(pts) {
  const p = pts.map(q => new THREE.Vector3(...q)), L = [0];
  for (let i = 1; i < p.length; i++) L.push(L[i - 1] + p[i].distanceTo(p[i - 1]));
  const len = L[L.length - 1];
  function at(s, out, dir) {
    s = Math.max(0, Math.min(len, s));
    let lo = 1, hi = p.length - 1;                     // 이분 탐색
    while (lo < hi) { const m = (lo + hi) >> 1; if (L[m] < s) lo = m + 1; else hi = m; }
    const i = lo, k = (s - L[i - 1]) / (L[i] - L[i - 1] || 1);
    out.lerpVectors(p[i - 1], p[i], k); dir.subVectors(p[i], p[i - 1]).normalize();
  }
  return { len, at, p, L };
}

// ---- 모형: glb(assets/model/vehicles.glb, people.glb)의 노드 이름 = <모델>_<부위>. 길이 방향 = +z(glb의 앞 -Z를 돌림) ----
const M = a => a.length === 1 ? a[0] : mergeGeometries(a.map(g => g.index ? g.toNonIndexed() : g));
const FLIP = new THREE.Matrix4().makeRotationY(Math.PI);
// → { 모델: { 부위: [{ geo, color, at }] } }. 프리미티브마다 한 항목, geo는 모델 원점(차체·몸통 노드 위치) 기준, at = 노드 원점(다리면 엉덩이)
function pieces(gltf) {
  const root = gltf.scene, org = { umbrella: new THREE.Vector3() }, out = {};
  root.updateMatrixWorld(true);
  root.children.forEach(o => { const m = o.name.match(/^(.+)_(body|torso)$/); if (m) org[m[1]] = o.position.clone(); });
  root.traverse(o => {
    if (!o.isMesh) return;
    let n = o; while (n.parent !== root) n = n.parent;                 // 프리미티브가 여럿이면 노드 = 그룹
    const model = Object.keys(org).find(k => n.name === k || n.name.startsWith(k + '_'));
    if (!model) return;
    const p = org[model], part = n.name.slice(model.length + 1) || model;
    ((out[model] ??= {})[part] ??= []).push({
      geo: o.geometry.clone().applyMatrix4(o.matrixWorld).translate(-p.x, -p.y, -p.z).applyMatrix4(FLIP),
      color: o.material.color.clone(), at: n.position.clone().sub(p).applyMatrix4(FLIP) });
  });
  return out;
}
const PART = { body: 'paint', glass: 'glass', tire: 'dark', headlight: 'head', taillight: 'tail', cargo: 'cargo' };
const MODELS = [   // p = 차종 비율, cols = 차체 색 후보 (패널 그림처럼 밝은 회백색 위주)
  { name: 'sedan', p: 0.42, cols: ['#e1e0dc', '#e1e0dc', '#c4c5c2', '#d9d2c3', '#8b9196', '#5e6a73', '#a35c4c'], vmax: [10, 13] },
  { name: 'suv', p: 0.2, cols: ['#bfc0be', '#e4e2dc', '#6f777c', '#3f4a54'], vmax: [10, 13] },
  { name: 'taxi', p: 0.1, cols: ['#d6804a'], vmax: [10, 13] },
  { name: 'bus', p: 0.12, cols: ['#5078aa', '#4f8a6c'], vmax: [8, 10] },
  { name: 'truck', p: 0.16, cols: ['#e8e6e0', '#bcc4c8', '#6f8aa0'], vmax: [8, 11] },
];

// 사람 옷 색: 사람마다 아래 후보에서 고름 (첫 색 = 패널 그림의 색). 한 색만 남기면 모두 그 색이 됨
const SKIN = ['#d7af91', '#c89b78', '#e2bfa0', '#a8775a'], HAIR = ['#302928', '#1d1a18', '#4a3a2e', '#8a8580'];
const PEOPLE = {
  walk_man: { p: 0.6, hand: [-0.119, 1.601, 0.176],            // 우산 쥐는 손 (manifest.json umbrellaHandLocal, 앞을 돌린 값)
    color: { torso: 'top', leg_l: 'bottom', leg_r: 'bottom', head: 'skin', hair: 'hair' },
    pal: { top: ['#ecece8', '#c9d4d8', '#7d8f99', '#d9b26a', '#6f8f6a', '#b8695a'], bottom: ['#232326', '#3e4a5c', '#6b625a', '#8b8378'], skin: SKIN, hair: HAIR } },
  stand_woman: { p: 0.4, hand: [-0.189, 1.263, 0.158],
    color: { torso: 'top', legs: 'bottom', prop: 'bag', head: 'skin', hair: 'hair' },
    pal: { top: ['#eeece6', '#e3c7b8', '#c9d4d8', '#2d3a5f'], bottom: ['#788ca0', '#aa5537', '#4a4f57', '#c8bca6'], bag: ['#cdb48c', '#2f3438', '#8a5a44'], skin: SKIN, hair: HAIR } },
};

export function makeTraffic(scene, paths, low, vehGltf, pplGltf) {
  const lanes = paths.lanes.map(l => track(l.pts)), walks = paths.walks.map(w => track(w.pts));
  const trees = paths.trees.map(p => new THREE.Vector3(...p));
  const group = new THREE.Group(); group.name = 'traffic'; scene.add(group);
  const rnd = (a, b) => a + Math.random() * (b - a), pick = a => a[Math.floor(Math.random() * a.length)];
  const std = o => new THREE.MeshStandardMaterial(o);
  const MAT = {
    paint: std({ roughness: 0.35, metalness: 0.3 }), glass: std({ color: '#1c262d', roughness: 0.1, metalness: 0.6 }),
    dark: std({ color: '#1b1c1d', roughness: 0.8 }), cargo: std({ color: '#e7e4dc', roughness: 0.7 }),
    head: std({ color: '#fff7e0', emissive: '#fff1cc', emissiveIntensity: 0.3 }), tail: std({ color: '#7a1410', emissive: '#ff2a1a', emissiveIntensity: 0.3 }),
  };

  // ---- 신호: 횡단보도마다 주기 40초(녹 24 · 황 3 · 적 13), 위상은 횡단보도별로 다르게 ----
  const CYCLE = 40, GREEN = 24, YELLOW = 3;
  // 40m 안의 횡단보도끼리 = 한 교차로 → 같은 신호 위상
  const lights = paths.crossings.map(([x, z, r]) => ({ x, z, r, grp: null }));
  let ng = 0;
  for (const L of lights) if (!L.grp) {
    const g = { off: (ng++ * 13.7) % CYCLE }, todo = [L]; L.grp = g;
    while (todo.length) { const a = todo.pop(); for (const b of lights) if (!b.grp && Math.hypot(a.x - b.x, a.z - b.z) < 40) { b.grp = g; todo.push(b); } }
  }
  for (const L of lights) L.off = L.grp.off;
  const phase = (L, t) => { const k = (t + L.off) % CYCLE; return k < GREEN ? 0 : k < GREEN + YELLOW ? 1 : 2; };   // 0 녹 1 황 2 적
  // 차선마다 정지선: 횡단보도 원 안에서 중심에 가장 가까운 지점(= 횡단보도 한가운데)의 4.5m 앞
  // (원 가장자리를 쓰면 바깥 차로는 횡단보도 위에서 섬)
  const stops = lanes.map(T => {
    const out = [];
    for (const L of lights) {
      let best = null;
      const flush = () => { if (best) out.push({ s: best.s - 4.5, L }); best = null; };
      T.p.forEach((q, i) => {
        const d = Math.hypot(q.x - L.x, q.z - L.z);
        if (d < L.r) { if (!best || d < best.d) best = { d, s: T.L[i] }; } else flush();
      });
      flush();
    }
    out.sort((a, b) => a.s - b.s);
    return out.filter((st, i) => !out.slice(0, i).some(o => o.L.grp === st.L.grp && st.s - o.s < 60));   // 교차로 출구 쪽 횡단보도에선 다시 서지 않음
  });

  // 신호 등화: 모델의 신호기 등(signal_r/y/g 메쉬)을 머리(head)별로 묶어 꼭짓점 색으로 켜고 끔.
  // 머리가 도로 축을 바라보면 가까운 횡단보도 묶음의 차량 위상, 가로지르는 방향(보행등·옆길)이면 반대 위상
  const LIT = { signal_r: [2, '#ff3b2f'], signal_y: [1, '#ffb21a'], signal_g: [0, '#2bd96b'] };
  const heads = [];
  function roadDir(x, z) {
    let best = null, bd = Infinity;
    for (const T of lanes) T.p.forEach((q, i) => {
      const d = (q.x - x) ** 2 + (q.z - z) ** 2;
      if (d < bd && i) { bd = d; best = [q.x - T.p[i - 1].x, q.z - T.p[i - 1].z]; }
    });
    const n = Math.hypot(...best) || 1;
    return [best[0] / n, best[1] / n];
  }
  function attach(model) {
    model.traverse(o => {
      const key = o.isMesh && o.name.slice(0, 8);
      if (!LIT[key]) return;
      const P = o.geometry.attributes.position, list = [];
      for (let i = 0; i < P.count; i++) {
        const x = P.getX(i), y = P.getY(i), z = P.getZ(i);
        let h = list.find(h => Math.hypot(h.x - x, h.y - y, h.z - z) < 0.6);
        if (!h) list.push(h = { x, y, z, v: [] });
        h.v.push(i);
      }
      const col = new THREE.BufferAttribute(new Float32Array(P.count * 3), 3);
      o.geometry.setAttribute('color', col);
      o.material = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, side: THREE.DoubleSide });
      o.castShadow = false;
      const on = new THREE.Color(LIT[key][1]), off = on.clone().multiplyScalar(0.1);
      for (const h of list) {
        const L = lights.reduce((a, b) => Math.hypot(b.x - h.x, b.z - h.z) < Math.hypot(a.x - h.x, a.z - h.z) ? b : a);
        // 바라보는 방향 = 등 모양이 가장 납작한 수평 방향 (옆면 법선이 섞여 있어 법선은 못 씀)
        const cx = h.v.reduce((a, i) => a + P.getX(i), 0) / h.v.length, cz = h.v.reduce((a, i) => a + P.getZ(i), 0) / h.v.length;
        let xx = 0, zz = 0, xz = 0;
        for (const i of h.v) { const a = P.getX(i) - cx, b = P.getZ(i) - cz; xx += a * a; zz += b * b; xz += a * b; }
        const wide = 0.5 * Math.atan2(2 * xz, xx - zz), [dx, dz] = roadDir(h.x, h.z);
        heads.push({ L, col, v: h.v, on, off, when: LIT[key][0], along: Math.abs(-Math.sin(wide) * dx + Math.cos(wide) * dz) > 0.7, lit: null });
      }
    });
    light(0);
  }
  function light(t) {
    for (const h of heads) {
      let ph = phase(h.L, t);
      if (!h.along) ph = ph === 2 ? 0 : 2;
      const lit = ph === h.when;
      if (lit === h.lit) continue;
      h.lit = lit; const c = lit ? h.on : h.off;
      for (const i of h.v) h.col.setXYZ(i, c.r, c.g, c.b);
      h.col.needsUpdate = true;
    }
  }

  // 횡단보도가 없는 서쪽 접속부의 교차점 두 곳: 신호를 만들지 않고 겹치는 두 흐름이 번갈아 지남.
  //  ① 남북 도로 × 접속부 줄기  ② 남측 서행 차로 × 본도로 동행 차로 (교통섬 북서쪽에서 비스듬히 가로지름)
  // 차는 입구에서 지나갈 교차점을 한꺼번에 배정받음(배정 전엔 아무것도 점유하지 않음 → 서로 물고 기다리는 교착 없음).
  // 8초 넘게 기다린 차가 있으면 상대 흐름의 새 배정을 막아 차례를 넘김
  const way = lanes.map((T, i) => paths.lanes[i].road === 'west' ? 'ns' : T.p[T.p.length - 1].x > T.p[0].x ? 'east' : 'west');
  const crossingsW = [
    { x0: -188, x1: -150, z0: 55, z1: 112, group: i => way[i] === 'ns' ? 'ns' : 'stem' },
    { x0: -130, x1: -84, z0: 38, z1: 72, group: i => {
      const r = paths.lanes[i].road;
      return r === 'main' && way[i] === 'east' ? 'main' : r === 'south' && way[i] === 'west' ? 'south' : null; } },
  ];
  const zones = lanes.map((T, li) => {
    const list = [];
    crossingsW.forEach((J, r) => {
      const g = J.group(li);
      if (!g) return;
      const inside = T.p.map((q, i) => q.x > J.x0 && q.x < J.x1 && q.z > J.z0 && q.z < J.z1 ? i : -1).filter(i => i >= 0);
      if (inside.length) list.push({ r, g, a: T.L[inside[0]], b: T.L[inside[inside.length - 1]] });
    });
    return list.length ? { list, a: Math.min(...list.map(z => z.a)), b: Math.max(...list.map(z => z.b)) } : null;
  });
  const held = crossingsW.map(() => new Set()), ask = [], push = new Set();
  const starved = crossingsW.map(() => null);
  function reserve(dt) {
    for (const groups of held) groups.clear();
    ask.length = 0; push.clear(); starved.fill(null);
    const hold = k => { for (const z of zones[k.li].list) if (k.s - k.len / 2 < z.b) held[z.r].add(z.g); };
    for (const k of cars) {
      const Z = zones[k.li];
      if (!Z || k.held || k.s - k.len / 2 > Z.b) { k.grant = false; k.wait = 0; continue; }
      if (!k.grant) continue;
      hold(k);
      // 배정받은 차가 배정 못 받은 앞차들 뒤에 섰으면 그 줄 전체를 먼저 통과시킴
      if (k.v < 0.5) for (let o = k.lead, n = 0; o && !o.grant && n < 30; o = o.lead, n++) push.add(o);
    }
    for (const k of cars) {
      const Z = zones[k.li];
      if (Z && !k.held && !k.grant && k.s - k.len / 2 <= Z.b && (push.has(k) || Z.a - k.s - k.len / 2 < 15)) ask.push(k);
    }
    ask.sort((a, b) => push.has(b) - push.has(a) || b.wait - a.wait);
    for (const k of ask) {
      const Z = zones[k.li];
      // 나갈 길이 막힌 차(교차점 안에서 앞차 뒤에 서게 될 차)는 들여보내지 않음
      const o = k.lead, blocked = !push.has(k) && o && o.v < 0.5 && o.pos.distanceTo(k.pos) < Z.b - k.s + k.len + o.len / 2;
      const ok = !blocked && Z.list.every(z => (!held[z.r].size || (held[z.r].size === 1 && held[z.r].has(z.g))) && (push.has(k) || !starved[z.r] || starved[z.r] === z.g));
      if (ok) { k.grant = true; k.wait = 0; hold(k); continue; }
      k.wait += dt;
      if (k.wait > 8) for (const z of Z.list) starved[z.r] ??= z.g;
    }
  }

  // ---- 차 ----
  const NC = low ? 30 : 80;
  const types = [];
  for (let n = 0; n < NC; n++) { let x = Math.random(), t = 0; while (x > MODELS[t].p && t < MODELS.length - 1) x -= MODELS[t++].p; types.push(t); }
  const V = pieces(vehGltf);
  const meshes = MODELS.map((md, t) => {
    const parts = {}, count = Math.max(1, types.filter(x => x === t).length), out = {}, b = new THREE.Box3();
    for (const k in V[md.name]) { parts[PART[k]] = M(V[md.name][k].map(e => e.geo)); parts[PART[k]].computeBoundingBox(); b.union(parts[PART[k]].boundingBox); }
    md.len = b.max.z - b.min.z;
    for (const k in parts) { const im = new THREE.InstancedMesh(parts[k], MAT[k], count); im.castShadow = k !== 'head' && k !== 'tail'; group.add(im); out[k] = im; }
    return out;
  });
  // 차로 길이에 비례해 나누고, 차로 안에서는 14m 이상 띄워 배치
  const laneLen = lanes.map(l => l.len), total = laneLen.reduce((a, b) => a + b, 0);
  const cars = [], idx = MODELS.map(() => 0);
  types.forEach(t => {
    const md = MODELS[t];
    for (let tries = 0; tries < 30; tries++) {
      let r = Math.random() * total, li = 0; while (r > laneLen[li]) r -= laneLen[li++];
      if (!(zones[li] && r + md.len > zones[li].a - 15 && r - md.len < zones[li].b) && cars.every(c => c.li !== li || Math.abs(c.s - r) > (c.len + md.len) / 2 + 10)) {
        const k = idx[t]++;
        cars.push({ age: 9, wait: 0, grant: false, t, k, li, s: r, v: 0, vmax: rnd(...md.vmax), len: md.len, pos: new THREE.Vector3(), dir: new THREE.Vector3() });
        meshes[t].paint.setColorAt(k, new THREE.Color(pick(md.cols)));
        return;
      }
    }
  });
  MODELS.forEach((_, t) => { for (const k in meshes[t]) meshes[t][k].count = idx[t]; });

  // ---- 비 올 때 바퀴 물보라 ----
  const NS = low ? 1500 : 6000, sp = new Float32Array(NS * 3).fill(-999), sv = new Float32Array(NS * 3), life = new Float32Array(NS);
  const dot = document.createElement('canvas'); dot.width = dot.height = 32;
  { const g = dot.getContext('2d'), r = g.createRadialGradient(16, 16, 0, 16, 16, 16); r.addColorStop(0, '#fff'); r.addColorStop(1, '#fff0'); g.fillStyle = r; g.fillRect(0, 0, 32, 32); }
  const spray = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(sp, 3)),
    new THREE.PointsMaterial({ color: '#cfdae2', size: 0.42, map: new THREE.CanvasTexture(dot), transparent: true, opacity: 0.6, depthWrite: false }));
  spray.frustumCulled = false; group.add(spray);
  let sn = 0, alive = 0;
  spray.visible = false;
  function splash(k, at, d, dt) {
    for (let n = Math.random() + k.v * dt * (low ? 8 : 24); n >= 1; n--) {
      const i = sn = (sn + 1) % NS, s = Math.random() < 0.5 ? -1 : 1, back = k.len * 0.34;
      sp[i * 3] = at.x - d.x * back - d.z * s * 0.85; sp[i * 3 + 1] = at.y + 0.1; sp[i * 3 + 2] = at.z - d.z * back + d.x * s * 0.85;
      sv[i * 3] = -d.x * k.v * rnd(0.1, 0.4) - d.z * s * rnd(0, 1.2); sv[i * 3 + 1] = rnd(0.6, 2.2); sv[i * 3 + 2] = -d.z * k.v * rnd(0.1, 0.4) + d.x * s * rnd(0, 1.2);
      if (life[i] <= 0) alive++;
      life[i] = rnd(0.3, 0.6);
    }
  }
  function moveSpray(dt) {
    if (!alive) return;
    for (let i = 0; i < NS; i++) {
      if (life[i] <= 0) continue;
      life[i] -= dt;
      if (life[i] <= 0) { alive--; sp[i * 3 + 1] = -999; continue; }
      sv[i * 3 + 1] -= 6 * dt;
      for (let j = 0; j < 3; j++) sp[i * 3 + j] += sv[i * 3 + j] * dt;
    }
    spray.visible = alive > 0;
    if (spray.visible) spray.geometry.attributes.position.needsUpdate = true;
  }

  // ---- 사람: 걷는 남자(다리를 엉덩이에서 흔듦)와 서 있는 여자(치마라 다리 통째) ----
  const NP = low ? 40 : 120, P = pieces(pplGltf);
  const choose = a => Math.random() < 0.4 ? a[0] : pick(a);              // 그림의 색이 자주 나오게
  const kinds = Array.from({ length: NP }, () => Math.random() < PEOPLE.walk_man.p ? 'walk_man' : 'stand_woman');
  const parts = {};                                                       // 종류 → [{ im, follow: base|L|R, key, towel }]
  for (const kind in PEOPLE) {
    const cfg = PEOPLE[kind], src = P[kind], count = Math.max(1, kinds.filter(x => x === kind).length);
    const hip = { L: src.leg_l?.[0].at, R: src.leg_r?.[0].at };
    parts[kind] = [];
    for (const part in src) src[part].forEach((e, i) => {
      // 신발 프리미티브 순서 = 왼쪽, 오른쪽 다리 (manifest.json shoePrimitives)
      const follow = part === 'leg_l' || (part === 'shoes' && hip.L && i === 0) ? 'L' : part === 'leg_r' || (part === 'shoes' && hip.R && i === 1) ? 'R' : 'base';
      const geo = follow === 'base' ? e.geo : e.geo.clone().translate(-hip[follow].x, -hip[follow].y, -hip[follow].z);
      const key = cfg.color[part], im = new THREE.InstancedMesh(geo, std({ color: key ? '#ffffff' : e.color, roughness: 0.85 }), count);
      im.castShadow = true; group.add(im);
      parts[kind].push({ im, follow, key, towel: kind === 'walk_man' && part === 'prop' && i === 1 });
    });
    cfg.hip = hip; cfg.at = new THREE.Vector3(...cfg.hand);
  }
  const umb = new THREE.InstancedMesh(P.umbrella.umbrella[0].geo, std({ roughness: 0.6, side: THREE.DoubleSide }), NP);
  umb.castShadow = true; umb.frustumCulled = false; group.add(umb);   // 첫 프레임엔 전부 숨김 → 경계구가 0으로 굳어 늘 잘려 보이지 않던 문제
  const pidx = { walk_man: 0, stand_woman: 0 };
  const UMB = ['#2f3438', '#3a5f8a', '#a8443a', '#e3d9c4', '#5b7d64'];
  const people = [];
  const walkTotal = walks.reduce((a, w) => a + w.len, 0);
  // 그늘 자리: 가로수에서 가장 가까운 보행 경로 지점까지 경로를 따라간 뒤 나무 쪽으로 최대 2m (차도로 질러가지 않게)
  function shade(tr) {
    let best = null, bd = 8;
    walks.forEach((w, wi) => w.p.forEach((q, i) => { const d = Math.hypot(q.x - tr.x, q.z - tr.z); if (d < bd) { bd = d; best = { wi, s: w.L[i], at: q }; } }));
    if (!best) return null;
    const k = Math.min(bd, rnd(0.5, 2)) / (bd || 1);
    best.home = new THREE.Vector3(best.at.x + (tr.x - best.at.x) * k + rnd(-0.7, 0.7), best.at.y, best.at.z + (tr.z - best.at.z) * k + rnd(-0.7, 0.7));
    return best;
  }
  for (let n = 0; n < NP; n++) {
    let r = Math.random() * walkTotal, wi = 0; while (r > walks[wi].len) r -= walks[wi++].len;
    const spot = Math.random() < 0.6 ? shade(pick(trees)) : null;       // 60%는 가로수 그늘로 모이는 사람
    if (spot) wi = spot.wi;
    people.push({ wi, s: rnd(0, walks[wi].len), d: Math.random() < 0.5 ? 1 : -1, v: rnd(0.8, 1.4), side: rnd(-0.6, 0.6),
      spot, g: 0, show: Math.random(), vis: 0, ph: rnd(0, 6.28), sc: rnd(0.92, 1.08) });
    const kind = kinds[n], k = pidx[kind]++, pal = PEOPLE[kind].pal, col = {};
    people[n].kind = kind; people[n].k = k;
    for (const key in pal) col[key] = new THREE.Color(choose(pal[key]));
    for (const pc of parts[kind]) if (pc.key) pc.im.setColorAt(k, col[pc.key]);
    umb.setColorAt(n, new THREE.Color(pick(UMB)));
  }

  const m = new THREE.Matrix4(), base = new THREE.Matrix4(), loc = new THREE.Matrix4(), q = new THREE.Quaternion(),
    sc = new THREE.Vector3(), pos = new THREE.Vector3(), dir = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0),
    side = new THREE.Vector3(), zero = new THREE.Matrix4().makeScale(0, 0, 0), rel = new THREE.Vector3();
  const yaw = d => q.setFromAxisAngle(up, Math.atan2(d.x, d.z));
  let lastT = 0;

  function update(c, t, on, target) {
    const dt = Math.max(0, Math.min(0.1, t - lastT)); lastT = t;
    group.visible = on;
    if (!on) return;                                   // 꺼지면 위치도 멈춤 (SPEC §7)

    light(t); reserve(dt);
    MAT.head.emissiveIntensity = 0.3 + 3 * c.night; MAT.tail.emissiveIntensity = 0.3 + 2 * c.night;

    // 차: 앞에 있는 차(옆 차로가 겹치는 구간 포함)와 정지 신호를 보고 속도를 정함
    for (const k of cars) lanes[k.li].at(k.s, k.pos, k.dir);
    for (const k of cars) {
      let gap = 1e9;
      k.lead = null;
      for (const o of cars) {
        if (o === k || o.held || way[o.li] !== way[k.li]) continue;
        rel.subVectors(o.pos, k.pos);
        const f = rel.x * k.dir.x + rel.z * k.dir.z;
        if (f <= 0 || f > 45 || Math.abs(rel.x * k.dir.z - rel.z * k.dir.x) > 2 || o.dir.dot(k.dir) < 0.5) continue;
        // 합류하는 차선에선 둘이 서로를 앞차로 볼 수 있음 → 더 뒤처진 쪽(같으면 순번이 뒤)만 양보해 교착 방지
        const g = -(rel.x * o.dir.x + rel.z * o.dir.z);
        if (g > 0 && Math.abs(rel.x * o.dir.z - rel.z * o.dir.x) <= 2 && (g > f || (g === f && cars.indexOf(o) > cars.indexOf(k)))) continue;
        const room = f - (o.len + k.len) / 2 - 2.5;
        if (room < gap) { gap = room; k.lead = o; }
      }
      for (const st of stops[k.li]) {
        const d = st.s - k.s - k.len / 2;
        if (d < -1 || d > 60) continue;
        const ph = phase(st.L, t);
        if (ph === 2 || (ph === 1 && d > k.v * 1.2)) gap = Math.min(gap, d);   // 황색인데 너무 가까우면 그냥 통과
        break;
      }
      // 교차점 배정을 받기 전에는 입구 앞에서 기다림
      const Z = zones[k.li];
      if (Z && !k.grant) {
        const d = Z.a - k.s - k.len / 2;
        if (d > -0.5 && d < 60) gap = Math.min(gap, Math.max(0, d));
      }
      const want = k.vmax * c.carSpeed * Math.max(0, Math.min(1, gap / 18));
      k.v += (want - k.v) * Math.min(1, dt * (want < k.v ? 3 : 1.2));       // 감속은 빠르게, 출발은 천천히
      if (gap <= 0) k.v = 0;
      k.s += k.v * dt;
      // 모델 가장자리 도로 끝 → 반대쪽 끝에서 다시 등장. 입구가 비어 있을 때만, 양 끝 15m에서는 서서히 작아지고 커짐
      // 그 입구가 막혀 있으면 같은 방향의 빈 차선에서 등장, 없으면 숨어서 기다림 (방향을 바꾸면 한쪽에 차가 몰림)
      k.held = false;
      if (k.s >= laneLen[k.li]) {
        const first = Math.floor(Math.random() * lanes.length);
        let li;
        for (let j = -1; j < lanes.length; j++) {
          const i = j < 0 ? k.li : (first + j) % lanes.length;
          if (way[i] !== way[k.li]) continue;
          lanes[i].at(0, pos, dir);
          if (cars.every(o => o === k || o.held || o.pos.distanceTo(pos) > (o.len + k.len) / 2 + 6)) { li = i; break; }
        }
        if (li === undefined) { k.s = laneLen[k.li]; k.held = true; }
        else { k.li = li; k.s = 0; k.age = 0; lanes[li].at(0, k.pos, k.dir); }
      }
      const len = laneLen[k.li];
      k.age += dt;                                  // 등장은 시간 기준(입구에서 기다려도 다 커짐), 퇴장은 위치 기준
      lanes[k.li].at(k.s, pos, dir); yaw(dir); pos.y -= c.sink;
      m.compose(pos, q, sc.setScalar(k.held ? 0 : Math.max(0, Math.min(1, k.age / 1.5, (len - k.s) / 15))));
      if (c.wet > 0.5 && k.v > 2 && target && pos.distanceTo(target) < 130) splash(k, pos, dir, dt);
      for (const p in meshes[k.t]) meshes[k.t][p].setMatrixAt(k.k, m);
    }
    for (const ms of meshes) for (const p in ms) ms[p].instanceMatrix.needsUpdate = true;
    moveSpray(dt);

    // 사람: 경로를 오가거나(폭염 낮) 가로수 그늘로 모임. 수가 줄 때는 멀리 있는 사람부터, 가까우면 천천히 작아짐
    const us = c.umbrella;
    umb.visible = us > 0.01;
    people.forEach((p, n) => {
      const w = walks[p.wi];
      p.g += ((p.spot ? c.gather : 0) - p.g) * Math.min(1, dt * 0.5);
      const step = p.v * c.walkSpeed * dt, going = p.g > 0.3, left = going ? p.spot.s - p.s : 0;
      let moving = 1;
      if (going) {
        if (Math.abs(left) > 0.05) p.d = Math.sign(left);
        p.s += Math.sign(left) * Math.min(Math.abs(left), step);
        moving = Math.min(1, Math.abs(left));
      } else {
        p.s += p.d * step;
        if (p.s < 0 || p.s > w.len) { p.d *= -1; p.s = Math.max(0, Math.min(w.len, p.s)); }
      }
      w.at(p.s, pos, dir); if (p.d < 0) dir.negate();
      pos.addScaledVector(side.set(-dir.z, 0, dir.x), p.side);
      if (p.spot && p.g > 0) pos.lerp(p.spot.home, p.g * Math.max(0, 1 - Math.abs(p.spot.s - p.s) / 4));
      const want = p.show < c.people ? 1 : 0;
      const far = target && pos.distanceTo(target) > 140;
      p.vis = far ? want : p.vis + (want - p.vis) * Math.min(1, dt * 0.8);
      const pp = parts[p.kind], cfg = PEOPLE[p.kind];
      if (p.vis < 0.02) { for (const pc of pp) pc.im.setMatrixAt(p.k, zero); if (umb.visible) umb.setMatrixAt(n, zero); return; }
      p.ph += p.v * c.walkSpeed * moving * dt * 5.5;
      const sw = Math.sin(p.ph) * 0.45 * moving * Math.min(1, c.walkSpeed * 2);
      yaw(dir);
      base.compose(pos.setY(pos.y + Math.abs(Math.cos(p.ph)) * 0.03 * moving), q, sc.setScalar(p.sc * p.vis));
      for (const pc of pp) {
        if (pc.towel && us > 0.01) pc.im.setMatrixAt(p.k, zero);           // 우산을 쓰면 땀 닦던 수건은 숨김
        else if (pc.follow === 'base') pc.im.setMatrixAt(p.k, base);
        else pc.im.setMatrixAt(p.k, m.multiplyMatrices(base, loc.makeRotationX(pc.follow === 'L' ? sw : -sw).setPosition(cfg.hip[pc.follow])));
      }
      if (umb.visible) umb.setMatrixAt(n, m.multiplyMatrices(base, loc.makeScale(us, us, us).setPosition(cfg.at)));
    });
    for (const kind in parts) for (const pc of parts[kind]) pc.im.instanceMatrix.needsUpdate = true;
    if (umb.visible) umb.instanceMatrix.needsUpdate = true;
  }
  update({ carSpeed: 0, sink: 0, people: 0, umbrella: 0, gather: 0, walkSpeed: 0, night: 0 }, 0, true);
  return { group, update, attach, cars, people, zones, stops, phase };
}
