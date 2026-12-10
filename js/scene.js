// ドット絵の猫とパララックス風景の描画。iOS版 MascotSceneView / MascotRenderer の移植。
// 全画面の <canvas> に約30fpsで矩形を並べるだけ（画像素材なし）。
"use strict";

/** イベントの長さ（秒）：ジャンプ0.6／つまずき0.7／進化1.6 */
const EVENT_DURATION = { jump: 0.6, stumble: 0.7, evolve: 1.6 };

/** 遠景の山・中景の街・地面の色（iOS版 PixelArt.terrain と同じ値） */
function terrainColors(stage) {
  const night = stage >= 4;
  return {
    mountain: night ? "#24305E" : stage === 3 ? "#7A5A8C" : "#7BA7C9",
    city: night ? "#1A2244" : "#5C6F8F",
    window: "#FFE08A",
    grass: night ? "#2E6B4A" : "#5DBB63",
    grassDark: night ? "#1F4D35" : "#3E8E47",
    dirt: night ? "#4A3A2E" : "#9C6B43",
    dirtDot: night ? "#3A2C22" : "#7E5434",
  };
}

/** Swift の rounded()（0.5 は0から遠い方へ） */
function roundAway(x) {
  return x < 0 ? -Math.round(-x) : Math.round(x);
}

const MASK64 = (1n << 64n) - 1n;
const hashCache = new Map();
/** 整数から決まった疑似乱数（0〜9999）。iOS版と同じ64bit演算で、風景を同じ形にする */
function hash(n) {
  const hit = hashCache.get(n);
  if (hit !== undefined) return hit;
  let x = (BigInt.asUintN(64, BigInt(n)) * 0x9E3779B97F4A7C15n) & MASK64;
  x ^= x >> 29n;
  x = (x * 0xBF58476D1CE4E5B9n) & MASK64;
  x ^= x >> 32n;
  const v = Number(x % 10000n);
  if (hashCache.size > 20000) hashCache.clear();
  hashCache.set(n, v);
  return v;
}

function hexToRGB(hex) {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

/** 2色の間の色（f は0〜1） */
function lerpColor(a, b, f) {
  const ca = hexToRGB(a), cb = hexToRGB(b);
  const c = ca.map((v, i) => Math.round(v + (cb[i] - v) * f));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

/** 全画面の風景と猫を描き続けるクラス。state を書き換えると次のフレームから反映される */
class MascotScene {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.state = { stage: 1, walking: false, event: null, advances: 0, groundFraction: 0.46, characterX: 0.5 };
    this.lastFrame = 0;
    this.resize();
    window.addEventListener("resize", () => this.resize());
    const loop = (ms) => {
      // 約30fps に間引く
      if (ms - this.lastFrame >= 1000 / 30 - 2) {
        this.lastFrame = ms;
        this.draw(Date.now() / 1000);
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  /** 画面サイズとデバイスの解像度に合わせてキャンバスを作り直す */
  resize() {
    const dpr = window.devicePixelRatio || 1;
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.canvas.width = Math.round(this.width * dpr);
    this.canvas.height = Math.round(this.height * dpr);
    this.canvas.style.width = this.width + "px";
    this.canvas.style.height = this.height + "px";
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ctx.imageSmoothingEnabled = false;
  }

  /** 1フレーム分を描く（t は秒） */
  draw(t) {
    const s = this.state;
    const ctx = this.ctx;
    const u = 4;   // 風景の1ドット（大きいキャラ表示のときと同じ）
    const walkSpeed = 40, advanceDistance = 32;
    const width = this.width, height = this.height;
    const cols = Math.floor(width / u) + 1;
    const rows = Math.floor(height / u) + 1;
    const groundTop = Math.floor((height * s.groundFraction) / u);
    const terrainScale = Math.max(1, groundTop / 40);
    const stage = s.stage;
    const now = Date.now();

    /** 進行中のイベントの進み具合（0〜1）。終わっていれば null */
    const progress = (kind) => {
      if (!s.event || s.event.kind !== kind) return null;
      const p = (now - s.event.date) / 1000 / EVENT_DURATION[kind];
      return p >= 0 && p < 1 ? p : null;
    };
    const fill = (x, y, w, h, color) => {
      ctx.fillStyle = color;
      ctx.fillRect(x * u, y * u, w * u, h * u);
    };

    // 風景のスクロール量（ポイント）
    const jumping = progress("jump");
    let scroll = s.walking ? t * walkSpeed : 0;
    scroll += Math.max(s.advances - (jumping != null ? 1 : 0), 0) * advanceDistance;
    if (jumping != null) scroll += advanceDistance * (1 - Math.pow(1 - jumping, 3));

    // 空：上下2色の間を6段の帯で塗る
    const [top, bottom] = PIXEL_ART.sky[stage - 1];
    const bands = 6, bandRows = Math.max(Math.floor(groundTop / bands), 1);
    for (let i = 0; i < bands; i++) {
      fill(0, i * bandRows, cols, i === bands - 1 ? rows : bandRows, lerpColor(top, bottom, i / (bands - 1)));
    }

    // 星（夜・星空）。ゆっくり瞬く
    if (stage >= 4) {
      const count = stage >= 5 ? 40 : 16;
      for (let i = 0; i < count; i++) {
        if (!(Math.sin(t * 2.5 + i * 1.7) > -0.4)) continue;
        const x = hash(i * 13 + 1) % Math.max(cols, 1);
        const y = hash(i * 7 + 3) % Math.max(groundTop - 12, 1);
        fill(x, y, 1, 1, i % 3 === 0 ? "#FFFFFF" : "rgba(255,255,255,0.6)");
      }
    }

    // 太陽／月
    {
      let cx, cy, r, color, crescent = false;
      switch (stage) {
        case 1: [cx, cy, r, color] = [Math.trunc(cols / 6), groundTop - 14, 4, "#FFE9A8"]; break;
        case 2: [cx, cy, r, color] = [Math.trunc((cols * 4) / 5), 5, 4, "#FFF3B0"]; break;
        case 3: [cx, cy, r, color] = [Math.trunc((cols * 3) / 4), groundTop - 12, 5, "#FF8C42"]; break;
        default: [cx, cy, r, color, crescent] = [Math.trunc((cols * 4) / 5), 6, 4, "#F5F3CE", true];
      }
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (dx * dx + dy * dy > r * r) continue;
          if (crescent && (dx + 2) * (dx + 2) + (dy - 1) * (dy - 1) <= r * r) continue;
          fill(cx + dx, cy + dy, 1, 1, color);
        }
      }
    }

    // 流れる雲（最も遠い層）
    {
      const shape = PIXEL_ART.cloud;
      const w = cols + 14;
      const color = stage >= 4 ? "rgba(255,255,255,0.3)" : "rgba(255,255,255,0.9)";
      for (let i = 0; i < 4; i++) {
        const drift = t * (1.0 + (i % 2) * 0.8) + (scroll * 0.08) / u;
        const base = hash(i * 31) % w;
        let x = (base - drift) % w;
        if (x < 0) x += w;
        const cx = Math.trunc(x) - 12;
        const cy = 2 + ((i * 5) % Math.max(groundTop - 16, 1));
        shape.forEach((row, ry) => {
          for (let rx = 0; rx < row.length; rx++) if (row[rx] === "x") fill(cx + rx, cy + ry, 1, 1, color);
        });
      }
    }

    const terrain = terrainColors(stage);
    // 遠景の山並み（スクロール速度 0.25）
    {
      const offset = Math.trunc((scroll * 0.25) / u);
      ctx.fillStyle = terrain.mountain;
      for (let c = 0; c < cols; c++) {
        const x = c + offset;
        const h = Math.trunc((9 + 5 * Math.sin(x * 0.06) + 3 * Math.sin(x * 0.17 + 1.3)) * terrainScale);
        ctx.fillRect(c * u, (groundTop - h) * u, u, h * u);
      }
    }

    // 中景の街並み（夕方以降、速度 0.55。夜は窓に明かり）
    if (stage >= 3) {
      const offset = Math.trunc((scroll * 0.55) / u);
      const blockWidth = 8;
      for (let c = 0; c < cols; c++) {
        const wx = c + offset;
        const block = Math.trunc(wx / blockWidth), local = wx % blockWidth;
        if (!(local < 6 && hash(block) % 3 !== 0)) continue;
        const h = Math.trunc((5 + (hash(block * 17) % 9)) * terrainScale);
        fill(c, groundTop - h, 1, h, terrain.city);
        if (stage >= 4 && (local === 1 || local === 4)) {
          for (let wy = groundTop - h + 2; wy < groundTop - 1; wy += 3) {
            if (hash(block * 31 + wy) % 2 === 0) fill(c, wy, 1, 1, terrain.window);
          }
        }
      }
    }

    // 近景の地面（速度 1.0）
    {
      fill(0, groundTop, cols, 2, terrain.grass);
      fill(0, groundTop + 2, cols, rows - groundTop - 2, terrain.dirt);
      const offset = Math.trunc(scroll / u);
      for (let c = 0; c < cols; c++) {
        const wx = c + offset;
        if (wx % 5 === 0) fill(c, groundTop - 1, 1, 1, terrain.grassDark);
        if (wx % 9 === 0) fill(c, groundTop + 1, 1, 1, terrain.grassDark);
        if (hash(wx) % 6 === 0) fill(c, groundTop + 3 + (hash(wx * 3) % 4), 1, 1, terrain.dirtDot);
      }
    }

    this.drawMascot(t, { u, groundTop, progress });
  }

  /** 猫を描く。重なり順を守るためドット座標→文字の表を作り、最後に色ごとに塗る */
  drawMascot(t, { u, groundTop, progress }) {
    const s = this.state;
    const ctx = this.ctx;
    const stage = s.stage;
    const cat = PIXEL_ART.cats[stage - 1];
    const palette = PIXEL_ART.palette;

    const jumpP = progress("jump"), stumbleP = progress("stumble"), evolveP = progress("evolve");
    const happy = jumpP != null || evolveP != null;
    const sad = stumbleP != null;
    // 待機中としょんぼり中は正面のお座り、歩行・喜びは横向き
    const frontPose = sad || (!s.walking && !happy);
    const sprite = frontPose ? cat.front : cat.side;
    const spriteW = sprite[0].length, spriteH = sprite.length;
    // 猫の1ドット：正面は画面幅の約42%、横向きは約34%（最終段階の幅18/22で決める）
    const cp = Math.max(2, Math.floor((this.width * (frontPose ? 0.42 : 0.34)) / (frontPose ? 18 : 22)));
    const frame = s.walking && !frontPose ? Math.floor(t * 8) % 4 : 1;
    const legLen = frontPose ? 0 : cat.legLength + (jumpP != null ? 1 : 0);

    // 上下の動き（猫のドット単位）
    let dy = 0;
    if (frontPose && !sad) dy = Math.sin(t * 2.4) > 0.3 ? -1 : 0;   // 呼吸
    else if (s.walking && (frame === 1 || frame === 3)) dy = -1;        // 歩くたびに弾む
    if (jumpP != null) dy -= roundAway(Math.sin(Math.PI * jumpP) * 9);
    if (evolveP != null) dy -= roundAway(Math.abs(Math.sin(3 * Math.PI * evolveP)) * 7);

    const groundPt = groundTop * u;
    const left = Math.round(this.width * s.characterX - (spriteW * cp) / 2);
    const top = groundPt - (spriteH + legLen - dy) * cp;

    const buffer = new Map();
    const put = (ch, x, y) => buffer.set(x + "," + y, ch);

    // しっぽ
    const base = frontPose ? cat.frontTail : cat.sideTail;
    const dir = frontPose ? 1 : -1;
    let chain = [];
    if (sad) {
      for (let i = 0; i < cat.tailLength; i++) chain.push([i, 0]);   // 地面にぺたっと
    } else {
      if (frontPose) {
        // お座り：Jの形
        chain = [[0, 0], [1, 0], [2, 0], [3, -1]];
        let y = -1;
        for (let i = 0; i < Math.max(cat.tailLength - 4, 1); i++) { y -= 1; chain.push([3, y]); }
      } else {
        // 横向き：「？」の形
        chain = [[0, 0], [1, -1]];
        let y = -1;
        for (let i = 0; i < Math.max(cat.tailLength - 3, 1); i++) { y -= 1; chain.push([2, y]); }
        chain.push([1, y - 1]);
      }
      if (happy) chain = chain.map(([x, y]) => [Math.trunc(x / 2), y - 1]);   // ピンと立つ
    }
    const sway = happy || sad ? 0 : Math.sin(t * 3);
    const tailPts = chain.map(([px, py]) => {
      const lift = -py / 8;
      const dx = roundAway(sway * lift * 2);
      return [base[0] + dir * (px + dx), base[1] + py];
    });
    for (const [x, y] of tailPts) {
      for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) put("o", x + ox, y + oy);
    }
    tailPts.forEach(([x, y], i) => put(stage >= 3 && i % 2 === 1 ? "s" : "w", x, y));

    // 体と頭
    const blinking = t % 3.3 < 0.13;
    const eyesClosed = blinking || happy || sad;
    const earTwitch = t % 4.3 < 0.2;
    sprite.forEach((row, ry) => {
      for (let rx = 0; rx < row.length; rx++) {
        const raw = row[rx];
        if (raw === ".") continue;
        let ch = raw;
        if (eyesClosed && ch === "e") ch = "w";   // 目を閉じると下の点だけ残る
        let y = ry;
        if (raw === "O" || raw === "W" || raw === "P") {
          const frontEar = frontPose ? rx >= Math.trunc(spriteW / 2) : rx >= cat.sideEarSplit;
          if (sad) y += 1;
          else if (earTwitch && frontEar) y += 1;
        }
        put(ch, rx, y);
      }
    });

    // 横向きの脚：4フレームで手前と奥を交互に出す
    if (!frontPose) {
      const step = [1, 0, -1, 0][frame];
      const bottomRow = spriteH - 1;
      const leg = (x, near) => {
        const fur = near ? "w" : "s";
        for (let k = 0; k <= legLen; k++) {
          const y = bottomRow + k;
          put("o", x - 1, y); put("o", x + 1, y);
          put(k === legLen ? "o" : fur, x, y);
        }
      };
      leg(cat.hindLegs[1] + step, false);
      leg(cat.frontLegs[1] - step, false);
      leg(cat.hindLegs[0] - step, true);
      leg(cat.frontLegs[0] + step, true);
    }

    // しょんぼりの汗
    if (sad) {
      const sx = spriteW - 2, sy = 3;
      put("d", sx, sy); put("d", sx, sy + 1); put("d", sx + 1, sy + 1);
    }

    const flashing = evolveP != null && Math.trunc(evolveP * 16) % 2 === 0;
    for (const [key, ch] of buffer) {
      const [x, y] = key.split(",").map(Number);
      ctx.fillStyle = flashing ? "#FFFBD6" : palette[ch] || "#000";
      ctx.fillRect(left + x * cp, top + y * cp, cp, cp);
    }

    // きらきら：ジャンプは頭上、進化は周りを回る、最終段階は常に少し
    const w = spriteW * cp, h = spriteH * cp;
    const center = [left + w / 2, top + h / 2];
    const sparkle = (px, py) => {
      const x = Math.round(px / u) * u, y = Math.round(py / u) * u;
      const dot = (dx, dy2, c) => { ctx.fillStyle = c; ctx.fillRect(dx, dy2, u, u); };
      dot(x, y, "#FFFFFF");
      dot(x - u, y, "#FFE14D"); dot(x + u, y, "#FFE14D");
      dot(x, y - u, "#FFE14D"); dot(x, y + u, "#FFE14D");
    };
    if (jumpP != null) {
      for (let i = 0; i < 3; i++) sparkle(left + w * (0.45 + 0.2 * i), top - u * (2 + Math.trunc(jumpP * 4) + (i % 2) * 2));
    }
    if (evolveP != null) {
      const r = Math.max(w, h) * 0.7;
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3 + evolveP * 6;
        sparkle(center[0] + Math.cos(a) * r, center[1] + Math.sin(a) * r * 0.8);
      }
    }
    if (stage >= 5 && evolveP == null) {
      for (let i = 0; i < 2; i++) {
        if (Math.sin(t * 3 + i * 2) > 0.3) sparkle(left - u * 2 + i * (w + u * 3), top + h * (0.2 + 0.3 * i));
      }
    }
  }
}
