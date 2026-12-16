// 상태 저장소 + 프리셋 + 전환 (SPEC §4). 숫자·색은 전부 이 파일의 표에 모음
import * as THREE from 'three';

export const state = { weather: 'heat', time: 'day', noTrees: false, treeLights: true,
  traffic: true, sound: false, mode: 'air', selTree: null };   // air | section
const subs = [];
export const on = f => subs.push(f);
export function set(patch, instant = false) {
  if (patch.time === 'night' && state.time !== 'night') patch = { ...patch, treeLights: true };   // F3.6
  const changed = {};
  for (const k in patch) if (patch[k] !== state[k]) changed[k] = patch[k];
  const keys = Object.keys(changed);
  if (!keys.length) return;
  const quick = state.weather === 'clear' || changed.weather === 'clear';
  Object.assign(state, changed);
  if (keys.some(k => ['weather','time','treeLights','noTrees'].includes(k))) retarget(quick, instant);
  subs.forEach(f => f(state, changed));
}

const C = h => new THREE.Color(h);
const V = (x, y, z) => new THREE.Vector3(x, y, z).normalize();
// sunDir: 해(밤에는 달) 방향
const PRESETS = {
  clear: {
    day:   { skyTop: C('#439ef2'), skyBot: C('#e0f5ff'), sunColor: C('#ffffff'), sunI: 2.65, sunDir: V(-0.45, 0.85, 0.3),
             hemiSky: C('#e3f3ff'), hemiGround: C('#a59b86'), hemiI: 1.25, fogColor: C('#d8efff'), fogNear: 320, fogFar: 1200,
             exposure: 1, sat: 1, tint: C('#ffffff'), contrast: 1, bright: 0, vignette: 0.12,
             haze: 0, rain: 0, roadWater: 0, walkWater: 0, wet: 0, crack: 0, spray: 0, night: 0 },
    night: { skyTop: C('#071331'), skyBot: C('#233c68'), sunColor: C('#adcbff'), sunI: 0.55, sunDir: V(0.3, 0.8, -0.2),
             hemiSky: C('#657fa6'), hemiGround: C('#35374a'), hemiI: 1.8, fogColor: C('#233655'), fogNear: 220, fogFar: 950,
             exposure: 1.1, sat: 1, tint: C('#ffffff'), contrast: 1, bright: 0, vignette: 0.22,
             haze: 0, rain: 0, roadWater: 0, walkWater: 0, wet: 0, crack: 0, spray: 0, night: 1 },
  },
  heat: {
    day:   { skyTop: C('#e39a52'), skyBot: C('#f7dcae'), sunColor: C('#ffd49a'), sunI: 3.4, sunDir: V(-0.45, 0.85, 0.3),
             hemiSky: C('#ffe3bd'), hemiGround: C('#9a7a5a'), hemiI: 1.0, fogColor: C('#f0c896'), fogNear: 140, fogFar: 750,
             exposure: 1.1, sat: 0.72, tint: C('#ffefd8'), contrast: 1.08, bright: 0.03, vignette: 0.28,
             haze: 0.35, rain: 0, roadWater: 0, walkWater: 0, wet: 0, crack: 0, spray: 1, night: 0 },
    night: { skyTop: C('#171b38'), skyBot: C('#5b3b3e'), sunColor: C('#8fa0d4'), sunI: 0.6, sunDir: V(0.4, 0.7, -0.3),
             hemiSky: C('#55608c'), hemiGround: C('#3d3233'), hemiI: 1.8, fogColor: C('#3a3040'), fogNear: 100, fogFar: 600,
             exposure: 1.15, sat: 0.85, tint: C('#ffe9e0'), contrast: 1.05, bright: 0.0, vignette: 0.35,
             haze: 0.12, rain: 0, roadWater: 0, walkWater: 0, wet: 0, crack: 0, spray: 0.3, night: 1 },
  },
  rain: {
    day:   { skyTop: C('#56636e'), skyBot: C('#8e9aa2'), sunColor: C('#cdd7df'), sunI: 0.7, sunDir: V(-0.3, 0.9, 0.2),
             hemiSky: C('#b9c5cd'), hemiGround: C('#4a5054'), hemiI: 1.35, fogColor: C('#7f8c94'), fogNear: 40, fogFar: 420,
             exposure: 0.95, sat: 0.7, tint: C('#e8f0ff'), contrast: 1.02, bright: -0.01, vignette: 0.3,
             haze: 0, rain: 1, roadWater: 0.12, walkWater: 0, wet: 1, crack: 0, spray: 0, night: 0 },
    night: { skyTop: C('#0c1420'), skyBot: C('#1f2b38'), sunColor: C('#7088a8'), sunI: 0.4, sunDir: V(0.3, 0.8, -0.2),
             hemiSky: C('#4a5f78'), hemiGround: C('#242b33'), hemiI: 2.0, fogColor: C('#18222d'), fogNear: 30, fogFar: 320,
             exposure: 1.15, sat: 0.8, tint: C('#dde9ff'), contrast: 1.04, bright: 0.0, vignette: 0.4,
             haze: 0, rain: 1, roadWater: 0.12, walkWater: 0, wet: 1, crack: 0, spray: 0, night: 1 },
  },
};
// "가로수 없음" 덮어쓰기 (F4): 매우 심각하게
const NOTREE = {
  heat: { sat: 0.5, tint: C('#ffd9b8'), contrast: 1.18, haze: 1, crack: 1, spray: 0, fogColor: C('#e6a273'), bright: 0.05 },
  rain: { rain: 1.4, roadWater: 1.15, walkWater: 1.0, fogNear: 20, sat: 0.6 },
};
// 차·사람 (SPEC §7). gather: 60%가 가로수 그늘로 모이는 정도, sink: 잠김(m)
const TRAFFIC = {
  clear: { day:   { carSpeed: 1, sink: 0, people: 1, umbrella: 0, gather: 0, walkSpeed: 1 },
           night: { carSpeed: 1, sink: 0, people: 0.6, umbrella: 0, gather: 0, walkSpeed: 1 } },
  heat: { day:   { carSpeed: 1, sink: 0, people: 1, umbrella: 0, gather: 1, walkSpeed: 1 },
          night: { carSpeed: 1, sink: 0, people: 0.6, umbrella: 0, gather: 0, walkSpeed: 1 } },
  rain: { day:   { carSpeed: 0.5, sink: 0, people: 0.4, umbrella: 1, gather: 0, walkSpeed: 0.9 },
          night: { carSpeed: 0.5, sink: 0, people: 0.3, umbrella: 1, gather: 0, walkSpeed: 0.9 } },
};
const NOTREE_TRAFFIC = { heat: { carSpeed: 0, people: 0 }, rain: { carSpeed: 0, people: 0, sink: 0.5 } };
// 키별 전환 시간(초). 물은 서서히 차오름
const DUR = { roadWater: 20, walkWater: 20, crack: 6, sink: 20 };
const BASE = 2.5;

export function goal(s = state) {
  const g = { ...PRESETS[s.weather][s.time], ...TRAFFIC[s.weather][s.time] };
  if (s.noTrees) Object.assign(g, NOTREE[s.weather], NOTREE_TRAFFIC[s.weather]);
  if (s.noTrees && s.time === 'night') g.tint = PRESETS[s.weather].night.tint;
  g.treesOn = s.noTrees ? 0 : 1;
  g.lights = !s.noTrees && s.treeLights ? g.night : 0;
  if (s.noTrees) g.spray = 0;
  return g;
}

const clone = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.clone ? v.clone() : v]));
export const cur = clone(goal());
let to = goal();
const active = new Map();
function retarget(quick, instant) {
  const next = goal(), start = performance.now();
  for (const k in next) {
    const b = next[k];
    if (b === to[k] || b.equals?.(to[k])) continue;
    if (instant) {
      active.delete(k);
      if (b.copy) cur[k].copy(b);
      else cur[k] = b;
      continue;
    }
    const from = cur[k].clone ? cur[k].clone() : cur[k];
    active.set(k, { from, start, duration: (quick ? BASE : DUR[k] || BASE) * 1000 });
  }
  to = next;
}

export function step(now) {
  for (const [k, { from: a, start, duration }] of active) {
    const x = Math.max(0, Math.min(1, (now - start) / duration)), e = x * x * (3 - 2 * x);
    const b = to[k];
    if (b.isColor) cur[k].lerpColors(a, b, e);
    else if (b.isVector3) cur[k].lerpVectors(a, b, e).normalize();
    else cur[k] = a + (b - a) * e;
    if (x === 1) active.delete(k);
  }
  return cur;
}
