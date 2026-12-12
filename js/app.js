// 画面の組み立てと操作。iOS版の HomeView / CategoryFilterView / BrowseView / ServiceDetailView / StudyView / PracticeView / GameLayout を移植。
// 状態が変わるたびに今の画面の HTML を作り直す、依存ライブラリなしの単純な実装。
"use strict";

/** HTML に埋め込む文字列をエスケープする */
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

const app = {
  data: null,
  progress: new ProgressStore(),
  growth: new GrowthStore(),
  readStore: new ReadStore(),
  scene: null,
  /** 今の画面。{ name: "home"|"list"|"categories"|"detail"|"practice"|"study", ... } */
  route: { name: "home" },
  /** 直前に描いた画面名（出入りのアニメーション判定用） */
  lastRendered: null,
  /** 一覧の表示状態 */
  browse: { query: "", showPatterns: false },
  /** 次回も残す選択状態（iOS版の AppStorage 相当） */
  settings: Object.assign({ mode: "forward", importance: "all", categories: [] }, loadJSON(KEYS.settings, {})),
};

function saveSettings() {
  saveJSON(KEYS.settings, app.settings);
}

// MARK: - 出題範囲

/** 出題範囲内のサービス（正本の掲載順） */
function rangeServices() {
  const { importance, categories } = app.settings;
  const f = IMPORTANCE_FILTERS[importance];
  return app.data.services.filter((s) => f.includes(s.importance) && (categories.length === 0 || categories.includes(s.category)));
}

function currentCards(mode = app.settings.mode) {
  return app.data.cards(mode, app.settings.importance, app.settings.categories);
}

const deps = () => ({ progress: app.progress, data: app.data, growth: app.growth, readStore: app.readStore });

// MARK: - 画面遷移

function go(route) {
  app.route = route;
  render();
}

function startPractice() {
  const range = rangeServices();
  // 範囲内で最初の未読カードから始める（全部既読なら先頭から）
  let start = range.findIndex((s) => !app.readStore.isRead(s.id));
  if (start < 0) start = 0;
  go({ name: "practice", session: new PracticeSession(range, start, deps()) });
}

function startTest() {
  go({ name: "study", session: new StudySession(app.settings.mode, currentCards(), deps()) });
}

/** 練習画面から同じ範囲でテストへ。判断パターン形式は範囲が効かないので名前当てで出す */
function startTestFromPractice() {
  const testMode = app.settings.mode === "pattern" ? "forward" : app.settings.mode;
  go({ name: "study", session: new StudySession(testMode, currentCards(testMode), deps()) });
}

// MARK: - 部品

function tag(text, color) {
  return `<span class="tag"${color ? ` style="--c:${color}"` : ""}><span>${esc(text)}</span></span>`;
}

function pixelBar(value, total = 1, color) {
  const blocks = 20;
  const filled = total <= 0 ? 0 : Math.floor((value / total) * blocks);
  let html = `<div class="pbar" role="progressbar" aria-valuenow="${total <= 0 ? 0 : Math.floor((value / total) * 100)}" aria-valuemin="0" aria-valuemax="100"${color ? ` style="--c:${color}"` : ""}>`;
  for (let i = 0; i < blocks; i++) html += `<i class="${i < filled ? "on" : ""}"></i>`;
  return html + "</div>";
}

function segmented(name, options, selected) {
  return `<div class="seg" role="group">${options
    .map(([v, t]) => `<button data-action="seg" data-name="${name}" data-value="${v}" aria-pressed="${v === selected}">${esc(t)}</button>`)
    .join("")}</div>`;
}

function bigButton(label, color, action, extra = "") {
  return `<button class="big" data-action="${action}" ${extra}><span class="face" style="--c:${color}">${esc(label)}</span></button>`;
}

function keywordList(keywords) {
  return `<ul class="kw">${keywords.map((k) => `<li>${esc(k)}</li>`).join("")}</ul>`;
}

function confusable(text) {
  if (!text) return "";
  return `<div class="confusable"><span class="k">⇔ 似たサービスとの違い</span><p>${esc(text)}</p></div>`;
}

/** 前提知識ゼロ向けの「そもそも解説」。データに plain がなければ何も出さない */
function plainBox(text, id = "") {
  if (!text) return "";
  return `<div class="plain"${id ? ` id="${id}"` : ""}><span class="k">そもそも解説</span><p>${esc(text)}</p></div>`;
}

function boxDistribution(dist) {
  const total = Math.max(dist.reduce((a, b) => a + b, 0), 1);
  const bar = dist.map((n, b) => `<i style="width:${(n / total) * 100}%;background:var(--box${b})"></i>`).join("");
  const legend = dist.map((n, b) => `<span><i style="background:var(--box${b})"></i>${b === 0 ? "未" : "B" + b} ${n}</span>`).join("");
  return `<div class="boxbar">${bar}</div><div class="legend">${legend}</div>`;
}

function tabbar(current) {
  return `<nav class="tabbar">
    <button data-action="tab" data-tab="home" ${current === "home" ? 'aria-current="page"' : ""}><span class="ti">⌂</span>ホーム</button>
    <button data-action="tab" data-tab="list" ${current === "list" ? 'aria-current="page"' : ""}><span class="ti">≡</span>一覧</button>
  </nav>`;
}

// MARK: - ホーム

function renderHome() {
  const g = app.growth;
  const { mode, importance, categories } = app.settings;
  const modeInfo = STUDY_MODES[mode];
  const range = rangeServices();
  const read = app.readStore.readCount(range);
  const neverRead = range.length > 0 && read === 0;
  const cards = currentCards();
  const keys = cards.map((c) => c.id);
  const learned = app.progress.learnedCount(keys);
  const levelHeight = Math.round(window.innerHeight * 0.46 + 24);   // 前足まで見えるよう地面より少し下から

  const categoryRows = app.data.categories.map((category) => {
    const services = app.data.services.filter((s) => s.category === category && IMPORTANCE_FILTERS[importance].includes(s.importance));
    if (services.length === 0) return "";
    const r = app.readStore.readCount(services);
    const testMode = mode === "pattern" ? "forward" : mode;
    const ck = app.data.cards(testMode, importance, [category]).map((c) => c.id);
    const l = app.progress.learnedCount(ck);
    return `<div class="catrow">
      <div class="hstack"><span class="catname">${esc(category)}</span>${r === 0 ? '<span class="badge">まずはおぼえる</span>' : ""}
        <span class="spacer"></span><span class="catstat">既読 ${r}/${services.length}・覚えた ${l}</span></div>
      ${pixelBar(l, ck.length)}
    </div>`;
  }).join("");

  return `<div class="screen home">
    <div class="scroll" data-scroll="home">
      <div class="level" style="height:${levelHeight}px">
        <h1 class="title">SAP 暗記</h1>
        <div class="material">
          <div class="hstack"><span class="dot" style="font-size:19px">Lv.${g.stage}&nbsp;&nbsp;${esc(g.stageName)}</span><span class="spacer"></span>
            <span class="dot secondary" style="font-size:15px">${g.remainingToNext != null ? `あと${g.remainingToNext}問で進化` : "最終段階！"}</span></div>
          <div style="margin-top:4px">${pixelBar(g.progressInStage, 1, "var(--success)")}</div>
        </div>
      </div>
      <div class="panel">
        <section class="section">
          <div class="row">
            <div class="entry-wrap"><button class="entry" data-action="practice" ${range.length === 0 ? "disabled" : ""}>
              ${neverRead ? '<span class="badge">まずはここから</span>' : ""}
              <span class="face" style="--c:var(--success)"><span class="icon">◆</span><span class="name">おぼえる</span><span class="cap">三択・既読 ${read}/${range.length}</span></span>
            </button></div>
            <div class="entry-wrap"><button class="entry" data-action="test" ${cards.length === 0 ? "disabled" : ""}>
              <span class="face" style="--c:var(--primary-fill)"><span class="icon">○</span><span class="name">テスト</span><span class="cap">${esc(modeInfo.title)}・${cards.length}枚</span></span>
            </button></div>
          </div>
          ${neverRead && modeInfo.usesFilters ? '<p class="footnote secondary" style="margin:0">💡 この範囲はまだ「おぼえる」で見ていません。先に練習するのがおすすめです</p>' : ""}
        </section>

        <section class="section">
          <h2 class="h">範囲</h2>
          ${segmented("importance", FILTER_ORDER.map((k) => [k, IMPORTANCE_FILTERS[k].title]), importance)}
          <button class="linkrow" data-action="categories"><span>カテゴリ</span><span class="spacer"></span>
            <span class="secondary">${categories.length === 0 ? "すべて" : `${categories.length}件を選択中`}</span><span class="tertiary" style="font-size:15px">＞</span></button>
        </section>

        <section class="section">
          <h2 class="h">テストの形式</h2>
          ${segmented("mode", MODE_ORDER.map((k) => [k, STUDY_MODES[k].title]), mode)}
          <p class="footnote secondary" style="margin:0">${esc(modeInfo.caption)}</p>
        </section>

        <section class="progress-box">
          <div class="hstack"><h2 class="h">覚えた（${esc(modeInfo.title)}）</h2><span class="spacer"></span>
            <span class="bignum">${learned}</span><span class="dot secondary" style="font-size:19px">/ ${keys.length}</span></div>
          <div class="section">${boxDistribution(app.progress.boxDistribution(keys))}</div>
          <p class="footnote secondary" style="margin:0">「覚えた」＝Box${ProgressStore.learnedBox}以上。覚えてるで Box が1つ上がり、覚えてないで Box1 に戻ります。</p>
        </section>

        <section class="section">
          <h2 class="h">カテゴリ別</h2>
          ${categoryRows}
        </section>

        <button class="danger" data-action="reset-mode">「${esc(modeInfo.title)}」の進捗をリセット</button>
        <button class="danger" data-action="reset-all" style="margin-top:-16px">すべての記録をリセット（猫・既読・全形式）</button>
        <p class="footnote secondary" style="margin:0;text-align:center">記録はこのブラウザの中（localStorage）に保存されます。</p>
      </div>
    </div>
    ${tabbar("home")}
  </div>`;
}

// MARK: - カテゴリ選択

function renderCategories() {
  const selected = app.settings.categories;
  const rows = app.data.categories.map((category) => {
    const services = app.data.services.filter((s) => s.category === category);
    const read = app.readStore.readCount(services);
    return `<button class="cell" data-action="toggle-category" data-value="${esc(category)}">
      <span>${esc(category)}</span>${read === 0 ? '<span class="badge">まずはおぼえる</span>' : ""}
      <span class="spacer"></span><span class="secondary" style="font-size:15px;white-space:nowrap">既読 ${read}/${services.length}</span>
      <span class="check" style="width:16px">${selected.includes(category) ? "✓" : ""}</span>
    </button>`;
  }).join("");
  return `<div class="screen listscreen push"><div class="scroll" data-scroll="categories">
    <header class="navbar"><button class="back" data-action="back-home">＜ ホーム</button>
      <h1>${selected.length === 0 ? "カテゴリ：すべて" : `カテゴリ：${selected.length}件`}</h1><span class="placeholder"></span></header>
    <div style="height:16px"></div>
    <div class="group"><div class="cells"><button class="cell link" data-action="clear-categories">すべて（絞り込みなし）</button></div></div>
    <p class="group-title">カテゴリ</p>
    <div class="group"><div class="cells">${rows}</div></div>
  </div></div>`;
}

// MARK: - 一覧

function filteredServices() {
  const q = app.browse.query.trim().toLowerCase();
  if (!q) return app.data.services;
  return app.data.services.filter((s) => [s.name, s.shortName, s.description, s.confusable, ...s.keywords].some((t) => t.toLowerCase().includes(q)));
}

function browseResults() {
  const q = app.browse.query.trim().toLowerCase();
  if (app.browse.showPatterns) {
    const items = q ? app.data.patterns.filter((p) => p.prompt.toLowerCase().includes(q) || p.answer.toLowerCase().includes(q)) : app.data.patterns;
    return `<p class="group-title">頻出の判断パターン（${items.length}件）</p><div class="group"><div class="cells">${items
      .map((p) => `<div class="cell stack"><span class="secondary" style="font-size:15px">${esc(p.prompt)}</span><strong>→ ${esc(p.answer)}</strong>${p.plain ? `<span class="plain-text">${esc(p.plain)}</span>` : ""}</div>`)
      .join("")}</div></div>`;
  }
  const services = filteredServices();
  return app.data.categories.map((category) => {
    const items = services.filter((s) => s.category === category);
    if (items.length === 0) return "";
    return `<p class="group-title">${esc(category)}</p><div class="group"><div class="cells">${items
      .map((s) => `<button class="cell" data-action="detail" data-id="${esc(s.id)}"><span>${esc(s.name)}</span><span class="spacer"></span>
        <span class="stars">${IMPORTANCE[s.importance].stars}</span><span class="chev">＞</span></button>`)
      .join("")}</div></div>`;
  }).join("");
}

function renderList() {
  return `<div class="screen listscreen"><div class="scroll" data-scroll="list" style="bottom:calc(56px + var(--safe-bottom))">
    <div style="height:var(--safe-top)"></div>
    <h1 class="bigtitle">一覧</h1>
    <div class="searchbox"><input type="search" id="search" placeholder="サービス名・キーワードで検索" value="${esc(app.browse.query)}" autocomplete="off"></div>
    ${segmented("browse", [["services", "サービス"], ["patterns", "判断パターン"]], app.browse.showPatterns ? "patterns" : "services")}
    <div id="results">${browseResults()}</div>
  </div>${tabbar("list")}</div>`;
}

function renderDetail(service) {
  const status = (title, key) => {
    const r = app.progress.record(key);
    return `<div class="cell"><span>${title}</span><span class="spacer"></span><span class="secondary">${r.box === 0 ? "未学習" : `Box${r.box}・正解${r.correct}・不正解${r.wrong}`}</span></div>`;
  };
  return `<div class="screen listscreen push"><div class="scroll" data-scroll="detail">
    <header class="navbar"><button class="back" data-action="back-list">＜ 一覧</button><h1>${esc(service.shortName)}</h1><span class="placeholder"></span></header>
    <div style="height:16px"></div>
    <div class="group"><div class="cells"><div class="detail-head">
      <p class="answer-name">${esc(service.name)}</p>
      ${service.shortName !== service.name ? `<span>略称：${esc(service.shortName)}</span>` : ""}
      <div class="tags">${tag(IMPORTANCE[service.importance].stars)}${tag(service.category)}</div>
    </div></div></div>
    ${service.plain ? `<p class="group-title">そもそも解説</p><div class="group"><div class="cells"><div class="cell"><p>${esc(service.plain)}</p></div></div></div>` : ""}
    <p class="group-title">用途</p><div class="group"><div class="cells"><div class="cell"><p>${esc(service.description)}</p></div></div></div>
    <p class="group-title">キーワード</p><div class="group"><div class="cells">${service.keywords.map((k) => `<div class="cell">${esc(k)}</div>`).join("")}</div></div>
    ${service.confusable ? `<p class="group-title">混同注意</p><div class="group"><div class="cells"><div class="cell"><p>${esc(service.confusable)}</p></div></div></div>` : ""}
    <p class="group-title">学習状況</p><div class="group"><div class="cells">${status("名前当て・三択", "svc:" + service.id)}${status("逆向き", "rev:" + service.id)}</div></div>
  </div></div>`;
}

// MARK: - テスト（StudyView）

function renderStudy(session) {
  const card = session.current;
  const header = `<div class="header material">
    <button class="close" data-action="close" aria-label="終了">×</button>
    <div class="stat"><span class="k">${esc(STUDY_MODES[session.mode].title)}・${session.round}周目</span><span class="v">のこり ${session.remaining}</span></div>
    <span class="spacer"></span>
    <div class="stat right"><span class="k">せいかい</span><span class="v">${session.sessionTotal === 0 ? "—" : `${Math.round(session.accuracy * 100)}%（${session.sessionCorrect}/${session.sessionTotal}）`}</span></div>
  </div>`;
  if (!card) {
    return `<div class="screen game cover">${header}<div class="sheet"><p class="empty">出題できるカードがありません</p></div></div>`;
  }

  // 問題面
  let front = `<div class="tags">${card.service ? tag(IMPORTANCE[card.service.importance].stars) + tag(card.service.category) : tag("判断パターン")}${session.isRetry ? tag("再出題", "var(--error)") : ""}</div>`;
  const s = card.service, p = card.pattern;
  if (card.mode === "forward" || card.mode === "quiz") {
    front += `<p class="desc">${esc(s.description)}</p>${keywordList(s.keywords)}`;
  } else if (card.mode === "reverse") {
    front += `<p class="answer-name">${esc(s.name)}</p><p class="sub">用途は？</p>`;
  } else {
    front += `<p class="sub">問題文のキーワード</p><p class="desc">${esc(p.prompt)}</p><p class="sub">選ぶべき答えは？</p>`;
  }

  // 答え面
  let answer = "";
  if (session.revealed) {
    answer = '<hr class="div">';
    if (card.mode === "forward" || card.mode === "quiz") {
      answer += `<p class="answer-name">${esc(s.name)}</p>${s.shortName !== s.name ? `<p class="short">略称：${esc(s.shortName)}</p>` : ""}${plainBox(s.plain)}${confusable(s.confusable)}`;
    } else if (card.mode === "reverse") {
      answer += `<p class="desc">${esc(s.description)}</p>${plainBox(s.plain)}${keywordList(s.keywords)}${confusable(s.confusable)}`;
    } else {
      answer += `<p class="answer-pattern">${esc(p.answer)}</p>${plainBox(p.plain)}`;
    }
  }

  // 操作ボタン
  let controls;
  if (session.mode === "quiz") {
    controls = session.quizOptions.map((o, i) => {
      let state = "";
      if (session.revealed) {
        if (o.id === s.id) state = "correct";
        else if (session.quizChoice && o.id === session.quizChoice.id) state = "wrong";
        else state = "dimmed";
      }
      return `<button class="choice ${state}" data-action="quiz-choose" data-index="${i}" ${session.revealed ? "disabled" : ""}><span class="face"><span>${esc(o.name)}</span></span></button>`;
    }).join("");
    if (session.revealed) {
      const ok = session.quizChoiceIsCorrect;
      controls += bigButton(ok ? "せいかい！つぎへ" : "ざんねん…つぎへ", ok ? "var(--success)" : "var(--error)", ok ? "remembered" : "forgot");
    }
  } else if (!session.revealed) {
    controls = bigButton("こたえを見る", "var(--primary-fill)", "reveal");
  } else {
    controls = `<div class="row">${bigButton("× 覚えてない", "var(--error)", "forgot")}${bigButton("○ 覚えてる", "var(--success)", "remembered")}</div>`;
  }

  return `<div class="screen game">${header}
    <div class="sheet">
      <div class="sheet-body" data-action="${session.mode !== "quiz" && !session.revealed ? "reveal" : ""}" data-scroll="study">${front}${answer}</div>
      <div class="sheet-controls">${controls}</div>
    </div>
  </div>`;
}

// MARK: - おぼえる（PracticeView）

function renderPractice(session) {
  const header = `<div class="header material">
    <button class="close" data-action="close" aria-label="終了">×</button>
    <div class="stat"><span class="k">おぼえる・三択</span><span class="v">${session.answeredIDs.size} / ${session.services.length}</span></div>
    <span class="spacer"></span>
    <div class="stat right"><span class="k">せいかい</span><span class="v">${session.correctCount}/${session.answerCount}</span></div>
    <button class="totest" data-action="to-test">テストへ</button>
  </div>`;

  if (session.finished) {
    return `<div class="screen game">${header}<div class="sheet"><div class="sheet-controls" style="flex:1">
      <div class="complete"><h2>この範囲を一周した！</h2><p class="dot secondary" style="font-size:20px;margin:0">せいかい ${session.correctCount} / ${session.answerCount}</p></div>
      ${bigButton("この範囲でテストする", "var(--success)", "to-test")}
      ${bigButton("もう一周する", "var(--primary-fill)", "restart")}
    </div></div></div>`;
  }
  const s = session.current;
  if (!s) return `<div class="screen game">${header}<div class="sheet"><p class="empty">出題できるカードがありません</p></div></div>`;

  let body;
  if (!session.answered) {
    body = `<div class="tags">${tag(IMPORTANCE[s.importance].stars)}${tag(s.category)}${session.isRetry ? tag("もういちど", "var(--error)") : ""}</div>
      <div class="askrow"><p class="sub">このサービスは？</p><span class="spacer"></span>
        ${s.plain ? `<button class="plainbtn" data-action="toggle-plain" aria-expanded="${session.plainOpen}" aria-controls="plain-box">${session.plainOpen ? "解説をとじる" : "そもそも解説"}</button>` : ""}</div>
      ${session.plainOpen ? plainBox(s.plain, "plain-box") : ""}
      <p class="desc small">${esc(s.description)}</p>${keywordList(s.keywords)}`;
  } else {
    // 答えたら、結果と正解の名前を先頭に、その下に用途・キーワード・違い
    body = session.isCorrect
      ? '<p class="result ok">せいかい！</p>'
      : `<div><p class="result ng">ざんねん…</p><p class="secondary" style="margin:4px 0 0;font-size:15px">えらんだのは ${esc(session.chosen.name)}</p></div>`;
    body += `<div style="display:flex;flex-direction:column;gap:4px"><p class="answer-name">${esc(s.name)}</p>
      ${s.shortName !== s.name ? `<p class="short">略称：${esc(s.shortName)}</p>` : ""}
      <div class="tags">${tag(IMPORTANCE[s.importance].stars)}${tag(s.category)}</div></div>
      ${plainBox(s.plain)}
      <p class="desc small">${esc(s.description)}</p>${keywordList(s.keywords)}${confusable(s.confusable)}`;
  }
  const controls = !session.answered
    ? session.options.map((o, i) => `<button class="choice" data-action="practice-choose" data-index="${i}"><span class="face"><span>${esc(o.name)}</span></span></button>`).join("")
    : bigButton("つぎへ", session.isCorrect ? "var(--success)" : "var(--primary-fill)", "practice-next");

  return `<div class="screen game">${header}
    <div class="sheet${session.plainOpen && !session.answered ? " reading" : ""}"><div class="sheet-body" data-scroll="practice">${body}</div><div class="sheet-controls">${controls}</div></div>
  </div>`;
}

// MARK: - 描画

/** 今の画面を描き直し、風景の状態（歩く／待機、猫の動き）を合わせる */
function render() {
  const r = app.route;
  const root = document.getElementById("app");
  // 同じ画面の描き直しではスクロール位置を保つ
  const scrollEl = root.querySelector("[data-scroll]");
  const keep = scrollEl && scrollEl.dataset.scroll === r.name && app.lastRendered === r.name ? scrollEl.scrollTop : null;

  let html;
  switch (r.name) {
    case "home": html = renderHome(); break;
    case "categories": html = renderCategories(); break;
    case "list": html = renderList(); break;
    case "detail": html = renderDetail(r.service); break;
    case "study": html = renderStudy(r.session); break;
    case "practice": html = renderPractice(r.session); break;
  }
  root.innerHTML = html;
  const screen = root.firstElementChild;
  const isGame = r.name === "study" || r.name === "practice";
  // 画面に入った瞬間だけ出入りのアニメーション（同じ画面の描き直しでは動かさない）
  if (app.lastRendered === r.name || (!isGame && r.name !== "categories" && r.name !== "detail")) screen.classList.remove("push");
  if (isGame && app.lastRendered !== r.name && !(app.lastRendered === "practice" || app.lastRendered === "study")) screen.classList.add("cover");
  if (keep != null) {
    const el = root.querySelector("[data-scroll]");
    if (el) el.scrollTop = keep;
  }
  app.lastRendered = r.name;

  const st = app.scene.state;
  st.stage = app.growth.stage;
  if (isGame) {
    Object.assign(st, { walking: true, groundFraction: 0.44, characterX: 0.3, event: r.session.mascotEvent, advances: r.session.advances });
  } else {
    Object.assign(st, { walking: false, groundFraction: 0.46, characterX: 0.5, event: null, advances: 0 });
  }
  document.querySelector('meta[name="theme-color"]').setAttribute("content", PIXEL_ART.sky[app.growth.stage - 1][0]);
}

// MARK: - 操作

function handleAction(el) {
  const action = el.dataset.action;
  const r = app.route;
  const session = r.session;
  switch (action) {
    case "tab":
      go({ name: el.dataset.tab });
      break;
    case "practice": startPractice(); break;
    case "test": startTest(); break;
    case "categories": go({ name: "categories" }); break;
    case "back-home": go({ name: "home" }); break;
    case "back-list": go({ name: "list" }); break;
    case "close": go({ name: "home" }); break;
    case "seg": {
      const { name, value } = el.dataset;
      if (name === "browse") {
        app.browse.showPatterns = value === "patterns";
      } else {
        app.settings[name] = value;
        saveSettings();
      }
      render();
      break;
    }
    case "toggle-category": {
      const c = el.dataset.value;
      const set = new Set(app.settings.categories);
      if (set.has(c)) set.delete(c); else set.add(c);
      // 正本のカテゴリ順を保って保存する
      app.settings.categories = app.data.categories.filter((x) => set.has(x));
      saveSettings();
      render();
      break;
    }
    case "clear-categories":
      app.settings.categories = [];
      saveSettings();
      render();
      break;
    case "detail":
      go({ name: "detail", service: app.data.services.find((s) => s.id === el.dataset.id) });
      break;
    case "reset-mode": {
      const m = STUDY_MODES[app.settings.mode];
      if (confirm(`「${m.title}」の進捗をリセットしますか？\nBox と正解数が消えます。元に戻せません。`)) {
        app.progress.reset(m.prefix);
        render();
      }
      break;
    }
    case "reset-all":
      if (confirm("すべての記録をリセットしますか？\n猫の成長（XP）・既読・全形式の Box と正解数が消えます。元に戻せません。")) {
        app.progress.resetAll();
        app.readStore.reset();
        app.growth.reset();
        render();
      }
      break;
    // テスト
    case "reveal":
      if (session && !session.revealed) { session.reveal(); render(); }
      break;
    case "remembered": session.answer(true); render(); break;
    case "forgot": session.answer(false); render(); break;
    case "quiz-choose": session.choose(session.quizOptions[+el.dataset.index]); render(); break;
    // おぼえる
    case "toggle-plain":
      session.togglePlain();
      render();
      document.querySelector(".plainbtn").focus({ preventScroll: true });
      break;
    case "practice-choose":
      session.choose(session.options[+el.dataset.index]);
      render();
      resetSheetScroll();
      break;
    case "practice-next": session.next(); render(); resetSheetScroll(); break;
    case "restart": session.restart(); render(); break;
    case "to-test": startTestFromPractice(); break;
  }
  if (action === "remembered" || action === "forgot") resetSheetScroll();
}

/** 次の問題では問題文の先頭から見せる */
function resetSheetScroll() {
  const el = document.querySelector(".sheet-body");
  if (el) el.scrollTop = 0;
}

document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-action]");
  if (!el || el.disabled || !el.dataset.action) return;
  handleAction(el);
});

// 一覧の検索：入力欄は作り直さず、結果だけ描き直す（入力中のフォーカスを保つ）
document.addEventListener("input", (e) => {
  if (e.target.id !== "search") return;
  app.browse.query = e.target.value;
  document.getElementById("results").innerHTML = browseResults();
});

// 画面の高さが変わったらホームのレイアウト（地面の位置に合わせたパネル）を合わせ直す
let resizeTimer;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (app.route.name === "home") render(); }, 150);
});

/** 起動：データを読み込んでからホームを表示する */
async function boot() {
  app.scene = new MascotScene(document.getElementById("scene"));
  app.scene.state.stage = app.growth.stage;
  try {
    const [services, patterns] = await Promise.all([
      fetch("data/services.json").then((r) => r.json()),
      fetch("data/patterns.json").then((r) => r.json()),
    ]);
    app.data = new DataStore(services, patterns);
    // 保存済み設定のカテゴリが今のデータにない場合は外す
    app.settings.categories = app.settings.categories.filter((c) => app.data.categories.includes(c));
    if (!STUDY_MODES[app.settings.mode]) app.settings.mode = "forward";
    if (!IMPORTANCE_FILTERS[app.settings.importance]) app.settings.importance = "all";
    render();
  } catch (e) {
    document.getElementById("app").innerHTML = `<p class="loading dot">データの読み込みに失敗しました：${esc(e.message)}</p>`;
  }
}

boot();
