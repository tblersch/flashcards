const fs = require('fs/promises');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DECKS_DIR = path.join(DATA_DIR, 'decks');
const RESULTS_DIR = path.join(DATA_DIR, 'results');
const INDEX_DIR = path.join(DATA_DIR, 'index');

// Only allow simple filename-safe ids: letters, numbers, dash, underscore.
// Prevents path traversal via crafted topicId/runId route params.
const SAFE_ID = /^[a-zA-Z0-9_-]+$/;

function assertSafeId(id, label) {
  if (typeof id !== 'string' || !SAFE_ID.test(id)) {
    const err = new Error(`Invalid ${label}: "${id}"`);
    err.status = 400;
    throw err;
  }
}

async function ensureDirs() {
  await fs.mkdir(DECKS_DIR, { recursive: true });
  await fs.mkdir(RESULTS_DIR, { recursive: true });
  await fs.mkdir(INDEX_DIR, { recursive: true });
}

async function readJson(filePath) {
  const raw = await fs.readFile(filePath, 'utf8');
  return JSON.parse(raw);
}

async function writeJson(filePath, data) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(data, null, 2), 'utf8');
}

async function fileExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

// --- Topics / decks ---

async function listTopics() {
  await ensureDirs();
  const files = await fs.readdir(DECKS_DIR);
  const deckFiles = files.filter((f) => f.endsWith('.json'));
  const topics = [];
  for (const file of deckFiles) {
    const id = path.basename(file, '.json');
    try {
      const deck = await readJson(path.join(DECKS_DIR, file));
      topics.push({
        id,
        topic: deck.topic || id,
        cardCount: Array.isArray(deck.cards) ? deck.cards.length : 0,
      });
    } catch (e) {
      // Skip malformed deck files rather than failing the whole listing.
      console.error(`Skipping malformed deck file ${file}:`, e.message);
    }
  }
  topics.sort((a, b) => a.topic.localeCompare(b.topic));
  return topics;
}

async function getDeck(topicId) {
  assertSafeId(topicId, 'topicId');
  const filePath = path.join(DECKS_DIR, `${topicId}.json`);
  if (!(await fileExists(filePath))) {
    const err = new Error(`Deck not found: ${topicId}`);
    err.status = 404;
    throw err;
  }
  return readJson(filePath);
}

// --- Run index (per topic) ---

async function getIndex(topicId) {
  assertSafeId(topicId, 'topicId');
  const filePath = path.join(INDEX_DIR, `${topicId}.json`);
  if (!(await fileExists(filePath))) {
    return { topicId, runs: [] };
  }
  return readJson(filePath);
}

async function appendToIndex(topicId, runEntry) {
  assertSafeId(topicId, 'topicId');
  const filePath = path.join(INDEX_DIR, `${topicId}.json`);
  const current = await getIndex(topicId);
  current.topicId = topicId;
  current.runs = current.runs || [];
  current.runs.push(runEntry);
  // Most recent run first, for convenient display.
  current.runs.sort((a, b) => new Date(b.completedAt) - new Date(a.completedAt));
  await writeJson(filePath, current);
  return current;
}

// --- Results (per run) ---

function makeRunId(date = new Date()) {
  // e.g. 2026-07-25T14-32-10-123Z  (colons/dots swapped for filename safety)
  return date.toISOString().replace(/:/g, '-').replace(/\./g, '-');
}

async function getResult(topicId, runId) {
  assertSafeId(topicId, 'topicId');
  assertSafeId(runId, 'runId');
  const filePath = path.join(RESULTS_DIR, topicId, `${runId}.json`);
  if (!(await fileExists(filePath))) {
    const err = new Error(`Result not found: ${topicId}/${runId}`);
    err.status = 404;
    throw err;
  }
  return readJson(filePath);
}

async function saveResult(topicId, runId, resultData) {
  assertSafeId(topicId, 'topicId');
  assertSafeId(runId, 'runId');
  const filePath = path.join(RESULTS_DIR, topicId, `${runId}.json`);
  await writeJson(filePath, resultData);
  return path.relative(DATA_DIR, filePath).split(path.sep).join('/');
}

module.exports = {
  ensureDirs,
  listTopics,
  getDeck,
  getIndex,
  appendToIndex,
  getResult,
  saveResult,
  makeRunId,
};
