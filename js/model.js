// 学習ロジック。iOS版の Models / DataStore / ProgressStore / ReadStore / GrowthStore / StudySession / PracticeSession を移植したもの。
// 保存先は localStorage（iOS版の Application Support/*.json と AppStorage に相当）。
"use strict";

/** localStorage のキー（iOS版のファイル名に対応） */
const KEYS = {
  progress: "sapgame.progress",   // progress.json：カードごとの Leitner 記録
  character: "sapgame.character", // character.json：猫の XP
  read: "sapgame.read",           // read.json：「おぼえる」で見たサービス
  settings: "sapgame.settings",   // AppStorage：テスト形式・重要度・カテゴリ
};

/** localStorage から JSON を読む。壊れていたり使えなければ既定値 */
function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch (e) {
    return fallback;
  }
}

/** localStorage に JSON を書く（プライベートブラウズ等で失敗しても遊べるようにする） */
function saveJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    console.warn("save failed", key, e);
  }
}

/** 配列をシャッフルした新しい配列を返す */
function shuffled(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// MARK: - モデル

/** 重要度（★★★＝must / ★★＝high / ★＝normal） */
const IMPORTANCE = {
  must: { stars: "★★★", rank: 0 },
  high: { stars: "★★", rank: 1 },
  normal: { stars: "★", rank: 2 },
};

/** 出題モード。三択は保存済み設定と互換のため quiz */
const STUDY_MODES = {
  forward: { title: "名前当て", prefix: "svc", usesFilters: true,
    caption: "用途とキーワードを見て、サービス名を思い出す" },
  reverse: { title: "逆向き", prefix: "rev", usesFilters: true,
    caption: "サービス名を見て、用途を思い出す" },
  pattern: { title: "判断パターン", prefix: "pat", usesFilters: false,
    caption: "問題文のキーワードを見て、選ぶべき答えを思い出す（全32件・範囲は効きません）" },
  quiz: { title: "三択", prefix: "svc", usesFilters: true,
    caption: "用途とキーワードを見て、三択からサービス名を選ぶ" },
};
const MODE_ORDER = ["forward", "reverse", "pattern", "quiz"];

/** 重要度フィルタ */
const IMPORTANCE_FILTERS = {
  mustOnly: { title: "★★★のみ", includes: (i) => i === "must" },
  highAndUp: { title: "★★以上", includes: (i) => i !== "normal" },
  all: { title: "全部", includes: () => true },
};
const FILTER_ORDER = ["mustOnly", "highAndUp", "all"];

/** 学習カード1枚（サービスまたは判断パターン）。id は「モード接頭辞:元データID」 */
function makeCard(mode, service, pattern) {
  const id = `${STUDY_MODES[mode].prefix}:${service ? service.id : pattern.id}`;
  return { id, mode, service, pattern };
}

// MARK: - データ

/** services.json / patterns.json を持ち、出題カードと三択の選択肢を作る */
class DataStore {
  constructor(serviceFile, patternFile) {
    this.categories = serviceFile.categories;
    this.services = serviceFile.services;
    this.patterns = patternFile.patterns;
  }

  /** 指定条件の出題カード。categories が空ならカテゴリ絞り込みなし */
  cards(mode, importance, categories) {
    if (mode === "pattern") return this.patterns.map((p) => makeCard(mode, null, p));
    const filter = IMPORTANCE_FILTERS[importance];
    return this.services
      .filter((s) => filter.includes(s.importance))
      .filter((s) => categories.length === 0 || categories.includes(s.category))
      .map((s) => makeCard(mode, s, null));
  }

  /** 三択の誤答候補（既定2つ）。混同注意に名前が出る+2・同カテゴリ+2・同重要度+1 の高い順、同点内はランダム */
  distractors(service, count = 2) {
    const others = this.services.filter((s) => s.id !== service.id && s.shortName !== service.shortName);
    const score = (s) => {
      let v = 0;
      if (service.confusable && service.confusable.includes(s.shortName)) v += 2;
      if (s.category === service.category) v += 2;
      if (s.importance === service.importance) v += 1;
      return v;
    };
    const grouped = new Map();
    for (const s of others) {
      const k = score(s);
      if (!grouped.has(k)) grouped.set(k, []);
      grouped.get(k).push(s);
    }
    const picked = [];
    for (const k of [...grouped.keys()].sort((a, b) => b - a)) {
      if (picked.length >= count) break;
      picked.push(...shuffled(grouped.get(k)).slice(0, count - picked.length));
    }
    return picked;
  }

  /** 三択の選択肢（正解＋誤答2つ）をシャッフルして返す */
  choices(service) {
    return shuffled([...this.distractors(service), service]);
  }
}

// MARK: - 進捗（Leitner）

const DAY = 86400 * 1000;

/** Leitner 方式の進捗。records は { key: {box, correct, wrong, lastReviewed(ms), nextDue(ms)} } */
class ProgressStore {
  static maxBox = 5;
  /** 「覚えた」とみなす Box の下限 */
  static learnedBox = 4;

  /** Box ごとの出題間隔：Box2＝1日、Box3＝3日、Box4＝7日、Box5＝14日 */
  static interval(box) {
    return ({ 2: 1, 3: 3, 4: 7, 5: 14 }[box] || 0) * DAY;
  }

  constructor() {
    this.records = loadJSON(KEYS.progress, {});
  }

  record(key) {
    return this.records[key] || { box: 0, correct: 0, wrong: 0, lastReviewed: null, nextDue: null };
  }

  /** 「覚えてる」：Box を1つ上げ、次回出題を先送りする */
  markRemembered(key, now = Date.now()) {
    const r = { ...this.record(key) };
    r.box = Math.min(Math.max(r.box, 1) + 1, ProgressStore.maxBox);
    r.correct += 1;
    r.lastReviewed = now;
    r.nextDue = now + ProgressStore.interval(r.box);
    this.records[key] = r;
    this.save();
  }

  /** 「覚えてない」：Box1 に戻し、すぐ出題対象にする */
  markForgotten(key, now = Date.now()) {
    const r = { ...this.record(key) };
    r.box = 1;
    r.wrong += 1;
    r.lastReviewed = now;
    r.nextDue = now;
    this.records[key] = r;
    this.save();
  }

  /** 同セッション内の再出題で正解：Box は動かさず正解数だけ記録 */
  markRetryRemembered(key, now = Date.now()) {
    const r = { ...this.record(key) };
    r.correct += 1;
    r.lastReviewed = now;
    this.records[key] = r;
    this.save();
  }

  /** 指定モード接頭辞の進捗をすべて消す */
  reset(prefix) {
    for (const k of Object.keys(this.records)) if (k.startsWith(prefix + ":")) delete this.records[k];
    this.save();
  }

  resetAll() {
    this.records = {};
    this.save();
  }

  /** Box 分布（index 0＝未学習、1〜5＝各 Box） */
  boxDistribution(keys) {
    const dist = new Array(ProgressStore.maxBox + 1).fill(0);
    for (const k of keys) dist[this.record(k).box] += 1;
    return dist;
  }

  learnedCount(keys) {
    return keys.filter((k) => this.record(k).box >= ProgressStore.learnedBox).length;
  }

  save() {
    saveJSON(KEYS.progress, this.records);
  }
}

/** 「おぼえる」で見たサービスの既読記録 */
class ReadStore {
  constructor() {
    this.readIDs = new Set(loadJSON(KEYS.read, []));
  }
  isRead(id) { return this.readIDs.has(id); }
  markRead(id) {
    if (this.readIDs.has(id)) return;
    this.readIDs.add(id);
    saveJSON(KEYS.read, [...this.readIDs]);
  }
  readCount(services) { return services.filter((s) => this.readIDs.has(s.id)).length; }
  reset() {
    this.readIDs = new Set();
    saveJSON(KEYS.read, []);
  }
}

/** 猫の成長（XP と段階） */
class GrowthStore {
  /** 各段階に必要な累計XP（index 0＝段階1） */
  static thresholds = [0, 15, 50, 120, 250];
  static stageNames = ["こねこ", "わかねこ", "おとなねこ", "おでかけねこ", "ねこのおうさま"];
  static maxStage = 5;

  constructor() {
    this.xp = loadJSON(KEYS.character, { xp: 0 }).xp || 0;
    // 見た目確認用：URL に ?debugXP=120 をつけると XP を上書き（保存はしない。iOS版の -debugXP 相当）
    const debug = new URLSearchParams(location.search).get("debugXP");
    if (debug != null) { this.xp = parseInt(debug, 10) || 0; this.debug = true; }
  }

  static stageFor(xp) {
    let idx = 0;
    GrowthStore.thresholds.forEach((t, i) => { if (xp >= t) idx = i; });
    return idx + 1;
  }

  get stage() { return GrowthStore.stageFor(this.xp); }
  get stageName() { return GrowthStore.stageNames[this.stage - 1]; }

  /** 次の段階まであと何XPか（最終段階なら null） */
  get remainingToNext() {
    return this.stage < GrowthStore.maxStage ? GrowthStore.thresholds[this.stage] - this.xp : null;
  }

  /** 今の段階内での進み具合（0〜1） */
  get progressInStage() {
    if (this.stage >= GrowthStore.maxStage) return 1;
    const lo = GrowthStore.thresholds[this.stage - 1], hi = GrowthStore.thresholds[this.stage];
    return (this.xp - lo) / (hi - lo);
  }

  /** XP を加算する。進化したら true */
  add(points) {
    const before = this.stage;
    this.xp += points;
    this.save();
    return this.stage > before;
  }

  reset() {
    this.xp = 0;
    this.save();
  }

  save() {
    if (!this.debug) saveJSON(KEYS.character, { xp: this.xp });
  }
}

// MARK: - テスト（自己判定＋Leitner）

/**
 * 終わりなくカードを出し続ける出題エンジン（iOS版 StudySession と同じ規則）
 * - 1周＝対象カード全部。並びは「期限切れ→Box が低い→最後に見たのが古い」
 * - 「覚えてない」カードは3枚後に再出題し、同セッションで最低あと2回出す
 */
class StudySession {
  static firstRetryGap = 3;
  static followupRetryGap = 5;
  static requiredRepeats = 2;

  constructor(mode, cards, { progress, data, growth }) {
    this.mode = mode;
    this.pool = cards;
    this.progress = progress;
    this.data = data;
    this.growth = growth;
    this.queue = [];
    this.retries = [];            // { card, showAt }
    this.remainingRepeats = {};   // card.id → あと何回
    this.current = null;
    this.isRetry = false;
    this.revealed = false;
    this.round = 0;
    this.shownCount = 0;
    this.sessionCorrect = 0;
    this.sessionTotal = 0;
    this.quizOptions = [];
    this.quizChoice = null;
    this.mascotEvent = null;
    this.advances = 0;
    this.next();
  }

  get remaining() { return this.queue.length + this.retries.length; }
  get accuracy() { return this.sessionTotal === 0 ? 0 : this.sessionCorrect / this.sessionTotal; }
  get isEmpty() { return this.pool.length === 0; }
  get quizChoiceIsCorrect() {
    return !!this.quizChoice && !!this.current && this.quizChoice.id === this.current.service.id;
  }

  reveal() { this.revealed = true; }

  /** 三択で選ぶ（選んだ時点で答えを表示） */
  choose(option) {
    if (this.revealed) return;
    this.quizChoice = option;
    this.revealed = true;
  }

  /** 自己判定を記録して次のカードへ */
  answer(remembered) {
    const card = this.current;
    if (!card) return;
    this.sessionTotal += 1;
    this.retries = this.retries.filter((r) => r.card.id !== card.id);

    if (remembered) {
      this.sessionCorrect += 1;
      // 経験値：正解で+1、Box4到達で+1、Box5到達で+2
      let xp = 1;
      if (this.isRetry) {
        this.progress.markRetryRemembered(card.id);
        const rest = (this.remainingRepeats[card.id] ?? 1) - 1;
        if (rest > 0) {
          this.remainingRepeats[card.id] = rest;
          this.retries.push({ card, showAt: this.shownCount + 1 + StudySession.followupRetryGap });
        } else {
          delete this.remainingRepeats[card.id];
        }
      } else {
        const before = this.progress.record(card.id).box;
        this.progress.markRemembered(card.id);
        const after = this.progress.record(card.id).box;
        if (before < ProgressStore.learnedBox && after >= ProgressStore.learnedBox) xp += 1;
        if (before < ProgressStore.maxBox && after === ProgressStore.maxBox) xp += 2;
      }
      const evolved = this.growth.add(xp);
      this.advances += 1;
      this.mascotEvent = { kind: evolved ? "evolve" : "jump", date: Date.now() };
    } else {
      this.mascotEvent = { kind: "stumble", date: Date.now() };
      this.progress.markForgotten(card.id);
      this.remainingRepeats[card.id] = StudySession.requiredRepeats;
      this.retries.push({ card, showAt: this.shownCount + 1 + StudySession.firstRetryGap });
    }
    this.shownCount += 1;
    this.next();
  }

  /** 次のカードを決める。期限の来た再出題を優先する */
  next() {
    this.revealed = false;
    this.quizChoice = null;
    const previousID = this.current ? this.current.id : null;
    if (this.pool.length === 0) { this.current = null; return; }

    // 1) 期限の来た再出題（直前と同じカードは避ける）
    let idx = this.retries.findIndex((r) => r.showAt <= this.shownCount && r.card.id !== previousID);
    if (idx >= 0) {
      this.setCurrent(this.retries.splice(idx, 1)[0].card, true);
      return;
    }
    // 2) 今の周の続き。空なら次の周を組む
    if (this.queue.length === 0) this.buildRound();
    idx = this.queue.findIndex((c) => c.id !== previousID);
    if (idx >= 0) {
      const card = this.queue.splice(idx, 1)[0];
      const wasPending = this.retries.some((r) => r.card.id === card.id);
      this.retries = this.retries.filter((r) => r.card.id !== card.id);
      this.setCurrent(card, wasPending || this.remainingRepeats[card.id] != null);
      return;
    }
    // 3) カードが1枚しかない等で避けられない場合
    if (this.retries.length > 0) {
      this.setCurrent(this.retries.shift().card, true);
    } else {
      if (this.queue.length === 0) this.buildRound();
      const card = this.queue.shift();
      this.setCurrent(card, this.remainingRepeats[card.id] != null);
    }
  }

  setCurrent(card, retry) {
    this.current = card;
    this.isRetry = retry;
    if (this.mode === "quiz" && card.service) this.quizOptions = this.data.choices(card.service);
  }

  /** 1周分の出題順：期限切れ（未学習含む）→Box が低い（Box1 を未学習より先）→最後に見たのが古い */
  buildRound() {
    this.round += 1;
    const now = Date.now();
    const p = this.progress;
    this.queue = shuffled(this.pool).sort((a, b) => {
      const ra = p.record(a.id), rb = p.record(b.id);
      const dueA = (ra.nextDue ?? -Infinity) <= now;
      const dueB = (rb.nextDue ?? -Infinity) <= now;
      if (dueA !== dueB) return dueA ? -1 : 1;
      const pa = ra.box === 0 ? 1.5 : ra.box;
      const pb = rb.box === 0 ? 1.5 : rb.box;
      if (pa !== pb) return pa - pb;
      return (ra.lastReviewed ?? -Infinity) - (rb.lastReviewed ?? -Infinity) || 0;
    });
  }
}

// MARK: - おぼえる（三択練習）

/** 「おぼえる」の三択セッション。間違えた問題は6問後ろに入れ直す。Box と XP は動かさない */
class PracticeSession {
  static retryGap = 6;

  constructor(services, startIndex, { data, readStore }) {
    this.services = services;
    this.data = data;
    this.readStore = readStore;
    const start = services.length === 0 ? 0 : Math.min(Math.max(startIndex, 0), services.length - 1);
    this.queue = [...services.slice(start), ...services.slice(0, start)];
    this.current = null;
    this.options = [];
    this.chosen = null;
    this.isRetry = false;
    /** 答える前に「そもそも解説」を開いているか（問題ごとに閉じた状態から始める） */
    this.plainOpen = false;
    this.answeredIDs = new Set();
    this.correctCount = 0;
    this.answerCount = 0;
    this.finished = false;
    this.mascotEvent = null;
    this.advances = 0;
    this.next();
  }

  get answered() { return this.chosen != null; }
  get isCorrect() { return !!this.chosen && !!this.current && this.chosen.id === this.current.id; }

  /** 答える前の「そもそも解説」を開閉する（正誤・XP・既読には影響しない） */
  togglePlain() {
    if (!this.answered) this.plainOpen = !this.plainOpen;
  }

  /** 選んだ瞬間に正誤が決まり、既読になる */
  choose(option) {
    const current = this.current;
    if (!current || this.chosen) return;
    this.chosen = option;
    this.answerCount += 1;
    this.answeredIDs.add(current.id);
    this.readStore.markRead(current.id);
    if (option.id === current.id) {
      this.correctCount += 1;
      this.advances += 1;
      this.mascotEvent = { kind: "jump", date: Date.now() };
    } else {
      this.queue.splice(Math.min(PracticeSession.retryGap, this.queue.length), 0, current);
      this.mascotEvent = { kind: "stumble", date: Date.now() };
    }
  }

  /** 次の問題へ。キューが空なら一周完了 */
  next() {
    this.chosen = null;
    this.plainOpen = false;
    if (this.queue.length === 0) {
      this.current = null;
      this.finished = true;
      return;
    }
    const service = this.queue.shift();
    this.isRetry = this.answeredIDs.has(service.id);
    this.current = service;
    this.options = this.data.choices(service);
  }

  /** もう一周する（先頭から） */
  restart() {
    this.queue = this.services.slice();
    this.finished = false;
    this.answeredIDs = new Set();
    this.correctCount = 0;
    this.answerCount = 0;
    this.next();
  }
}
