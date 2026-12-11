// 兩名角鬥士之間的鎖鏈：Verlet 繩索模擬 + 連環模型 + 掃擊判定。
import * as THREE from 'three';
import { COLORS } from './config.js';

const N = 16; // 節點數
const HAND_Y = 1.15;
const _q = new THREE.Quaternion();
const _qx = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _s = new THREE.Vector3();
const _d = new THREE.Vector3();
const X = new THREE.Vector3(1, 0, 0);

export class Chain {
  constructor(scene) {
    this.p = Array.from({ length: N }, () => new THREE.Vector3());
    this.prev = Array.from({ length: N }, () => new THREE.Vector3());
    this.vel = Array.from({ length: N }, () => new THREE.Vector3());
    this.length = 7;
    this.tension = 0; // 0（鬆）～ 1（拉直）
    this.glow = 0;

    this.mat = new THREE.MeshStandardMaterial({ color: COLORS.metal, metalness: 0.85, roughness: 0.3, emissive: 0xffffff, emissiveIntensity: 0 });
    this.links = new THREE.InstancedMesh(new THREE.TorusGeometry(0.12, 0.035, 6, 12), this.mat, N - 1);
    this.links.castShadow = true;
    this.links.frustumCulled = false;
    scene.add(this.links);
  }

  reset(a, b) {
    for (let i = 0; i < N; i++) {
      const t = i / (N - 1);
      this.p[i].lerpVectors(a, b, t).setY(HAND_Y);
      this.prev[i].copy(this.p[i]);
    }
  }

  get segLen() {
    return this.length / (N - 1);
  }

  // a、b：兩端角鬥士的位置（地面座標）
  step(a, b, dt) {
    const p = this.p, prev = this.prev;
    const g = -22 * dt * dt;
    for (let i = 1; i < N - 1; i++) {
      const cur = p[i];
      const vx = (cur.x - prev[i].x) * 0.985, vy = (cur.y - prev[i].y) * 0.985, vz = (cur.z - prev[i].z) * 0.985;
      prev[i].copy(cur);
      cur.x += vx; cur.y += vy + g; cur.z += vz;
      if (cur.y < 0.08) { cur.y = 0.08; prev[i].x = cur.x - vx * 0.7; prev[i].z = cur.z - vz * 0.7; }
    }
    p[0].set(a.x, HAND_Y, a.z);
    p[N - 1].set(b.x, HAND_Y, b.z);

    const L = this.segLen;
    for (let k = 0; k < 10; k++) {
      for (let i = 0; i < N - 1; i++) {
        const p1 = p[i], p2 = p[i + 1];
        _d.subVectors(p2, p1);
        const dist = _d.length() || 1e-6;
        if (dist <= L) continue; // 鎖鏈只會拉、不會撐
        const diff = (dist - L) / dist;
        const w1 = i === 0 ? 0 : 0.5, w2 = i + 1 === N - 1 ? 0 : 0.5;
        const sum = w1 + w2 || 1;
        p1.addScaledVector(_d, (diff * w1) / sum);
        p2.addScaledVector(_d, (-diff * w2) / sum);
      }
    }
    for (let i = 0; i < N; i++) this.vel[i].subVectors(p[i], prev[i]).divideScalar(Math.max(dt, 1e-4));
    const span = Math.hypot(a.x - b.x, a.z - b.z);
    this.tension = Math.min(1, span / (this.length * 0.98));
  }

  // 回傳正在「甩動」的鏈段：{ mid, vel, speed }
  *sweepingSegments(minSpeed) {
    if (this.tension < 0.6) return;
    for (let i = 2; i < N - 3; i++) {
      const v = this.vel[i];
      const speed = Math.hypot(v.x, v.z);
      if (speed < minSpeed) continue;
      yield { pos: this.p[i], vel: v, speed };
    }
  }

  render(dt, active) {
    this.glow += ((active ? 1 : 0) - this.glow) * Math.min(1, dt * 12);
    this.mat.emissiveIntensity = this.glow * 0.55;
    const L = this.segLen;
    for (let i = 0; i < N - 1; i++) {
      const a = this.p[i], b = this.p[i + 1];
      _d.subVectors(b, a);
      const len = _d.length() || 1e-6;
      _d.divideScalar(len);
      _q.setFromUnitVectors(X, _d);
      if (i % 2) _q.multiply(_qx.setFromAxisAngle(X, Math.PI / 2));
      _s.set((Math.max(len, L * 0.6) / 0.31) * 1.1, 1, 1);
      _m.compose(_d.multiplyScalar(len / 2).add(a), _q, _s);
      this.links.setMatrixAt(i, _m);
    }
    this.links.instanceMatrix.needsUpdate = true;
  }
}
