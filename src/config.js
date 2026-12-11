// 遊戲數值都在這裡，調平衡只要改這個檔案。

export const ARENA_R = 17;          // 競技場半徑（公尺）
export const MAX_ALIVE = 7;         // 場上同時最多幾隻野獸
export const SPAWN_GAP = 1.1;       // 野獸出場間隔（秒）
export const HEAL_BETWEEN = 0.3;    // 每場結束回復最大 HP 的比例

export const COLORS = {
  sand: 0xc8b28a,
  sandDark: 0xa8916a,
  stone: 0x2a2a2a,
  stoneLight: 0x3a3a3a,
  p1: 0xf5f5f5,
  p2: 0x8c8c8c,
  metal: 0xb8b8b8,
  danger: 0xe5484d,
};

// 玩家顏色（腳下的圈、血條）：P1～P10
export const PLAYER_COLORS = [0xf5f5f5, 0x8c8c8c, 0xd9a55b, 0x6fa8c9, 0xb48ad0, 0x7fbf8e, 0xe08a5f, 0x5fc4b8, 0xd98cb3, 0xa8b85c];

// 人數越多野獸越多：每多一組（2 人）增加多少
export const PER_PAIR = {
  count: 0.7,       // 野獸數量 +70%
  maxAlive: 4,      // 同時在場上限 +4 隻
  spawnGap: 0.3,    // 出場速度 +30%
  roarWolves: 2,    // 魔王怒吼多叫 2 隻狼
  hp: { wolf: 0, boar: 0.15, brute: 0.35, lion: 0.7 }, // 血量倍率增加
};
export const MAX_ALIVE_CAP = 24; // 同時在場最多幾隻（再多電腦會跑不動）

// 六場戰鬥：[野獸種類, 數量]
export const BATTLES = [
  { name: '暖身', spawns: [['wolf', 4]] },
  { name: '狼群', spawns: [['wolf', 6], ['boar', 1]] },
  { name: '衝撞', spawns: [['boar', 3], ['wolf', 3]] },
  { name: '巨人', spawns: [['brute', 1], ['wolf', 5]] },
  { name: '圍攻', spawns: [['brute', 2], ['boar', 2], ['wolf', 4]] },
  { name: '魔王', spawns: [['lion', 1]] },
];

export const ENEMIES = {
  wolf:  { name: '野狼', hp: 34,  speed: 5.2, radius: 0.55, dmg: 10,  range: 1.4, windup: 0.35, cd: 1.1, mass: 1 },
  boar:  { name: '蠻牛', hp: 80,  speed: 2.8, radius: 0.8,  dmg: 22, range: 9,   windup: 0.8,  cd: 2.4, mass: 2, chargeSpeed: 14 },
  brute: { name: '巨人', hp: 220, speed: 1.9, radius: 1.1,  dmg: 30, range: 2.6, windup: 1.0,  cd: 2.2, mass: 5, slamR: 3.2 },
  lion:  { name: '魔王', hp: 1200, speed: 3.6, radius: 1.3,  dmg: 24, range: 2.6, windup: 0.45, cd: 1.1, mass: 6, chargeSpeed: 16 },
};

export const BASE_TEAM = {
  maxHp: 100,
  swordDmg: 14,
  attackCd: 0.45,
  dashCd: 1.2,
  chainLen: 7,
  chainDmg: 1,
  lifesteal: 0,
  moveSpeed: 6.2,
};

// 升級：每場結束三選一（隊伍共用）
export const UPGRADES = [
  { id: 'sword',   name: '磨利的劍',   desc: '劍傷害 +25%',              apply: (t) => (t.swordDmg *= 1.25) },
  { id: 'speed',   name: '快手',       desc: '攻擊速度 +20%',            apply: (t) => (t.attackCd /= 1.2) },
  { id: 'heavy',   name: '加重鏈環',   desc: '鎖鏈傷害 +40%',            apply: (t) => (t.chainDmg *= 1.4) },
  { id: 'long',    name: '更長的鎖鏈', desc: '鎖鏈長度 +1.5 公尺',       apply: (t) => (t.chainLen += 1.5) },
  { id: 'vital',   name: '強健',       desc: '最大 HP +20，並回滿這 20', apply: (t, g) => { t.maxHp += 20; g.forEach((x) => (x.hp += 20)); } },
  { id: 'dash',    name: '靈巧',       desc: '翻滾冷卻 -25%',            apply: (t) => (t.dashCd *= 0.75) },
  { id: 'leech',   name: '嗜血鎖鏈',   desc: '鎖鏈造成傷害的 8% 回復 HP', apply: (t) => (t.lifesteal += 0.08) },
  { id: 'rest',    name: '包紮休息',   desc: '每人回復 50% HP',        apply: (t, g) => g.forEach((x) => (x.hp = Math.min(t.maxHp, x.hp + t.maxHp * 0.5))) },
  { id: 'fleet',   name: '輕裝',       desc: '移動速度 +12%',            apply: (t) => (t.moveSpeed *= 1.12) },
];

export const CURE = { id: 'cure', name: '找醫生', desc: '治好所有人身上的傷勢', apply: (t, g) => g.forEach((x) => (x.injuries = [])) };

// 倒地過的角鬥士，戰後會隨機帶一個傷
export const INJURIES = [
  { id: 'limp',   name: '跛腳', desc: '移動 -15%' },
  { id: 'arm',    name: '臂傷', desc: '劍傷害 -25%' },
  { id: 'shaken', name: '驚魂', desc: '翻滾冷卻 +50%' },
];

// 各野獸要用的動畫（名稱來自模型檔）
export const ANIM = {
  wolf:  { move: 'Gallop', moveRate: 1 / 5.2, attack: 'Attack', hit: 'Idle_HitReact1', idle: 'Idle', aim: 'Idle_2_HeadLow' },
  boar:  { move: 'Walk', moveRate: 1 / 2.8, attack: 'Attack_Headbutt', hit: 'Idle_HitReact1', idle: 'Idle', aim: 'Idle_Headlow', charge: 'Gallop' },
  brute: { move: 'Walk', moveRate: 1 / 1.6, attack: 'Weapon', hit: 'HitReact', idle: 'Idle', aim: 'Idle' },
  lion:  { move: 'Run', moveRate: 1 / 4.5, attack: 'Punch', hit: 'HitReact', idle: 'Idle', aim: 'Jump_Idle', charge: 'Run' },
};

export const SLASH_LEN = 0.5;          // 揮劍動畫長度（秒）
export const SLASH_HIT = [0.38, 0.78]; // 劍往前劈、會造成傷害的區段（動畫進度）

// 翻滾：整段翻滾都無敵
export const ROLL_T = 0.45;        // 翻滾時間（秒）
export const ROLL_SPEED = [13, 6]; // 開始與結束時的速度，約滾 4 公尺
// 格擋（按住）：擋住正面的攻擊
export const BLOCK = {
  arc: 1.3,          // 正面多少角度內擋得到（弧度，左右各約 75°）
  dmg: 0.25,         // 擋下後只受多少傷害
  perfect: 0.25,     // 剛舉起劍的這段時間內被打到＝完美格擋：不受傷，攻擊者暈眩
  stun: 0.9,         // 完美格擋讓攻擊者暈眩幾秒
  move: 0.4,         // 格擋時的移動速度倍率
};
