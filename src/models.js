// 用基本幾何組出來的低多邊形模型（不需要外部模型檔）。
import * as THREE from 'three';
import { COLORS, ARENA_R } from './config.js';

const std = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.05, ...extra });

function mesh(geo, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

// 收集模型裡所有材質，受擊閃白時用
function materialsOf(group) {
  const set = new Set();
  group.traverse((o) => o.material && set.add(o.material));
  return [...set];
}

export function makeGladiator(color) {
  const g = new THREE.Group();
  const cloth = std(color);
  const skin = std(0xd9b89a);
  const metal = std(COLORS.metal, { metalness: 0.7, roughness: 0.35 });
  const dark = std(0x1c1c1c);

  g.add(mesh(new THREE.BoxGeometry(0.22, 0.7, 0.26), dark, -0.16, 0.35, 0));
  g.add(mesh(new THREE.BoxGeometry(0.22, 0.7, 0.26), dark, 0.16, 0.35, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.36, 0.44, 0.95, 10), cloth, 0, 1.15, 0));
  g.add(mesh(new THREE.SphereGeometry(0.27, 12, 10), skin, 0, 1.82, 0));
  const helm = mesh(new THREE.SphereGeometry(0.3, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), metal, 0, 1.86, 0);
  g.add(helm);
  g.add(mesh(new THREE.BoxGeometry(0.08, 0.22, 0.5), cloth, 0, 2.15, -0.02));

  // 盾（左手）
  const shield = mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.08, 14), metal, -0.5, 1.15, 0.12);
  shield.rotation.z = Math.PI / 2;
  g.add(shield);

  // 劍（右手），繞 pivot 揮動
  const sword = new THREE.Group();
  sword.position.set(0.48, 1.2, 0.05);
  sword.add(mesh(new THREE.BoxGeometry(0.09, 0.06, 1.15), metal, 0, 0, 0.7));
  sword.add(mesh(new THREE.BoxGeometry(0.34, 0.07, 0.08), dark, 0, 0, 0.12));
  g.add(sword);

  return { group: g, sword, mats: materialsOf(g) };
}

export function makeEnemy(type) {
  const g = new THREE.Group();
  const parts = {};
  if (type === 'wolf') {
    const fur = std(0x6b6259);
    const dark = std(0x2b2724);
    g.add(mesh(new THREE.BoxGeometry(0.5, 0.48, 1.1), fur, 0, 0.62, 0));
    const head = mesh(new THREE.BoxGeometry(0.4, 0.38, 0.5), fur, 0, 0.82, 0.7);
    g.add(head);
    g.add(mesh(new THREE.BoxGeometry(0.22, 0.2, 0.3), dark, 0, 0.74, 1.0));
    g.add(mesh(new THREE.ConeGeometry(0.08, 0.2, 4), dark, -0.12, 1.08, 0.62));
    g.add(mesh(new THREE.ConeGeometry(0.08, 0.2, 4), dark, 0.12, 1.08, 0.62));
    [[-0.17, 0.38], [0.17, 0.38], [-0.17, -0.38], [0.17, -0.38]].forEach(([x, z]) => g.add(mesh(new THREE.BoxGeometry(0.12, 0.42, 0.12), dark, x, 0.21, z)));
    const tail = mesh(new THREE.BoxGeometry(0.1, 0.1, 0.5), fur, 0, 0.75, -0.75);
    tail.rotation.x = 0.5;
    g.add(tail);
    parts.head = head;
  } else if (type === 'boar') {
    const hide = std(0x4a3428);
    const bone = std(0xeae3d2);
    const body = mesh(new THREE.SphereGeometry(0.7, 12, 10), hide, 0, 0.78, 0);
    body.scale.set(0.95, 0.85, 1.35);
    g.add(body);
    const head = mesh(new THREE.BoxGeometry(0.62, 0.55, 0.6), hide, 0, 0.8, 0.95);
    g.add(head);
    g.add(mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.2, 10), std(0x6b4a3a), 0, 0.72, 1.3).rotateX(Math.PI / 2));
    const t1 = mesh(new THREE.ConeGeometry(0.06, 0.35, 6), bone, -0.26, 0.62, 1.25); t1.rotation.x = -1.1; g.add(t1);
    const t2 = mesh(new THREE.ConeGeometry(0.06, 0.35, 6), bone, 0.26, 0.62, 1.25); t2.rotation.x = -1.1; g.add(t2);
    [[-0.32, 0.5], [0.32, 0.5], [-0.32, -0.5], [0.32, -0.5]].forEach(([x, z]) => g.add(mesh(new THREE.BoxGeometry(0.16, 0.4, 0.16), hide, x, 0.2, z)));
    parts.head = head;
  } else if (type === 'brute') {
    const skin = std(0x7a6a5a);
    const cloth = std(0x3a2f27);
    const wood = std(0x5a4330);
    g.add(mesh(new THREE.BoxGeometry(0.4, 0.9, 0.45), cloth, -0.32, 0.45, 0));
    g.add(mesh(new THREE.BoxGeometry(0.4, 0.9, 0.45), cloth, 0.32, 0.45, 0));
    g.add(mesh(new THREE.CylinderGeometry(0.72, 0.82, 1.5, 10), skin, 0, 1.65, 0));
    g.add(mesh(new THREE.SphereGeometry(0.34, 10, 8), skin, 0, 2.62, 0.1));
    g.add(mesh(new THREE.BoxGeometry(0.34, 1.2, 0.34), skin, -0.98, 1.65, 0));
    const arm = new THREE.Group();
    arm.position.set(0.98, 2.2, 0);
    arm.add(mesh(new THREE.BoxGeometry(0.34, 1.2, 0.34), skin, 0, -0.55, 0));
    const club = mesh(new THREE.CylinderGeometry(0.22, 0.12, 1.5, 8), wood, 0, -1.1, 0.6);
    club.rotation.x = Math.PI / 2;
    arm.add(club);
    g.add(arm);
    parts.arm = arm;
  } else if (type === 'lion') {
    const fur = std(0xc28a3e);
    const mane = std(0x6b3f1d);
    const dark = std(0x2b1d12);
    g.add(mesh(new THREE.BoxGeometry(1.1, 1.0, 2.3), fur, 0, 1.15, -0.1));
    g.add(mesh(new THREE.SphereGeometry(0.95, 14, 12), mane, 0, 1.6, 1.05));
    const head = mesh(new THREE.BoxGeometry(0.75, 0.7, 0.7), fur, 0, 1.55, 1.6);
    g.add(head);
    g.add(mesh(new THREE.BoxGeometry(0.4, 0.3, 0.3), dark, 0, 1.4, 1.98));
    [[-0.4, 0.8], [0.4, 0.8], [-0.4, -0.9], [0.4, -0.9]].forEach(([x, z]) => g.add(mesh(new THREE.BoxGeometry(0.3, 0.75, 0.3), fur, x, 0.38, z)));
    const tail = mesh(new THREE.BoxGeometry(0.12, 0.12, 1.1), fur, 0, 1.4, -1.6);
    tail.rotation.x = 0.6;
    g.add(tail);
    parts.head = head;
  }
  return { group: g, parts, mats: materialsOf(g) };
}

export function makeArena(scene) {
  const floorMat = std(COLORS.sand, { roughness: 1 });
  const floor = new THREE.Mesh(new THREE.CircleGeometry(ARENA_R + 0.6, 64), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  // 地上的圈紋
  [5, 10.5, 15.5].forEach((r) => {
    const ring = new THREE.Mesh(new THREE.RingGeometry(r, r + 0.12, 64), std(COLORS.sandDark, { roughness: 1 }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.01;
    ring.receiveShadow = true;
    scene.add(ring);
  });

  // 圍牆
  const wall = new THREE.Mesh(
    new THREE.CylinderGeometry(ARENA_R + 0.9, ARENA_R + 0.9, 2.4, 64, 1, true),
    std(COLORS.stone, { side: THREE.BackSide })
  );
  wall.position.y = 1.2;
  wall.receiveShadow = true;
  scene.add(wall);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(ARENA_R + 0.9, 0.25, 6, 64), std(COLORS.stoneLight));
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 2.4;
  scene.add(rim);

  // 四座閘門 + 外圍石柱與看台
  const gates = [];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const x = Math.cos(a) * (ARENA_R + 0.7), z = Math.sin(a) * (ARENA_R + 0.7);
    const gate = new THREE.Mesh(new THREE.BoxGeometry(3, 2.3, 0.4), std(0x0e0e0e));
    gate.position.set(x, 1.15, z);
    gate.lookAt(0, 1.15, 0);
    scene.add(gate);
    gates.push(new THREE.Vector3(Math.cos(a) * (ARENA_R - 1), 0, Math.sin(a) * (ARENA_R - 1)));
  }
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const p = mesh(new THREE.CylinderGeometry(0.45, 0.55, 4.2, 8), std(COLORS.stoneLight), Math.cos(a) * (ARENA_R + 2.2), 2.1, Math.sin(a) * (ARENA_R + 2.2));
    scene.add(p);
  }
  for (let k = 0; k < 4; k++) {
    const tier = new THREE.Mesh(
      new THREE.CylinderGeometry(ARENA_R + 3 + k * 2.2, ARENA_R + 3 + k * 2.2, 0.9, 48, 1, true),
      std(k % 2 ? 0x242424 : 0x1d1d1d, { side: THREE.DoubleSide })
    );
    tier.position.y = 2.6 + k * 1.1;
    scene.add(tier);
  }
  return { gates };
}

// 敵人攻擊預警：蠻牛的衝刺線、巨人的落地圈
export function makeTelegraphs(scene) {
  const mat = new THREE.MeshBasicMaterial({ color: COLORS.danger, transparent: true, opacity: 0.35, depthWrite: false });
  return {
    line() {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat.clone());
      m.rotation.x = -Math.PI / 2;
      m.position.y = 0.03;
      m.visible = false;
      scene.add(m);
      return m;
    },
    ring() {
      const m = new THREE.Mesh(new THREE.RingGeometry(0.85, 1, 48), mat.clone());
      m.rotation.x = -Math.PI / 2;
      m.position.y = 0.03;
      m.visible = false;
      scene.add(m);
      return m;
    },
  };
}
