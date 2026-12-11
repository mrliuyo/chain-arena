// 動作測試頁：選模型、播放每一個動作、慢放與逐格查看
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { loadAssets, instance, armWithSword } from './assets.js';
import { ENEMIES, ANIM, SLASH_LEN, SLASH_HIT, COLORS, ROLL_T } from './config.js';

const $ = (id) => document.getElementById(id);
const FRAME = 1 / 30;

const MODELS = [
  { key: 'knight', name: '騎士（P1）', gladiator: true, color: COLORS.p1 },
  { key: 'viking', name: '維京人（P2）', gladiator: true, color: COLORS.p2 },
  { key: 'wolf', name: '野狼' },
  { key: 'boar', name: '蠻牛' },
  { key: 'brute', name: '巨人' },
  { key: 'lion', name: '魔王' },
];

// 遊戲裡怎麼用這些動作：用途、遊戲中的播放長度（秒）、造成傷害的區段（0–1）
function gameUse(model) {
  if (model.gladiator) {
    return {
      Idle: { use: '待機' },
      Run: { use: '移動（依速度調整播放速率）' },
      SwordSlash: { use: '揮劍', length: SLASH_LEN, hit: SLASH_HIT },
      Roll: { use: '翻滾閃避（整段無敵）', length: ROLL_T },
      Block: { use: '格擋（按住；用出拳架式做的靜止姿勢）' },
      RecieveHit: { use: '被打中', length: 0.35 },
      Death: { use: '倒地', length: 0.9 },
      StandUp: { use: '被隊友扶起', length: 0.6 },
      Victory: { use: '六場全勝' },
    };
  }
  const a = ANIM[model.key], s = ENEMIES[model.key];
  const atk = s.windup + 0.35;
  const hitAt = s.windup / atk; // 預備動作結束那一刻造成傷害
  const uses = {
    [a.move]: { use: '移動', rate: s.speed * a.moveRate },
    [a.attack]: { use: model.key === 'brute' ? '重擊（紅圈）' : '攻擊', length: atk, hit: [hitAt - 0.025, hitAt + 0.025] },
    [a.idle]: { use: '待機（貼近目標時）' },
    Death: { use: '死亡', length: 0.7 },
  };
  const add = (name, use, extra = {}) => { uses[name] = uses[name] ? { ...uses[name], use: `${uses[name].use}、${use}` } : { use, ...extra }; };
  add(a.hit, '被打中、撞牆暈眩', { length: 0.3 });
  if (a.charge) { add(a.aim, '瞄準衝刺（紅線）'); add(a.charge, '衝刺', { rate: 1.6 }); }
  return uses;
}

/* ---------- 場景 ---------- */
const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a0a0a);
scene.fog = new THREE.Fog(0x0a0a0a, 30, 60);
scene.add(new THREE.HemisphereLight(0xffffff, 0x3a3328, 0.9));
const sun = new THREE.DirectionalLight(0xffffff, 2.3);
sun.position.set(6, 12, 8);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 1, far: 40 });
scene.add(sun);

const floor = new THREE.Mesh(new THREE.CircleGeometry(14, 64), new THREE.MeshStandardMaterial({ color: COLORS.sand, roughness: 1 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);
// 地上的方向標示：箭頭指向角色正面
const arrow = new THREE.Mesh(
  new THREE.ConeGeometry(0.25, 0.6, 3),
  new THREE.MeshBasicMaterial({ color: 0x8c8c8c })
);
arrow.rotation.x = Math.PI / 2;
arrow.position.set(0, 0.02, 2.4);
scene.add(arrow);

const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 200);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.49;

// 讓模型出現在左側面板與下方控制列以外的空間正中央
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  const wide = w > 860;
  const side = wide ? $('side').getBoundingClientRect().right : 0;
  const dock = h - $('dock').getBoundingClientRect().top;
  const top = wide ? 0 : $('side').getBoundingClientRect().bottom;
  camera.setViewOffset(w, h, -side / 2, (dock - top) / 2, w, h);
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

/* ---------- 狀態 ---------- */
const cache = {};
const st = { model: null, inst: null, clip: null, action: null, uses: {}, t: 0, playing: true, speed: 1, size: 2 };

function getInstance(m) {
  if (!cache[m.key]) {
    const inst = instance(m.key);
    if (m.gladiator) armWithSword(inst, m.color);
    inst.group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(inst.group, true);
    inst.size = Math.max(box.max.y - box.min.y, box.max.z - box.min.z, box.max.x - box.min.x);
    inst.height = box.max.y - box.min.y;
    cache[m.key] = inst;
  }
  return cache[m.key];
}

function selectModel(i) {
  const m = MODELS[i];
  if (!m || m === st.model) return;
  if (st.inst) scene.remove(st.inst.group);
  st.model = m;
  st.inst = getInstance(m);
  st.uses = gameUse(m);
  scene.add(st.inst.group);
  for (const b of $('models').children) b.setAttribute('aria-pressed', b.dataset.i == i);
  const clips = Object.keys(st.inst.anim.actions);
  // 遊戲中用到的排前面
  clips.sort((a, b) => (st.uses[b] ? 1 : 0) - (st.uses[a] ? 1 : 0) || a.localeCompare(b));
  $('clip-count').textContent = `${clips.length} 個`;
  $('clips').innerHTML = clips
    .map((c) => {
      const u = st.uses[c];
      const d = st.inst.anim.actions[c].getClip().duration;
      return `<button class="clip" data-clip="${c}" aria-pressed="false"><b>${c}</b><span class="dur">${d.toFixed(2)}s</span>${u ? `<span class="use"><em>遊戲中</em>${u.use}</span>` : ''}</button>`;
    })
    .join('');
  setView('front', true);
  selectClip(m.gladiator ? 'SwordSlash' : ANIM[m.key].move);
}

function selectClip(name) {
  const a = st.inst.anim.actions[name];
  if (!a) return;
  const mixer = st.inst.anim.mixer;
  mixer.stopAllAction();
  a.reset();
  a.setLoop(THREE.LoopRepeat, Infinity);
  a.setEffectiveWeight(1);
  a.play();
  a.paused = true; // 時間由這頁自己推進，方便逐格
  st.clip = name;
  st.action = a;
  st.t = 0;
  st.playing = true;
  for (const b of $('clips').children) {
    const on = b.dataset.clip === name;
    b.setAttribute('aria-pressed', on);
    if (on) b.scrollIntoView({ block: 'nearest' });
  }
  const u = st.uses[name];
  $('now-name').textContent = `${st.model.name} · ${name}`;
  $('now-use').textContent = u ? `遊戲中：${u.use}${u.length ? `，實際播放 ${u.length.toFixed(2)} 秒` : ''}` : '遊戲中沒有用到';
  const hz = $('hitzone');
  hz.hidden = !u?.hit;
  if (u?.hit) {
    hz.style.left = `${u.hit[0] * 100}%`;
    hz.style.width = `${(u.hit[1] - u.hit[0]) * 100}%`;
  }
  $('btn-game').disabled = !u || (!u.length && !u.rate);
  setSpeed(1);
  apply();
}

function duration() { return st.action ? st.action.getClip().duration : 1; }

function apply() {
  if (!st.action) return;
  st.action.time = st.t;
  st.inst.anim.mixer.update(0);
  st.inst.grip?.(st.clip, st.t / duration(), 0, true);
  st.inst.anim.applyGround();
  const d = duration();
  $('scrub').value = Math.round((st.t / d) * 1000);
  $('time').textContent = `${st.t.toFixed(2)} / ${d.toFixed(2)} 秒`;
  $('btn-play').textContent = st.playing ? '暫停' : '播放';
}

function setSpeed(v) {
  st.speed = v;
  $('speed').value = v;
  $('speed-out').textContent = `${v.toFixed(2)}×`;
}

function step(dir) {
  st.playing = false;
  st.t = THREE.MathUtils.clamp(st.t + dir * FRAME, 0, duration());
  apply();
}

function setView(v, reset = false) {
  const s = st.inst.size, h = st.inst.height;
  const d = Math.max(6, s * 2.8);
  const target = new THREE.Vector3(0, h * 0.5, 0);
  const pos = {
    front: [d * 0.35, h * 0.75, d],
    side: [d, h * 0.6, 0.001],
    back: [-d * 0.35, h * 0.75, -d],
    top: [0.001, d * 1.3, 0.6],
  }[v];
  camera.position.set(...pos);
  controls.target.copy(target);
  if (reset) controls.update();
}

/* ---------- 介面 ---------- */
$('models').innerHTML = MODELS.map((m, i) => `<button class="chip" data-i="${i}" aria-pressed="false"><span class="key">${i + 1}</span>${m.name}</button>`).join('');
$('models').onclick = (e) => { const b = e.target.closest('.chip'); if (b) selectModel(+b.dataset.i); };
$('clips').onclick = (e) => { const b = e.target.closest('.clip'); if (b) selectClip(b.dataset.clip); };
$('btn-play').onclick = () => { if (!st.playing && st.t >= duration() && !$('loop').checked) st.t = 0; st.playing = !st.playing; apply(); };
$('btn-prev').onclick = () => step(-1);
$('btn-next').onclick = () => step(1);
$('scrub').oninput = (e) => { st.playing = false; st.t = (e.target.value / 1000) * duration(); apply(); };
$('speed').oninput = (e) => setSpeed(+e.target.value);
$('btn-game').onclick = () => {
  const u = st.uses[st.clip];
  if (!u) return;
  setSpeed(u.length ? THREE.MathUtils.clamp(duration() / u.length, 0.1, 4) : u.rate);
  st.t = 0;
  st.playing = true;
  apply();
};
for (const b of document.querySelectorAll('[data-view]')) b.onclick = () => setView(b.dataset.view, true);

addEventListener('keydown', (e) => {
  if (e.target.matches('input[type=range]') && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) e.target.blur();
  if (e.code === 'Space') { e.preventDefault(); $('btn-play').click(); }
  else if (e.code === 'ArrowLeft') { e.preventDefault(); step(-1); }
  else if (e.code === 'ArrowRight') { e.preventDefault(); step(1); }
  else if (e.code === 'ArrowUp' || e.code === 'ArrowDown') {
    e.preventDefault();
    const list = [...$('clips').children].map((b) => b.dataset.clip);
    const i = list.indexOf(st.clip) + (e.code === 'ArrowDown' ? 1 : -1);
    if (list[i]) selectClip(list[i]);
  } else if (/^Digit[1-6]$/.test(e.code)) selectModel(+e.code.slice(5) - 1);
});

/* ---------- 主迴圈 ---------- */
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (st.action && st.playing) {
    const d = duration();
    st.t += dt * st.speed;
    if (st.t >= d) {
      if ($('loop').checked) st.t %= d;
      else { st.t = d; st.playing = false; }
    }
    apply();
  }
  if ($('turn').checked && st.inst) st.inst.group.rotation.y += dt * 0.6;
  else if (st.inst) st.inst.group.rotation.y = 0;
  arrow.visible = !$('turn').checked;
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

try {
  await loadAssets((p) => { $('now-name').textContent = `載入模型中… ${Math.round(p * 100)}%`; });
  const want = MODELS.findIndex((m) => m.key === new URLSearchParams(location.search).get('m'));
  selectModel(want >= 0 ? want : 0);
} catch (err) {
  console.error(err);
  $('err').hidden = false;
  $('err').textContent = '模型載入失敗，請確認網路連線後重新整理。';
}
requestAnimationFrame(frame);
window.__viewer = { st, selectModel, selectClip };
