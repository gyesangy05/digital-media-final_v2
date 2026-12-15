// 소리 (SPEC §11): 파일 없이 WebAudio로 합성. 빗소리, 에어컨 실외기, 포그 분사. 기본 꺼짐, 켤 때 처음 만듦(브라우저 자동재생 규칙)
import { state, on } from './state.js';

let ctx = null, ch = null;

function noise(ac, sec = 2) {
  const b = ac.createBuffer(1, ac.sampleRate * sec, ac.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const s = ac.createBufferSource(); s.buffer = b; s.loop = true; s.start(); return s;
}
const filt = (ac, type, f, q = 0.7) => { const x = ac.createBiquadFilter(); x.type = type; x.frequency.value = f; x.Q.value = q; return x; };
const chain = (...n) => { n.reduce((a, b) => (a.connect(b), b)); return n[n.length - 1]; };

function build() {
  ctx = new AudioContext();
  const out = ctx.createGain(); out.gain.value = 0.8; out.connect(ctx.destination);
  const bus = () => { const g = ctx.createGain(); g.gain.value = 0; g.connect(out); return g; };

  // 빗소리: 넓은 대역 잡음 + 느린 세기 흔들림
  const rain = bus();
  const mod = ctx.createGain();                              // 흔들림은 따로 둬서 꺼졌을 때 새지 않게
  chain(noise(ctx), filt(ctx, 'highpass', 300), filt(ctx, 'lowpass', 3500), mod, rain);
  const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = 0.15; lg.gain.value = 0.15; lfo.connect(lg).connect(mod.gain); lfo.start();

  // 실외기: 60Hz 계열 웅웅거림 + 팬 바람 잡음
  const ac = bus();
  for (const [f, v] of [[60, 0.5], [120, 0.25], [180, 0.1]]) {
    const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sawtooth'; o.frequency.value = f; g.gain.value = v;
    chain(o, filt(ctx, 'lowpass', 400), g, ac); o.start();
  }
  const fan = ctx.createGain(); fan.gain.value = 0.6;
  chain(noise(ctx), filt(ctx, 'bandpass', 250, 0.8), fan, ac);

  // 포그 분사: 높은 쉬익 소리
  const fog = bus();
  chain(noise(ctx), filt(ctx, 'highpass', 4000), filt(ctx, 'lowpass', 9000), fog);

  ch = { rain, ac, fog };
}

// 목표 음량 (SPEC §11). spray는 state.js cur 값에서
export function updateAudio(c) {
  if (!ch) return;
  const s = state, t = ctx.currentTime, k = 0.33;          // 시간상수 0.33s ≈ 1초 교차
  const vol = s.sound ? 1 : 0;
  const goal = [vol * 0.6 * (s.weather === 'rain' ? 1 : 0), vol * 0.4 * (s.weather === 'heat' ? 1 : 0),
    vol * 0.7 * (s.mode === 'section' && c.spray > 0.1 ? 1 : 0)];
  if (goal.join() === last) return;                          // 바뀔 때만 예약 (매 프레임 쌓이지 않게)
  last = goal.join();
  [ch.rain, ch.ac, ch.fog].forEach((g, i) => g.gain.setTargetAtTime(goal[i], t, k));
}
let last = '';

export function initAudio() {
  on((s, patch) => {
    if (!('sound' in patch)) return;
    if (s.sound && !ctx) build();
    if (ctx) s.sound ? ctx.resume() : setTimeout(() => !state.sound && ctx.suspend(), 1200);
  });
}
