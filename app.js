const STORAGE_KEY = "aof_sinav_asistani_v1";

const state = {
  courses: [],
  activeCourseCode: "YBS307U",
  activeTab: "cikmis",
  courseData: {},
  cikmisQuiz: [],
  cikmisMode: "blok20", // blok20 | cok | all
  cikmisAnswers: {},
  cikmisSubmitted: false,
  kodlamaQuiz: [],
  kodlamaAnswers: {},
  kodlamaSubmitted: false,
  ankiRevealed: false,
  ankiSelectedOpt: null,
  ankiFilterMode: "due", // due | all
  ankiUnitFilter: "all", // all | 1 | 2 | 3 | 4
  ankiIndex: 0,
  persisted: loadPersisted()
};

function loadPersisted() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch (_) {}
  return { activeCourseCode: "YBS307U", byCourse: {} };
}

function savePersisted() {
  state.persisted.activeCourseCode = state.activeCourseCode;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state.persisted));
}

function getCourseStore(code = state.activeCourseCode) {
  if (!state.persisted.byCourse[code]) {
    state.persisted.byCourse[code] = {
      history: [],
      unitStats: {
        "1": { correct: 0, wrong: 0 },
        "2": { correct: 0, wrong: 0 },
        "3": { correct: 0, wrong: 0 },
        "4": { correct: 0, wrong: 0 }
      },
      starred: {},
      anki: {} // id -> { intervalDays, ease, reps, dueAt, lastRating }
    };
  }
  return state.persisted.byCourse[code];
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function freqLabel(freq, count) {
  if (freq === "cok") return `🔴 Çok Çıkan (${count}+ dönem)`;
  if (freq === "orta") return `🟡 Orta Sıklık (${count} dönem)`;
  return `🟢 Tekil Soru (${count} dönem)`;
}

function buildCikmisQuiz(data, mode = state.cikmisMode) {
  const all = data.cikmisSorular || [];
  if (mode === "all") {
    return [...all];
  }
  if (mode === "cok") {
    const pool = shuffle(all.filter(q => q.freq === "cok"));
    const u12 = pool.filter(q => q.unit <= 2).slice(0, 10);
    const u34 = pool.filter(q => q.unit >= 3).slice(0, 10);
    return [...u12, ...u34];
  }
  // Default: AÖF blok düzeni: 1-10 Ünite 1-2 (5 U1 + 5 U2), 11-20 Ünite 3-4 (5 U3 + 5 U4)
  const u1 = shuffle(all.filter(q => q.unit === 1)).slice(0, 5);
  const u2 = shuffle(all.filter(q => q.unit === 2)).slice(0, 5);
  const u3 = shuffle(all.filter(q => q.unit === 3)).slice(0, 5);
  const u4 = shuffle(all.filter(q => q.unit === 4)).slice(0, 5);
  return [...shuffle([...u1, ...u2]), ...shuffle([...u3, ...u4])];
}

function buildKodlamaQuiz(data) {
  const all = data.kodlamaSorular || [];
  const u1 = shuffle(all.filter(q => q.unit === 1)).slice(0, 5);
  const u2 = shuffle(all.filter(q => q.unit === 2)).slice(0, 5);
  const u3 = shuffle(all.filter(q => q.unit === 3)).slice(0, 5);
  const u4 = shuffle(all.filter(q => q.unit === 4)).slice(0, 5);
  return [...shuffle([...u1, ...u2]), ...shuffle([...u3, ...u4])];
}

async function init() {
  const res = await fetch("data/courses.json");
  state.courses = await res.json();
  if (state.persisted.activeCourseCode && state.courses.some(c => c.code === state.persisted.activeCourseCode)) {
    state.activeCourseCode = state.persisted.activeCourseCode;
  } else if (state.courses.length) {
    state.activeCourseCode = state.courses[0].code;
  }

  document.querySelectorAll(".tab-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      state.activeTab = btn.dataset.tab;
      document.querySelectorAll(".tab-btn").forEach(b => b.classList.toggle("active", b === btn));
      render();
    });
  });

  await selectCourse(state.activeCourseCode);
}

async function selectCourse(code) {
  state.activeCourseCode = code;
  savePersisted();
  if (!state.courseData[code]) {
    const meta = state.courses.find(c => c.code === code);
    const res = await fetch(meta.dataFile);
    state.courseData[code] = await res.json();
  }
  const data = state.courseData[code];
  state.cikmisQuiz = buildCikmisQuiz(data, state.cikmisMode);
  state.cikmisAnswers = {};
  state.cikmisSubmitted = false;
  state.kodlamaQuiz = buildKodlamaQuiz(data);
  state.kodlamaAnswers = {};
  state.kodlamaSubmitted = false;
  state.ankiRevealed = false;
  state.ankiSelectedOpt = null;
  state.ankiIndex = 0;

  renderTopbar();
  render();
}

function renderTopbar() {
  const meta = state.courses.find(c => c.code === state.activeCourseCode);
  document.getElementById("courseSubtitle").textContent = meta ? `${meta.code} · ${meta.name}` : "";
  const sw = document.getElementById("courseSwitcher");
  sw.innerHTML = state.courses.map(c => `
    <button class="course-btn ${c.code === state.activeCourseCode ? "active" : ""}" data-code="${c.code}">
      ${escapeHtml(c.code)} — ${escapeHtml(c.shortName)}
    </button>
  `).join("");
  sw.querySelectorAll(".course-btn").forEach(btn => {
    btn.addEventListener("click", () => selectCourse(btn.dataset.code));
  });
}

function calcStats(quiz, answers) {
  let correct = 0, wrong = 0;
  quiz.forEach(q => {
    const sel = answers[q.id];
    if (!sel) return;
    if (sel === q.answer) correct++;
    else wrong++;
  });
  const empty = quiz.length - correct - wrong;
  const net = correct - wrong / 4;
  return { total: quiz.length, correct, wrong, empty, net };
}

function ensureAnkiCard(store, qId) {
  if (!store.anki[qId]) {
    store.anki[qId] = { intervalDays: 0, ease: 2.5, reps: 0, dueAt: Date.now(), lastRating: "yeni" };
  }
}

function toggleStar(qId) {
  const store = getCourseStore();
  if (store.starred[qId]) {
    delete store.starred[qId];
  } else {
    store.starred[qId] = true;
    ensureAnkiCard(store, qId);
  }
  savePersisted();
  render();
}

function answerQuestion(tab, qId, optKey) {
  const answers = tab === "cikmis" ? state.cikmisAnswers : state.kodlamaAnswers;
  if (answers[qId]) return; // Lock once answered for immediate feedback
  answers[qId] = optKey;

  const data = state.courseData[state.activeCourseCode];
  const pool = tab === "cikmis" ? data.cikmisSorular : data.kodlamaSorular;
  const q = pool.find(item => item.id === qId);
  if (q) {
    const store = getCourseStore();
    const uKey = String(q.unit);
    if (!store.unitStats[uKey]) store.unitStats[uKey] = { correct: 0, wrong: 0 };
    if (optKey === q.answer) {
      store.unitStats[uKey].correct++;
    } else {
      store.unitStats[uKey].wrong++;
      ensureAnkiCard(store, q.id); // Yanlış soruyu otomatik Anki'ye ekle
    }
    savePersisted();
  }
  render();
}

function finishQuiz(tab) {
  const quiz = tab === "cikmis" ? state.cikmisQuiz : state.kodlamaQuiz;
  const answers = tab === "cikmis" ? state.cikmisAnswers : state.kodlamaAnswers;
  const st = calcStats(quiz, answers);
  const store = getCourseStore();
  store.history.unshift({
    id: Date.now(),
    date: new Date().toLocaleString("tr-TR", { dateStyle: "short", timeStyle: "short" }),
    type: tab === "cikmis" ? "Çıkmış Sorular" : "Ders Notu & Kodlama",
    total: st.total,
    correct: st.correct,
    wrong: st.wrong,
    empty: st.empty,
    net: Number(st.net.toFixed(2))
  });
  if (tab === "cikmis") state.cikmisSubmitted = true;
  else state.kodlamaSubmitted = true;
  savePersisted();
  render();
}

function renderQuestionCard(q, idx, tab, answers) {
  const store = getCourseStore();
  const sel = answers[q.id];
  const answered = Boolean(sel);
  const isStarred = Boolean(store.starred[q.id]);
  const freqClass = q.freq ? `freq-${q.freq}` : "freq-az";

  const optHtml = ["A", "B", "C", "D", "E"].map(k => {
    let cls = "opt-btn";
    if (answered) {
      if (k === q.answer) cls += " correct";
      else if (k === sel && sel !== q.answer) cls += " wrong";
    }
    return `
      <button class="${cls}" ${answered ? "disabled" : ""} data-qid="${q.id}" data-opt="${k}">
        <span class="opt-key">${k}</span>
        <span>${escapeHtml(q.options[k])}</span>
      </button>
    `;
  }).join("");

  const explainHtml = answered ? `
    <div class="explain-grid">
      <div class="exp-box exp-hist">
        <h4>📌 Tekrar Durumu ve Geçmişi</h4>
        <div>${escapeHtml(q.historyNote)}</div>
      </div>
      <div class="exp-box exp-trap">
        <h4>🧠 Sınav Mantığı ve Tuzak Analizi</h4>
        <div>${escapeHtml(q.trapAnalysis)}</div>
      </div>
      <div class="exp-box exp-mnem">
        <h4>🔑 Pratik Kodlama / Hafıza Şifresi</h4>
        <div>${escapeHtml(q.mnemonic)}</div>
      </div>
    </div>
  ` : "";

  return `
    <article class="q-card ${freqClass}">
      <div class="q-head">
        <div class="q-meta">
          <span class="q-num">Soru ${idx + 1}</span>
          <span class="badge badge-unit">Ünite ${q.unit}</span>
          ${q.term ? `<span class="badge badge-term">${escapeHtml(q.term)} · S${q.qNum}</span>` : `<span class="badge badge-term">Kodlama Havuzu</span>`}
          ${q.freq ? `<span class="badge badge-${q.freq}">${freqLabel(q.freq, q.freqCount)}</span>` : ""}
        </div>
        <button class="star-btn ${isStarred ? "starred" : ""}" data-star="${q.id}">
          ${isStarred ? "⭐ Anki'de İşaretli" : "☆ Anki'ye Ekle"}
        </button>
      </div>
      <div class="q-body">
        <div class="q-stem">${escapeHtml(q.stem)}</div>
        <div class="options-list">${optHtml}</div>
        ${explainHtml}
      </div>
    </article>
  `;
}

function renderQuizTab(tab) {
  const root = document.getElementById("appRoot");
  const data = state.courseData[state.activeCourseCode];
  const quiz = tab === "cikmis" ? state.cikmisQuiz : state.kodlamaQuiz;
  const answers = tab === "cikmis" ? state.cikmisAnswers : state.kodlamaAnswers;
  const submitted = tab === "cikmis" ? state.cikmisSubmitted : state.kodlamaSubmitted;
  const st = calcStats(quiz, answers);

  const isCikmis = tab === "cikmis";
  const title = isCikmis ? "Çıkmış Sorular — AÖF Blok Testi" : "Ders Notu & Kodlama Testi (20 Rastgele)";
  const sub = isCikmis
    ? "AÖF sınav düzeni: 1–10. sorular Ünite 1–2'den, 11–20. sorular Ünite 3–4'ten rastgele seçilir. Yanlışlar otomatik Anki'ye eklenir."
    : "Vize ders notundaki ezber şifreleri (SÜK, EVİ, SUV, AİTU, FA-T, LVFHA), tuzaklar ve karşılaştırma tablolarından üretilen test.";

  let bodyHtml = "";
  if (isCikmis && state.cikmisMode !== "all" && quiz.length === 20) {
    bodyHtml += `<div class="block-divider"><span>BLOK 1 · 1–10. Sorular (Ünite 1 ve Ünite 2)</span><span>10 Soru</span></div>`;
    bodyHtml += quiz.slice(0, 10).map((q, i) => renderQuestionCard(q, i, tab, answers)).join("");
    bodyHtml += `<div class="block-divider"><span>BLOK 2 · 11–20. Sorular (Ünite 3 ve Ünite 4)</span><span>10 Soru</span></div>`;
    bodyHtml += quiz.slice(10, 20).map((q, i) => renderQuestionCard(q, i + 10, tab, answers)).join("");
  } else {
    bodyHtml += quiz.map((q, i) => renderQuestionCard(q, i, tab, answers)).join("");
  }

  root.innerHTML = `
    <div class="control-bar">
      <div class="control-left">
        <h2>${title}</h2>
        <p>${sub}</p>
      </div>
      <div class="control-actions">
        ${isCikmis ? `
          <select class="select-input" id="modeSelect">
            <option value="blok20" ${state.cikmisMode === "blok20" ? "selected" : ""}>20 Rastgele (AÖF Blok)</option>
            <option value="cok" ${state.cikmisMode === "cok" ? "selected" : ""}>Sadece Çok Çıkanlar (🔴)</option>
            <option value="all" ${state.cikmisMode === "all" ? "selected" : ""}>Tüm 80 Çıkmış Soru</option>
          </select>
        ` : ""}
        <button class="btn btn-primary" id="newTestBtn">🔀 Yeni Test Oluştur</button>
        <button class="btn btn-success" id="finishTestBtn" ${submitted ? "disabled" : ""}>
          ${submitted ? "✔ Kaydedildi" : "💾 Testi Bitir & Neti Kaydet"}
        </button>
      </div>
    </div>

    <div class="live-strip">
      <div class="stat-pill"><div class="label">Doğru</div><div class="val" style="color:#16a34a">${st.correct}</div></div>
      <div class="stat-pill"><div class="label">Yanlış</div><div class="val" style="color:#dc2626">${st.wrong}</div></div>
      <div class="stat-pill"><div class="label">Boş</div><div class="val">${st.empty}</div></div>
      <div class="stat-pill net"><div class="label">Net (D - Y/4)</div><div class="val">${st.net.toFixed(2)} / ${st.total}</div></div>
    </div>

    ${isCikmis ? `
      <div class="legend">
        <span class="leg-item leg-cok">🔴 3+ Dönem Çıkan (Banko)</span>
        <span class="leg-item leg-orta">🟡 2 Dönem Çıkan (Orta)</span>
        <span class="leg-item leg-az">🟢 1 Dönem Çıkan (Tekil)</span>
      </div>
    ` : ""}

    ${bodyHtml}
  `;

  if (isCikmis) {
    document.getElementById("modeSelect").addEventListener("change", e => {
      state.cikmisMode = e.target.value;
      state.cikmisQuiz = buildCikmisQuiz(data, state.cikmisMode);
      state.cikmisAnswers = {};
      state.cikmisSubmitted = false;
      render();
    });
  }

  document.getElementById("newTestBtn").addEventListener("click", () => {
    if (isCikmis) {
      state.cikmisQuiz = buildCikmisQuiz(data, state.cikmisMode);
      state.cikmisAnswers = {};
      state.cikmisSubmitted = false;
    } else {
      state.kodlamaQuiz = buildKodlamaQuiz(data);
      state.kodlamaAnswers = {};
      state.kodlamaSubmitted = false;
    }
    render();
  });

  document.getElementById("finishTestBtn").addEventListener("click", () => finishQuiz(tab));

  root.querySelectorAll(".opt-btn[data-qid]").forEach(btn => {
    btn.addEventListener("click", () => answerQuestion(tab, btn.dataset.qid, btn.dataset.opt));
  });
  root.querySelectorAll(".star-btn[data-star]").forEach(btn => {
    btn.addEventListener("click", () => toggleStar(btn.dataset.star));
  });
}

function getAllQuestionsMap(data) {
  const map = {};
  (data.cikmisSorular || []).forEach(q => { map[q.id] = q; });
  (data.kodlamaSorular || []).forEach(q => { map[q.id] = q; });
  return map;
}

function rateAnkiCard(qId, rating) {
  const store = getCourseStore();
  const card = store.anki[qId];
  if (!card) return;
  const now = Date.now();
  const DAY = 24 * 60 * 60 * 1000;

  if (rating === "again") {
    card.reps = 0;
    card.intervalDays = 0;
    card.dueAt = now + 60 * 1000; // 1 dk sonra
  } else if (rating === "hard") {
    card.reps += 1;
    card.intervalDays = Math.max(0.5, (card.intervalDays || 1) * 0.8);
    card.dueAt = now + card.intervalDays * DAY;
  } else if (rating === "good") {
    card.reps += 1;
    card.intervalDays = card.reps === 1 ? 1 : Math.round((card.intervalDays || 1) * card.ease);
    card.dueAt = now + card.intervalDays * DAY;
  } else if (rating === "easy") {
    card.reps += 1;
    card.ease = Math.min(3.2, card.ease + 0.15);
    card.intervalDays = card.reps === 1 ? 4 : Math.round((card.intervalDays || 2) * card.ease * 1.3);
    card.dueAt = now + card.intervalDays * DAY;
  }
  card.lastRating = rating;
  state.ankiRevealed = false;
  state.ankiSelectedOpt = null;
  state.ankiIndex = 0;
  savePersisted();
  render();
}

function removeFromAnki(qId) {
  const store = getCourseStore();
  delete store.anki[qId];
  delete store.starred[qId];
  state.ankiRevealed = false;
  state.ankiSelectedOpt = null;
  savePersisted();
  render();
}

function renderSonuclarTab() {
  const root = document.getElementById("appRoot");
  const data = state.courseData[state.activeCourseCode];
  const store = getCourseStore();
  const qMap = getAllQuestionsMap(data);

  let totalC = 0, totalW = 0;
  [1, 2, 3, 4].forEach(u => {
    const s = store.unitStats[String(u)] || { correct: 0, wrong: 0 };
    totalC += s.correct;
    totalW += s.wrong;
  });
  const totalSolved = totalC + totalW;
  const overallAcc = totalSolved ? Math.round((totalC / totalSolved) * 100) : 0;
  const overallNet = totalC - totalW / 4;

  const now = Date.now();
  const allAnkiIds = Object.keys(store.anki).filter(id => qMap[id]);
  const dueIds = allAnkiIds.filter(id => store.anki[id].dueAt <= now).sort((a, b) => store.anki[a].dueAt - store.anki[b].dueAt);

  let poolIds = state.ankiFilterMode === "all" ? [...allAnkiIds] : [...dueIds];
  if (state.ankiUnitFilter !== "all") {
    const uNum = Number(state.ankiUnitFilter);
    poolIds = poolIds.filter(id => qMap[id].unit === uNum);
  }
  if (state.ankiIndex >= poolIds.length) state.ankiIndex = 0;
  if (state.ankiIndex < 0) state.ankiIndex = Math.max(0, poolIds.length - 1);

  const currentId = poolIds[state.ankiIndex] || null;
  const currentQ = currentId ? qMap[currentId] : null;

  const unitRows = data.units.map(u => {
    const st = store.unitStats[String(u.id)] || { correct: 0, wrong: 0 };
    const tot = st.correct + st.wrong;
    const pct = tot ? Math.round((st.correct / tot) * 100) : 0;
    return `
      <div class="unit-bar-row">
        <div>${escapeHtml(u.title)}</div>
        <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
        <div>${tot ? `%${pct} (${st.correct}/${tot})` : "Veri yok"}</div>
      </div>
    `;
  }).join("");

  const histRows = store.history.length
    ? store.history.slice(0, 15).map(h => `
        <tr>
          <td>${escapeHtml(h.date)}</td>
          <td>${escapeHtml(h.type)}</td>
          <td>${h.correct} D / ${h.wrong} Y / ${h.empty} B</td>
          <td><strong>${h.net.toFixed(2)}</strong> / ${h.total}</td>
        </tr>
      `).join("")
    : `<tr><td colspan="4" style="color:var(--muted)">Henüz kaydedilmiş test sonucu yok. Test çözdükten sonra "Testi Bitir &amp; Neti Kaydet" butonuna basın.</td></tr>`;

  const ankiFilterBar = `
    <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin-bottom:12px;">
      <select class="select-input" id="ankiModeSelect">
        <option value="due" ${state.ankiFilterMode === "due" ? "selected" : ""}>Bekleyen Kartlar (${dueIds.length})</option>
        <option value="all" ${state.ankiFilterMode === "all" ? "selected" : ""}>Tüm Anki Kartları (${allAnkiIds.length})</option>
      </select>
      <select class="select-input" id="ankiUnitSelect">
        <option value="all" ${state.ankiUnitFilter === "all" ? "selected" : ""}>Tüm Üniteler</option>
        <option value="1" ${state.ankiUnitFilter === "1" ? "selected" : ""}>Ünite 1</option>
        <option value="2" ${state.ankiUnitFilter === "2" ? "selected" : ""}>Ünite 2</option>
        <option value="3" ${state.ankiUnitFilter === "3" ? "selected" : ""}>Ünite 3</option>
        <option value="4" ${state.ankiUnitFilter === "4" ? "selected" : ""}>Ünite 4</option>
      </select>
      ${poolIds.length > 1 ? `
        <button class="btn" id="prevAnkiBtn">⬅️ Önceki</button>
        <span style="font-size:12.5px; font-weight:700; color:var(--muted);">${state.ankiIndex + 1} / ${poolIds.length}</span>
        <button class="btn" id="nextAnkiBtn">Sonraki ➡️</button>
      ` : ""}
    </div>
  `;

  let ankiHtml = "";
  if (currentQ) {
    const cardMeta = store.anki[currentQ.id];
    const isAnswered = state.ankiRevealed;
    const optButtonsHtml = ["A", "B", "C", "D", "E"].map(k => {
      let cls = "opt-btn";
      if (isAnswered) {
        if (k === currentQ.answer) cls += " correct";
        else if (k === state.ankiSelectedOpt && state.ankiSelectedOpt !== currentQ.answer) cls += " wrong";
      }
      return `
        <button class="${cls}" ${isAnswered ? "disabled" : ""} data-anki-opt="${k}">
          <span class="opt-key">${k}</span>
          <span>${escapeHtml(currentQ.options[k])}</span>
        </button>
      `;
    }).join("");

    const freqClass = currentQ.freq ? `freq-${currentQ.freq}` : "freq-az";
    ankiHtml = `
      <article class="q-card ${freqClass}" style="margin-bottom:0;">
        <div class="q-head">
          <div class="q-meta">
            <span class="q-num">Kart ${state.ankiIndex + 1} / ${poolIds.length}</span>
            <span class="badge badge-unit">Ünite ${currentQ.unit}</span>
            ${currentQ.term ? `<span class="badge badge-term">${escapeHtml(currentQ.term)} · S${currentQ.qNum}</span>` : `<span class="badge badge-term">Kodlama Havuzu</span>`}
            ${currentQ.freq ? `<span class="badge badge-${currentQ.freq}">${freqLabel(currentQ.freq, currentQ.freqCount)}</span>` : ""}
            <span class="badge badge-term">Tekrar: ${cardMeta.reps}</span>
          </div>
          <button class="btn" id="removeAnkiBtn" style="padding:4px 10px; font-size:12px;">🗑️ Kuyruktan Kaldır</button>
        </div>
        <div class="q-body">
          <div class="q-stem">${escapeHtml(currentQ.stem)}</div>
          <div class="options-list" style="margin-bottom:12px;">
            ${optButtonsHtml}
          </div>
          ${!isAnswered ? `
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
              <button class="btn btn-primary" id="revealAnkiBtn">👁️ Şık Seçmeden Cevabı Göster</button>
            </div>
          ` : `
            <div style="background:${state.ankiSelectedOpt === currentQ.answer ? "#dcfce7" : "#fef2f2"}; border:1px solid ${state.ankiSelectedOpt === currentQ.answer ? "#16a34a" : "#fca5a5"}; border-radius:8px; padding:9px 12px; font-weight:700; color:${state.ankiSelectedOpt === currentQ.answer ? "#14532d" : "#7f1d1d"}; margin-bottom:10px;">
              ${state.ankiSelectedOpt
                ? (state.ankiSelectedOpt === currentQ.answer ? "✅ Doğru! " : `❌ Yanlış (Seçiminiz: ${state.ankiSelectedOpt}). `)
                : ""}Doğru Cevap: ${currentQ.answer}) ${escapeHtml(currentQ.options[currentQ.answer])}
            </div>
            <div class="explain-grid">
              <div class="exp-box exp-hist"><h4>📌 Tekrar Durumu ve Geçmişi</h4><div>${escapeHtml(currentQ.historyNote)}</div></div>
              <div class="exp-box exp-trap"><h4>🧠 Sınav Mantığı ve Tuzak Analizi</h4><div>${escapeHtml(currentQ.trapAnalysis)}</div></div>
              <div class="exp-box exp-mnem"><h4>🔑 Pratik Kodlama / Hafıza Şifresi</h4><div>${escapeHtml(currentQ.mnemonic)}</div></div>
            </div>
            <div class="anki-actions">
              <button class="anki-rate-btn rate-again" data-rate="again">Tekrar<span>1 dakika</span></button>
              <button class="anki-rate-btn rate-hard" data-rate="hard">Zor<span>~12 saat</span></button>
              <button class="anki-rate-btn rate-good" data-rate="good">İyi<span>1+ gün</span></button>
              <button class="anki-rate-btn rate-easy" data-rate="easy">Kolay<span>4+ gün</span></button>
            </div>
          `}
        </div>
      </article>
    `;
  } else {
    ankiHtml = `
      <div style="padding:14px; background:#f8fafc; border:1px dashed #cbd5e1; border-radius:10px; color:var(--muted); font-size:13.5px; display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px;">
        <span>
          ${allAnkiIds.length === 0
            ? "Anki kuyruğunuz şu an boş. Testlerde yanlış yaptığınız veya ⭐ ile işaretlediğiniz sorular otomatik buraya eklenir."
            : (state.ankiUnitFilter !== "all"
                ? `Ünite ${state.ankiUnitFilter} için ${state.ankiFilterMode === "due" ? "bekleyen" : "kayıtlı"} Anki kartı bulunmuyor.`
                : `Harika! Toplam ${allAnkiIds.length} Anki kartınızın bugünkü tüm tekrarları tamamlandı.`)}
        </span>
        ${allAnkiIds.length > 0 ? `<button class="btn btn-primary" id="switchAnkiAllBtn">🔄 Tüm Kartları Erken Tekrar Et (${allAnkiIds.length})</button>` : ""}
      </div>
    `;
  }

  root.innerHTML = `
    <div class="control-bar">
      <div class="control-left">
        <h2>Sonuçlarım &amp; Anki Aralıklı Tekrar (${escapeHtml(data.code)})</h2>
        <p>Doğru - Yanlış/4 kuralına göre birikimli net hesabınız, ünite bazlı başarı oranlarınız ve Anki tekrar kuyruğunuz.</p>
      </div>
      <div class="control-actions">
        <button class="btn" id="resetCourseStatsBtn">🗑️ Bu Dersin Verilerini Sıfırla</button>
      </div>
    </div>

    <div class="live-strip">
      <div class="stat-pill"><div class="label">Toplam Çözülen</div><div class="val">${totalSolved}</div></div>
      <div class="stat-pill"><div class="label">Başarı Oranı</div><div class="val">%${overallAcc}</div></div>
      <div class="stat-pill net"><div class="label">Birikimli Net</div><div class="val">${overallNet.toFixed(2)}</div></div>
      <div class="stat-pill"><div class="label">Anki Bekleyen / Toplam</div><div class="val">${dueIds.length} / ${allAnkiIds.length}</div></div>
    </div>

    <div class="panel">
      <h3>🧠 Anki Aralıklı Tekrar (Yanlış &amp; İşaretli Sorular)</h3>
      ${ankiFilterBar}
      ${ankiHtml}
    </div>

    <div class="panel">
      <h3>📈 Ünite Bazlı Başarı Analizi</h3>
      <div class="unit-bars">${unitRows}</div>
    </div>

    <div class="panel">
      <h3>📝 Tamamlanan Test Geçmişi</h3>
      <table class="hist-table">
        <thead><tr><th>Tarih</th><th>Test Türü</th><th>D / Y / B</th><th>Net (D - Y/4)</th></tr></thead>
        <tbody>${histRows}</tbody>
      </table>
    </div>
  `;

  document.getElementById("resetCourseStatsBtn").addEventListener("click", () => {
    if (confirm(`${data.code} için tüm istatistik ve Anki geçmişini sıfırlamak istiyor musunuz?`)) {
      delete state.persisted.byCourse[data.code];
      state.ankiRevealed = false;
      state.ankiSelectedOpt = null;
      state.ankiIndex = 0;
      savePersisted();
      render();
    }
  });

  const modeSel = document.getElementById("ankiModeSelect");
  if (modeSel) {
    modeSel.addEventListener("change", e => {
      state.ankiFilterMode = e.target.value;
      state.ankiIndex = 0;
      state.ankiRevealed = false;
      state.ankiSelectedOpt = null;
      render();
    });
  }
  const unitSel = document.getElementById("ankiUnitSelect");
  if (unitSel) {
    unitSel.addEventListener("change", e => {
      state.ankiUnitFilter = e.target.value;
      state.ankiIndex = 0;
      state.ankiRevealed = false;
      state.ankiSelectedOpt = null;
      render();
    });
  }
  const prevBtn = document.getElementById("prevAnkiBtn");
  if (prevBtn) {
    prevBtn.addEventListener("click", () => {
      state.ankiIndex = (state.ankiIndex - 1 + poolIds.length) % poolIds.length;
      state.ankiRevealed = false;
      state.ankiSelectedOpt = null;
      render();
    });
  }
  const nextBtn = document.getElementById("nextAnkiBtn");
  if (nextBtn) {
    nextBtn.addEventListener("click", () => {
      state.ankiIndex = (state.ankiIndex + 1) % poolIds.length;
      state.ankiRevealed = false;
      state.ankiSelectedOpt = null;
      render();
    });
  }
  const switchAll = document.getElementById("switchAnkiAllBtn");
  if (switchAll) {
    switchAll.addEventListener("click", () => {
      state.ankiFilterMode = "all";
      state.ankiUnitFilter = "all";
      state.ankiIndex = 0;
      state.ankiRevealed = false;
      state.ankiSelectedOpt = null;
      render();
    });
  }

  if (currentQ) {
    root.querySelectorAll(".opt-btn[data-anki-opt]").forEach(btn => {
      btn.addEventListener("click", () => {
        if (state.ankiRevealed) return;
        state.ankiSelectedOpt = btn.dataset.ankiOpt;
        state.ankiRevealed = true;
        render();
      });
    });
    const rev = document.getElementById("revealAnkiBtn");
    if (rev) rev.addEventListener("click", () => { state.ankiSelectedOpt = null; state.ankiRevealed = true; render(); });
    const rem = document.getElementById("removeAnkiBtn");
    if (rem) rem.addEventListener("click", () => removeFromAnki(currentQ.id));
    root.querySelectorAll(".anki-rate-btn[data-rate]").forEach(b => {
      b.addEventListener("click", () => rateAnkiCard(currentQ.id, b.dataset.rate));
    });
  }
}

function renderOzetTab() {
  const root = document.getElementById("appRoot");
  const meta = state.courses.find(c => c.code === state.activeCourseCode);
  root.innerHTML = `
    <div class="control-bar">
      <div class="control-left">
        <h2>${escapeHtml(meta.code)} — Vize Ders Notu &amp; Tahmin Özeti (A4 / 4 Sayfa)</h2>
        <p>Ünite 1–4 ezber tanımları, 2 sütunlu ayırt edici tablolar, akrostiş şifreler, tuzak uyarıları ve ünite sonu tahmin kutuları.</p>
      </div>
      <div class="control-actions">
        <a class="btn btn-primary" href="${meta.notePdf}" download>⬇️ PDF İndir</a>
        <a class="btn" href="${meta.notePdf}" target="_blank" rel="noopener">📄 PDF Yeni Sekmede Aç</a>
        <button class="btn btn-amber" id="printNoteBtn">🖨️ Yazdır (PDF Kaydet)</button>
      </div>
    </div>
    <iframe id="noteFrame" class="note-frame" src="${meta.noteHtml}" title="Vize Ders Notu Özeti"></iframe>
  `;

  document.getElementById("printNoteBtn").addEventListener("click", () => {
    const frame = document.getElementById("noteFrame");
    if (frame && frame.contentWindow) {
      frame.contentWindow.focus();
      frame.contentWindow.print();
    }
  });
}

function render() {
  if (state.activeTab === "cikmis") renderQuizTab("cikmis");
  else if (state.activeTab === "kodlama") renderQuizTab("kodlama");
  else if (state.activeTab === "sonuclar") renderSonuclarTab();
  else renderOzetTab();
}

init();
