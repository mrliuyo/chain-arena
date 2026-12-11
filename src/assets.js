// 載入 Quaternius 的 CC0 模型（glTF），並提供複製與動畫播放。
// 模型載入失敗（例如離線）時，遊戲會改用 models.js 的基本幾何模型。
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { makeGladiator } from './models.js';

// height：遊戲裡的身高（公尺）；yaw：讓模型面向 +Z 的修正角度
const DEFS = {
  knight: { file: 'Knight_Male.gltf', height: 2.1, yaw: 0, fixColor: true },
  viking: { file: 'Viking_Male.gltf', height: 2.1, yaw: 0, fixColor: true },
  wolf:   { file: 'Wolf.gltf',        height: 1.25, yaw: 0, fixColor: true },
  boar:   { file: 'Bull.gltf',        height: 2.0, yaw: 0, fixColor: true },
  brute:  { file: 'Yeti.gltf',        height: 3.3, yaw: 0 },
  lion:   { file: 'Demon.gltf',       height: 3.9, yaw: 0 },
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
      assets[k] = { scene: gltf.scene, clips: gltf.animations, scale: DEFS[k].height / h, yaw: DEFS[k].yaw };
      onProgress?.(++done / keys.length);
    })
  );
  assetsReady = true;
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
  return { group, mats, anim: new Animator(root, a.clips), bone: (n) => root.getObjectByName(n) };
}

// 角鬥士模型沒有武器：把劍綁在右手的骨頭上（遊戲與動作測試頁共用）
export function armWithSword(m, color = 0xf5f5f5) {
  const hand = m.bone('FistR') || m.bone('Fist.R'); // GLTFLoader 會拿掉名稱裡的點
  if (!hand) return null;
  const sword = makeGladiator(color).sword;
  sword.position.set(0, 0, 0);
  sword.rotation.set(0, 0, 0);
  const holder = new THREE.Group();
  holder.rotation.set(-Math.PI / 2, 0, 0); // 劍刃朝拳頭的 +Y，揮劍時才會往前劈
  m.group.updateMatrixWorld(true);
  holder.scale.setScalar((1 / hand.getWorldScale(new THREE.Vector3()).x) * 1.1 * m.group.scale.x);
  holder.add(sword);
  hand.add(holder);
  sword.traverse((o) => { if (o.isMesh) { o.castShadow = true; m.mats.push(o.material); } });
  return sword;
}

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
  }
}
