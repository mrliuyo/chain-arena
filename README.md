# 鎖鏈角鬥場 · Chain Arena

兩名角鬥士被一條鐵鏈綁在一起，在競技場裡撐過六場野獸戰鬥的 3D 網頁遊戲。

**線上玩：** https://mrliuyo.github.io/chain-arena/

## 玩法

- **單人**：你控制 P1，P2 由 AI 控制。AI 會繞著你跑，用拉直的鎖鏈掃過野獸。
- **雙人同機**：P1 用 WASD，P2 用方向鍵。
- **鎖鏈**：拉直時快速移動或翻滾，甩過去的鏈段會打傷野獸。翻滾的人拉得動隊友。
- **翻滾與格擋**：翻滾全程無敵；按住格擋能擋正面攻擊（只受 1/4 傷害），剛舉劍就被打到是「完美格擋」，不受傷且野獸會暈眩。
- **倒地**：HP 歸零會倒下，被鎖鏈拖著走。隊友站在旁邊 2 秒就能扶起來；兩人都倒下就結束。
- **傷勢**：倒下過的人戰後會隨機帶一個傷（跛腳、臂傷、驚魂），會一直跟著到治好為止。
- **升級**：每場勝利後三選一（劍、鎖鏈、HP、翻滾等）；有人受傷時會出現「找醫生」。
- **野獸**：野狼（成群）、蠻牛（沿紅線衝刺，撞牆會暈）、巨人（紅圈範圍重擊）、魔王（衝撲、揮爪、怒吼召喚野狼）。

| | P1 | P2（雙人） |
|---|---|---|
| 移動 | W A S D | 方向鍵 |
| 揮劍 | F / Space | Enter / K |
| 翻滾 | G / 左 Shift | 右 Shift / L |
| 格擋（按住） | E | / 或 O |

`Esc` 暫停，結算畫面按 `R` 再來一次。需要鍵盤，手機無法遊玩。

## 技術

- Three.js（從 CDN 以 import map 載入），不需要建置
- 鎖鏈：16 個節點的 Verlet 繩索模擬，加上兩名角鬥士之間的距離限制；掃擊傷害依鏈段速度計算
- 模型全部用基本幾何組成，不需要外部模型檔
- 數值都在 `src/config.js`

```
index.html      畫面與介面
style.css       介面樣式
src/main.js     遊戲流程、角鬥士、野獸 AI、AI 夥伴
src/chain.js    鎖鏈物理與繪製
src/models.js   低多邊形模型與競技場
src/fx.js       粒子與鏡頭震動
src/config.js   戰鬥、野獸、升級、傷勢數值
```

## 動作測試頁

`test.html`（標題畫面的「動作測試」按鈕）可以檢查每個模型的所有動作：

- 選角鬥士或野獸，點動作就播放；標「遊戲中」的是遊戲實際會用到的動作與用途
- 暫停、逐格（← →）、拖曳進度條、調整播放速度
- 「遊戲速度」用遊戲裡的實際長度播放；紅色區段是會造成傷害的時間點
- 可切換正面、側面、背面、上方視角，或自動旋轉

## 素材來源

角色與野獸模型來自 [Quaternius](https://quaternius.com)，授權為 CC0（公眾領域，可自由使用）：

- 角鬥士：Knight_Male、Viking_Male（Ultimate Animated Character Pack）
- 野狼、蠻牛：Wolf、Bull（Ultimate Animated Animal Pack）
- 巨人、魔王：Yeti、Demon（Ultimate Monsters）

模型放在 `assets/models/`，由 `src/assets.js` 用 GLTFLoader 載入；載入失敗時會改用 `src/models.js` 的基本幾何模型。

## 本機執行

```bash
python3 -m http.server 8000
```

然後打開 http://localhost:8000（需要網路載入 Three.js）。

推到 `main` 後，GitHub Actions 會自動發佈到 GitHub Pages。
