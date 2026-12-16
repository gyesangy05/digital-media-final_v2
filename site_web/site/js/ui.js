// 상태 버튼과 비활성 규칙 (SPEC §4, §12)
import { state, set, on } from './state.js';

const $ = s => document.querySelectorAll(s);

export function initUI() {
  // data-set="key:value" → 그 값으로, data-toggle="key" → 켜고 끔
  $('[data-set]').forEach(b => b.onclick = () => {
    if (b.getAttribute('aria-disabled') === 'true') return;
    const [k, v] = b.dataset.set.split(':'); set({ [k]: v });
  });
  $('[data-toggle]').forEach(b => b.onclick = () => {
    if (b.getAttribute('aria-disabled') === 'true') return;
    const k = b.dataset.toggle; set({ [k]: !state[k] });
  });
  on(render); render(state);
  const info = document.getElementById('info');
  document.getElementById('infoBtn').onclick = () => info.showModal();
}

function render(s) {
  document.getElementById('app').classList.toggle('detail', s.mode === 'section');
  $('[data-set]').forEach(b => { const [k, v] = b.dataset.set.split(':'); b.setAttribute('aria-pressed', s[k] === v); });
  $('[data-toggle]').forEach(b => b.setAttribute('aria-pressed', !!s[b.dataset.toggle]));
  const off = { treeLights: s.noTrees, noTrees: s.mode !== 'air' };      // F4.4
  for (const [k, v] of Object.entries(off)) $(`[data-toggle="${k}"]`).forEach(b => b.setAttribute('aria-disabled', v));
}
