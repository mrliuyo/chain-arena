import * as THREE from 'three';
import { ARENA_R, MAX_ALIVE, SPAWN_GAP, HEAL_BETWEEN, COLORS, BATTLES, ENEMIES, BASE_TEAM, UPGRADES, CURE, INJURIES, ANIM, SLASH_LEN, SLASH_HIT, ROLL_T, ROLL_SPEED, BLOCK } from './config.js';
import { makeGladiator, makeEnemy, makeArena, makeTelegraphs } from './models.js';
import { loadAssets, assetsReady, instance, armWithSword } from './assets.js';
import { Chain } from './chain.js';
import { Particles, Shake } from './fx.js';

const V3 = THREE.Vector3;
const $ = (id) => document.getElementById(id);
const rand = (a, b) => a + Math.random() * (b - a);
const angleTo = (from, to) => Math.atan2(to.x - from.x, to.z - from.z);
const distXZ = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const turn = (cur, target, k) => cur + wrapAngle(target - cur) * k;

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
$('btn-solo').disabled = $('btn-duo').disabled = true;
$('load-note').hidden = false;
try {
  await loadAssets((p) => { $('load-note').textContent = `載入角色模型中… ${Math.round(p * 100)}%`; });
} catch (err) {
  console.warn('模型載入失敗，改用基本模型', err);
}
$('load-note').hidden = true;
$('btn-solo').disabled = $('btn-duo').disabled = false;

const arena = makeArena(scene);
const tele = makeTelegraphs(scene);
const chain = new Chain(scene);
const fx = new Particles(scene);
const shake = new Shake();

/* ---------- 輸入 ---------- */
const keys = new Set();
const pressed = new Set();
const BIND = {
  p1: { up: ['KeyW'], down: ['KeyS'], left: ['KeyA'], right: ['KeyD'], attack: ['KeyF', 'Space'], dash: ['KeyG', 'ShiftLeft'], block: ['KeyE'] },
  p2: { up: ['ArrowUp'], down: ['ArrowDown'], left: ['ArrowLeft'], right: ['ArrowRight'], attack: ['Enter', 'NumpadEnter', 'KeyK'], dash: ['ShiftRight', 'KeyL'], block: ['Slash', 'KeyO'] },
};
const SOLO_EXTRA = { up: ['ArrowUp'], down: ['ArrowDown'], left: ['ArrowLeft'], right: ['ArrowRight'], attack: ['Enter', 'KeyJ'], dash: ['ShiftRight', 'KeyK'], block: ['KeyL'] };
const GAME_KEYS = new Set([...Object.values(BIND), SOLO_EXTRA].flatMap((b) => Object.values(b).flat()));
addEventListener('keydown', (e) => {
  if (GAME_KEYS.has(e.code) && state.mode === 'playing') e.preventDefault();
  if (!e.repeat) pressed.add(e.code);
  keys.add(e.code);
  onKey(e.code);
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => { keys.clear(); if (state.mode === 'playing') setPaused(true); });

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
  mode: 'title', // title | playing | paused | upgrade | over | win
  duo: false,
  team: { ...BASE_TEAM },
  fight: 0,
  queue: [],
  spawnT: 0,
  clearT: -1,
  overT: -1,
  roarT: 0,
  time: 0,
  stats: { kills: 0, chainKills: 0, chainHits: 0, taken: 0, downs: 0 },
  aiAngleDir: 1,
};

/* ---------- 角鬥士 ---------- */
class Gladiator {
  constructor(idx, color) {
    if (assetsReady) {
      const m = instance(idx === 0 ? 'knight' : 'viking');
      this.mesh = m.group;
      this.mats = m.mats;
      this.anim = m.anim;
      armWithSword(m, color);
      this.grip = m.grip;
      // 腳下的顏色圈，分辨 P1 / P2
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.62, 0.78, 32),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthWrite: false })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.03;
      this.mesh.add(ring);
      this.sword = null;
    } else {
      const m = makeGladiator(color);
      this.mesh = m.group;
      this.sword = m.sword;
      this.mats = m.mats;
    }
    this.idx = idx;
    this.name = idx === 0 ? 'P1' : 'P2';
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
const glads = [new Gladiator(0, COLORS.p1), new Gladiator(1, COLORS.p2)];
const partnerOf = (g) => glads[1 - g.idx];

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
      banner('完美格擋！', 0.8);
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
    if (Math.random() < 0.6) fx.burst({ x: g.pos.x, y: 0.1, z: g.pos.z }, COLORS.sandDark, 2, 2, 1.5);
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


class Enemy {
  constructor(type, at) {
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
    this.hp = this.s.hp;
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
  const alive = glads.filter((g) => !g.downed);
  const list = alive.length ? alive : glads;
  return list.reduce((a, b) => (distXZ(a.pos, pos) < distXZ(b.pos, pos) ? a : b));
}

function damageEnemy(e, dmg, dir, knock, source) {
  if (e.dead) return;
  e.hp -= dmg;
  e.flash = 0.12;
  e.knock.addScaledVector(dir, knock / e.s.mass);
  fx.burst({ x: e.pos.x, y: 1, z: e.pos.z }, source === 'chain' ? 0xffffff : 0xffd27a, source === 'chain' ? 14 : 8, 6);
  if (source === 'chain' && state.team.lifesteal > 0) {
    for (const g of glads) if (!g.downed) g.hp = Math.min(state.team.maxHp, g.hp + dmg * state.team.lifesteal);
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
        for (const g of glads) if (distXZ(g.pos, e.pos) < s.slamR) hurtGladiator(g, s.dmg, e.pos, 12, e);
      } else {
        if (e.parts.head) e.parts.head.rotation.x = 0.2;
        if (e.type === 'wolf') e.knock.add(new V3(Math.sin(e.facing), 0, Math.cos(e.facing)).multiplyScalar(7));
        for (const g of glads) {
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
    e.mesh.position.y = Math.abs(Math.sin(state.time * 40)) * 0.06;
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
    if (Math.random() < 0.7) fx.burst({ x: e.pos.x, y: 0.1, z: e.pos.z }, COLORS.sandDark, 2, 3, 2);
    for (const g of glads) {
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
  const bodies = [...glads.map((g) => ({ pos: g.pos, r: 0.5, m: 1.5, g })), ...enemies.filter((e) => !e.dead).map((e) => ({ pos: e.pos, r: e.s.radius, m: e.s.mass }))];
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

function tether() {
  const [a, b] = glads;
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

function chainSweep() {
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
  return active || (chain.tension > 0.9 && glads.some((g) => g.dashT > 0));
}

function revives(dt) {
  for (const g of glads) {
    if (!g.downed) continue;
    const p = partnerOf(g);
    if (!p.downed && distXZ(p.pos, g.pos) < 2.4) g.revive += dt / 2;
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

/* ---------- AI 夥伴（單人模式） ---------- */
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
    // 繞著 P1 跑，讓拉直的鎖鏈掃過野獸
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

/* ---------- 流程 ---------- */
function startRun(duo) {
  state.duo = duo;
  state.team = { ...BASE_TEAM };
  state.fight = 0;
  state.time = 0;
  state.stats = { kills: 0, chainKills: 0, chainHits: 0, taken: 0, downs: 0, parries: 0 };
  for (const g of glads) { g.hp = state.team.maxHp; g.injuries = []; }
  $('p2-label').textContent = duo ? 'P2' : 'P2 · AI';
  startFight(0);
}

function clearEnemies() {
  for (const e of [...enemies, ...corpses]) e.remove();
  enemies = [];
  corpses = [];
}

function startFight(i) {
  clearEnemies();
  state.fight = i;
  const b = BATTLES[i];
  const list = b.spawns.flatMap(([t, n]) => Array(n).fill(t));
  for (let k = list.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); [list[k], list[j]] = [list[j], list[k]]; }
  state.queue = list;
  state.spawnT = 1.2;
  state.clearT = -1;
  state.overT = -1;
  state.roarT = 9;
  glads[0].reset(-2.5, 3);
  glads[1].reset(2.5, 3);
  for (const g of glads) { g.mesh.rotation.z = 0; if (g.anim) { g.anim.lock = 0; g.anim.play('Idle', { fade: 0 }); } }
  chain.length = state.team.chainLen;
  chain.reset(glads[0].pos, glads[1].pos);
  show(null);
  setMode('playing');
  banner(`第 ${i + 1} 戰 · ${b.name}`, 2);
}

function fightCleared() {
  const notes = [];
  for (const g of glads) {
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
  if (glads.some((g) => g.injuries.length)) pool[2] = CURE;
  $('up-title').textContent = `第 ${state.fight + 1} 戰勝利！`;
  $('up-notes').innerHTML = notes.length ? notes.map((n) => `<li>${n}</li>`).join('') : '<li class="ok">兩人都沒倒下，沒有新的傷。</li>';
  $('up-cards').innerHTML = pool
    .map((u, k) => `<button class="card" data-k="${k}"><span class="key">${k + 1}</span><strong>${u.name}</strong><span>${u.desc}</span></button>`)
    .join('');
  $('up-cards').onclick = (e) => {
    const b = e.target.closest('.card');
    if (b) pickUpgrade(pool[+b.dataset.k]);
  };
  state.upgradePool = pool;
  setMode('upgrade');
  show('upgrade');
}

function pickUpgrade(u) {
  if (state.mode !== 'upgrade') return;
  u.apply(state.team, glads);
  for (const g of glads) g.hp = Math.min(state.team.maxHp, g.hp);
  startFight(state.fight + 1);
}

function endRun(won) {
  const s = state.stats;
  const t = Math.round(state.time);
  $('end-title').textContent = won ? '魔王倒下，你們自由了！' : '兩人都倒下了';
  $('end-sub').textContent = won ? '六場戰鬥全數勝利。' : `止步於第 ${state.fight + 1} 戰：${BATTLES[state.fight].name}`;
  $('end-stats').innerHTML = [
    ['時間', `${Math.floor(t / 60)} 分 ${t % 60} 秒`],
    ['擊倒野獸', s.kills],
    ['鎖鏈擊倒', s.chainKills],
    ['承受傷害', Math.round(s.taken)],
    ['倒地次數', s.downs],
    ['完美格擋', s.parries],
  ].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
  if (won) for (const g of glads) if (g.anim) { g.anim.lock = 0; g.anim.play('Victory', { fade: 0.2 }); }
  setMode(won ? 'win' : 'over');
  show('end');
}

function setMode(m) {
  state.mode = m;
  document.body.dataset.mode = m;
  pressed.clear();
}

function setPaused(p) {
  if (p && state.mode === 'playing') { setMode('paused'); show('pause'); }
  else if (!p && state.mode === 'paused') { setMode('playing'); show(null); }
}

function show(id) {
  for (const el of document.querySelectorAll('.screen')) el.hidden = el.id !== id;
}

let bannerT = 0;
function banner(text, sec) {
  const el = $('banner');
  el.textContent = text;
  el.classList.add('on');
  bannerT = sec;
}

function onKey(code) {
  if (state.mode === 'title') {
    if (code === 'Digit1' || code === 'Numpad1') startRun(false);
    if (code === 'Digit2' || code === 'Numpad2') startRun(true);
  } else if (state.mode === 'playing' && (code === 'Escape' || code === 'KeyP')) setPaused(true);
  else if (state.mode === 'paused' && (code === 'Escape' || code === 'KeyP')) setPaused(false);
  else if (state.mode === 'upgrade') {
    const k = { Digit1: 0, Digit2: 1, Digit3: 2, Numpad1: 0, Numpad2: 1, Numpad3: 2 }[code];
    if (k !== undefined && state.upgradePool[k]) pickUpgrade(state.upgradePool[k]);
  } else if ((state.mode === 'over' || state.mode === 'win') && code === 'KeyR') startRun(state.duo);
}

$('btn-solo').onclick = () => startRun(false);
$('btn-duo').onclick = () => startRun(true);
$('btn-resume').onclick = () => setPaused(false);
$('btn-quit').onclick = () => { clearEnemies(); toTitle(); };
$('btn-again').onclick = () => startRun(state.duo);
$('btn-title').onclick = () => { clearEnemies(); toTitle(); };

/* ---------- 每一格 ---------- */
function update(dt) {
  state.time += dt;

  // 出場
  if (state.queue.length) {
    state.spawnT -= dt;
    if (state.spawnT <= 0 && enemies.filter((e) => !e.dead).length < MAX_ALIVE) {
      const type = state.queue.shift();
      const e = spawn(type);
      if (type === 'lion') banner('魔王登場！', 2);
      if (type === 'brute' && !enemies.some((x) => x !== e && x.type === 'brute')) banner('巨人：看到紅圈就閃開', 2.2);
      if (type === 'boar' && state.fight === 1) banner('蠻牛：會沿紅線衝刺，撞牆會暈', 2.4);
      state.spawnT = SPAWN_GAP;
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
      for (let k = 0; k < Math.min(2, MAX_ALIVE - alive); k++) spawn('wolf');
    }
  }

  // 角鬥士
  const i1 = inputFor(BIND.p1, state.duo ? null : SOLO_EXTRA);
  const i2 = state.duo ? inputFor(BIND.p2) : aiInput(glads[1], glads[0], dt);
  updateGladiator(glads[0], i1, dt);
  updateGladiator(glads[1], i2, dt);
  pressed.clear();

  for (const e of enemies) if (!e.dead) updateEnemy(e, dt);
  enemies = enemies.filter((e) => !e.dead);

  separate();
  tether();
  for (const g of glads) keepInArena(g.pos, 0.6);
  for (const e of enemies) keepInArena(e.pos, e.s.radius);

  chain.length = state.team.chainLen;
  chain.step(glads[0].pos, glads[1].pos, dt);
  const sweeping = chainSweep();
  chain.render(dt, sweeping);
  enemies = enemies.filter((e) => !e.dead);

  revives(dt);
  for (const e of corpses) { e.corpseT -= dt; if (e.corpseT < 0.4) e.mesh.position.y = -(0.4 - e.corpseT) * 2.5; }
  corpses = corpses.filter((e) => { if (e.corpseT > 0) return true; e.remove(); return false; });

  // 勝負
  if (glads.every((g) => g.downed) && state.overT < 0) { state.overT = 1.6; banner('兩人都倒下了…', 1.6); }
  if (state.overT >= 0) { state.overT -= dt; if (state.overT < 0) return endRun(false); }
  if (!state.queue.length && !enemies.length && state.clearT < 0 && state.overT < 0) { state.clearT = 1.3; banner('勝利！', 1.3); }
  if (state.clearT >= 0) { state.clearT -= dt; if (state.clearT < 0) fightCleared(); }
}

/* ---------- 畫面同步 ---------- */
function syncMeshes(dt) {
  const animDt = state.mode === 'paused' ? 0 : dt;
  for (const g of glads) {
    g.anim?.update(animDt);
    if (g.grip) { const c = g.anim.cur; g.grip(g.anim.name, c ? c.time / c.getClip().duration : 0, animDt); }
    if (g.anim) g.mesh.position.set(g.pos.x, 0, g.pos.z);
    else g.mesh.position.set(g.pos.x, g.downed ? 0.3 : Math.abs(Math.sin(g.walk)) * 0.08, g.pos.z);
    g.mesh.rotation.y = g.facing;
    const blink = g.invuln > 0 && !g.downed && Math.floor(state.time * 20) % 2 === 0;
    g.mesh.visible = !blink || g.flash > 0;
    for (const m of g.mats) { m.emissive.setScalar(g.flash > 0 ? 1 : 0); m.emissiveIntensity = g.flash > 0 ? 0.8 : 0; }
  }
  for (const e of corpses) {
    e.anim.update(animDt);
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
  for (const g of glads) {
    const k = g.idx + 1;
    $(`p${k}-hp`).style.width = `${(g.hp / state.team.maxHp) * 100}%`;
    $(`p${k}-num`).textContent = g.downed ? `倒地 ${Math.round(g.revive * 100)}%` : `${Math.ceil(g.hp)} / ${state.team.maxHp}`;
    $(`p${k}`).classList.toggle('down', g.downed);
    const inj = g.injuries.map((i) => `<span title="${i.desc}">${i.name}</span>`).join('');
    const el = $(`p${k}-inj`);
    if (el.innerHTML !== inj) el.innerHTML = inj;
    $(`p${k}-dash`).style.width = `${Math.max(0, 1 - Math.max(0, g.dashCd) / g.dashCdMax) * 100}%`;
  }
  $('fight').textContent = `第 ${state.fight + 1} / ${BATTLES.length} 戰 · ${BATTLES[state.fight].name}`;
  $('left').textContent = `剩下 ${state.queue.length + enemies.length} 隻`;
  const lion = enemies.find((e) => e.type === 'lion');
  $('boss').hidden = !lion;
  if (lion) $('boss-hp').style.width = `${(lion.hp / lion.s.hp) * 100}%`;
  if (bannerT > 0) { bannerT -= dt; if (bannerT <= 0) $('banner').classList.remove('on'); }
}

function updateCamera(dt) {
  const k = 1 - Math.exp(-4 * dt);
  const target = new V3();
  if (state.mode === 'title') {
    const a = performance.now() / 9000;
    camera.position.set(Math.cos(a) * 30, 18, Math.sin(a) * 30);
    camLook.set(0, 0, 0);
  } else {
    target.addVectors(glads[0].pos, glads[1].pos).multiplyScalar(0.5);
    const sep = distXZ(glads[0].pos, glads[1].pos);
    const want = new V3(target.x, 17 + sep * 0.55, target.z + 12 + sep * 0.45);
    camera.position.lerp(want, k);
    camLook.lerp(target, k);
  }
  shake.update(dt);
  camera.position.add(shake.offset);
  camera.lookAt(camLook);
}

/* ---------- 主迴圈 ---------- */
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.033, (now - last) / 1000);
  last = now;
  if (state.mode === 'playing') {
    const steps = 2;
    for (let s = 0; s < steps && state.mode === 'playing'; s++) update(dt / steps);
  } else if (state.mode === 'title') {
    chain.step(glads[0].pos, glads[1].pos, dt);
    chain.render(dt, false);
  }
  if (state.mode !== 'paused') fx.update(dt);
  syncMeshes(dt);
  if (state.mode !== 'title') syncHud(dt);
  updateCamera(dt);
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

// 標題畫面：兩人站在場中央
function toTitle() {
  glads[0].reset(-2.5, 0.5);
  glads[1].reset(2.5, 0.5);
  glads[0].facing = glads[1].facing = 0;
  for (const g of glads) if (g.anim) { g.anim.lock = 0; g.anim.play('Idle', { fade: 0 }); }
  chain.reset(glads[0].pos, glads[1].pos);
  setMode('title');
  show('title');
}
if (matchMedia('(hover: none)').matches) $('touch-note').hidden = false;
toTitle();
requestAnimationFrame(frame);
window.__game = { state, glads, get enemies() { return enemies; }, chain, startRun, spawn };
