// 하늘, 빛, 후처리(색 보정·아지랑이·렌즈 물방울·블룸), 밤 발광 (SPEC §5)
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

export const skyShader = {
  uniforms: { uTop: { value: new THREE.Color() }, uBot: { value: new THREE.Color() } },
  vertexShader: `varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }`,
  fragmentShader: `uniform vec3 uTop, uBot; varying vec3 vP;
    void main(){ float h = smoothstep(-0.05, 0.55, vP.y); gl_FragColor = vec4(mix(uBot, uTop, h), 1.); }`,
};

// 표시 공간(sRGB)에서 적용: 아지랑이 → 렌즈 물방울 → 색 보정 → 비네트
const GradeShader = {
  uniforms: { tDiffuse: { value: null }, uSat: { value: 1 }, uTint: { value: new THREE.Color(1, 1, 1) }, uContrast: { value: 1 },
    uBright: { value: 0 }, uVig: { value: 0 }, uHaze: { value: 0 }, uDrops: { value: 0 }, uTime: { value: 0 }, uAspect: { value: 1 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform vec3 uTint; uniform float uSat, uContrast, uBright, uVig, uHaze, uDrops, uTime, uAspect;
    varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    // 한 층의 물방울: 칸마다 하나, 맺혔다가 흘러내리며 사라짐. 굴절 오프셋과 밝기 반환
    vec3 drops(vec2 uv, float scale, float speed){
      vec2 p = uv * vec2(uAspect, 1.) * scale; vec2 id = floor(p), f = fract(p) - .5;
      float n = hash(id), life = fract(uTime * speed + n * 7.);
      vec2 c = vec2(hash(id + 1.3) - .5, hash(id + 2.7) - .5) * .5; c.y += .25 - life * life * .6;
      float r = (.10 + .10 * hash(id + 5.1)) * (1. - .4 * life);
      vec2 d = f - c; d.y *= 1. + life;                       // 흘러내릴 때 세로로 늘어남
      float m = smoothstep(r, r * .7, length(d)) * step(.45, n) * (1. - life);
      return vec3(-d * m * 1.4 / scale, m);
    }
    void main(){
      vec2 uv = vUv;
      float h = uHaze * (1. - smoothstep(.05, .8, uv.y));
      uv += h * .0035 * vec2(sin(uv.y * 95. + uTime * 4.1), cos(uv.x * 71. + uTime * 3.3));
      vec3 a = drops(vUv, 6., .12), b = drops(vUv + .37, 11., .2);
      uv += (a.xy + b.xy) * uDrops;
      vec3 col = texture2D(tDiffuse, uv).rgb;
      col += (a.z + b.z) * uDrops * .05;
      float l = dot(col, vec3(.299, .587, .114));
      col = mix(vec3(l), col, uSat) * uTint;
      col = (col - .5) * uContrast + .5 + uBright;
      col *= 1. - uVig * smoothstep(.35, .9, length(vUv - .5));
      gl_FragColor = vec4(col, 1.);
    }`,
};

// ---- 가장자리 흐림: 가로수 줄(선분 A-B)에서 멀어질수록 안개색으로 사라짐. 카메라 거리 안개와 큰 쪽을 씀 ----
export const fade = { uFadeA: { value: new THREE.Vector3() }, uFadeB: { value: new THREE.Vector3() }, uFadeR: { value: new THREE.Vector2(100, 250) }, uNight: { value: 0 },
  uBox: { value: new THREE.Vector4(-1e6, -1e6, 1e6, 1e6) } };                 // 모델 지면의 (x0, z0, x1, z1): 잘린 끝이 보이지 않게 흐림
// 밤 창문: 단순 건물 벽은 텍스처의 창 위치(UV), 원경 매스는 월드 좌표 3m 격자에 창을 그려 무작위로 켬
const winMode = m => m.name.startsWith('단순건물_벽') ? 'WIN_UV' : m.name.startsWith('far_wall') ? 'WIN_WORLD' : '';
export function edgeFade(mat) {
  if (mat.userData.edgeFade || !mat.fog || mat.isShaderMaterial) return;
  mat.userData.edgeFade = true;
  const mode = winMode(mat);
  mat.customProgramCacheKey = () => 'fade' + mode;
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, fade);
    if (mode) sh.fragmentShader = `#define ${mode}\n` + sh.fragmentShader;
    sh.vertexShader = sh.vertexShader
      .replace('#include <fog_pars_vertex>', '#include <fog_pars_vertex>\nvarying vec3 vFadeW, vWinN;')
      .replace('#include <fog_vertex>', `#include <fog_vertex>
        { vec4 fw = vec4(transformed, 1.);
        #ifdef USE_INSTANCING
          fw = instanceMatrix * fw;
        #endif
          vFadeW = (modelMatrix * fw).xyz; vWinN = ${mat.isMeshBasicMaterial || mat.isPointsMaterial ? 'vec3(0.)' : 'normalize(mat3(modelMatrix) * objectNormal)'}; }`);   // Basic·Points 재질엔 법선이 없음
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <fog_pars_fragment>', '#include <fog_pars_fragment>\nvarying vec3 vFadeW, vWinN; uniform vec3 uFadeA, uFadeB; uniform vec2 uFadeR; uniform float uNight; uniform vec4 uBox;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        #if defined(WIN_UV) || defined(WIN_WORLD)
        { float vert = 1. - smoothstep(.3, .6, abs(vWinN.y));
          #ifdef WIN_UV
            vec2 g = vMapUv;
          #else
            vec2 tg = normalize(vec2(-vWinN.z, vWinN.x));
            vec2 g = vec2(dot(vFadeW.xz, tg), vFadeW.y) / 3.;
          #endif
          vec2 f = fract(g), id = floor(g);
          float win = step(.25, f.x) * step(f.x, .75) * step(.233, f.y) * step(f.y, .7);
          float h = fract(sin(dot(id, vec2(12.9898, 78.233)) + vWinN.x * 7. + vWinN.z * 3.) * 43758.5453);
          vec3 wc = mix(vec3(1., .76, .48), vec3(.85, .9, 1.), step(.82, h));
          totalEmissiveRadiance += wc * win * step(.42, h) * vert * uNight * .8; }
        #endif`)
      .replace('#include <fog_fragment>', `
        #ifdef USE_FOG
        { vec2 p = vFadeW.xz, a = uFadeA.xz, ab = uFadeB.xz - a;
          float d = length(p - a - ab * clamp(dot(p - a, ab) / dot(ab, ab), 0., 1.));
          vec2 in2 = min(p - uBox.xy, uBox.zw - p);                     // 모델 경계 안쪽 80m부터 흐려져 경계에서 완전히 사라짐
          float f = max(smoothstep(fogNear, fogFar, vFogDepth), smoothstep(uFadeR.x, uFadeR.y, d));
          f = max(f, 1. - smoothstep(0., 80., min(in2.x, in2.y)));
          gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, f); }
        #endif`);
  };
  mat.needsUpdate = true;
}

export function makeLook({ renderer, scene, cam, hemi, sun, low }) {
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1500, 32, 16), new THREE.ShaderMaterial({ ...skyShader, uniforms: THREE.UniformsUtils.clone(skyShader.uniforms), side: THREE.BackSide, depthWrite: false, fog: false }));
  sky.renderOrder = -1; scene.add(sky); scene.background = null;

  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: low ? 0 : 4 }));
  composer.addPass(new RenderPass(scene, cam));
  const bloom = low ? null : new UnrealBloomPass(new THREE.Vector2(256, 256), 0.6, 0.5, 0.85);
  if (bloom) { composer.addPass(bloom); const bs = bloom.setSize.bind(bloom); bloom.setSize = (w, h) => bs(w / 2, h / 2); }   // 번짐은 절반 해상도로 (SPEC §14)
  composer.addPass(new OutputPass());
  const grade = new ShaderPass(GradeShader);
  composer.addPass(grade);

  const glass = [], lamps = [];
  const attach = model => model.traverse(o => {
    if (!o.isMesh) return;
    if (o.material.userData.kind === 'glass') glass.push(o.material);
    if (o.name.startsWith('street_lamp')) lamps.push(o.material);
  });
  const WARM = new THREE.Color('#ffc983'), tint = new THREE.Color();

  function update(c, t, target, detail) {
    const zd = cam.position.distanceTo(target);            // 멀리서 볼 때도 도시가 안개에 묻히지 않게
    sky.position.copy(cam.position);
    sky.material.uniforms.uTop.value.copy(c.skyTop); sky.material.uniforms.uBot.value.copy(c.fogColor);   // 지평선 = 흐려진 가장자리 색
    if (detail) {
      scene.fog.color.set('#91989e'); scene.fog.near = 10; scene.fog.far = 60;
      sky.material.uniforms.uBot.value.copy(scene.fog.color);
    } else {
      scene.fog.color.copy(c.fogColor); scene.fog.near = c.fogNear + zd * 0.8; scene.fog.far = c.fogFar + zd;
    }
    hemi.color.copy(c.hemiSky); hemi.groundColor.copy(c.hemiGround); hemi.intensity = c.hemiI;
    sun.color.copy(c.sunColor); sun.intensity = c.sunI;
    renderer.toneMappingExposure = c.exposure;
    const u = grade.uniforms;
    u.uSat.value = c.sat; u.uTint.value.copy(tint.copy(c.tint).convertLinearToSRGB()); u.uContrast.value = c.contrast;
    u.uBright.value = c.bright; u.uVig.value = c.vignette; u.uHaze.value = c.haze * (low ? 0.5 : 1);
    u.uDrops.value = Math.min(1, c.rain); u.uTime.value = t;
    if (detail) u.uHaze.value = u.uDrops.value = 0;
    if (bloom) { bloom.enabled = !detail && c.night > 0.02; bloom.strength = 0.7 * c.night; }
    fade.uNight.value = c.night;
    for (const m of glass) { m.emissive.copy(WARM); m.emissiveIntensity = 0.32 * c.night; }
    for (const m of lamps) { m.emissive.copy(WARM); m.emissiveIntensity = 1.4 * c.night; }
  }
  function setSize(w, h) { composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(w, h); grade.uniforms.uAspect.value = w / h; }
  function warmBloom() {
    if (!bloom || bloom.enabled) return;
    const previous = renderer.getRenderTarget(), screen = bloom.renderToScreen;
    const scratch = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType });
    try {
      bloom.renderToScreen = false;
      renderer.setRenderTarget(scratch);
      renderer.clear();
      bloom.render(renderer, null, scratch, 0, false);
    } finally {
      renderer.setRenderTarget(previous);
      bloom.renderToScreen = screen;
      scratch.dispose();
    }
  }
  return { composer, update, attach, setSize, warmBloom };
}
