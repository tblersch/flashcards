'use strict';

/* ============================================================
   Tiny API helper
   ============================================================ */
async function api(path, options) {
  const res = await fetch(path, options);
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body && body.error) message = body.error;
    } catch { /* ignore parse errors */ }
    throw new Error(message);
  }
  return res.json();
}

/* ============================================================
   In-memory state for an active run (not persisted until submit,
   so results genuinely cannot be seen before the deck is finished)
   ============================================================ */
let activeRun = null; // { topicId, topic, order: [card,...], position, answers: [], startedAt }

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/* ============================================================
   Router
   ============================================================ */
const app = document.getElementById('app');

function parseRoute() {
  const hash = location.hash.replace(/^#/, '') || '/';
  const parts = hash.split('/').filter(Boolean);
  if (parts.length === 0) return { name: 'home' };
  if (parts[0] === 'topic' && parts[1] && parts[2] === 'run') {
    return { name: 'run', topicId: decodeURIComponent(parts[1]) };
  }
  if (parts[0] === 'topic' && parts[1] && parts[2] === 'review' && parts[3]) {
    return { name: 'review', topicId: decodeURIComponent(parts[1]), runId: decodeURIComponent(parts[3]) };
  }
  if (parts[0] === 'topic' && parts[1]) {
    return { name: 'topic', topicId: decodeURIComponent(parts[1]) };
  }
  return { name: 'home' };
}

async function route() {
  const r = parseRoute();
  try {
    if (r.name === 'home') return renderHome();
    if (r.name === 'topic') return renderTopic(r.topicId);
    if (r.name === 'run') return renderRun(r.topicId);
    if (r.name === 'review') return renderReview(r.topicId, r.runId);
  } catch (err) {
    renderError(err);
  }
}

window.addEventListener('hashchange', route);
window.addEventListener('DOMContentLoaded', () => {
  route();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => { /* non-fatal */ });
  }
});

/* ============================================================
   Shared chrome
   ============================================================ */
function topbar({ title, eyebrow, back }) {
  return `
    <div class="topbar">
      ${back ? `<button class="topbar__back" data-nav="${back}" aria-label="Back">&#8592;</button>` : ''}
      <div class="topbar__titles">
        ${eyebrow ? `<p class="topbar__eyebrow">${escapeHtml(eyebrow)}</p>` : ''}
        <h1 class="topbar__title">${escapeHtml(title)}</h1>
      </div>
    </div>
  `;
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function formatDate(iso) {
  if (!iso) return 'Unknown date';
  const d = new Date(iso);
  return d.toLocaleString(undefined, {
    month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

function bindNav(root) {
  root.querySelectorAll('[data-nav]').forEach((el) => {
    el.addEventListener('click', () => { location.hash = el.getAttribute('data-nav'); });
  });
}

function renderError(err) {
  app.innerHTML = `
    ${topbar({ title: 'Flashcards', back: '/' })}
    <main><p class="status-msg status-msg--error">${escapeHtml(err.message)}</p></main>
  `;
  bindNav(app);
}

/* ============================================================
   Home — topic catalog
   ============================================================ */
async function renderHome() {
  app.innerHTML = `${topbar({ title: 'Flashcards', eyebrow: 'Study Deck Catalog' })}
    <main><p class="status-msg">Loading topics&hellip;</p></main>`;

  const topics = await api('/api/topics');

  // Pull each topic's latest score for the tile, best-effort.
  const withLatest = await Promise.all(topics.map(async (t) => {
    try {
      const idx = await api(`/api/index/${encodeURIComponent(t.id)}`);
      const latest = (idx.runs || [])[0];
      return { ...t, latest };
    } catch {
      return { ...t, latest: null };
    }
  }));

  const tiles = withLatest.map((t) => `
    <button class="topic-tile" data-nav="/topic/${encodeURIComponent(t.id)}">
      <div class="topic-tile__stack" aria-hidden="true"></div>
      <div class="topic-tile__card">
        <div class="topic-tile__punch" aria-hidden="true"></div>
        <p class="topic-tile__name">${escapeHtml(t.topic)}</p>
        <div class="topic-tile__meta">
          <span>${t.cardCount} card${t.cardCount === 1 ? '' : 's'}</span>
          ${t.latest ? `<span class="topic-tile__score">${t.latest.percent}%</span>` : '<span>No runs yet</span>'}
        </div>
      </div>
    </button>
  `).join('');

  app.innerHTML = `
    ${topbar({ title: 'Flashcards', eyebrow: 'Study Deck Catalog' })}
    <main>
      ${topics.length === 0
        ? `<div class="empty-state">No decks found yet. Drop a deck JSON file into <code>data/decks/</code> on the server and reload.</div>`
        : `<div class="catalog">${tiles}</div>`}
    </main>
  `;
  bindNav(app);
}

/* ============================================================
   Topic detail — run ledger
   ============================================================ */
async function renderTopic(topicId) {
  app.innerHTML = `${topbar({ title: 'Loading…', back: '/' })}<main><p class="status-msg">Loading&hellip;</p></main>`;

  const [deck, idx] = await Promise.all([
    api(`/api/decks/${encodeURIComponent(topicId)}`),
    api(`/api/index/${encodeURIComponent(topicId)}`),
  ]);

  const runs = idx.runs || [];
  const rows = runs.map((r) => {
    const scoreClass = r.percent >= 80 ? '' : r.percent >= 50 ? 'ledger-row__score--mid' : 'ledger-row__score--low';
    return `
      <button class="ledger-row" data-nav="/topic/${encodeURIComponent(topicId)}/review/${encodeURIComponent(r.runId)}">
        <div class="ledger-row__score ${scoreClass}">${r.percent}%</div>
        <div class="ledger-row__info">
          <p class="ledger-row__date">${formatDate(r.completedAt)}</p>
          <p class="ledger-row__sub">${r.correct} / ${r.total} correct</p>
        </div>
        <span class="ledger-row__chevron">&#8250;</span>
      </button>
    `;
  }).join('');

  app.innerHTML = `
    ${topbar({ title: deck.topic || topicId, eyebrow: `${deck.cards.length} cards`, back: '/' })}
    <main>
      <button class="btn-primary" data-nav="/topic/${encodeURIComponent(topicId)}/run">Start new run</button>
      <p class="section-label">Run history</p>
      ${runs.length === 0
        ? `<div class="empty-state">No runs yet. Start one above to begin tracking your scores.</div>`
        : `<div class="ledger">${rows}</div>`}
    </main>
  `;
  bindNav(app);
}

/* ============================================================
   Run — quiz flow, one card at a time, no scoring shown yet
   ============================================================ */
async function renderRun(topicId) {
  // Start a fresh run if we don't already have one in progress for this topic.
  if (!activeRun || activeRun.topicId !== topicId) {
    app.innerHTML = `${topbar({ title: 'Loading…', back: `/topic/${encodeURIComponent(topicId)}` })}<main><p class="status-msg">Shuffling deck&hellip;</p></main>`;
    const deck = await api(`/api/decks/${encodeURIComponent(topicId)}`);
    if (!deck.cards || deck.cards.length === 0) {
      throw new Error('This deck has no cards yet.');
    }
    activeRun = {
      topicId,
      topic: deck.topic || topicId,
      order: shuffle(deck.cards),
      position: 0,
      answers: [],
      startedAt: new Date().toISOString(),
    };
  }
  drawCurrentCard();
}

function drawCurrentCard() {
  const { topic, order, position } = activeRun;
  const card = order[position];
  const total = order.length;

  const letters = ['A', 'B', 'C', 'D', 'E', 'F'];
  const choiceButtons = card.choices.map((choice, i) => `
    <button class="choice-btn" data-choice="${i}">
      <span class="choice-btn__letter">${letters[i] || i + 1}</span>
      <span>${escapeHtml(choice)}</span>
    </button>
  `).join('');

  app.innerHTML = `
    ${topbar({ title: topic, eyebrow: 'In Progress', back: `/topic/${encodeURIComponent(activeRun.topicId)}` })}
    <main>
      <div class="quiz-progress">
        <div class="quiz-progress__bar"><div class="quiz-progress__fill" style="width:${Math.round((position / total) * 100)}%"></div></div>
        <span class="quiz-progress__count">${position + 1} / ${total}</span>
      </div>
      <div class="quiz-card-wrap">
        <div class="quiz-card">
          <div class="quiz-card__punch" aria-hidden="true"></div>
          <p class="quiz-card__question">${escapeHtml(card.question)}</p>
        </div>
      </div>
      <div class="choices">${choiceButtons}</div>
    </main>
  `;

  // Confirm leaving mid-run loses progress (only wired on the back button,
  // not on every render, to avoid nagging).
  app.querySelector('.topbar__back').addEventListener('click', (e) => {
    e.preventDefault();
    const topicId = activeRun.topicId;
    if (confirm('Leave this run? Your progress on this run will be lost.')) {
      activeRun = null;
      location.hash = `/topic/${encodeURIComponent(topicId)}`;
    }
  }, { once: true });

  app.querySelectorAll('.choice-btn').forEach((btn) => {
    btn.addEventListener('click', () => selectChoice(card, Number(btn.dataset.choice)));
  });
}

function selectChoice(card, choiceIndex) {
  activeRun.answers.push({ id: card.id, givenIndex: choiceIndex });
  activeRun.position += 1;

  if (activeRun.position >= activeRun.order.length) {
    submitRun();
  } else {
    drawCurrentCard();
  }
}

async function submitRun() {
  app.innerHTML = `${topbar({ title: activeRun.topic, eyebrow: 'Scoring' })}<main><p class="status-msg">Scoring your run&hellip;</p></main>`;
  const { topicId, answers, startedAt } = activeRun;
  try {
    const result = await api(`/api/results/${encodeURIComponent(topicId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ startedAt, completedAt: new Date().toISOString(), answers }),
    });
    activeRun = null;
    location.hash = `/topic/${encodeURIComponent(topicId)}/review/${encodeURIComponent(result.runId)}`;
  } catch (err) {
    activeRun = null;
    renderError(err);
  }
}

/* ============================================================
   Review — a completed run's full results
   ============================================================ */
async function renderReview(topicId, runId) {
  app.innerHTML = `${topbar({ title: 'Loading…', back: `/topic/${encodeURIComponent(topicId)}` })}<main><p class="status-msg">Loading results&hellip;</p></main>`;

  const result = await api(`/api/results/${encodeURIComponent(topicId)}/${encodeURIComponent(runId)}`);
  const letters = ['A', 'B', 'C', 'D', 'E', 'F'];

  const items = result.cards.map((c) => `
    <div class="review-item ${c.correct ? '' : 'review-item--wrong'}">
      <p class="review-item__q">${escapeHtml(c.question)}</p>
      ${c.choices.map((choice, i) => {
        const isCorrectAnswer = i === c.correctIndex;
        const isGiven = i === c.givenIndex;
        const cls = isCorrectAnswer ? 'is-correct-answer' : (isGiven && !isCorrectAnswer ? 'is-wrong-given' : '');
        const mark = isCorrectAnswer ? '&#10003;' : (isGiven ? '&#10007;' : '');
        return `<div class="review-choice ${cls}"><span class="review-choice__mark">${mark}</span><span>${letters[i] || i + 1}. ${escapeHtml(choice)}</span></div>`;
      }).join('')}
    </div>
  `).join('');

  app.innerHTML = `
    ${topbar({ title: result.topic, eyebrow: formatDate(result.completedAt), back: `/topic/${encodeURIComponent(topicId)}` })}
    <main>
      <div class="results-summary">
        <p class="results-summary__percent">${result.score.percent}%</p>
        <p class="results-summary__frac">${result.score.correct} of ${result.score.total} correct</p>
      </div>
      <p class="section-label">Card-by-card</p>
      ${items}
    </main>
  `;
  bindNav(app);
}
