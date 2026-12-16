// 인공 가로수 모형(tree.glb = Rhino 나무 레이어 블록, export 때 줄인 것; 없으면 임시 원판 모형) + 나무 조명 (SPEC §8)
import * as THREE from 'three';

const WARM = '#ffd49a';

export function makeTrees(scene, pts, treeGltf) {
  const parts = [
    [new THREE.CylinderGeometry(0.18, 0.25, 6, 10), '#8d8f8a', 3],
    [new THREE.CylinderGeometry(0.9, 0.9, 0.08, 24), '#e7e2d6', 3.2],
    [new THREE.CylinderGeometry(1.15, 1.15, 0.08, 24), '#e7e2d6', 4.2],
    [new THREE.CylinderGeometry(1.4, 1.4, 0.08, 24), '#e7e2d6', 5.2],
    [new THREE.CylinderGeometry(1.6, 0.7, 0.5, 24, 1, true), '#6f9a8e', 6.2],
  ];
  const m4 = new THREE.Matrix4(), group = new THREE.Group();
  group.name = 'artificial_trees';
  const inst = (geo, mat, h) => {
    const mesh = new THREE.InstancedMesh(geo, mat, pts.length);
    pts.forEach((p, i) => mesh.setMatrixAt(i, m4.makeTranslation(p.x, p.y + h, p.z)));
    group.add(mesh); return mesh;
  };
  if (treeGltf) treeGltf.scene.traverse(o => {
    if (!o.isMesh) return;
    if (o.name.startsWith('tree_slab')) o.material.opacity = 0.65;           // Rhino 판(0.5)보다 조금 진하게
    o.castShadow = o.receiveShadow = true; group.add(o.clone());
  });
  else for (const [geo, col, h] of parts) {
    const m = inst(geo, new THREE.MeshStandardMaterial({ color: col, roughness: 0.7, side: THREE.DoubleSide }), h);
    m.castShadow = m.receiveShadow = true;
  }

  // ---- 나무 조명 (F3.6): 바닥 빛 원판 + 위로 향한 빛기둥은 전부, 실제 조명은 가까운 4그루만 ----
  const add = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false };
  const glowTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, '#fff'); r.addColorStop(1, '#0000');
    g.fillStyle = r; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c);
  })();
  const glowMat = new THREE.MeshBasicMaterial({ color: WARM, map: glowTex, opacity: 0, ...add });
  const beamMat = new THREE.MeshBasicMaterial({ color: WARM, opacity: 0, side: THREE.DoubleSide, ...add });
  const disc = new THREE.CircleGeometry(2.4, 24).rotateX(-Math.PI / 2);
  const beam = new THREE.CylinderGeometry(1.5, 0.35, 6, 20, 1, true);
  const glow = inst(disc, glowMat, 0.06), cone = inst(beam, beamMat, 3.05);
  glow.renderOrder = cone.renderOrder = 5;
  // 야간 조명과 별개로 같은 원판에 연결 빛을 더한다.
  const pulse = inst(disc, new THREE.MeshBasicMaterial({ ...add, map:glowTex, toneMapped:false }), 0.08);
  pulse.visible = false; pulse.renderOrder = 6;
  pulse.setColorAt(0, new THREE.Color(0)); // 첫 파동과 같은 instanceColor 셰이더 사용
  const light = new THREE.Color();
  let wave;
  function startWave(origin, now) {
    const dist = p => (p.x-origin.x)**2 + (p.z-origin.z)**2;
    const order = pts.map((p,i) => i).sort((a,b) => dist(pts[a])-dist(pts[b]));
    wave = { order, now };
  }
  function updateWave(t) {
    if (!wave) return;
    const age = t-wave.now;
    pulse.visible = age < (pts.length-1)*.03+.55;
    if (!pulse.visible) { wave = null; return; }
    wave.order.forEach((i,j) => {
      const u = (age-j*.03)/.55;
      const k = u>0 && u<1 ? Math.sin(Math.PI*u) : 0;
      pulse.setColorAt(i,light.setRGB(1.6*k,5*k,4*k));
    });
    pulse.instanceColor.needsUpdate = true;
  }
  const spots = Array.from({ length: 4 }, () => {
    const s = new THREE.SpotLight(WARM, 0, 16, 0.75, 0.7, 1.5); scene.add(s, s.target); return s;
  });
  scene.add(group);

  let last = -1e9, hidden = null;
  const saved = new Map([[glow,new THREE.Matrix4()],[cone,new THREE.Matrix4()]]);
  function hide(i) {
    if (hidden !== null) {
      for (const m of [glow, cone]) { m.setMatrixAt(hidden, saved.get(m)); m.instanceMatrix.needsUpdate = true; }
    }
    hidden = i; last = -1e9;
    if (i === null) return;
    for (const [m,matrix] of saved) m.getMatrixAt(i,matrix);
    for (const m of [glow, cone]) { m.setMatrixAt(i, m4.makeScale(0, 0, 0)); m.instanceMatrix.needsUpdate = true; }
  }
  function update(c, t, target) {
    updateWave(t);
    group.visible = c.treesOn > 0.5;
    glowMat.opacity = 0.75 * c.lights; beamMat.opacity = 0.035 * c.lights;
    glow.visible = cone.visible = c.lights > 0.01;
    if (t - last > 0.5) {
      last = t;
      const near = pts.filter((_, i) => i !== hidden).map(p => [p.distanceToSquared(target), p]).sort((a, b) => a[0] - b[0]).slice(0, 4);
      near.forEach(([, p], i) => { spots[i].position.set(p.x, p.y + 0.3, p.z); spots[i].target.position.set(p.x, p.y + 7, p.z); });
    }
    for (const s of spots) { s.intensity = 60 * c.lights * (group.visible ? 1 : 0); }   // visible을 바꾸면 셰이더가 다시 컴파일되므로 세기만 조절
  }
  return { group, pulse, update, hide, startWave, stopWave: () => { wave = null; pulse.visible = false; }, waving: () => !!wave };
}
