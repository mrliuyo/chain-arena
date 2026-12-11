// 載入 Quaternius 的 CC0 模型（glTF），並提供複製與動畫播放。
// 模型載入失敗（例如離線）時，遊戲會改用 models.js 的基本幾何模型。
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { makeGladiator } from './models.js';

// height：遊戲裡的身高（公尺）；yaw：讓模型面向 +Z 的修正角度
const DEFS = {
  knight: { file: 'Knight_Male.gltf', height: 2.1, yaw: 0, fixColor: true, guard: true },
  viking: { file: 'Viking_Male.gltf', height: 2.1, yaw: 0, fixColor: true, guard: true },
  wolf:   { file: 'Wolf.gltf',        height: 1.25, yaw: 0, fixColor: true },
  boar:   { file: 'Bull.gltf',        height: 2.0, yaw: 0, fixColor: true },
  brute:  { file: 'Yeti.gltf',        height: 3.3, yaw: 0 },
  lion:   { file: 'Demon.gltf',       height: 3.9, yaw: 0, groundIgnore: ['Trident'] }, // 三叉戟插地不算
};

export const assets = {};
export let assetsReady = false;

export async function loadAssets(onProgress) {
  const loader = new GLTFLoader();
  const keys = Object.keys(DEFS);
  let done = 0;
  await Promise.all(
    keys.map(async (k) => {
      const gltf = await loader.loadAsync(`assets/models/${DEFS[k].file}`);
      // 這幾包舊模型的顏色在 three.js 裡會偏暗，轉回原本的亮度
      if (DEFS[k].fixColor) {
        gltf.scene.traverse((o) => {
          if (!o.isMesh) return;
          for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (!m.map) m.color.convertLinearToSRGB();
        });
      }
      gltf.scene.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(gltf.scene, true);
      const h = box.max.y - box.min.y || 1;
      if (DEFS[k].guard) gltf.animations.push(makeBlockClip(gltf.scene, gltf.animations));
      const ground = measureGround(gltf.scene, gltf.animations, DEFS[k].groundIgnore);
      assets[k] = { scene: gltf.scene, clips: gltf.animations, ground, scale: DEFS[k].height / h, yaw: DEFS[k].yaw };
      onProgress?.(++done / keys.length);
    })
  );
  assetsReady = true;
}

// 模型沒有格擋動作：拿「出拳」的起手架式，再把右手腕轉成劍橫擋在胸前，做成一個靜止姿勢
const GUARD_BLADE = new THREE.Vector3(0.95, 0.25, 0.25).normalize(); // 劍刃方向（模型面向 +Z）
function makeBlockClip(root, clips) {
  const src = clips.find((c) => c.name === 'Punch');
  const nodes = new Map();
  root.traverse((o) => nodes.set(o.name, o));
  const saved = [...nodes.values()].map((o) => [o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]);

  const mixer = new THREE.AnimationMixer(root);
  mixer.clipAction(src).play();
  mixer.update(0);
  root.updateMatrixWorld(true);

  const fist = nodes.get('FistR');
  if (fist) {
    const q = fist.getWorldQuaternion(new THREE.Quaternion());
    const blade = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    const world = new THREE.Quaternion().setFromUnitVectors(blade, GUARD_BLADE).multiply(q);
    const parent = fist.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
    fist.quaternion.copy(parent.multiply(world));
  }

  // 每個有動畫的骨頭都記下目前的姿勢，做成兩個相同關鍵格的循環
  const tracks = src.tracks.map((t) => {
    const [name, prop] = t.name.split('.');
    const v = nodes.get(name)[prop];
    const Track = prop === 'quaternion' ? THREE.QuaternionKeyframeTrack : THREE.VectorKeyframeTrack;
    return new Track(t.name, [0, 1], [...v.toArray(), ...v.toArray()]);
  });

  mixer.stopAllAction();
  mixer.uncacheRoot(root);
  for (const [o, pos, quat, scl] of saved) { o.position.copy(pos); o.quaternion.copy(quat); o.scale.copy(scl); }
  root.updateMatrixWorld(true);
  return new THREE.AnimationClip('Block', 1, tracks);
}

// 有些動作會讓身體低於地板（翻滾時頭、倒地時身體、巨人跑步時腳）。
// 載入時把每個動作逐格算出「最低點低於地板多少」，播放時把模型往上抬這麼多，最低點就剛好貼地。
const GROUND_FPS = 30;
function measureGround(root, clips, ignore = []) {
  const meshes = [];
  root.traverse((o) => { if (o.isSkinnedMesh && !ignore.includes(o.name)) meshes.push(o); });
  const nodes = [];
  root.traverse((o) => nodes.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]));
  const mixer = new THREE.AnimationMixer(root);
  const v = new THREE.Vector3();
  const out = {};
  for (const clip of clips) {
    const action = mixer.clipAction(clip);
    mixer.stopAllAction();
    action.reset().play();
    const n = Math.max(1, Math.ceil(clip.duration * GROUND_FPS));
    const lift = new Float32Array(n + 1);
    for (let i = 0; i <= n; i++) {
      action.time = (clip.duration * i) / n;
      mixer.update(0);
      root.updateMatrixWorld(true);
      let min = Infinity;
      for (const m of meshes) {
        const count = m.geometry.attributes.position.count;
        for (let k = 0; k < count; k += 2) {
          m.getVertexPosition(k, v);
          v.applyMatrix4(m.matrixWorld);
          if (v.y < min) min = v.y;
        }
      }
      lift[i] = Math.max(0, -min);
    }
    out[clip.name] = lift;
  }
  mixer.stopAllAction();
  mixer.uncacheRoot(root);
  for (const [o, p, q, sc] of nodes) { o.position.copy(p); o.quaternion.copy(q); o.scale.copy(sc); }
  root.updateMatrixWorld(true);
  return out;
}

// 複製一份可獨立播放動畫、獨立閃白的模型
export function instance(key) {
  const a = assets[key];
  const root = SkeletonUtils.clone(a.scene);
  const mats = [];
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true;
    o.receiveShadow = true;
    o.frustumCulled = false;
    o.material = Array.isArray(o.material) ? o.material.map((m) => m.clone()) : o.material.clone();
    (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => mats.push(m));
  });
  root.scale.setScalar(a.scale);
  root.rotation.y = a.yaw;
  const group = new THREE.Group();
  group.add(root);
  const anim = new Animator(root, a.clips);
  anim.ground = a.ground;
  anim.groundScale = a.scale;
  anim.groundIgnore = DEFS[key].groundIgnore;
  return { group, mats, anim, bone: (n) => root.getObjectByName(n) };
}

// 角鬥士模型沒有武器：把劍綁在右手的骨頭上（遊戲與動作測試頁共用）
// 三種握法（逐一量過每個動作的劍尖高度，都不會插進地板）：
//   持劍：平常（待機、跑步、翻滾、受傷、起身）劍朝上前方
//   揮砍：揮劍往前劈與格擋時，劍刃朝拳頭的 +Y
//   倒地：躺下時劍平放在身邊
const GRIP_CARRY = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2 + 2.4, -0.3, 0));
const GRIP_SLASH = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
const GRIP_DOWN = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2 + 2.4, 0, 0));
const SWORD_SIZE = 0.8; // 劍的大小（1＝原本的幾何模型）
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// 某個動作在某個進度時要用多少「揮砍握法」（0＝持劍、1＝揮砍）
export function slashGrip(clip, progress) {
  if (clip === 'Block') return 1;
  if (clip === 'SwordSlash') return smooth(0.02, 0.12, progress) * (1 - smooth(0.68, 0.8, progress));
  return 0;
}

export function armWithSword(m, color = 0xf5f5f5) {
  const hand = m.bone('FistR') || m.bone('Fist.R'); // GLTFLoader 會拿掉名稱裡的點
  if (!hand) return null;
  const sword = makeGladiator(color).sword;
  sword.position.set(0, 0, 0);
  sword.rotation.set(0, 0, 0);
  const holder = new THREE.Group();
  holder.quaternion.copy(GRIP_CARRY);
  m.group.updateMatrixWorld(true);
  holder.scale.setScalar((1 / hand.getWorldScale(new THREE.Vector3()).x) * SWORD_SIZE * m.group.scale.x);
  holder.add(sword);
  hand.add(holder);
  sword.traverse((o) => { if (o.isMesh) { o.castShadow = true; m.mats.push(o.material); } });

  const target = new THREE.Quaternion();
  // 每一格呼叫：依目前動作與進度切換握法；snap＝直接到位（逐格檢視時用）
  m.grip = (clip, progress, dt, snap = false) => {
    if (clip === 'Death') target.copy(GRIP_DOWN);
    else target.copy(GRIP_CARRY).slerp(GRIP_SLASH, slashGrip(clip, progress));
    if (snap) holder.quaternion.copy(target);
    else holder.quaternion.slerp(target, Math.min(1, dt * 25));
  };
  return sword;
}

const _v = new THREE.Vector3(), _p = new THREE.Vector3();
export class Animator {
  constructor(root, clips) {
    this.mixer = new THREE.AnimationMixer(root);
    this.actions = {};
    for (const c of clips) this.actions[c.name] = this.mixer.clipAction(c);
    this.cur = null;
    this.name = '';
    this.lock = 0; // 一次性動作播放中，移動動畫不會蓋掉它
  }
  has(name) { return !!this.actions[name]; }
  duration(name) { return this.actions[name]?.getClip().duration ?? 0; }

  // once：只播一次；length：希望這個動作花幾秒（會自動調整速度）
  play(name, { once = false, fade = 0.12, speed = 1, length, restart = false, hold = false } = {}) {
    const a = this.actions[name];
    if (!a) return;
    if (length) speed = a.getClip().duration / length;
    if (this.cur === a && !restart) { a.timeScale = speed; return; }
    a.reset();
    a.enabled = true;
    a.timeScale = speed;
    a.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    a.clampWhenFinished = once;
    a.setEffectiveWeight(1);
    if (this.cur && this.cur !== a) a.crossFadeFrom(this.cur, fade, false);
    a.play();
    this.cur = a;
    this.name = name;
    // 線上時，客人照這份紀錄重播同一個動作
    this.ver = (this.ver || 0) + 1;
    this.req = [name, once ? 1 : 0, fade, Math.round(speed * 1000) / 1000, hold ? 1 : 0];
    this.lock = once && !hold ? a.getClip().duration / speed : hold ? Infinity : 0;
  }

  // 沒有一次性動作在播時，才切換移動／待機動畫
  loop(name, speed = 1) {
    if (this.lock > 0) return;
    this.play(name, { speed });
  }

  update(dt) {
    this.lock -= dt;
    this.mixer.update(dt);
    this.applyGround();
  }

  // 依目前播放中的動作決定要抬高多少，讓模型最低點貼地。
  // 兩個動作交接時姿勢是混合的，取較高的那個比較保險（寧可浮一點也不要插進地板）。
  applyGround() {
    if (!this.ground) return;
    let lift = 0, blending = 0;
    for (const [name, a] of Object.entries(this.actions)) {
      if (!a.isScheduled() || !a.enabled) continue; // 停掉的動作不算
      const w = a.getEffectiveWeight();
      const curve = this.ground[name];
      if (w <= 0 || !curve) continue;
      const d = a.getClip().duration || 1;
      const f = Math.min(1, Math.max(0, a.time / d)) * (curve.length - 1);
      const i = Math.floor(f), t = f - i;
      const here = curve[i] + (curve[Math.min(i + 1, curve.length - 1)] - curve[i]) * t;
      if (w > 0.02) { lift = Math.max(lift, here); blending++; }
    }
    const root = this.mixer.getRoot();
    root.position.y = lift * this.groundScale;
    // 交接中的混合姿勢可能比前後兩個動作都低：這時實際量一次（只取部分頂點）補上差距
    if (blending > 1) {
      root.updateMatrixWorld(true);
      if (!this.groundMeshes) {
        this.groundMeshes = [];
        root.traverse((o) => { if (o.isSkinnedMesh && !this.groundIgnore?.includes(o.name)) this.groundMeshes.push(o); });
      }
      let min = Infinity;
      for (const m of this.groundMeshes) {
        const count = m.geometry.attributes.position.count;
        for (let k = 0; k < count; k += 8) {
          m.getVertexPosition(k, _v);
          _v.applyMatrix4(m.matrixWorld);
          if (_v.y < min) min = _v.y;
        }
      }
      const floor = root.parent ? root.parent.getWorldPosition(_p).y : 0;
      if (min < floor) root.position.y += (floor - min) / (root.parent?.getWorldScale(_p).y || 1);
    }
  }
}
