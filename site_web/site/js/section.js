  // 앞뒤 면과 그림자에 같은 디더링을 사용한다.
  const restore = [], faded = [], amount = { value:0 };
  function fade(u) {
    amount.value = u;
    for (const [mat,opacity] of faded) mat.opacity = lerp(opacity,.15,u);
  }
  function dither(mat, masked) {
    const compile = mat.onBeforeCompile, key = mat.customProgramCacheKey();
    mat.customProgramCacheKey = () => key + 'section' + masked;
    mat.onBeforeCompile = (sh,renderer) => {
      compile.call(mat,sh,renderer);
      sh.uniforms.treeFade = amount;
      if (masked) {
        sh.vertexShader = 'attribute float treeMask; varying float maskValue;\n' +
          sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nmaskValue = treeMask;');
        sh.fragmentShader = 'varying float maskValue;\n' + sh.fragmentShader;
      }
      sh.fragmentShader = 'uniform float treeFade;\n' + sh.fragmentShader.replace('#include <clipping_planes_fragment>',
        '#include <clipping_planes_fragment>\n' +
        (masked ? 'if(maskValue > 1.5) discard; if(maskValue > 0.5)' : '') +
        '{ float grain = fract(52.982 * fract(dot(floor(gl_FragCoord.xy),vec2(.06711056,.00583715))));' +
        'if(grain < treeFade * .85) discard; }');
    };
  }
  function soften(m,masked) {
    const original = m.material, depth = m.customDepthMaterial;
    const mat = m.material = original.clone();
    mat.onBeforeCompile = original.onBeforeCompile;
    mat.customProgramCacheKey = original.customProgramCacheKey;
    if (masked) dither(mat,true);
    else {
      mat.transparent = true; mat.depthWrite = false;
      faded.push([mat,original.opacity]);
    }
    m.customDepthMaterial = new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking});
    dither(m.customDepthMaterial,masked);
    restore.push(() => {
      mat.dispose(); m.customDepthMaterial.dispose();
      m.material = original; m.customDepthMaterial = depth;
    });
  }
  function hide(i) {
    treeSet.hide(i);
    if (i === null) {
      for (const undo of restore) undo();
      restore.length = faded.length = 0;
      return;
    }
    fade(0);
    const center = pts[i], slab = slabs[i], visible = slab.visible;
    slab.visible = false;
    restore.push(() => slab.visible = visible);
    pts.forEach((p,j) => {
      if (j !== i && dist(center,p)<=36 && slabs[j]) soften(slabs[j],false);
    });
    // 가지가 중심에서 3m까지 뻗는 것으로 보고 후보 범위를 넓힌다.
    const candidates = pts.filter(q => dist(center,q)<=144), p = new V();
    for (const m of merged) {
      const geo = m.geometry, pos = geo.attributes.position;
      const mask = geo.attributes.treeMask ?? new THREE.Uint8BufferAttribute(new Uint8Array(pos.count),1);
      mask.array.fill(0);
      m.updateWorldMatrix(true,false);
      for (let k=0; k<pos.count; k++) {
        p.fromBufferAttribute(pos,k).applyMatrix4(m.matrixWorld);
        if (dist(center,p)>81) continue;
        const owner = nearest(p,candidates);
        if (dist(center,owner)<=36) mask.setX(k,owner===center ? 2 : 1);
      }
      geo.setAttribute('treeMask',mask); mask.needsUpdate = true;
      soften(m,true);
    }
  }
// 가로수 선택과 2D 단면 (SPEC §9)
import * as THREE from 'three';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { state, set, cur } from './state.js';

const $ = id => document.getElementById(id);
const V = THREE.Vector3;
const { clamp, lerp } = THREE.MathUtils;
const ink = { slab:0x3da260, cover:0x3da260, frame:0x774c31, trunk:0x774c31, struct:0x774c31,
  plate:0x48505c, pipe:0x1d69cc, tank:0x1d69cc, fog:0x35aee2 };
const overlay = { transparent:true, fog:false, depthTest:false, depthWrite:false };

// 판 번호와 위치 배열은 순서가 다르다.
function treeIndex(pts, treeSet) {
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

  // 합쳐진 메시는 인덱스만 임시로 접는다. 그림자에도 같은 결과가 적용된다.
  const restore = [];
  function hide(i) {
    treeSet.hide(i);
    if (i === null) {
      for (const undo of restore) undo();
      restore.length = 0;
      return;
    }
    const slab = slabs[i];
    slab.visible = false;
    restore.push(() => slab.visible = true);
    const center = pts[i], neighbors = pts.filter(q => dist(center,q) < 36);
    const a = new V(), b = new V();
    for (const m of merged) {
      const { index, attributes:{ position } } = m.geometry;
      const arr = index.array, saved = [];
      for (let k = 0; k < arr.length; k += 3) {
        a.fromBufferAttribute(position,arr[k]);
        a.add(b.fromBufferAttribute(position,arr[k+1])).add(b.fromBufferAttribute(position,arr[k+2]));
        a.multiplyScalar(1/3).applyMatrix4(m.matrixWorld);
        if (dist(center,a) > 9 || nearest(a,neighbors) !== center) continue;
        saved.push(k, arr[k+1], arr[k+2]);
        arr[k+1] = arr[k+2] = arr[k];
      }
      index.needsUpdate = true;
      restore.push(() => {
        for (let j = 0; j < saved.length; j += 3) {
          arr[saved[j]+1] = saved[j+1]; arr[saved[j]+2] = saved[j+2];
        }
        index.needsUpdate = true;
      });
    }
  }
  const ray = new THREE.Raycaster();
  function pick(e,cam) {
    if (state.noTrees || !treeSet.group.visible) return null;
    ray.setFromCamera({x:2*e.clientX/innerWidth-1, y:1-2*e.clientY/innerHeight},cam);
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
  return { hide, pick, highlight, fade, amount };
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
  const index = treeIndex(pts,treeSet);
  const defaults = {};
  for (const key of ['enablePan','zoomToCursor','minDistance','maxDistance','minPolarAngle','maxPolarAngle','minAzimuthAngle','maxAzimuthAngle','mouseButtons','touches'])
    defaults[key] = ctl[key];
  let sheet, saved, move, pending, down, hoverEvent;
  const root = $('section'), error = $('sectionError');
  function fly(p,t,leaving) {
    ctl.enabled = false;
    // 반대편에서 돌아갈 때도 시선이 중심을 통과하지 않게 회전 보간
    const from = new THREE.Spherical().setFromVector3(cam.position.clone().sub(ctl.target));
    const to = new THREE.Spherical().setFromVector3(p.clone().sub(t));
    const angle = to.theta-from.theta;
    to.theta = from.theta + Math.atan2(Math.sin(angle),Math.cos(angle));
    move = { p,t,leaving,fade:index.amount.value,from,to,fov:cam.fov,target:ctl.target.clone(),start:performance.now() };
  }
  async function read(name) {
    const r = await fetch('assets/data/'+name+'.json');
    if (!r.ok) throw Error(name+' '+r.status);
    return r.json();
  }
  async function enter(i) {
    if (pending || saved) return;
    error.hidden = true;
    const token = pending = {};
    canvas.classList.add('loading');
    try {
      if (!sheet) {
        const data = await Promise.all([read('section'),read('parts')]);
        if (pending !== token) return;
        sheet = makeSheet(...data,cam);
        scene.add(sheet.pivot);
      }
    } catch (err) {
      console.error(err);
      if (pending === token) { error.hidden = false; setTimeout(() => error.hidden = true,4000); }
      return;
    } finally {
      if (pending === token) { pending = null; canvas.classList.remove('loading'); }
    }
    if (state.noTrees || down) return;
    cancelMotion(); hover(null);
    saved = { fov:cam.fov, p:cam.position.clone(), t:ctl.target.clone(), mode:state.mode };
    // 남아 있는 이동 관성만 소진
    ctl.enableDamping = false; ctl.update(); ctl.enableDamping = true;
    cam.position.copy(saved.p); ctl.target.copy(saved.t);
    set({mode:'section',selTree:i});
    index.hide(i);
    const dir = roadNormal(pts[i],saved.p,lanes);
    const yaw = Math.atan2(dir.x,dir.z);
    const target = sheet.place(pts[i],yaw);
    const distance = sheet.fit();
    Object.assign(ctl, { enablePan:false, zoomToCursor:false, minDistance:5, maxDistance:distance*1.45,
      minPolarAngle:THREE.MathUtils.degToRad(65), maxPolarAngle:THREE.MathUtils.degToRad(115),
      minAzimuthAngle:wrap(yaw-limit), maxAzimuthAngle:wrap(yaw+limit),
      mouseButtons:{LEFT:THREE.MOUSE.ROTATE,RIGHT:THREE.MOUSE.ROTATE,MIDDLE:THREE.MOUSE.DOLLY},
      touches:{ONE:THREE.TOUCH.ROTATE,TWO:THREE.TOUCH.DOLLY_ROTATE} });
    root.hidden = false; $('markers').hidden = true;
    fly(target.clone().addScaledVector(dir,distance),target,false);
  }
  function exit() {
    pending = null; canvas.classList.remove('loading');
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
  function update(now,dt) {
    if (move) {
      const k = clamp((now-move.start)/1200,0,1), u = k*k*(3-2*k);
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
          root.hidden = true; sheet.pivot.visible = false;
          index.hide(null);
          set({mode:saved.mode, selTree:null}); saved = null;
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
    sheet.update(now,dt,!!move);
  }
  function hover(i) {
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
    if (saved) { sheet.select(null); return; }
    const i = index.pick(e,cam);
    if (i !== null) enter(i);
  });
  return { update, exit };
}

// 도면 좌표의 원점은 지반, 회전축은 시트 가운데
function makeSheet(data, parts, cam) {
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
    uniforms:{ tint:{value:tint}, ground:{value:-bottom/(top-bottom)} },
    vertexShader:`
      varying vec2 st;
      void main() {
        st = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
    fragmentShader:`
      varying vec2 st;
      uniform vec3 tint;
      uniform float ground;
      void main() {
        vec2 edge = smoothstep(vec2(0.),vec2(.19,.055),min(st,1.-st));
        vec3 soil = vec3(.28,.16,.08);
        gl_FragColor = vec4(mix(tint,soil,.14*(1.-step(ground,st.y))),.60*edge.x*edge.y);
      }`
  });
  add(new THREE.Mesh(new THREE.PlaneGeometry(width,top-bottom),bg),0).position.y = mid;
  const groundGeo = new THREE.BufferGeometry().setFromPoints([new V(left*.78,0,0),new V(right*.78,0,0)]);
  const ground = new THREE.LineBasicMaterial({...overlay,opacity:.75});
  add(new THREE.Line(groundGeo,ground),2);
  const [x0,,x1] = data.meta.bounds;
  const shade = rect((x0+x1)/2,.1,x1-x0,.2,0x020911,0,2);
  const tank = data.tankWater;
  const water = rect(0,0,tank.x1-tank.x0,1,0x39acfc,.78,2);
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
    const button = document.createElement('button');
    button.className = id; button.setAttribute('aria-label',part.name);
    button.textContent = id === 'branch' ? '지지구조' : part.name[0];
    button.onclick = () => select(id);
    $('markers').append(button);
    markers.push({id,button,point:new V(...data.groups[id].anchor,0)});
  }
  const animate = particles(data,add,top);
  const p = new V();
  let start, weather;
  function place(base,yaw) {
    pivot.rotation.y = yaw;
    pivot.visible = true; weather = null; select(null);
    pivot.position.copy(base); pivot.position.y += mid;
    return pivot.position.clone();
  }
  function fit() {
    const h = Math.max(.5,1-152/innerHeight);
    return Math.max(16,Math.max((top-bottom)/h,width/(cam.aspect*.94))/(2*Math.tan(29*Math.PI/180)));
  }
  function update(now,dt,moving) {
    tint.lerpColors(ivory,cloud,clamp(cur.rain,0,1)).lerp(dusk,cur.night);
    for (const [key,line] of Object.entries(layers)) {
      line.material.color.setHex(ink[key]).lerp(white,.32*cur.night);
    }
    ground.color.copy(layers.plate.material.color);
    for (const [key,line] of accents) {
      line.material.color.copy(layers[key==='shade' ? 'slab' : key].material.color).lerp(white,.22);
    }
    if (weather !== state.weather || moving) {
      weather = state.weather; start = now;
      for (const {id,button} of markers) button.classList.toggle('current',parts[id].weather === weather);
    }
    const t = ((now-start)/1000)%12, rain = weather === 'rain';
    animate(t,rain);
    const level = rain ? lerp(.2,.9,clamp((t-2.9)/9,0,1)) : lerp(.9,.3,t/12);
    water.scale.y = (tank.y1-tank.y0)*level;
    water.position.y = tank.y0+water.scale.y/2;
    shade.material.opacity = rain ? 0 : .12+.78*t/12;
    if (moving) return;
    cam.updateMatrixWorld(); pivot.updateMatrixWorld(true);
    for (const {button,point} of markers) {
      p.copy(point).applyMatrix4(paper.matrixWorld).project(cam);
      button.style.transform = 'translate('+((1+p.x)*innerWidth/2)+'px,'+((1-p.y)*innerHeight/2)+'px)';
    }
  }
  return { pivot,place,fit,select,update };
}

// 선분 길이를 누적해 같은 속도로 이동
function track(path) {
  const nodes = path.map(([x,y]) => new V(x,y,0)), lengths = [0];
  for (let i=1; i<nodes.length; i++) lengths.push(lengths[i-1]+nodes[i].distanceTo(nodes[i-1]));
  const length = lengths.at(-1);
  return (d,p) => {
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
  return (t,rain) => {
    count = 0;
    uniforms.tint.value.setHex(rain ? 0x1263e6 : 0x45ceff).multiplyScalar(1+cur.night);
    const routes = rain ? paths : pipes;
    const period = rain ? 3.6 : 2, n = rain ? 13 : 12;
    routes.forEach((at,i) => {
      for (let j=0; j<n; j++) {
        const elapsed = t-(j+(.37*i)%1)*period/n;
        if (elapsed>=0 && at((elapsed%period)*(rain ? 5.5 : 3),p)) emit(p.x,p.y);
      }
    });
    if (!rain) for (const {point:[x,y],dir:[dx,dy]} of data.nozzles) {
      for (let j=0; j<100; j++) {
        const elapsed = (t-1.9)/2.6-j/100;
        if (elapsed<0) continue;
        const u = elapsed%1, spread = Math.sin(j*87.3)*.85*u;
        emit(x+dx*3.3*u-dy*spread,y+dy*3.3*u+dx*spread,u);
      }
    }
    geo.setDrawRange(0,count);
    pos.needsUpdate = age.needsUpdate = true;
  };
}
