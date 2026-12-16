// 가로수 선택과 2D 단면 (SPEC §9)
import { readJSON, retry } from './loading.js';
import * as THREE from 'three';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { state, set, cur, on } from './state.js';

const $ = id => document.getElementById(id);
const V = THREE.Vector3;
const { clamp, lerp } = THREE.MathUtils;
const ink = { slab:0x3da260, cover:0x3da260, frame:0x774c31, trunk:0x774c31, struct:0x774c31,
  plate:0x48505c, pipe:0x1d69cc, tank:0x1d69cc, fog:0x35aee2 };
const overlay = { transparent:true, fog:false, depthTest:false, depthWrite:false };

function pointer(e, canvas) {
  const r = canvas.getBoundingClientRect();
  return { x:2*(e.clientX-r.left)/r.width-1, y:1-2*(e.clientY-r.top)/r.height };
}

// 판 번호와 위치 배열은 순서가 다르다.
function treeIndex(pts, treeSet, canvas) {
  const ids = new Map(), slabs = [], merged = [], targets = [];
  const dist = (p, q) => (p.x-q.x)**2 + (p.z-q.z)**2;
  function nearest(p, list = pts) {
    let best = Infinity, found;
    for (const q of list) {
      const d = dist(p,q);
      if (d < best) { best = d; found = q; }
    }
    return found;
  }
  for (const m of treeSet.group.children) {
    if (m.name.startsWith('tree_slab_')) {
      const p = new THREE.Box3().setFromObject(m).getCenter(new V());
      const i = pts.indexOf(nearest(p));
      slabs[i] = m; ids.set(m,i); targets.push(m);
    } else if (/^tree_(trunk|support|struct)/.test(m.name)) {
      merged.push(m);
      if (m.name === 'tree_trunk') targets.push(m);
    }
  }

  const restore = [], faded = [], amount = { value:0 };
  const masks = new WeakMap();
  function fade(u) {
    amount.value = u;
    for (const [mat,opacity] of faded) mat.opacity = lerp(opacity,.15,u);
  }
  function reset() {
    treeSet.hide(null);
    for (const undo of restore) undo();
    restore.length = faded.length = 0;
    fade(0);
  }
  function hideSelected(i) {
    treeSet.hide(i);
    const center = pts[i], slab = slabs[i], visible = slab.visible;
    slab.visible = false;
    restore.push(() => slab.visible = visible);

    // 화면과 그림자에서 같은 소속 마스크를 쓴다. 이웃 판은 그림자만 디더링한다.
    function patch(mat,neighbor) {
      const compile = mat.onBeforeCompile, key = mat.customProgramCacheKey();
      mat.customProgramCacheKey = () => key+'-section-'+neighbor;
      mat.onBeforeCompile = (sh,renderer) => {
        compile.call(mat,sh,renderer);
        sh.uniforms.treeFade = amount;
        const vary = 'varying float treeOwner;\n';
        sh.vertexShader = vary + (neighbor ? '' : 'attribute float treeMask;\n') +
          sh.vertexShader.replace('#include <project_vertex>',
            '#include <project_vertex>\ntreeOwner = '+(neighbor ? '1.0' : 'treeMask')+';');
        const test = `
          if (treeOwner > 1.5) discard;
          if (treeOwner > .5) {
            float grain = fract(52.982 * fract(dot(floor(gl_FragCoord.xy),vec2(.06711056,.00583715))));
            if (grain < treeFade * .85) discard;
          }`;
        sh.fragmentShader = vary+'uniform float treeFade;\n' +
          sh.fragmentShader.replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n'+test);
      };
    }
    function apply(m,neighbor) {
      const original = m.material, depth = m.customDepthMaterial;
      const mat = m.material = original.clone();
      mat.onBeforeCompile = original.onBeforeCompile;
      mat.customProgramCacheKey = original.customProgramCacheKey;
      if (neighbor) {
        mat.transparent = true; mat.depthWrite = false;
        faded.push([mat,original.opacity]);
      } else patch(mat,neighbor);
      if (m.castShadow) {
        m.customDepthMaterial = new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking});
        patch(m.customDepthMaterial,neighbor);
      }
      restore.push(() => {
        mat.dispose(); m.material = original;
        if (m.customDepthMaterial !== depth) {
          m.customDepthMaterial.dispose(); m.customDepthMaterial = depth;
        }
      });
    }
    pts.forEach((p,j) => {
      if (j !== i && dist(center,p)<=36 && slabs[j]) apply(slabs[j],true);
    });
    // 가지 길이 3m를 감안해 소속 후보를 12m까지 찾는다.
    const candidates = pts.filter(q => dist(center,q)<=144), p = new V();
    for (const m of merged) {
      const geo = m.geometry, pos = geo.attributes.position, old = geo.attributes.treeMask;
      let mask = masks.get(geo);
      if (!mask) {
        mask = new THREE.Uint8BufferAttribute(new Uint8Array(pos.count),1);
        masks.set(geo,mask);
      }
      mask.array.fill(0); mask.needsUpdate = true;
      m.updateWorldMatrix(true,false);
      for (let k=0; k<pos.count; k++) {
        p.fromBufferAttribute(pos,k).applyMatrix4(m.matrixWorld);
        if (dist(center,p)>81) continue;
        const owner = nearest(p,candidates);
        if (dist(center,owner)<=36) mask.setX(k,owner===center ? 2 : 1);
      }
      geo.setAttribute('treeMask',mask);
      restore.push(() => old ? geo.setAttribute('treeMask',old) : geo.deleteAttribute('treeMask'));
      apply(m,false);
    }
  }
  function height(i) {
    return new THREE.Box3().setFromObject(slabs[i],true).max.y-pts[i].y;
  }
  const ray = new THREE.Raycaster();
  function pick(e,cam) {
    if (state.noTrees || !treeSet.group.visible) return null;
    ray.setFromCamera(pointer(e,canvas),cam);
    const hit = ray.intersectObjects(targets,false)[0];
    return hit ? ids.get(hit.object) ?? pts.indexOf(nearest(hit.point)) : null;
  }
  let hover = null, normal;
  function highlight(i) {
    if (hover === i) return;
    if (hover !== null) { slabs[hover].material.dispose(); slabs[hover].material = normal; }
    hover = i;
    if (i === null) return;
    normal = slabs[i].material;
    const mat = slabs[i].material = normal.clone();
    mat.onBeforeCompile = normal.onBeforeCompile;
    mat.customProgramCacheKey = normal.customProgramCacheKey;
    mat.opacity = .9;
    mat.emissive?.setHex(0x395668);
  }
  const hub = pts.indexOf(nearest({x:60.9,z:-17.1}));
  return { hub, hideSelected, reset, height, pick, highlight, fade, amount };
}

// XZ 평면에서 각 차선 선분으로 투영하고 범위 밖은 끝점으로 제한한다.
function roadNormal(base,eye,lanes) {
  let best = Infinity;
  const normal = new V(0,0,1);
  for (const {pts} of lanes) for (let j=1; j<pts.length; j++) {
    const [x,,z] = pts[j-1], dx = pts[j][0]-x, dz = pts[j][2]-z;
    const len2 = dx*dx+dz*dz;
    if (!len2) continue;
    const u = clamp(((base.x-x)*dx+(base.z-z)*dz)/len2,0,1);
    const d = (base.x-x-u*dx)**2+(base.z-z-u*dz)**2;
    if (d>=best) continue;
    best = d;
    normal.set(-dz,0,dx).normalize();
  }
  if (normal.dot(eye.clone().sub(base))<0) normal.negate();
  return normal;
}

const limit = THREE.MathUtils.degToRad(35);
const wrap = a => Math.atan2(Math.sin(a),Math.cos(a));
function constrainYaw(theta,yaw) {
  const delta = wrap(theta-yaw);
  return yaw+clamp(delta,-limit,limit);
}

export function makeSection(scene, cam, ctl, canvas, pts, treeSet, lanes, cancelMotion) {
  const index = treeIndex(pts,treeSet,canvas);
  const defaults = {};
  for (const key of ['enablePan','zoomToCursor','minDistance','maxDistance','minPolarAngle','maxPolarAngle','minAzimuthAngle','maxAzimuthAngle','mouseButtons','touches'])
    defaults[key] = ctl[key];
  let source, sheet, saved, move, pending, down, hoverEvent;
  const root = $('section'), error = $('sectionError');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let linking = false, flash = null;
  function hint() {
    $('hubHint').hidden = linking || state.weather === 'clear' || state.selTree !== index.hub;
  }
  on((s,patch) => {
    if (linking && ('weather' in patch || s.noTrees)) {
      linking = false; flash = null; treeSet.stopWave();
    }
    hint();
  });
  function finish() {
    linking = false;
    set({weather:'clear',time:'day'},reduced.matches);
  }
  function egg() {
    if (linking || state.noTrees || state.weather === 'clear' || index.hub < 0) return;
    linking = true; down = null; hover(null); hint();
    if (pending) exit();
    if (reduced.matches) {
      if (saved) { exit(); update(performance.now(),0,true); }
      finish();
    } else if (saved) {
      sheet.select(null);
      if (!move?.leaving) flash = performance.now();
    } else treeSet.startWave(pts[index.hub],performance.now()/1000);
  }
  function tick(now) {
    if (!linking) return;
    if (flash !== null && now-flash >= 1000) exit();
    if (!saved && !treeSet.waving()) finish();
  }
  function fly(p,t,leaving) {
    ctl.enabled = false;
    // 반대편에서 돌아갈 때도 시선이 중심을 통과하지 않게 회전 보간
    const from = new THREE.Spherical().setFromVector3(cam.position.clone().sub(ctl.target));
    const to = new THREE.Spherical().setFromVector3(p.clone().sub(t));
    const angle = to.theta-from.theta;
    to.theta = from.theta + Math.atan2(Math.sin(angle),Math.cos(angle));
    move = { p,t,leaving,duration:linking && leaving ? 1500 : 1200,fade:index.amount.value,from,to,fov:cam.fov,target:ctl.target.clone(),start:performance.now() };
  }
  function showFailure(err) {
    console.error(err);
    retry(error.querySelector('button'), (err.file || '단면') + ' 로딩 실패');
    error.hidden = false;
  }
  let reading, prepared;
  function loadSource() {
    return reading ??= Promise.all([readJSON('section.json'),readJSON('parts.json')])
      .then(data => source = data)
      .catch(err => { showFailure(err); throw err; })
      .finally(() => { reading = null; });
  }
  async function warm(compile,idle) {
    if (pending || saved || source) return;
    const [drawing,parts] = await loadSource();
    await idle();
    if (pending || saved) return;
    const scale = index.height(index.hub)/drawing.meta.height;
    const preview = makeSheet(scaledDrawing(drawing,scale),parts,cam,canvas);
    prepared = { scale, preview };
    await compile(preview.pivot);
  }
  async function enter(i) {
    if (pending || saved || linking) return;
    error.hidden = true;
    const token = pending = {};
    let dir;
    canvas.classList.add('loading');
    try {
      if (!source) {
        await loadSource();
        if (pending !== token) return;
      }
      if (state.noTrees || down) return;
      dir = roadNormal(pts[i],cam.position,lanes);
      const [drawing,parts] = source;
      const scale = index.height(i)/drawing.meta.height;
      if (prepared?.scale === scale) sheet = prepared.preview;
      else {
        sheet = makeSheet(scaledDrawing(drawing,scale),parts,cam,canvas);
        // 다른 높이의 시트는 첫 렌더까지 예열 프로그램을 유지한다.
        if (prepared) {
          const old = prepared.preview;
          requestAnimationFrame(() => requestAnimationFrame(() => old.dispose()));
        }
      }
      prepared = null;
      scene.add(sheet.pivot);
      hover(null);
      index.hideSelected(i);
    } catch (err) {
      if (pending !== token) return;
      index.reset(); sheet?.dispose(); sheet = null;
      if (!err.file) showFailure(err);
      return;
    } finally {
      if (pending === token) { pending = null; canvas.classList.remove('loading'); }
    }
    cancelMotion();
    saved = { fov:cam.fov, p:cam.position.clone(), t:ctl.target.clone(), mode:state.mode };
    // 남아 있는 이동 관성만 소진
    ctl.enableDamping = false; ctl.update(); ctl.enableDamping = true;
    cam.position.copy(saved.p); ctl.target.copy(saved.t);
    set({mode:'section',selTree:i});
    const yaw = Math.atan2(dir.x,dir.z);
    const target = sheet.place(pts[i],yaw);
    const distance = saved.fit = sheet.fit();
    Object.assign(ctl, { enablePan:false, zoomToCursor:false, minDistance:5, maxDistance:distance*1.45,
      minPolarAngle:THREE.MathUtils.degToRad(65), maxPolarAngle:THREE.MathUtils.degToRad(115),
      minAzimuthAngle:wrap(yaw-limit), maxAzimuthAngle:wrap(yaw+limit),
      mouseButtons:{LEFT:THREE.MOUSE.ROTATE,RIGHT:THREE.MOUSE.ROTATE,MIDDLE:THREE.MOUSE.DOLLY},
      touches:{ONE:THREE.TOUCH.ROTATE,TWO:THREE.TOUCH.DOLLY_ROTATE} });
    root.hidden = false; $('markers').hidden = true;
    fly(target.clone().addScaledVector(dir,distance),target,false);
  }
  function resize() {
    if (!saved || move?.leaving) return;
    const distance = sheet.fit();
    if (distance === saved.fit) return;
    ctl.maxDistance = distance * 1.45;
    if (move) {
      move.to.radius = distance;
      move.p.sub(move.t).setLength(distance).add(move.t);
    } else {
      const zoom = cam.position.distanceTo(ctl.target) / saved.fit;
      cam.position.sub(ctl.target).setLength(clamp(distance * zoom, ctl.minDistance, ctl.maxDistance)).add(ctl.target);
    }
    saved.fit = distance;
  }
  function exit() {
    flash = null; pending = null; canvas.classList.remove('loading');
    if (!saved || move?.leaving) return;
    if (!move) {
      const p = cam.position.clone();
      ctl.enableDamping = false; ctl.update(); ctl.enableDamping = true;
      cam.position.copy(p);
    }
    sheet.select(null); $('markers').hidden = true;
    fly(saved.p,saved.t,true);
  }
  $('back').onclick = exit;
  function update(now,dt,instant = false) {
    if (move) {
      const k = instant ? 1 : clamp((now-move.start)/move.duration,0,1), u = k*k*(3-2*k);
      const {from,to} = move;
      index.fade(lerp(move.fade,move.leaving ? 0 : 1,u));
      ctl.target.lerpVectors(move.target,move.t,u);
      cam.position.setFromSphericalCoords(lerp(from.radius,to.radius,u),lerp(from.phi,to.phi,u),
        lerp(from.theta,to.theta,u)).add(ctl.target);
      if (k === 1) { cam.position.copy(move.p); ctl.target.copy(move.t); }
      cam.fov = lerp(move.fov, move.leaving ? saved.fov : 58, u);
      cam.updateProjectionMatrix();
      cam.lookAt(ctl.target);
      if (k === 1) {
        ctl.enabled = true;
        const back = move.leaving;
        move = null;
        if (back) {
          Object.assign(ctl,defaults);
          root.hidden = true; sheet.dispose(); sheet = null;
          index.reset();
          set({mode:saved.mode, selTree:null}); saved = null;
          if (linking && !instant) treeSet.startWave(pts[index.hub],now/1000);
          return;
        }
        $('markers').hidden = false;
      }
    } else {
      ctl.update();
      // 한 번의 큰 드래그가 ±π 경계와 제한각을 동시에 넘는 경우
      if (ctl.minAzimuthAngle>ctl.maxAzimuthAngle) {
        const theta = ctl.getAzimuthalAngle(), safe = constrainYaw(theta,sheet.pivot.rotation.y);
        if (Math.abs(wrap(theta-safe))>1e-7) {
          const r = Math.hypot(cam.position.x-ctl.target.x,cam.position.z-ctl.target.z);
          cam.position.x = ctl.target.x+r*Math.sin(safe);
          cam.position.z = ctl.target.z+r*Math.cos(safe);
          cam.lookAt(ctl.target);
        }
      }
    }
    sheet.update(now,dt,!!move,flash === null ? null : clamp((now-flash)/1000,0,1));
  }
  function hover(i) {
    if (linking) i = null;
    index.highlight(i);
    canvas.classList.toggle('pick',i !== null);
  }
  canvas.addEventListener('pointerdown',e => {
    down = e.button === 0 && e.isPrimary && ctl.enabled ? e : null;
    hover(null);
  });
  canvas.addEventListener('pointermove',e => {
    if (down && Math.hypot(e.clientX-down.clientX,e.clientY-down.clientY)>6) down = null;
    if (saved || !ctl.enabled || e.buttons || e.pointerType !== 'mouse') return;
    if (!hoverEvent) requestAnimationFrame(() => {
      if (hoverEvent && !saved && !down) hover(index.pick(hoverEvent,cam));
      hoverEvent = null;
    });
    hoverEvent = e;
  });
  canvas.addEventListener('pointerleave',() => { hoverEvent = null; hover(null); });
  canvas.addEventListener('pointercancel',() => down = null);
  canvas.addEventListener('pointerup',e => {
    const start = down; down = null;
    if (!start || start.pointerId !== e.pointerId || Math.hypot(e.clientX-start.clientX,e.clientY-start.clientY)>6) return;
    if (saved) {
      sheet.select(null);
      if (!move && state.selTree === index.hub && sheet.hit(start) && sheet.hit(e)) egg();
      return;
    }
    const i = index.pick(e,cam);
    if (i !== null) enter(i);
  });
  return { update, exit, egg, tick, warm, resize };
}

// 지반을 넘는 관은 y=0에서 지상 폭과 지하 폭을 연결한다.
function scaledDrawing(data,s) {
  const scale = ([x,y]) => [x*s,y*s];
  const point = p => p[1]>0 ? scale(p) : p;
  function path(line) {
    const out = [];
    function push(p) {
      const q = out.at(-1);
      if (!q || q[0]!==p[0] || q[1]!==p[1]) out.push(p);
    }
    line.forEach((b,i) => {
      const a = line[i-1];
      if (a && (a[1]>0)!==(b[1]>0)) {
        const edge = [lerp(a[0],b[0],-a[1]/(b[1]-a[1])),0];
        push(a[1]>0 ? scale(edge) : edge);
        push(b[1]>0 ? scale(edge) : edge);
      }
      push(point(b));
    });
    return out;
  }
  const map = (obj,fn) => Object.fromEntries(Object.entries(obj).map(([k,v]) => [k,fn(v)]));
  const groups = map(data.groups,g => ({...g,anchor:point(g.anchor)}));
  groups.shade.maxIntercept *= s;
  const [l,,r,t] = data.meta.sheet;
  return { ...data, groups, scale:s, meta:{...data.meta,sheet:[l*s,-3.2,r*s,t*s]},
    layers:map(data.layers,lines => lines.map(path)), flows:map(data.flows,lines => lines.map(path)),
    nozzles:data.nozzles.map(n => ({...n,point:point(n.point)})) };
}

// 흙색 단색 + 가로 지층선 2줄 (세로 한 장 = 지하 깊이 3.2m)
function soilMap() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#5c402c'; g.fillRect(0,0,256,256);
  g.fillStyle = '#3a2618'; g.fillRect(0,84,256,3); g.fillRect(0,170,256,3);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  return map;
}

// 도면 좌표의 원점은 지반, 회전축은 시트 가운데
function makeSheet(data, parts, cam, canvas) {
  const [left,bottom,right,top] = data.meta.sheet;
  const mid = (bottom+top)/2, width = right-left;
  const pivot = new THREE.Group(), paper = new THREE.Group();
  pivot.visible = false; pivot.add(paper);
  paper.position.y = -mid; paper.renderOrder = 100;
  function add(obj,order) {
    obj.renderOrder = order; paper.add(obj); return obj;
  }
  function rect(x,y,w,h,color,opacity,order) {
    const mat = new THREE.MeshBasicMaterial({ ...overlay,color,opacity,side:THREE.DoubleSide });
    const mesh = add(new THREE.Mesh(new THREE.PlaneGeometry(w,h),mat),order);
    mesh.position.set(x,y,0);
    return mesh;
  }
  const ivory = new THREE.Color(0xfff1d6), cloud = new THREE.Color(0xd5e5ef), dusk = new THREE.Color(0x182535);
  const tint = new THREE.Color();
  const bg = new THREE.ShaderMaterial({
    ...overlay, side:THREE.DoubleSide,
    uniforms:{ tint:{value:tint} },
    vertexShader:`
      varying vec2 st;
      void main() {
        st = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
    fragmentShader:`
      varying vec2 st;
      uniform vec3 tint;
      void main() {
        vec2 edge = smoothstep(vec2(0.),vec2(.19,.055),min(st,1.-st));
        gl_FragColor = vec4(tint,.15*edge.x*smoothstep(0.,.055,1.-st.y));
      }`
  });
  const sky = add(new THREE.Mesh(new THREE.PlaneGeometry(width,top),bg),0);
  sky.position.y = top/2;
  // 지하 앞면은 나무 중심(z=0), 나머지 면은 뒤쪽(-Z). 바깥 면만 합성한다.
  const soil = soilMap(), soilTint = new THREE.Color(), sideTint = new THREE.Color();
  const half = 3, depth = 2;
  const faces = [sky];
  function earth(x,y,z,w,h,rx,ry,color) {
    const geo = new THREE.PlaneGeometry(w,h);
    const uv = geo.attributes.uv;
    for (let i=0; i<uv.count; i++) uv.setXY(i,uv.getX(i)*w/1.6,uv.getY(i)*h/3.2);
    const mat = new THREE.MeshBasicMaterial({...overlay,map:soil});
    mat.color = color;
    const m = add(new THREE.Mesh(geo,mat),-2);
    faces.push(m);
    m.position.set(x,y,z); m.rotation.set(rx,ry,0);
  }
  earth(0,bottom/2,0,2*half,-bottom,0,0,soilTint);
  for (const sign of [-1,1])
    earth(sign*half,bottom/2,-depth/2,depth,-bottom,0,sign*Math.PI/2,sideTint);
  earth(0,bottom,-depth/2,2*half,depth,Math.PI/2,0,sideTint);

  const ray = new THREE.Raycaster();
  function hit(e) {
    ray.setFromCamera(pointer(e,canvas),cam);
    return ray.intersectObjects(faces,false).length > 0;
  }
  const ring = add(new THREE.Mesh(new THREE.RingGeometry(.96,1,96),
    new THREE.MeshBasicMaterial({...overlay,color:0xbaffff,blending:THREE.AdditiveBlending})),6);
  ring.position.y = mid;
  ring.visible = false;
  const span = Math.max(half,width*.39);
  const lineGeo = new LineSegmentsGeometry().setPositions([-span,0,0,span,0,0]);
  const lineMat = new LineMaterial({...overlay,linewidth:5});
  const rim = lineMat.color;
  add(new LineSegments2(lineGeo,lineMat),2);
  const [x0,,x1] = data.meta.bounds;
  const s = data.scale;
  const shade = rect((x0+x1)*s/2,.1*s,(x1-x0)*s,.2*s,0x020911,0,2);
  const tank = data.tankWater;
  rect((tank.x0+tank.x1)/2,(tank.y0+tank.y1)/2,tank.x1-tank.x0,tank.y1-tank.y0,0xc9ccc8,.97,1);   // 저장소 안 빈 공간(콘크리트), 흙 위에 덮음
  const water = rect(0,0,tank.x1-tank.x0,1,0x39acfc,.78,2);
  rect(0,data.meta.height*s/2,data.meta.trunkWidth*s,data.meta.height*s,ink.trunk,.6,2);   // 줄기 칠 (관 선은 위에 그려짐)
  const layers = {}, low = [];
  for (const [key,lines] of Object.entries(data.layers)) {
    const coords = [];
    for (const line of lines) for (let i=1; i<line.length; i++) {
      const a = line[i-1], b = line[i];
      coords.push(...a,0,...b,0);
      if (data.groups.shade.layers.includes(key) && a[1]-Math.abs(a[0])/Math.sqrt(3) < data.groups.shade.maxIntercept)
        low.push(...a,0,...b,0);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(coords,3));
    const mat = new THREE.LineBasicMaterial({ ...overlay,color:ink[key] });
    layers[key] = add(new THREE.LineSegments(geo,mat),3);
  }

  // WebGL의 기본 선 폭은 1px. 선택한 선만 굵은 선으로 덧그린다.
  const accents = new Map(), white = new THREE.Color(0xffffff);
  function accent(key) {
    if (!accents.has(key)) {
      const points = key === 'shade' ? low : layers[key].geometry.attributes.position.array;
      const geo = new LineSegmentsGeometry().setPositions(points);
      const color = new THREE.Color(ink[key] ?? ink.slab).lerp(white,.32);
      accents.set(key,add(new LineSegments2(geo,new LineMaterial({ ...overlay,color,linewidth:2.4 })),4));
    }
    accents.get(key).visible = true;
  }
  let active = null;
  const card = $('partCard'), markers = [];
  function select(id) {
    active = active === id ? null : id;
    card.hidden = !active;
    for (const item of markers) item.button.setAttribute('aria-pressed', item.id === active);
    for (const line of accents.values()) line.visible = false;
    for (const line of Object.values(layers)) line.material.opacity = active ? .25 : 1;
    if (!active) return;
    card.firstElementChild.textContent = parts[active].name;
    card.lastElementChild.textContent = parts[active].text;
    if (active === 'shade') accent('shade');
    else data.groups[active].layers.forEach(accent);
  }
  for (const [id,part] of Object.entries(parts)) {
    if (id === 'branch') continue;                 // 지지구조 표시는 뺌
    const button = document.createElement('button');
    button.className = id; button.setAttribute('aria-label',part.name);
    button.textContent = part.name[0];
    button.onclick = () => select(id);
    markers.push({id,button,point:new V(...data.groups[id].anchor,0)});
  }
  const animate = particles(data,add,top);
  const p = new V();
  let start, weather;
  function place(base,yaw) {
    for (const {button} of markers) $('markers').append(button);
    pivot.rotation.y = yaw;
    pivot.visible = true; weather = null; select(null);
    pivot.position.copy(base); pivot.position.y += mid;
    return pivot.position.clone();
  }
  function fit() {
    const rect = canvas.getBoundingClientRect();
    const h = Math.max(.5,1-152/rect.height);
    return Math.max(12,Math.max((top-bottom)/h,Math.max(2*half,width)/(rect.width/rect.height*.94))/(2*Math.tan(29*Math.PI/180)));
  }
  function update(now,dt,moving,flash) {
    tint.lerpColors(ivory,cloud,clamp(cur.rain,0,1)).lerp(dusk,cur.night);
    for (const [key,line] of Object.entries(layers)) {
      line.material.color.setHex(ink[key]).lerp(white,.13+.25*cur.night);
    }
    soilTint.setScalar(1+.55*cur.night);
    sideTint.copy(soilTint).multiplyScalar(.72);
    rim.setHex(0x20170f).multiplyScalar(1+.4*cur.night);
    for (const [key,line] of accents) {
      line.material.color.copy(layers[key==='shade' ? 'slab' : key].material.color).lerp(white,.22);
    }
    if (weather !== state.weather || (moving && flash === null)) {
      weather = state.weather; start = now;
      for (const {id,button} of markers) button.classList.toggle('current',parts[id].weather === weather);
    }
    ring.visible = flash !== null;
    if (ring.visible) {
      ring.scale.setScalar(.1+flash*(top-bottom)*.7);
      ring.material.opacity = 1-flash;
    }
    const t = ((now-start)/1000+3*(flash ?? 0))%12, rain = weather === 'rain';
    animate(t,rain,weather === 'clear');
    const level = weather === 'clear' ? .65 : rain ? lerp(.2,.9,clamp((t-2.9)/9,0,1)) : lerp(.9,.3,t/12);
    water.scale.y = (tank.y1-tank.y0)*level;
    water.position.y = tank.y0+water.scale.y/2;
    shade.material.opacity = weather === 'clear' ? .25 : rain ? 0 : .12+.78*t/12;
    if (moving) return;
    cam.updateMatrixWorld(); pivot.updateMatrixWorld(true);
    const rect = canvas.getBoundingClientRect(), origin = $('markers').getBoundingClientRect();
    for (const {id,button,point} of markers) {
      p.copy(point).applyMatrix4(paper.matrixWorld).project(cam);
      const x = rect.left-origin.left+(1+p.x)*rect.width/2;
      const y = rect.top-origin.top+(1-p.y)*rect.height/2;
      button.style.transform = 'translate('+x+'px,'+y+'px)';
      if (id === 'store') $('hubHint').style.transform = button.style.transform;
    }
  }
  function dispose() {
    pivot.removeFromParent();
    pivot.traverse(o => {
      o.geometry?.dispose();
      o.material?.uniforms?.sprite?.value.dispose();
      o.material?.dispose();
    });
    soil.dispose();
    for (const {button} of markers) button.remove();
  }
  return { hit,pivot,place,fit,select,update,dispose };
}

// 선분 길이를 누적해 같은 속도로 이동
function track(path) {
  const nodes = path.map(([x,y]) => new V(x,y,0)), lengths = [0];
  for (let i=1; i<nodes.length; i++) lengths.push(lengths[i-1]+nodes[i].distanceTo(nodes[i-1]));
  const length = lengths.at(-1);
  return (fraction,p) => {
    const d = fraction*length;
    if (d<0 || d>length) return false;
    let i=1;
    while (lengths[i]<d) i++;
    p.lerpVectors(nodes[i-1],nodes[i],(d-lengths[i-1])/(lengths[i]-lengths[i-1]));
    return true;
  };
}

function particles(data,add,top) {
  const paths = data.flows.rain.map(([a,...rest]) => track([[a[0],top],a,...rest]));
  const pipes = data.flows.fog.map(track);
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 32;
  const ctx = sprite.getContext('2d'), grad = ctx.createRadialGradient(16,16,0,16,16,16);
  grad.addColorStop(0,'white'); grad.addColorStop(.3,'#fffd'); grad.addColorStop(1,'#fff0');
  ctx.fillStyle = grad; ctx.fillRect(0,0,32,32);
  const geo = new THREE.BufferGeometry();
  const pos = new THREE.Float32BufferAttribute(new Float32Array(512*3),3);
  const age = new THREE.Float32BufferAttribute(new Float32Array(512),1);
  geo.setAttribute('position',pos); geo.setAttribute('age',age);
  const uniforms = { sprite:{value:new THREE.CanvasTexture(sprite)}, tint:{value:new THREE.Color()}, scale:{value:1} };
  const mat = new THREE.ShaderMaterial({
    ...overlay, uniforms,
    vertexShader:`
      attribute float age;
      uniform float scale;
      varying float alpha;
      varying float mist;
      void main(){
        vec4 mv = modelViewMatrix * vec4(position,1.);
        gl_Position = projectionMatrix * mv;
        mist = step(0.,age);
        alpha = mist > .5 ? .24*(1.-age) : .92;
        gl_PointSize = clamp((.16 + max(age,0.)*1.35)*scale / -mv.z, 3., 120.);
      }`,
    fragmentShader:`
      uniform sampler2D sprite;
      uniform vec3 tint;
      varying float alpha;
      varying float mist;
      void main(){
        gl_FragColor = vec4(mix(tint,vec3(.52,.88,1.),mist),alpha*texture2D(sprite,gl_PointCoord).a);
      }`
  });
  const dots = add(new THREE.Points(geo,mat),5);
  dots.frustumCulled = false;
  dots.onBeforeRender = renderer => uniforms.scale.value = renderer.domElement.height*.9;
  const p = new V();
  let count;
  function emit(x,y,life=-1) {
    pos.setXYZ(count,x,y,0); age.setX(count++,life);
  }
  return (t,rain,clear) => {
    dots.visible = !clear;
    if (clear) return;
    count = 0;
    uniforms.tint.value.setHex(rain ? 0x1263e6 : 0x45ceff).multiplyScalar(1+cur.night);
    const routes = rain ? paths : pipes;
    const period = rain ? 3.6 : 2, n = rain ? 13 : 12;
    routes.forEach((at,i) => {
      for (let j=0; j<n; j++) {
        const elapsed = t-(j+(.37*i)%1)*period/n;
        if (elapsed>=0 && at((elapsed%period)/(rain ? 2.9 : 1.9),p)) emit(p.x,p.y);
      }
    });
    if (!rain) for (const {point:[x,y],dir:[dx,dy]} of data.nozzles) {
      for (let j=0; j<100; j++) {
        const elapsed = (t-1.9)/2.6-j/100;
        if (elapsed<0) continue;
        const u = elapsed%1, spread = Math.sin(j*87.3)*.85*u;
        emit(x+(dx*3.3*u-dy*spread)*data.scale,y+(dy*3.3*u+dx*spread)*data.scale,u);
      }
    }
    geo.setDrawRange(0,count);
    pos.needsUpdate = age.needsUpdate = true;
  };
}
