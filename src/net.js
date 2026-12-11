// 線上連線：用 PeerJS（WebRTC）讓瀏覽器彼此直接連線，不需要自己的伺服器。
// 房主跑整個遊戲；客人只送按鍵、收畫面狀態。
// PeerJS 的公用配對伺服器只用來交換連線資訊，遊戲資料不經過它。

const PEERJS = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/+esm';
const PREFIX = 'chain-arena-room-';
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 不用 0/O、1/I 這些容易看錯的字
export const MAX_PLAYERS = 10;

let PeerClass = null;
async function loadPeer() {
  if (!PeerClass) PeerClass = (await import(PEERJS)).Peer;
  return PeerClass;
}

const makeCode = () => Array.from({ length: 4 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
export const cleanCode = (s) => (s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);

const ERRORS = {
  'peer-unavailable': '找不到這個房間，請確認房號。',
  network: '連不上配對伺服器，請檢查網路。',
  'server-error': '配對伺服器暫時無法使用，請稍後再試。',
  'socket-error': '連不上配對伺服器，請檢查網路。',
  'browser-incompatible': '這個瀏覽器不支援線上連線（WebRTC）。',
  webrtc: '無法和對方建立連線，可能是網路限制（例如公司網路）。',
};
const errText = (err) => ERRORS[err?.type] || `連線失敗（${err?.type || err?.message || err}）`;

// 建立房間。回傳 { code, send(slot, msg), broadcast(msg), kick(slot, msg), close() }
// handlers：onJoin(slot) 回傳 false 代表拒絕、onLeave(slot)、onMessage(slot, msg)、onError(text)
export async function hostRoom(handlers) {
  const Peer = await loadPeer();
  for (let attempt = 0; attempt < 4; attempt++) {
    const code = makeCode();
    const peer = new Peer(PREFIX + code, { debug: 1 });
    const result = await new Promise((resolve) => {
      peer.once('open', () => resolve('ok'));
      peer.once('error', (err) => resolve(err));
    });
    if (result === 'unavailable-id' || result?.type === 'unavailable-id') { peer.destroy(); continue; }
    if (result !== 'ok') { peer.destroy(); throw new Error(errText(result)); }

    const conns = new Map(); // slot → DataConnection
    const freeSlot = () => { for (let s = 1; s < MAX_PLAYERS; s++) if (!conns.has(s)) return s; return -1; };
    peer.on('connection', (conn) => {
      conn.on('open', () => {
        const slot = freeSlot();
        const why = slot < 0 ? `房間已滿（最多 ${MAX_PLAYERS} 人）。` : handlers.onJoin?.(slot);
        if (typeof why === 'string') {
          conn.send({ t: 'deny', why });
          setTimeout(() => conn.close(), 300);
          return;
        }
        conns.set(slot, conn);
        conn.slot = slot;
        handlers.onJoined?.(slot);
      });
      conn.on('data', (msg) => { if (conn.slot !== undefined && conns.get(conn.slot) === conn) handlers.onMessage?.(conn.slot, msg); });
      const gone = () => {
        if (conn.slot === undefined || conns.get(conn.slot) !== conn) return;
        conns.delete(conn.slot);
        handlers.onLeave?.(conn.slot);
      };
      conn.on('close', gone);
      conn.on('error', gone);
    });
    // 配對伺服器斷了不影響已經連上的人；只是新的人進不來
    peer.on('disconnected', () => { try { peer.reconnect(); } catch { /* 已關閉 */ } });
    peer.on('error', (err) => { if (err.type !== 'peer-unavailable') handlers.onError?.(errText(err)); });

    return {
      code,
      send: (slot, msg) => { const c = conns.get(slot); if (c?.open) c.send(msg); },
      broadcast: (msg) => { for (const c of conns.values()) if (c.open) c.send(msg); },
      drop: (slot) => { const c = conns.get(slot); if (c) { conns.delete(slot); c.close(); handlers.onLeave?.(slot); } },
      slots: () => [...conns.keys()],
      close: () => { for (const c of conns.values()) c.close(); conns.clear(); peer.destroy(); },
    };
  }
  throw new Error('建立房間失敗，請再試一次。');
}

// 加入房間。回傳 { send(msg), close() }；handlers：onMessage(msg)、onClose(reason)
export async function joinRoom(code, handlers) {
  const Peer = await loadPeer();
  const peer = new Peer({ debug: 1 });
  await new Promise((resolve, reject) => {
    peer.once('open', resolve);
    peer.once('error', (err) => reject(new Error(errText(err))));
  });
  const conn = peer.connect(PREFIX + code, { reliable: true, serialization: 'json' });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('連線逾時：房主可能不在線上，或網路擋住了點對點連線。')), 15000);
    conn.once('open', () => { clearTimeout(timer); resolve(); });
    peer.once('error', (err) => { clearTimeout(timer); reject(new Error(errText(err))); });
  }).catch((err) => { peer.destroy(); throw err; });

  let closed = false;
  const end = (reason) => {
    if (closed) return;
    closed = true;
    peer.destroy();
    handlers.onClose?.(reason);
  };
  conn.on('data', (msg) => handlers.onMessage?.(msg));
  conn.on('close', () => end('房主離開了房間。'));
  conn.on('error', () => end('和房主的連線中斷了。'));
  peer.on('disconnected', () => { try { peer.reconnect(); } catch { /* 已關閉 */ } });
  return {
    send: (msg) => { if (conn.open) conn.send(msg); },
    close: () => { if (closed) return; closed = true; conn.close(); peer.destroy(); },
    lost: (reason) => end(reason),
  };
}
