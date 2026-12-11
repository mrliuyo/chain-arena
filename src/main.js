import * as THREE from 'three';
import { ARENA_R, MAX_ALIVE, SPAWN_GAP, HEAL_BETWEEN, COLORS, BATTLES, ENEMIES, BASE_TEAM, UPGRADES, CURE, INJURIES, ANIM, SLASH_LEN, SLASH_HIT, ROLL_T, ROLL_SPEED, BLOCK, PLAYER_COLORS, PER_PAIR, MAX_ALIVE_CAP } from './config.js';
import { makeGladiator, makeEnemy, makeArena, makeTelegraphs } from './models.js';
import { loadAssets, assetsReady, instance, armWithSword } from './assets.js';
import { Chain } from './chain.js';
import { Particles, Shake } from './fx.js';
import { hostRoom, joinRoom, cleanCode, MAX_PLAYERS } from './net.js';

const V3 = THREE.Vector3;
const $ = (id) => document.getElementById(id);
const rand = (a, b) => a + Math.random() * (b - a);
const angleTo = (from, to) => Math.atan2(to.x - from.x, to.z - from.z);
const distXZ = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const turn = (cur, target, k) => cur + wrapAngle(target - cur) * k;
const r2 = (x) => Math.round(x * 100) / 100;
const r3 = (x) => Math.round(x * 1000) / 1000;

/* ---------- 場景 ---------- */
const canvas = $('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a0a0a);
scene.fog = new THREE.Fog(0x0a0a0a, 38, 80);

const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 200);
const camLook = new V3();

scene.add(new THREE.HemisphereLight(0xffffff, 0x3a3328, 0.9));
const sun = new THREE.DirectionalLight(0xffffff, 2.3);
sun.position.set(12, 26, 8);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -22, right: 22, top: 22, bottom: -22, near: 1, far: 70 });
sun.shadow.bias = -0.0005;
scene.add(sun);

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

// 載入角色模型；失敗時（例如離線）改用基本幾何模型
const MENU_BTNS = ['btn-solo', 'btn-duo', 'btn-host', 'btn-join'];
for (const id of MENU_BTNS) $(id).disabled = true;
$('load-note').hidden = false;
try {
  await loadAssets((p) => { $('load-note').textContent = `載入角色模型中… ${Math.round(p * 100)}%`; });
} catch (err) {
  console.warn('模型載入失敗，改用基本模型', err);
}
$('load-note').hidden = true;
for (const id of MENU_BTNS) $(id).disabled = false;

const arena = makeArena(scene);
const tele = makeTelegraphs(scene);
const chains = Array.from({ length: MAX_PLAYERS / 2 }, () => new Chain(scene)); // 每組一條鎖鏈
const fx = new Particles(scene);
const shake = new Shake();

/* ---------- 線上狀態 ---------- */
// role：null（本機）、'host'（房主，跑整個遊戲）、'guest'（客人，只送按鍵、畫出房主傳來的狀態）
const net = {
  role: null,
  room: null,        // 房主：hostRoom() 的回傳
  link: null,        // 客人：joinRoom() 的回傳
  code: '',
  seatOf: new Map(), // 房主：連線編號 → 座位（0＝房主自己）
  inputs: {},        // 房主：座位 → 客人最新的按鍵
  used: {},          // 房主：座位 → 已經處理過的揮劍／翻滾次數
  lastIn: {},        // 房主：座位 → 最後一次收到按鍵的時間
  events: [],        // 房主：這段時間發生的事件（火花、震動、橫幅、畫面切換）
  sendT: 0,
  me: 0,             // 客人：自己的座位
  buf: [],           // 客人：收到的狀態，等時間到再播
  rt: 0,             // 客人：目前播放到房主的哪個時間點
  ents: new Map(),   // 客人：野獸編號 → 野獸
  aCount: 0, dCount: 0, lastSent: '', inT: 0, lastSnap: 0,
  ai: new Set(),     // 由 AI 代打的座位
  gap: 1 / 30,       // 客人：房主送狀態的平均間隔
};
// 房主每秒送 30 次狀態；人多時降到 20 次，房主的上傳頻寬才夠
const snapRate = () => (net.seatOf.size > 3 ? 1 / 20 : 1 / 30);
// 客人落後播放的時間（約兩次狀態的間隔），讓畫面平順
const delay = () => Math.min(0.15, Math.max(0.06, net.gap * 2));

// 房主：把畫面效果記下來一起送給客人
const emit = (ev) => { if (net.role === 'host') net.events.push(ev); };
const rawBurst = fx.burst.bind(fx);
fx.burst = (at, color, count = 12, speed = 6, up = 4) => {
  rawBurst(at, color, count, speed, up);
  emit(['b', r2(at.x), r2(at.y ?? 1), r2(at.z), color, count, speed, up]);
};
const rawShake = shake.add.bind(shake);
shake.add = (a) => { rawShake(a); emit(['k', a]); };

/* ---------- 輸入 ---------- */
const keys = new Set();
const pressed = new Set();
const BIND = {
  p1: { up: ['KeyW'], down: ['KeyS'], left: ['KeyA'], right: ['KeyD'], attack: ['KeyF', 'Space', 'Mouse0'], dash: ['KeyG', 'ShiftLeft'], block: ['KeyE'] },
  p2: { up: ['ArrowUp'], down: ['ArrowDown'], left: ['ArrowLeft'], right: ['ArrowRight'], attack: ['Enter', 'NumpadEnter', 'KeyK'], dash: ['ShiftRight', 'KeyL'], block: ['Slash', 'KeyO'] },
};
const SOLO_EXTRA = { up: ['ArrowUp'], down: ['ArrowDown'], left: ['ArrowLeft'], right: ['ArrowRight'], attack: ['Enter', 'KeyJ'], dash: ['ShiftRight', 'KeyK'], block: ['KeyL'] };
const GAME_KEYS = new Set([...Object.values(BIND), SOLO_EXTRA].flatMap((b) => Object.values(b).flat()));
const typing = (e) => e.target instanceof HTMLInputElement;
addEventListener('keydown', (e) => {
  if (typing(e)) return;
  if (GAME_KEYS.has(e.code) && state.mode === 'playing') e.preventDefault();
  if (!e.repeat) pressed.add(e.code);
  keys.add(e.code);
  onKey(e.code);
});
addEventListener('keyup', (e) => keys.delete(e.code));
// 滑鼠左鍵揮劍（P1；線上時每個人都是自己的 P1）
canvas.addEventListener('mousedown', (e) => {
  if (e.button !== 0 || state.mode !== 'playing') return;
  e.preventDefault();
  pressed.add('Mouse0');
});
// 本機遊戲切到別的視窗會暫停；線上遊戲不會停
addEventListener('blur', () => { keys.clear(); if (state.mode === 'playing' && !net.role) setPaused(true); });

function inputFor(bind, extra) {
  const held = (main, ex) => main.some((k) => keys.has(k)) || (ex || []).some((k) => keys.has(k));
  const tap = (main, ex) => main.some((k) => pressed.has(k)) || (ex || []).some((k) => pressed.has(k));
  let mx = (held(bind.right, extra?.right) ? 1 : 0) - (held(bind.left, extra?.left) ? 1 : 0);
  let mz = (held(bind.down, extra?.down) ? 1 : 0) - (held(bind.up, extra?.up) ? 1 : 0);
  const l = Math.hypot(mx, mz);
  if (l > 0) { mx /= l; mz /= l; }
  return { mx, mz, attack: tap(bind.attack, extra?.attack), dash: tap(bind.dash, extra?.dash), block: held(bind.block, extra?.block) };
}

/* ---------- 遊戲狀態 ---------- */
const state = {
  mode: 'title', // title | lobby | playing | paused | upgrade | over | win
  kind: 'solo',  // solo | duo | online
  team: { ...BASE_TEAM },
  fight: 0,
  queue: [],
  left: 0,
  spawnT: 0,
  clearT: -1,
  overT: -1,
  roarT: 0,
  time: 0,
  stats: { kills: 0, chainKills: 0, chainHits: 0, taken: 0, downs: 0, parries: 0 },
  aiAngleDir: 1,
};

/* ---------- 角鬥士 ---------- */
const PCOLORS = PLAYER_COLORS;
const hex = (c) => `#${c.toString(16).padStart(6, '0')}`;
// 血條卡片：依最多人數產生
$('players').innerHTML = PCOLORS.map((c, i) => `
  <div class="pcard" id="p${i + 1}" style="--pc:${hex(c)}" hidden>
    <div class="prow"><b id="p${i + 1}-label">P${i + 1}</b><span id="p${i + 1}-num"></span></div>
    <div class="bar"><i id="p${i + 1}-hp"></i></div>
    <div class="dashbar"><i id="p${i + 1}-dash"></i></div>
    <div class="inj" id="p${i + 1}-inj"></div>
  </div>`).join('');
class Gladiator {
  constructor(idx, color) {
    if (assetsReady) {
      const m = instance(idx % 2 === 0 ? 'knight' : 'viking');
      this.mesh = m.group;
      this.mats = m.mats;
      this.anim = m.anim;
      armWithSword(m, color);
      this.grip = m.grip;
      // 腳下的顏色圈，分辨是誰
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.62, 0.78, 32),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthWrite: false })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.03;
      this.mesh.add(ring);
      this.ring = ring;
      this.sword = null;
    } else {
      const m = makeGladiator(color);
      this.mesh = m.group;
      this.sword = m.sword;
      this.mats = m.mats;
    }
    this.idx = idx;
    this.name = `P${idx + 1}`;
    this.ctrl = 'ai'; // key1（P1 按鍵）| key2（P2 按鍵）| ai | net（線上客人）
    this.pos = new V3();
    this.vel = new V3();
    this.hp = BASE_TEAM.maxHp;
    this.injuries = [];
    scene.add(this.mesh);
    this.reset(0, 0);
  }
  reset(x, z) {
    this.pos.set(x, 0, z);
    this.vel.set(0, 0, 0);
    this.facing = Math.PI;
    this.attackT = 0; this.attackCd = 0; this.attackLen = 0.22;
    this.dashT = 0; this.dashCd = 0; this.dashDir = new V3();
    this.invuln = 0; this.flash = 0;
    this.downed = false; this.revive = 0; this.wasDowned = false;
    this.swingHit = new Set();
    this.walk = 0;
    this.blockT = -1; // 舉劍格擋了多久；-1＝沒有在格擋
  }
  has(id) { return this.injuries.some((i) => i.id === id); }
  get speed() { return state.team.moveSpeed * (this.has('limp') ? 0.85 : 1); }
  get swordDmg() { return state.team.swordDmg * (this.has('arm') ? 0.75 : 1); }
  get dashCdMax() { return state.team.dashCd * (this.has('shaken') ? 1.5 : 1); }
}
const glads = PCOLORS.map((c, i) => new Gladiator(i, c));
let squad = glads.slice(0, 2); // 這一局上場的角鬥士（2～10 人，一定是雙數）
const partnerOf = (g) => glads[g.idx ^ 1]; // P1-P2、P3-P4、P5-P6… 兩兩一組
const pairs = () => Array.from({ length: squad.length / 2 }, (_, k) => [glads[2 * k], glads[2 * k + 1]]);
const extra = () => squad.length / 2 - 1; // 比一組多出幾組（難度用）

function setSquad(n, ctrls) {
  squad = glads.slice(0, n);
  glads.forEach((g, i) => { g.ctrl = ctrls?.[i] ?? 'ai'; g.mesh.visible = i < n; });
  chains.forEach((c, k) => { c.links.visible = k < n / 2; });
  glads.forEach((g, i) => { $(`p${i + 1}`).hidden = i >= n; });
  $('players').classList.toggle('many', n > 4);
  updateLabels();
}

function updateLabels() {
  for (const g of glads) {
    let tag = '';
    if (net.role === 'guest') tag = g.idx === net.me ? ' · 你' : net.ai.has(g.idx) ? ' · AI' : '';
    else if (net.role === 'host') tag = g.idx === 0 ? ' · 你' : g.ctrl === 'ai' ? ' · AI' : '';
    else if (g.ctrl === 'ai') tag = ' · AI';
    $(`p${g.idx + 1}-label`).textContent = g.name + tag;
  }
}

// src：攻擊的野獸（完美格擋時讓牠暈眩）
function hurtGladiator(g, dmg, from, knock = 6, src = null) {
  if (g.downed || g.invuln > 0 || state.mode !== 'playing') return;
  if (g.blockT >= 0 && from && Math.abs(wrapAngle(angleTo(g.pos, from) - g.facing)) < BLOCK.arc) {
    const d = new V3(g.pos.x - from.x, 0, g.pos.z - from.z).normalize();
    const spark = { x: g.pos.x - d.x * 0.6, y: 1.3, z: g.pos.z - d.z * 0.6 };
    g.invuln = 0.25;
    if (g.blockT < BLOCK.perfect) {
      // 完美格擋：不受傷，攻擊者被彈開並暈眩
      g.vel.addScaledVector(d, knock * 0.2);
      fx.burst(spark, 0xffffff, 26, 7, 4);
      shake.add(0.3);
      state.stats.parries++;
      if (src && !src.dead) {
        src.stun = Math.max(src.stun, BLOCK.stun * (src.type === 'lion' ? 0.6 : 1));
        src.state = 'chase';
        src.cd = src.s.cd;
        if (src.line) src.line.visible = false;
        if (src.ring) src.ring.visible = false;
        src.knock.addScaledVector(d, -8 / src.s.mass);
      }
      banner(`${g.name} 完美格擋！`, 0.8);
      return;
    }
    dmg *= BLOCK.dmg;
    knock *= 0.4;
    fx.burst(spark, 0xd4d4d4, 12, 5, 3);
    g.hp -= dmg;
    state.stats.taken += dmg;
    g.vel.addScaledVector(d, knock);
    shake.add(0.15);
    if (g.hp <= 0) knockDown(g);
    return;
  }
  g.hp -= dmg;
  state.stats.taken += dmg;
  g.flash = 0.15;
  g.invuln = 0.35;
  if (g.anim && g.attackT <= 0 && g.blockT < 0 && g.hp > 0) g.anim.play('RecieveHit', { once: true, length: 0.35, restart: true });
  if (from) {
    const d = new V3(g.pos.x - from.x, 0, g.pos.z - from.z).normalize();
    g.vel.addScaledVector(d, knock);
  }
  fx.burst({ x: g.pos.x, y: 1.2, z: g.pos.z }, COLORS.danger, 10, 5);
  shake.add(0.35);
  if (g.hp <= 0) knockDown(g);
}

function knockDown(g) {
  g.hp = 0;
  g.blockT = -1;
  g.downed = true;
  g.wasDowned = true;
  g.revive = 0;
  state.stats.downs++;
  if (g.anim) g.anim.lock = 0;
  g.anim?.play('Death', { once: true, hold: true, length: 0.9 });
  banner(`${g.name} 倒下了！靠近他 2 秒就能扶起來`, 2.2);
}

function updateGladiator(g, inp, dt) {
  g.attackCd -= dt; g.dashCd -= dt; g.invuln -= dt; g.flash -= dt;

  if (g.downed) {
    g.vel.multiplyScalar(Math.exp(-6 * dt));
    g.pos.addScaledVector(g.vel, dt);
    if (!g.anim) g.mesh.rotation.z += (Math.PI / 2 - g.mesh.rotation.z) * Math.min(1, dt * 8);
    return;
  }
  if (!g.anim) g.mesh.rotation.z += (0 - g.mesh.rotation.z) * Math.min(1, dt * 8);

  if (g.dashT > 0) {
    g.dashT -= dt;
    const p = 1 - Math.max(0, g.dashT) / ROLL_T;
    g.pos.addScaledVector(g.dashDir, (ROLL_SPEED[0] + (ROLL_SPEED[1] - ROLL_SPEED[0]) * p) * dt);
    if (Math.random() < 0.3) fx.burst({ x: g.pos.x, y: 0.1, z: g.pos.z }, COLORS.sandDark, 3, 2, 1.5);
  } else {
    const sp = g.speed * (g.blockT >= 0 ? BLOCK.move : 1);
    const tx = inp.mx * sp, tz = inp.mz * sp;
    const k = 1 - Math.exp(-12 * dt);
    g.vel.x += (tx - g.vel.x) * k;
    g.vel.z += (tz - g.vel.z) * k;
    g.pos.addScaledVector(g.vel, dt);
    // 格擋時轉身比較慢，盾面（劍）才不會亂轉
    if ((inp.mx || inp.mz) && g.attackT <= 0) g.facing = turn(g.facing, Math.atan2(inp.mx, inp.mz), Math.min(1, dt * (g.blockT >= 0 ? 4 : 14)));
  }

  if (inp.dash && g.dashCd <= 0) {
    g.dashT = ROLL_T;
    g.dashCd = g.dashCdMax;
    g.invuln = Math.max(g.invuln, ROLL_T + 0.05);
    g.blockT = -1;
    if (inp.mx || inp.mz) g.dashDir.set(inp.mx, 0, inp.mz);
    else g.dashDir.set(Math.sin(g.facing), 0, Math.cos(g.facing));
    g.facing = Math.atan2(g.dashDir.x, g.dashDir.z);
    g.attackT = 0; // 翻滾會取消揮劍
    g.anim?.play('Roll', { once: true, length: ROLL_T, restart: true, fade: 0.05 });
  }

  // 格擋：按住；翻滾或揮劍中不能舉劍
  const canBlock = inp.block && g.dashT <= 0 && g.attackT <= 0;
  if (canBlock) {
    if (g.blockT < 0) {
      g.blockT = 0;
      // 舉劍那一刻直接轉向按住的方向，之後才慢慢轉
      if (inp.mx || inp.mz) g.facing = Math.atan2(inp.mx, inp.mz);
      if (g.anim) { g.anim.lock = 0; g.anim.play('Block', { fade: 0.08 }); }
    } else g.blockT += dt;
  } else if (g.blockT >= 0) {
    g.blockT = -1;
    if (g.anim) g.anim.lock = 0;
  }

  if (inp.attack && g.attackCd <= 0 && g.dashT <= 0 && g.blockT < 0) {
    // 有模型時整段揮劍動畫要播完，攻速升級會讓動作變快而不是被打斷
    g.attackLen = g.anim ? Math.min(SLASH_LEN, state.team.attackCd) : 0.22;
    g.attackT = g.attackLen;
    g.attackCd = state.team.attackCd;
    g.swingHit.clear();
    const near = nearestEnemy(g.pos, 3.6);
    if (near) g.facing = angleTo(g.pos, near.pos);
    g.anim?.play('SwordSlash', { once: true, length: g.attackLen, restart: true, fade: 0.05 });
  }

  if (g.attackT > 0) {
    g.attackT -= dt;
    const p = 1 - Math.max(0, g.attackT) / g.attackLen;
    if (g.sword) g.sword.rotation.y = 1.4 - p * 2.8;
    // 動畫裡劍往前劈下的那一段才算命中
    const striking = !g.anim || (p >= SLASH_HIT[0] && p <= SLASH_HIT[1]);
    for (const e of enemies) {
      if (!striking) break;
      if (e.dead || g.swingHit.has(e)) continue;
      const d = distXZ(g.pos, e.pos);
      if (d > 2.3 + e.s.radius) continue;
      if (Math.abs(wrapAngle(angleTo(g.pos, e.pos) - g.facing)) > 1.25) continue;
      g.swingHit.add(e);
      const dir = new V3(e.pos.x - g.pos.x, 0, e.pos.z - g.pos.z).normalize();
      damageEnemy(e, g.swordDmg, dir, 7, 'sword');
    }
  } else {
    if (g.sword) g.sword.rotation.y += (0.5 - g.sword.rotation.y) * Math.min(1, dt * 10);
  }

  const spd = Math.hypot(g.vel.x, g.vel.z);
  const moving = spd > 0.5;
  g.walk += dt * (moving ? 12 : 0);
  if (g.anim && g.blockT >= 0) g.anim.loop('Block');
  else if (g.anim) {
    if (moving) g.anim.loop('Run', Math.max(0.6, spd / 6));
    else g.anim.loop('Idle');
  }
}

/* ---------- 野獸 ---------- */
let enemies = [];
let corpses = []; // 播完死亡動畫才移除
let nextEnemyId = 1;

class Enemy {
  constructor(type, at, id = nextEnemyId++) {
    this.id = id;
    this.type = type;
    this.s = ENEMIES[type];
    if (assetsReady) {
      const m = instance(type);
      this.mesh = m.group;
      this.parts = {};
      this.mats = m.mats;
      this.anim = m.anim;
      this.anim.play(ANIM[type].move, { speed: 1 });
    } else {
      const m = makeEnemy(type);
      this.mesh = m.group;
      this.parts = m.parts;
      this.mats = m.mats;
    }
    this.pos = at.clone();
    this.knock = new V3();
    this.maxHp = this.s.hp * (1 + PER_PAIR.hp[type] * extra());
    this.hp = this.maxHp;
    this.state = 'chase';
    this.t = 0;
    this.cd = rand(0.3, this.s.cd);
    this.facing = angleTo(at, new V3());
    this.flash = 0;
    this.chainCd = 0;
    this.stun = 0;
    this.dir = new V3();
    this.hitSet = new Set();
    this.dead = false;
    if (type === 'boar' || type === 'lion') this.line = tele.line();
    if (type === 'brute') this.ring = tele.ring();
    scene.add(this.mesh);
  }
  remove() {
    scene.remove(this.mesh);
    if (this.line) scene.remove(this.line);
    if (this.ring) scene.remove(this.ring);
  }
}

function nearestEnemy(pos, maxD = Infinity) {
  let best = null, bd = maxD;
  for (const e of enemies) {
    if (e.dead) continue;
    const d = distXZ(pos, e.pos) - e.s.radius;
    if (d < bd) { bd = d; best = e; }
  }
  return best;
}

function nearestGladiator(pos) {
  const alive = squad.filter((g) => !g.downed);
  const list = alive.length ? alive : squad;
  return list.reduce((a, b) => (distXZ(a.pos, pos) < distXZ(b.pos, pos) ? a : b));
}

function damageEnemy(e, dmg, dir, knock, source) {
  if (e.dead) return;
  e.hp -= dmg;
  e.flash = 0.12;
  e.knock.addScaledVector(dir, knock / e.s.mass);
  fx.burst({ x: e.pos.x, y: 1, z: e.pos.z }, source === 'chain' ? 0xffffff : 0xffd27a, source === 'chain' ? 14 : 8, 6);
  if (source === 'chain' && state.team.lifesteal > 0) {
    for (const g of squad) if (!g.downed) g.hp = Math.min(state.team.maxHp, g.hp + dmg * state.team.lifesteal);
  }
  if (e.hp > 0 && e.anim && e.state === 'chase' && e.stun <= 0) e.anim.play(ANIM[e.type].hit, { once: true, length: 0.3, restart: true });
  if (e.hp <= 0) {
    e.dead = true;
    if (e.anim && e.anim.has('Death')) {
      if (e.line) e.line.visible = false;
      if (e.ring) e.ring.visible = false;
      e.anim.lock = 0;
      e.anim.play('Death', { once: true, hold: true, length: 0.7 });
      e.corpseT = 1.4;
      corpses.push(e);
    } else e.remove();
    state.stats.kills++;
    if (source === 'chain') state.stats.chainKills++;
    fx.burst({ x: e.pos.x, y: 0.8, z: e.pos.z }, 0x8c8c8c, 26, 7, 5);
    shake.add(e.type === 'lion' ? 1.2 : 0.25);
  }
}

const maxAlive = () => Math.min(MAX_ALIVE_CAP, MAX_ALIVE + PER_PAIR.maxAlive * extra());

function spawn(type, near) {
  const gate = near || arena.gates[Math.floor(Math.random() * arena.gates.length)];
  const at = gate.clone().add(new V3(rand(-1.2, 1.2), 0, rand(-1.2, 1.2)));
  const e = new Enemy(type, at);
  enemies.push(e);
  return e;
}

function placeLine(e) {
  const len = 11;
  e.line.visible = true;
  e.line.scale.set(e.s.radius * 2, len, 1);
  e.line.rotation.set(-Math.PI / 2, 0, Math.atan2(-e.dir.x, -e.dir.z));
  e.line.position.set(e.pos.x + e.dir.x * len / 2, 0.03, e.pos.z + e.dir.z * len / 2);
}

function updateEnemy(e, dt) {
  e.cd -= dt; e.flash -= dt; e.chainCd -= dt;
  e.pos.addScaledVector(e.knock, dt);
  e.knock.multiplyScalar(Math.exp(-7 * dt));

  const target = nearestGladiator(e.pos);
  const dist = distXZ(e.pos, target.pos);
  const s = e.s;

  if (e.stun > 0) {
    e.stun -= dt;
    e.mesh.rotation.z = Math.sin(state.time * 30) * 0.12;
    e.anim?.loop(ANIM[e.type].hit, 0.6);
    return;
  }
  e.mesh.rotation.z = 0;
  const A = ANIM[e.type];

  if (e.state === 'chase') {
    e.facing = turn(e.facing, angleTo(e.pos, target.pos), Math.min(1, dt * 8));
    const stop = Math.min(s.radius + 0.6, s.range - 0.2);
    if (dist > stop) {
      e.pos.x += Math.sin(e.facing) * s.speed * dt;
      e.pos.z += Math.cos(e.facing) * s.speed * dt;
      e.anim?.loop(A.move, s.speed * A.moveRate);
    } else e.anim?.loop(A.idle);
    if (e.cd <= 0) {
      if (e.type === 'boar' && dist < s.range) startAim(e, target);
      else if (e.type === 'lion' && dist > 5.5 && Math.random() < 0.6) startAim(e, target);
      else if (e.type !== 'boar' && dist < s.range + (e.type === 'lion' ? 0.4 : 0)) {
        e.state = 'windup';
        e.t = s.windup;
        e.aiReact = rand(0.08, 0.32); // AI 夥伴看到預備動作後多久才舉劍
        if (e.ring) e.ring.visible = true;
        e.anim?.play(A.attack, { once: true, length: s.windup + 0.35, restart: true });
      }
    }
  } else if (e.state === 'windup') {
    e.t -= dt;
    const p = 1 - e.t / s.windup;
    if (e.parts.head) e.parts.head.rotation.x = -0.4 * p;
    if (e.parts.arm) e.parts.arm.rotation.x = -2.4 * p;
    if (e.ring) {
      const r = s.slamR * (0.35 + 0.65 * p);
      e.ring.scale.set(r, r, 1);
      e.ring.position.set(e.pos.x, 0.03, e.pos.z);
      e.ring.material.opacity = 0.25 + 0.35 * p;
    }
    if (e.type !== 'brute') e.facing = turn(e.facing, angleTo(e.pos, target.pos), Math.min(1, dt * 3));
    if (e.t <= 0) {
      if (e.type === 'brute') {
        e.ring.visible = false;
        if (e.parts.arm) e.parts.arm.rotation.x = 0.6;
        shake.add(0.7);
        fx.burst({ x: e.pos.x, y: 0.1, z: e.pos.z }, COLORS.sandDark, 40, 9, 3);
        for (const g of squad) if (distXZ(g.pos, e.pos) < s.slamR) hurtGladiator(g, s.dmg, e.pos, 12, e);
      } else {
        if (e.parts.head) e.parts.head.rotation.x = 0.2;
        if (e.type === 'wolf') e.knock.add(new V3(Math.sin(e.facing), 0, Math.cos(e.facing)).multiplyScalar(7));
        for (const g of squad) {
          if (distXZ(g.pos, e.pos) > s.range + s.radius * 0.4 + 0.5) continue;
          if (Math.abs(wrapAngle(angleTo(e.pos, g.pos) - e.facing)) > 1.1) continue;
          hurtGladiator(g, s.dmg, e.pos, e.type === 'lion' ? 10 : 6, e);
        }
      }
      e.state = 'chase';
      e.cd = s.cd * rand(0.8, 1.2);
    }
  } else if (e.state === 'aim') {
    e.t -= dt;
    if (e.t > 0.25) {
      e.facing = turn(e.facing, angleTo(e.pos, target.pos), Math.min(1, dt * 6));
      e.dir.set(Math.sin(e.facing), 0, Math.cos(e.facing));
    }
    placeLine(e);
    e.line.material.opacity = 0.2 + 0.3 * (1 - e.t / (e.s.windup + 0.2));
    if (e.t <= 0) {
      e.state = 'charge';
      e.t = 1.1;
      e.anim?.play(ANIM[e.type].charge, { speed: 1.6 });
      e.hitSet.clear();
      e.line.visible = false;
    }
  } else if (e.state === 'charge') {
    e.t -= dt;
    e.pos.addScaledVector(e.dir, s.chargeSpeed * dt);
    if (Math.random() < 0.35) fx.burst({ x: e.pos.x, y: 0.1, z: e.pos.z }, COLORS.sandDark, 4, 3, 2);
    for (const g of squad) {
      if (e.hitSet.has(g) || g.downed) continue;
      if (distXZ(g.pos, e.pos) < s.radius + 0.6) {
        e.hitSet.add(g);
        hurtGladiator(g, s.dmg, e.pos, 13, e);
      }
    }
    if (Math.hypot(e.pos.x, e.pos.z) > ARENA_R - s.radius - 0.2) {
      e.stun = e.type === 'lion' ? 0.9 : 1.5;
      shake.add(0.5);
      fx.burst({ x: e.pos.x, y: 1, z: e.pos.z }, 0xbbbbbb, 20, 6);
      e.state = 'chase';
      e.cd = s.cd;
    } else if (e.t <= 0) {
      e.state = 'chase';
      e.cd = s.cd;
    }
  }
}

function startAim(e, target) {
  e.state = 'aim';
  e.t = e.s.windup + 0.2;
  e.anim?.play(ANIM[e.type].aim, { fade: 0.1 });
  e.dir.set(Math.sin(e.facing), 0, Math.cos(e.facing));
  placeLine(e);
}

/* ---------- 碰撞與鎖鏈 ---------- */
function keepInArena(pos, r) {
  const d = Math.hypot(pos.x, pos.z), max = ARENA_R - r;
  if (d > max) { pos.x *= max / d; pos.z *= max / d; }
}

function separate() {
  const bodies = [...squad.map((g) => ({ pos: g.pos, r: 0.5, m: 1.5, g })), ...enemies.filter((e) => !e.dead).map((e) => ({ pos: e.pos, r: e.s.radius, m: e.s.mass }))];
  for (let i = 0; i < bodies.length; i++) {
    for (let j = i + 1; j < bodies.length; j++) {
      const a = bodies[i], b = bodies[j];
      if (a.g && b.g) continue; // 隊友之間不推擠
      const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
      const d = Math.hypot(dx, dz) || 1e-4, min = a.r + b.r;
      if (d >= min) continue;
      const push = (min - d) / d, wa = b.m / (a.m + b.m), wb = a.m / (a.m + b.m);
      a.pos.x -= dx * push * wa; a.pos.z -= dz * push * wa;
      b.pos.x += dx * push * wb; b.pos.z += dz * push * wb;
    }
  }
}

function tether(a, b) {
  const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
  const d = Math.hypot(dx, dz);
  const max = state.team.chainLen * 0.98;
  if (d <= max) return;
  const nx = dx / d, nz = dz / d, ex = d - max;
  let wa = 0.5, wb = 0.5;
  if (a.downed && !b.downed) { wa = 1; wb = 0; }   // 倒地的人被拖著走
  if (b.downed && !a.downed) { wa = 0; wb = 1; }
  if (a.dashT > 0 && !b.dashT && !b.downed) { wa = 0.25; wb = 0.75; } // 翻滾的人拉得動隊友
  if (b.dashT > 0 && !a.dashT && !a.downed) { wa = 0.75; wb = 0.25; }
  a.pos.x += nx * ex * wa; a.pos.z += nz * ex * wa;
  b.pos.x -= nx * ex * wb; b.pos.z -= nz * ex * wb;
  const va = a.vel.x * nx + a.vel.z * nz; // 往外拉的速度消掉
  if (va < 0) { a.vel.x -= va * nx; a.vel.z -= va * nz; }
  const vb = b.vel.x * nx + b.vel.z * nz;
  if (vb > 0) { b.vel.x -= vb * nx; b.vel.z -= vb * nz; }
}

function chainSweep(chain, pair) {
  let active = false;
  for (const seg of chain.sweepingSegments(2.5)) {
    for (const e of enemies) {
      if (e.dead || e.chainCd > 0) continue;
      if (Math.hypot(e.pos.x - seg.pos.x, e.pos.z - seg.pos.z) > e.s.radius + 0.5) continue;
      const dmg = seg.speed * 2.2 * state.team.chainDmg;
      const dir = new V3(seg.vel.x, 0, seg.vel.z).normalize();
      damageEnemy(e, dmg, dir, 6 + seg.speed * 0.4, 'chain');
      state.stats.chainHits++;
      e.chainCd = 0.35;
      active = true;
      if (seg.speed > 9) shake.add(0.3);
    }
  }
  return active || (chain.tension > 0.9 && pair.some((g) => g.dashT > 0));
}

// 倒地的人：任何站著的隊友在旁邊 2 秒就能扶起來
function revives(dt) {
  for (const g of squad) {
    if (!g.downed) continue;
    const helper = squad.some((p) => p !== g && !p.downed && distXZ(p.pos, g.pos) < 2.4);
    if (helper) g.revive += dt / 2;
    else g.revive = Math.max(0, g.revive - dt * 0.5);
    if (g.revive >= 1) {
      g.downed = false;
      if (g.anim) { g.anim.lock = 0; g.anim.play('StandUp', { once: true, length: 0.6 }); }
      g.hp = state.team.maxHp * 0.35;
      g.invuln = 1.5;
      fx.burst({ x: g.pos.x, y: 1, z: g.pos.z }, 0xffffff, 20, 4, 5);
    }
  }
}

/* ---------- AI 夥伴 ---------- */
function aiInput(me, leader, dt) {
  const inp = { mx: 0, mz: 0, attack: false, dash: false, block: false };
  // 面向某隻野獸舉劍格擋（移動方向就是格擋面向）
  const guard = (e) => {
    const dx = e.pos.x - me.pos.x, dz = e.pos.z - me.pos.z, d = Math.hypot(dx, dz) || 1;
    return { mx: dx / d, mz: dz / d, attack: false, dash: false, block: true };
  };
  const moveTo = (x, z, slow = 0.6) => {
    const dx = x - me.pos.x, dz = z - me.pos.z, d = Math.hypot(dx, dz);
    if (d > slow) { inp.mx = dx / d; inp.mz = dz / d; }
  };
  // 隊友倒下：去扶他（兩人都倒了就找最近站著的人）
  if (leader.downed) { moveTo(leader.pos.x, leader.pos.z, 1.2); return inp; }

  for (const e of enemies) {
    if (e.dead || e.state !== 'aim' || e.t > 0.45) continue;
    const rx = me.pos.x - e.pos.x, rz = me.pos.z - e.pos.z;
    const along = rx * e.dir.x + rz * e.dir.z;
    const side = rx * e.dir.z - rz * e.dir.x;
    if (along > 0 && along < 11 && Math.abs(side) < e.s.radius + 1.2) {
      if (me.dashCd > 0) return guard(e); // 翻滾還沒好就舉劍硬擋
      const sgn = side >= 0 ? 1 : -1;
      return { mx: e.dir.z * sgn, mz: -e.dir.x * sgn, attack: false, dash: true, block: false };
    }
  }

  const alive = enemies.filter((e) => !e.dead);
  const near = nearestEnemy(me.pos, 1.8);
  if (alive.length) {
    // 繞著隊友跑，讓拉直的鎖鏈掃過野獸
    const r = state.team.chainLen * 0.92;
    const cur = Math.atan2(me.pos.z - leader.pos.z, me.pos.x - leader.pos.x);
    const a = cur + 0.7 * state.aiAngleDir;
    moveTo(leader.pos.x + Math.cos(a) * r, leader.pos.z + Math.sin(a) * r, 0.2);
    if (Math.random() < dt * 0.15) state.aiAngleDir *= -1;
    const brute = alive.find((e) => e.type === 'brute' && e.state === 'windup' && distXZ(e.pos, me.pos) < e.s.slamR + 0.5);
    if (brute && me.dashCd <= 0) {
      const d = new V3(me.pos.x - brute.pos.x, 0, me.pos.z - brute.pos.z).normalize();
      return { mx: d.x, mz: d.z, attack: false, dash: true, block: false };
    }
    // 野狼、魔王正在預備攻擊自己：舉劍格擋
    const threat = alive.find((e) => (e.type === 'wolf' || e.type === 'lion') && e.state === 'windup' &&
      distXZ(e.pos, me.pos) < e.s.range + e.s.radius + 0.6 && nearestGladiator(e.pos) === me &&
      e.s.windup - e.t > e.aiReact);
    if (threat) return guard(threat);
    if (near) inp.attack = true;
  } else {
    moveTo(leader.pos.x + 2.2, leader.pos.z + 1.2, 1.5);
  }
  return inp;
}

// 房主：線上客人的按鍵（揮劍、翻滾用次數記錄，才不會漏掉）
function remoteInput(seat) {
  const r = net.inputs[seat];
  if (!r) return { mx: 0, mz: 0, attack: false, dash: false, block: false };
  const u = (net.used[seat] ||= { a: r.a, d: r.d });
  const inp = { mx: r.mx, mz: r.mz, block: !!r.b, attack: r.a > u.a, dash: r.d > u.d };
  u.a = r.a; u.d = r.d;
  return inp;
}

function inputOf(g, dt) {
  if (g.ctrl === 'key1') return inputFor(BIND.p1, state.kind === 'duo' ? null : SOLO_EXTRA);
  if (g.ctrl === 'key2') return inputFor(BIND.p2);
  if (g.ctrl === 'net') return remoteInput(g.idx);
  let leader = partnerOf(g);
  if (leader.downed || leader.ctrl === 'ai') {
    // 搭檔也是 AI 或倒地：跟著最近的真人（找不到就照舊）
    const human = squad.filter((p) => p !== g && p.ctrl !== 'ai' && !p.downed).sort((a, b) => distXZ(a.pos, g.pos) - distXZ(b.pos, g.pos))[0];
    if (human && !leader.downed) leader = human;
  }
  return aiInput(g, leader, dt);
}

/* ---------- 流程 ---------- */
function startRun(kind = state.kind) {
  state.kind = kind;
  if (kind === 'solo') setSquad(2, ['key1', 'ai']);
  else if (kind === 'duo') setSquad(2, ['key1', 'key2']);
  else {
    // 線上：依加入順序排座位；兩人一組，單數時最後一組由 AI 補上
    const guests = net.room.slots().sort((a, b) => a - b);
    net.seatOf = new Map(guests.map((slot, i) => [slot, i + 1]));
    const n = seatsFor(guests.length + 1);
    const ctrls = Array.from({ length: n }, (_, i) => (i === 0 ? 'key1' : i <= guests.length ? 'net' : 'ai'));
    net.inputs = {}; net.used = {}; net.lastIn = {};
    for (let i = 1; i < n; i++) net.lastIn[i] = performance.now();
    setSquad(n, ctrls);
    const ai = ctrls.map((c, i) => (c === 'ai' ? i : -1)).filter((i) => i >= 0);
    for (const [slot, seat] of net.seatOf) net.room.send(slot, { t: 'start', you: seat, players: n, ai });
  }
  state.team = { ...BASE_TEAM };
  state.fight = 0;
  state.time = 0;
  state.stats = { kills: 0, chainKills: 0, chainHits: 0, taken: 0, downs: 0, parries: 0 };
  for (const g of glads) { g.hp = state.team.maxHp; g.injuries = []; }
  $('btn-again').hidden = false;
  startFight(0);
}

function clearEnemies() {
  for (const e of [...enemies, ...corpses]) e.remove();
  enemies = [];
  corpses = [];
  net.ents.clear();
}

const seatsFor = (humans) => Math.min(MAX_PLAYERS, Math.max(2, humans + (humans % 2)));

// 開場位置：一組時站在中間；多組時每組平均排在一個圓上，兩人並肩站
function startPos(k, n) {
  const pair = k >> 1, side = k % 2 ? 1 : -1, groups = n / 2;
  if (groups === 1) return [side * 2.5, 3];
  if (groups === 2) return [side * 2.5, pair ? -3 : 3];
  const a = (pair / groups) * Math.PI * 2, r = 3 + groups * 0.9;
  const cx = Math.sin(a) * r, cz = Math.cos(a) * r;
  return [cx + Math.cos(a) * side * 2.5, cz - Math.sin(a) * side * 2.5];
}

function startFight(i) {
  clearEnemies();
  state.fight = i;
  const b = BATTLES[i];
  const mult = 1 + PER_PAIR.count * extra();
  const list = b.spawns.flatMap(([t, n]) => Array(t === 'lion' ? n : Math.round(n * mult)).fill(t));
  for (let k = list.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); [list[k], list[j]] = [list[j], list[k]]; }
  state.queue = list;
  state.spawnT = 1.2;
  state.clearT = -1;
  state.overT = -1;
  state.roarT = 9;
  squad.forEach((g, k) => g.reset(...startPos(k, squad.length)));
  for (const g of squad) { g.mesh.rotation.z = 0; if (g.anim) { g.anim.lock = 0; g.anim.play('Idle', { fade: 0 }); } }
  for (const [k, [a, b2]] of pairs().entries()) { chains[k].length = state.team.chainLen; chains[k].reset(a.pos, b2.pos); }
  show(null);
  emit(['hide']);
  setMode('playing');
  banner(`第 ${i + 1} 戰 · ${b.name}`, 2);
}

function fightCleared() {
  const notes = [];
  for (const g of squad) {
    if (g.downed) { g.downed = false; g.hp = 1; }
    if (g.wasDowned) {
      const pool = INJURIES.filter((x) => !g.has(x.id));
      if (pool.length) {
        const inj = pool[Math.floor(Math.random() * pool.length)];
        g.injuries.push(inj);
        notes.push(`${g.name} 受了傷：${inj.name}（${inj.desc}）`);
      }
    }
    g.hp = Math.min(state.team.maxHp, g.hp + state.team.maxHp * HEAL_BETWEEN);
  }
  if (state.fight === BATTLES.length - 1) return endRun(true);

  const pool = [...UPGRADES].sort(() => Math.random() - 0.5).slice(0, 3);
  if (squad.some((g) => g.injuries.length)) pool[2] = CURE;
  state.upgradePool = pool;
  const data = {
    title: `第 ${state.fight + 1} 戰勝利！`,
    notes: notes.length ? notes.map((n) => `<li>${n}</li>`).join('') : '<li class="ok">沒有人倒下，沒有新的傷。</li>',
    cards: pool.map((u) => [u.name, u.desc]),
  };
  setMode('upgrade');
  showUpgrade(data);
  emit(['up', data]);
}

function showUpgrade(d) {
  $('up-title').textContent = d.title;
  $('up-notes').innerHTML = d.notes;
  $('up-hint').textContent = net.role ? '選一個強化（按 1 / 2 / 3）· 任何一位玩家都可以選' : '選一個強化（按 1 / 2 / 3）';
  $('up-cards').innerHTML = d.cards
    .map(([name, desc], k) => `<button class="card" data-k="${k}"><span class="key">${k + 1}</span><strong>${name}</strong><span>${desc}</span></button>`)
    .join('');
  $('up-cards').onclick = (e) => {
    const b = e.target.closest('.card');
    if (b) choose(+b.dataset.k);
  };
  show('upgrade');
}

function choose(k) {
  if (state.mode !== 'upgrade') return;
  if (net.role === 'guest') net.link.send({ t: 'pick', k });
  else if (state.upgradePool?.[k]) pickUpgrade(state.upgradePool[k]);
}

function pickUpgrade(u) {
  if (state.mode !== 'upgrade') return;
  u.apply(state.team, squad);
  for (const g of squad) g.hp = Math.min(state.team.maxHp, g.hp);
  startFight(state.fight + 1);
}

function endRun(won) {
  const s = state.stats;
  const t = Math.round(state.time);
  const data = {
    won,
    title: won ? '魔王倒下，你們自由了！' : squad.length > 2 ? '全員倒下了' : '兩人都倒下了',
    sub: won ? '六場戰鬥全數勝利。' : `止步於第 ${state.fight + 1} 戰：${BATTLES[state.fight].name}`,
    stats: [
      ['時間', `${Math.floor(t / 60)} 分 ${t % 60} 秒`],
      ['擊倒野獸', s.kills],
      ['鎖鏈擊倒', s.chainKills],
      ['承受傷害', Math.round(s.taken)],
      ['倒地次數', s.downs],
      ['完美格擋', s.parries],
    ].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join(''),
  };
  if (won) for (const g of squad) if (g.anim) { g.anim.lock = 0; g.anim.play('Victory', { fade: 0.2 }); }
  setMode(won ? 'win' : 'over');
  showEnd(data);
  emit(['end', data]);
}

function showEnd(d) {
  $('end-title').textContent = d.title;
  $('end-sub').textContent = d.sub + (net.role === 'guest' ? '　等房主再開一局。' : '');
  $('end-stats').innerHTML = d.stats;
  $('btn-again').hidden = net.role === 'guest';
  show('end');
}

function setMode(m) {
  state.mode = m;
  document.body.dataset.mode = m;
  pressed.clear();
}

function setPaused(p) {
  if (net.role) { $('pause').hidden ? show('pause') : show(null); return; } // 線上只開關選單，遊戲不停
  if (p && state.mode === 'playing') { setMode('paused'); show('pause'); }
  else if (!p && state.mode === 'paused') { setMode('playing'); show(null); }
}

function show(id) {
  for (const el of document.querySelectorAll('.screen')) el.hidden = el.id !== id;
  $('pause-online').hidden = !net.role;
}

let bannerT = 0;
function banner(text, sec) {
  const el = $('banner');
  el.textContent = text;
  el.classList.add('on');
  bannerT = sec;
  emit(['n', text, sec]);
}

function onKey(code) {
  if (state.mode === 'title') {
    if (code === 'Digit1' || code === 'Numpad1') startRun('solo');
    if (code === 'Digit2' || code === 'Numpad2') startRun('duo');
    if (code === 'Digit3' || code === 'Numpad3') openHost();
    if (code === 'Digit4' || code === 'Numpad4') openJoin();
  } else if (code === 'Escape' || code === 'KeyP') {
    if (state.mode === 'playing') setPaused(true); // 線上時只開關選單
    else if (state.mode === 'paused') setPaused(false);
    else if (state.mode === 'lobby' && code === 'Escape') leaveOnline();
  }
  if (state.mode === 'upgrade') {
    const k = { Digit1: 0, Digit2: 1, Digit3: 2, Numpad1: 0, Numpad2: 1, Numpad3: 2 }[code];
    if (k !== undefined) choose(k);
  } else if ((state.mode === 'over' || state.mode === 'win') && code === 'KeyR' && net.role !== 'guest') startRun(state.kind);
}

$('btn-solo').onclick = () => startRun('solo');
$('btn-duo').onclick = () => startRun('duo');
$('btn-host').onclick = () => openHost();
$('btn-join').onclick = () => openJoin();
$('btn-resume').onclick = () => setPaused(false);
$('btn-quit').onclick = () => quitToTitle();
$('btn-again').onclick = () => { if (net.role !== 'guest') startRun(state.kind); };
$('btn-title').onclick = () => quitToTitle();

function quitToTitle() {
  if (net.role) return leaveOnline();
  clearEnemies();
  toTitle();
}

/* ---------- 線上：大廳 ---------- */
function netNote(text) {
  $('net-note').textContent = text || '';
  $('net-note').hidden = !text;
}

function lobbyView({ code, seats, you, host }) {
  $('lobby-title').textContent = host ? '你的房間' : '已加入房間';
  $('room-code').textContent = code || '····';
  $('lobby-code').hidden = !code;
  $('lobby-join').hidden = true;
  $('btn-copy').hidden = !host;
  $('btn-start').hidden = !host;
  const humans = seats.filter((s) => s !== 'empty').length;
  $('btn-start').disabled = humans < 2;
  const n = seatsFor(humans);
  $('lobby-slots').innerHTML = seats
    .map((s, i) => {
      const inGame = i < n;
      const who = s === 'host' ? '房主' : s === 'guest' ? '玩家' : inGame ? 'AI 補位' : '等待加入…';
      const off = s === 'empty' && !inGame;
      return `<li class="${off ? 'off' : ''}${i === you ? ' me' : ''}" style="--pc:${hex(PCOLORS[i])}"><i></i><b>P${i + 1}</b><span>${who}${i === you ? '（你）' : ''}</span><em>第 ${(i >> 1) + 1} 組</em></li>`;
    })
    .join('');
  $('lobby-status').textContent = host
    ? humans < 2 ? '把房號或邀請連結傳給朋友，至少 2 人才能開始。'
      : `${humans} 人，分成 ${n / 2} 組${humans % 2 ? '（最後一組由 AI 補一位）' : ''}，可以開始了。`
    : '等房主開始遊戲…';
}

function hostSeats() {
  const guests = net.room ? net.room.slots().sort((a, b) => a - b) : [];
  return Array.from({ length: MAX_PLAYERS }, (_, i) => (i === 0 ? 'host' : i <= guests.length ? 'guest' : 'empty'));
}

function refreshLobby() {
  if (net.role !== 'host') return;
  const seats = hostSeats();
  lobbyView({ code: net.code, seats, you: 0, host: true });
  const guests = net.room.slots().sort((a, b) => a - b);
  guests.forEach((slot, i) => net.room.send(slot, { t: 'lobby', code: net.code, seats, you: i + 1 }));
}

function enterLobby() {
  setMode('lobby');
  show('lobby');
  netNote('');
}

async function openHost() {
  if (state.mode !== 'title') return;
  enterLobby();
  $('lobby-title').textContent = '建立房間中…';
  $('lobby-code').hidden = true;
  $('lobby-join').hidden = true;
  $('btn-copy').hidden = $('btn-start').hidden = true;
  $('lobby-slots').innerHTML = '';
  $('lobby-status').textContent = '連線到配對伺服器…';
  try {
    const room = await hostRoom({
      onJoin: () => (state.mode === 'lobby' ? true : '遊戲已經開始了，請等下一局。'),
      onJoined: () => refreshLobby(),
      onLeave: (slot) => hostLost(slot),
      onMessage: (slot, msg) => hostMessage(slot, msg),
      onError: (text) => { if (state.mode === 'lobby') $('lobby-status').textContent = text; },
    });
    if (state.mode !== 'lobby') { room.close(); return; } // 等待中按了離開
    net.role = 'host';
    net.room = room;
    net.code = room.code;
    refreshLobby();
  } catch (err) {
    leaveOnline(err.message);
  }
}

function openJoin(code = '') {
  if (state.mode !== 'title') return;
  enterLobby();
  $('lobby-title').textContent = '加入房間';
  $('lobby-code').hidden = true;
  $('lobby-join').hidden = false;
  $('btn-copy').hidden = $('btn-start').hidden = true;
  $('lobby-slots').innerHTML = '';
  $('lobby-status').textContent = '輸入朋友給你的 4 碼房號。';
  $('join-code').value = code;
  $('join-code').focus();
  if (code) joinNow();
}

async function joinNow() {
  const code = cleanCode($('join-code').value);
  $('join-code').value = code;
  if (code.length !== 4) { $('lobby-status').textContent = '房號是 4 個字母或數字。'; return; }
  $('btn-join-go').disabled = true;
  $('lobby-status').textContent = `連線到房間 ${code}…`;
  try {
    const link = await joinRoom(code, {
      onMessage: (msg) => guestMessage(msg),
      onClose: (reason) => leaveOnline(reason),
    });
    if (state.mode !== 'lobby') { link.close(); return; }
    net.role = 'guest';
    net.link = link;
    net.code = code;
    net.lastSnap = performance.now();
    link.send({ t: 'hello' });
  } catch (err) {
    $('lobby-status').textContent = err.message;
  } finally {
    $('btn-join-go').disabled = false;
  }
}

$('btn-join-go').onclick = () => joinNow();
$('join-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') joinNow(); if (e.key === 'Escape') leaveOnline(); });
$('btn-start').onclick = () => { if (net.role === 'host' && net.room.slots().length >= 1) startRun('online'); };
$('btn-leave').onclick = () => leaveOnline();
$('btn-copy').onclick = async () => {
  const url = `${location.origin}${location.pathname}?room=${net.code}`;
  try { await navigator.clipboard.writeText(url); $('lobby-status').textContent = '已複製邀請連結，傳給朋友打開就會自動加入。'; }
  catch { $('lobby-status').textContent = `邀請連結：${url}`; }
};

function leaveOnline(reason = '') {
  net.room?.close();
  net.link?.close();
  net.role = null;
  net.room = net.link = null;
  net.buf = [];
  net.ai.clear();
  clearEnemies();
  toTitle();
  netNote(reason);
}

/* ---------- 線上：房主 ---------- */
function hostMessage(slot, msg) {
  if (msg.t === 'hello') { refreshLobby(); return; }
  const seat = net.seatOf.get(slot);
  if (seat === undefined) return;
  if (msg.t === 'in') {
    net.inputs[seat] = msg;
    net.lastIn[seat] = performance.now();
  } else if (msg.t === 'pick' && state.mode === 'upgrade') {
    const u = state.upgradePool?.[msg.k];
    if (u) { banner(`${glads[seat].name} 選了「${u.name}」`, 1.6); pickUpgrade(u); }
  }
}

function hostLost(slot) {
  if (state.mode === 'lobby') { refreshLobby(); return; }
  const seat = net.seatOf.get(slot);
  net.seatOf.delete(slot);
  if (seat === undefined || !glads[seat] || glads[seat].ctrl !== 'net') return;
  glads[seat].ctrl = 'ai';
  delete net.inputs[seat];
  updateLabels();
  emit(['ai', seat]);
  banner(`${glads[seat].name} 離線了，改由 AI 接手`, 2.4);
}

const packAnim = (a) => (a?.req ? [a.ver, ...a.req, r3(a.cur ? a.cur.timeScale : 1)] : 0);

function packState() {
  const g = squad.map((x) => [
    r2(x.pos.x), r2(x.pos.z), r3(x.facing), r2(x.hp), x.downed ? 1 : 0, r2(x.revive),
    x.flash > 0 ? 1 : 0, x.invuln > 0 ? 1 : 0, r2(Math.max(0, x.dashCd)), x.injuries.map((i) => i.id).join(','), packAnim(x.anim),
  ]);
  const ents = (e, dead) => {
    let teleData = 0;
    if (e.line) teleData = [e.line.visible ? 1 : 0, r3(e.dir.x), r3(e.dir.z), r2(e.line.material.opacity)];
    if (e.ring) teleData = [e.ring.visible ? 1 : 0, r2(e.ring.scale.x), r2(e.ring.material.opacity)];
    return [e.id, e.type, r2(e.pos.x), r2(e.pos.z), r3(e.facing), r2(e.hp), r2(e.maxHp), dead ? 1 : 0, e.stun > 0 ? 1 : 0, e.flash > 0 ? 1 : 0,
      e.state === 'aim' ? 1 : 0, r2(e.mesh.position.y), teleData, packAnim(e.anim)];
  };
  const msg = {
    t: 's', ht: r3(performance.now() / 1000), m: state.mode, f: state.fight, l: state.left, tm: state.time | 0,
    mh: state.team.maxHp, dc: state.team.dashCd, cl: state.team.chainLen, sw: chains.map((c) => (c.glow > 0.5 ? 1 : 0)),
    g, e: [...enemies.map((e) => ents(e, false)), ...corpses.map((e) => ents(e, true))], ev: net.events,
  };
  net.events = [];
  return msg;
}

function hostTick(dt) {
  if (state.mode === 'lobby' || state.mode === 'title') { net.events = []; return; }
  net.sendT -= dt;
  if (net.sendT <= 0) {
    net.sendT = snapRate();
    net.room.broadcast(packState());
  }
  // 太久沒收到按鍵：當作離線
  const now = performance.now();
  for (const [slot, seat] of [...net.seatOf]) if (now - (net.lastIn[seat] || now) > 10000) net.room.drop(slot);
}

/* ---------- 線上：客人 ---------- */
function guestMessage(msg) {
  net.lastSnap = performance.now(); // 收到任何訊息都代表房主還在
  if (msg.t === 'deny') leaveOnline(msg.why);
  else if (msg.t === 'lobby') { if (state.mode === 'lobby') lobbyView({ ...msg, host: false }); }
  else if (msg.t === 'start') guestStart(msg);
  else if (msg.t === 's') {
    if (state.mode === 'lobby') return; // 還沒收到開始
    msg.em = new Map(msg.e.map((x) => [x[0], x]));
    const last = net.buf[net.buf.length - 1];
    if (last && msg.ht < last.ht) net.buf = []; // 房主重新整理過：重來
    if (last && msg.ht > last.ht) net.gap += (Math.min(0.2, msg.ht - last.ht) - net.gap) * 0.1;
    net.buf.push(msg);
    if (net.buf.length === 1) net.rt = msg.ht - delay();
  }
}

function guestStart(msg) {
  net.me = msg.you;
  net.ai = new Set(msg.ai);
  setSquad(msg.players, null);
  clearEnemies();
  net.buf = [];
  net.aCount = net.dCount = 0;
  net.lastSnap = performance.now();
  state.kind = 'online';
  for (const [k, [a, b]] of pairs().entries()) chains[k].reset(a.pos, b.pos);
  show(null);
  setMode('playing');
}

function applyAnim(a, p) {
  if (!a || !p) return;
  const [ver, name, once, fade, speed, hold, ts] = p;
  if (a.netVer !== ver) {
    a.netVer = ver;
    a.lock = 0;
    a.play(name, { once: !!once, fade, speed, hold: !!hold, restart: true });
  }
  if (a.cur) a.cur.timeScale = ts;
}

function applyEvent(ev) {
  const [k] = ev;
  if (k === 'b') rawBurst({ x: ev[1], y: ev[2], z: ev[3] }, ev[4], ev[5], ev[6], ev[7]);
  else if (k === 'k') rawShake(ev[1]);
  else if (k === 'n') banner(ev[1], ev[2]);
  else if (k === 'up') showUpgrade(ev[1]);
  else if (k === 'end') showEnd(ev[1]);
  else if (k === 'hide') show(null);
  else if (k === 'ai') { net.ai.add(ev[1]); updateLabels(); }
}

const INJ = Object.fromEntries(INJURIES.map((i) => [i.id, i]));

// 時間到了的狀態：套用事件、動作、血量、野獸出生與死亡
function applyDiscrete(s) {
  if (s.m !== state.mode) setMode(s.m);
  state.fight = s.f;
  state.left = s.l;
  state.time = s.tm;
  state.team.maxHp = s.mh;
  state.team.dashCd = s.dc;
  state.team.chainLen = s.cl;
  for (const ev of s.ev) applyEvent(ev);
  s.g.forEach((d, i) => {
    const g = squad[i];
    if (!g) return;
    [, , , g.hp, g.downed, g.revive] = d;
    g.downed = !!d[4];
    g.flash = d[6] ? 0.1 : 0;
    g.invuln = d[7] ? 0.1 : 0;
    g.dashCd = d[8];
    const ids = d[9] ? d[9].split(',') : [];
    if (g.injuries.map((x) => x.id).join(',') !== d[9]) g.injuries = ids.map((id) => INJ[id]).filter(Boolean);
    applyAnim(g.anim, d[10]);
  });
  // 野獸
  const seen = new Set();
  for (const d of s.e) {
    const [id, type, x, z, facing, hp, maxHp, dead, stun, flash, aim, y, teleData, anim] = d;
    seen.add(id);
    let e = net.ents.get(id);
    if (!e) {
      e = new Enemy(type, new V3(x, 0, z), id);
      e.facing = facing;
      net.ents.set(id, e);
      if (!dead) enemies.push(e);
    }
    e.hp = hp; e.maxHp = maxHp; e.stun = stun ? 1 : 0; e.flash = flash ? 0.1 : 0;
    e.state = aim ? 'aim' : 'chase';
    if (dead && !e.dead) {
      e.dead = true;
      enemies = enemies.filter((o) => o !== e);
      corpses.push(e);
    }
    if (e.dead) e.mesh.position.y = y;
    if (e.line && teleData) {
      if (teleData[0]) { e.dir.set(teleData[1], 0, teleData[2]); placeLine(e); e.line.material.opacity = teleData[3]; }
      else e.line.visible = false;
    }
    if (e.ring && teleData) {
      e.ring.visible = !!teleData[0];
      e.ring.scale.set(teleData[1], teleData[1], 1);
      e.ring.material.opacity = teleData[2];
    }
    applyAnim(e.anim, anim);
  }
  for (const [id, e] of net.ents) {
    if (seen.has(id)) continue;
    e.remove();
    net.ents.delete(id);
    enemies = enemies.filter((o) => o !== e);
    corpses = corpses.filter((o) => o !== e);
  }
  for (const [k, c] of chains.entries()) c.netGlow = s.sw[k];
}

const lerpAngle = (a, b, k) => a + wrapAngle(b - a) * k;

function guestTick(dt) {
  // 送出自己的按鍵（不在戰鬥中也定時送，讓房主知道還在線）
  {
    const playing = state.mode === 'playing';
    const inp = playing ? inputFor(BIND.p1, SOLO_EXTRA) : { mx: 0, mz: 0, attack: false, dash: false, block: false };
    if (inp.attack) net.aCount++;
    if (inp.dash) net.dCount++;
    if (playing) pressed.clear();
    const msg = { t: 'in', mx: r2(inp.mx), mz: r2(inp.mz), b: inp.block ? 1 : 0, a: net.aCount, d: net.dCount };
    const key = JSON.stringify(msg);
    net.inT -= dt;
    if (key !== net.lastSent || net.inT <= 0) { net.link.send(msg); net.lastSent = key; net.inT = playing ? 0.1 : 0.5; }
  }
  if (performance.now() - net.lastSnap > 10000 && state.mode !== 'lobby') return leaveOnline('和房主的連線中斷了。');

  const b = net.buf;
  if (!b.length) return;
  net.rt += dt;
  const newest = b[b.length - 1].ht;
  if (net.rt > newest) net.rt = newest;
  if (net.rt < newest - 0.4) net.rt = newest - delay(); // 落後太多就跳過去
  for (const s of b) if (!s.done && s.ht <= net.rt) { applyDiscrete(s); s.done = true; }
  while (b.length > 1 && b[1].ht <= net.rt) b.shift();
  const A = b[0], B = b[1];
  if (!A.done) return;
  const k = B ? Math.min(1, (net.rt - A.ht) / Math.max(1e-3, B.ht - A.ht)) : 0;
  const N = b[b.length - 1];

  squad.forEach((g, i) => {
    const a = A.g[i], bb = B?.g[i] || a;
    if (!a) return;
    if (i === net.me) {
      // 自己：直接追最新的位置，按鍵反應比較快
      const n = N.g[i], f = 1 - Math.exp(-30 * dt);
      g.pos.x += (n[0] - g.pos.x) * f;
      g.pos.z += (n[1] - g.pos.z) * f;
      g.facing = lerpAngle(g.facing, n[2], f);
    } else {
      g.pos.set(a[0] + (bb[0] - a[0]) * k, 0, a[1] + (bb[1] - a[1]) * k);
      g.facing = lerpAngle(a[2], bb[2], k);
    }
  });
  for (const e of [...enemies, ...corpses]) {
    const a = A.em.get(e.id);
    if (!a) continue;
    const bb = B?.em.get(e.id) || a;
    e.pos.set(a[2] + (bb[2] - a[2]) * k, 0, a[3] + (bb[3] - a[3]) * k);
    e.facing = lerpAngle(a[4], bb[4], k);
    e.mesh.rotation.z = e.stun > 0 ? Math.sin(performance.now() / 33) * 0.12 : 0;
  }
  for (const e of enemies) if (e.state === 'aim') e.mesh.position.y = Math.abs(Math.sin(performance.now() / 25)) * 0.06;

  // 鎖鏈在自己這邊模擬（只跟著兩端的位置）
  for (const [i, [p, q]] of pairs().entries()) {
    chains[i].length = state.team.chainLen;
    chains[i].step(p.pos, q.pos, dt);
    chains[i].render(dt, !!chains[i].netGlow);
  }
}

/* ---------- 每一格 ---------- */
function update(dt) {
  state.time += dt;

  // 出場
  if (state.queue.length) {
    state.spawnT -= dt;
    if (state.spawnT <= 0 && enemies.filter((e) => !e.dead).length < maxAlive()) {
      const type = state.queue.shift();
      const e = spawn(type);
      if (type === 'lion') banner('魔王登場！', 2);
      if (type === 'brute' && !enemies.some((x) => x !== e && x.type === 'brute')) banner('巨人：看到紅圈就閃開', 2.2);
      if (type === 'boar' && state.fight === 1) banner('蠻牛：會沿紅線衝刺，撞牆會暈', 2.4);
      state.spawnT = SPAWN_GAP / (1 + PER_PAIR.spawnGap * extra());
    }
  }

  // 魔王怒吼召喚野狼
  const lion = enemies.find((e) => e.type === 'lion' && !e.dead);
  if (lion) {
    state.roarT -= dt;
    if (state.roarT <= 0) {
      state.roarT = 11;
      shake.add(0.8);
      banner('魔王怒吼，野狼來了！', 1.6);
      const alive = enemies.filter((e) => !e.dead).length;
      for (let k = 0; k < Math.min(2 + PER_PAIR.roarWolves * extra(), maxAlive() - alive); k++) spawn('wolf');
    }
  }

  // 角鬥士：先讀完所有人的按鍵再一起動
  const inputs = squad.map((g) => inputOf(g, dt));
  squad.forEach((g, i) => updateGladiator(g, inputs[i], dt));
  pressed.clear();

  for (const e of enemies) if (!e.dead) updateEnemy(e, dt);
  enemies = enemies.filter((e) => !e.dead);

  separate();
  for (const [a, b] of pairs()) tether(a, b);
  for (const g of squad) keepInArena(g.pos, 0.6);
  for (const e of enemies) keepInArena(e.pos, e.s.radius);

  for (const [i, pair] of pairs().entries()) {
    const c = chains[i];
    c.length = state.team.chainLen;
    c.step(pair[0].pos, pair[1].pos, dt);
    c.render(dt, chainSweep(c, pair));
  }
  enemies = enemies.filter((e) => !e.dead);

  revives(dt);
  for (const e of enemies) if (e.state === 'aim') e.mesh.position.y = Math.abs(Math.sin(state.time * 40)) * 0.06;
  for (const e of corpses) { e.corpseT -= dt; if (e.corpseT < 0.4) e.mesh.position.y = -(0.4 - e.corpseT) * 2.5; }
  corpses = corpses.filter((e) => { if (e.corpseT > 0) return true; e.remove(); return false; });
  state.left = state.queue.length + enemies.length;

  // 勝負
  if (squad.every((g) => g.downed) && state.overT < 0) { state.overT = 1.6; banner(squad.length > 2 ? '全員倒下了…' : '兩人都倒下了…', 1.6); }
  if (state.overT >= 0) { state.overT -= dt; if (state.overT < 0) return endRun(false); }
  if (!state.queue.length && !enemies.length && state.clearT < 0 && state.overT < 0) { state.clearT = 1.3; banner('勝利！', 1.3); }
  if (state.clearT >= 0) { state.clearT -= dt; if (state.clearT < 0) fightCleared(); }
}

/* ---------- 畫面同步 ---------- */
function syncMeshes(dt) {
  const animDt = state.mode === 'paused' ? 0 : dt;
  for (const g of squad) {
    g.anim?.update(animDt);
    if (g.grip) { const c = g.anim.cur; g.grip(g.anim.name, c ? c.time / c.getClip().duration : 0, animDt); }
    if (g.anim) g.mesh.position.set(g.pos.x, 0, g.pos.z);
    else g.mesh.position.set(g.pos.x, g.downed ? 0.3 : Math.abs(Math.sin(g.walk)) * 0.08, g.pos.z);
    g.mesh.rotation.y = g.facing;
    const blink = g.invuln > 0 && !g.downed && Math.floor(performance.now() / 50) % 2 === 0;
    g.mesh.visible = !blink || g.flash > 0;
    for (const m of g.mats) { m.emissive.setScalar(g.flash > 0 ? 1 : 0); m.emissiveIntensity = g.flash > 0 ? 0.8 : 0; }
  }
  for (const e of corpses) {
    e.anim?.update(animDt);
    e.mesh.position.x = e.pos.x;
    e.mesh.position.z = e.pos.z;
    for (const m of e.mats) m.emissiveIntensity = 0;
  }
  for (const e of enemies) {
    e.anim?.update(animDt * (e.stun > 0 ? 0.5 : 1));
    e.mesh.position.x = e.pos.x;
    e.mesh.position.z = e.pos.z;
    if (e.state !== 'aim') e.mesh.position.y = 0;
    e.mesh.rotation.y = e.facing;
    for (const m of e.mats) { m.emissive.setScalar(e.flash > 0 ? 1 : 0); m.emissiveIntensity = e.flash > 0 ? 0.9 : 0; }
  }
}

function syncHud(dt) {
  for (const g of squad) {
    const k = g.idx + 1;
    $(`p${k}-hp`).style.width = `${Math.max(0, g.hp / state.team.maxHp) * 100}%`;
    $(`p${k}-num`).textContent = g.downed ? `倒地 ${Math.round(g.revive * 100)}%` : `${Math.ceil(g.hp)} / ${state.team.maxHp}`;
    $(`p${k}`).classList.toggle('down', !!g.downed);
    const inj = g.injuries.map((i) => `<span title="${i.desc}">${i.name}</span>`).join('');
    const el = $(`p${k}-inj`);
    if (el.innerHTML !== inj) el.innerHTML = inj;
    $(`p${k}-dash`).style.width = `${Math.max(0, 1 - Math.max(0, g.dashCd) / g.dashCdMax) * 100}%`;
  }
  $('fight').textContent = `第 ${state.fight + 1} / ${BATTLES.length} 戰 · ${BATTLES[state.fight].name}`;
  $('left').textContent = `剩下 ${state.left} 隻`;
  const lion = enemies.find((e) => e.type === 'lion');
  $('boss').hidden = !lion;
  if (lion) $('boss-hp').style.width = `${Math.max(0, lion.hp / lion.maxHp) * 100}%`;
  if (bannerT > 0) { bannerT -= dt; if (bannerT <= 0) $('banner').classList.remove('on'); }
}

function updateCamera(dt) {
  const k = 1 - Math.exp(-4 * dt);
  if (state.mode === 'title' || state.mode === 'lobby') {
    const a = performance.now() / 9000;
    camera.position.set(Math.cos(a) * 30, 18, Math.sin(a) * 30);
    camLook.set(0, 0, 0);
  } else {
    // 把所有角鬥士都框進畫面
    const target = new V3();
    for (const g of squad) target.add(g.pos);
    target.multiplyScalar(1 / squad.length);
    const sep = Math.min(34, Math.max(...squad.map((g) => distXZ(g.pos, target))) * 2);
    scene.fog.near = 38 + sep * 0.8; // 人散得很開、鏡頭拉遠時，霧也往後退
    scene.fog.far = 80 + sep;
    const want = new V3(target.x, 17 + sep * 0.55, target.z + 12 + sep * 0.45);
    camera.position.lerp(want, k);
    camLook.lerp(target, k);
  }
  shake.update(dt);
  camera.position.add(shake.offset);
  camera.lookAt(camLook);
}

/* ---------- 主迴圈 ---------- */
// 遊戲邏輯一格
let last = performance.now();
function step(now) {
  const dt = Math.min(0.033, Math.max(0, now - last) / 1000);
  last = now;
  if (net.role === 'guest') guestTick(dt);
  else if (state.mode === 'playing') {
    const steps = 2;
    for (let s = 0; s < steps && state.mode === 'playing'; s++) update(dt / steps);
  } else if (state.mode === 'title' || state.mode === 'lobby') {
    chains[0].step(glads[0].pos, glads[1].pos, dt);
    chains[0].render(dt, false);
  }
  if (net.role === 'host') hostTick(dt);
  if (state.mode !== 'paused') fx.update(dt);
  syncMeshes(dt);
  if (state.mode !== 'title' && state.mode !== 'lobby') syncHud(dt);
}
// 畫面：本機遊戲跟著螢幕更新跑邏輯；線上遊戲的邏輯改由背景計時器推進（見下面），這裡只負責畫
let lastDraw = performance.now();
function frame(now) {
  if (!document.hidden) {
    if (!net.role) step(now);
    const dt = Math.min(0.05, Math.max(0, now - lastDraw) / 1000);
    lastDraw = now;
    updateCamera(dt);
    renderer.render(scene, camera);
  }
  requestAnimationFrame(frame);
}
// 線上時用背景計時器固定每秒約 60 次推進遊戲：分頁在背景、視窗被蓋住或畫面更新變慢時，大家的遊戲都不會跟著變慢
const ticker = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 16);'], { type: 'text/javascript' })));
ticker.onmessage = () => { if (net.role) step(performance.now()); };

// 標題畫面：P1、P2 站在場中央
function toTitle() {
  setSquad(2, ['key1', 'ai']);
  glads[0].reset(-2.5, 0.5);
  glads[1].reset(2.5, 0.5);
  glads[0].facing = glads[1].facing = 0;
  for (const g of glads) if (g.anim) { g.anim.lock = 0; g.anim.play('Idle', { fade: 0 }); }
  chains[0].reset(glads[0].pos, glads[1].pos);
  setMode('title');
  show('title');
  $('btn-again').hidden = false;
}
if (matchMedia('(hover: none)').matches) $('touch-note').hidden = false;
toTitle();
requestAnimationFrame(frame);
// 邀請連結：?room=ABCD 直接加入
const invite = cleanCode(new URLSearchParams(location.search).get('room'));
if (invite.length === 4) { history.replaceState(null, '', location.pathname); openJoin(invite); }
window.__game = { state, glads, get squad() { return squad; }, get enemies() { return enemies; }, chains, net, startRun, spawn, openHost, openJoin };
