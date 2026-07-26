const path = require('path');
const express = require('express');
const storage = require('./storage');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

// --- API routes ---

app.get('/api/topics', async (req, res, next) => {
  try {
    res.json(await storage.listTopics());
  } catch (err) {
    next(err);
  }
});

app.get('/api/decks/:topicId', async (req, res, next) => {
  try {
    res.json(await storage.getDeck(req.params.topicId));
  } catch (err) {
    next(err);
  }
});

app.get('/api/index/:topicId', async (req, res, next) => {
  try {
    res.json(await storage.getIndex(req.params.topicId));
  } catch (err) {
    next(err);
  }
});

app.get('/api/results/:topicId/:runId', async (req, res, next) => {
  try {
    res.json(await storage.getResult(req.params.topicId, req.params.runId));
  } catch (err) {
    next(err);
  }
});

// Submit a completed run. Server computes correctness and score so the
// result file is always authoritative, then writes the result file and
// appends a summary entry to that topic's index file.
//
// Expected body:
// {
//   startedAt: ISO string,
//   completedAt: ISO string,
//   answers: [{ id: "c001", givenIndex: 1 }, ...]   // in the order presented
// }
app.post('/api/results/:topicId', async (req, res, next) => {
  try {
    const { topicId } = req.params;
    const { startedAt, completedAt, answers } = req.body || {};

    if (!Array.isArray(answers) || answers.length === 0) {
      const err = new Error('Request body must include a non-empty "answers" array');
      err.status = 400;
      throw err;
    }

    const deck = await storage.getDeck(topicId);
    const cardsById = new Map(deck.cards.map((c) => [c.id, c]));

    let correctCount = 0;
    const scoredCards = answers.map((answer) => {
      const card = cardsById.get(answer.id);
      if (!card) {
        const err = new Error(`Answer references unknown card id "${answer.id}"`);
        err.status = 400;
        throw err;
      }
      const correct = answer.givenIndex === card.correctIndex;
      if (correct) correctCount += 1;
      return {
        id: card.id,
        question: card.question,
        choices: card.choices,
        correctIndex: card.correctIndex,
        givenIndex: answer.givenIndex,
        correct,
      };
    });

    const total = scoredCards.length;
    const percent = Math.round((correctCount / total) * 1000) / 10; // one decimal place

    const runId = storage.makeRunId(completedAt ? new Date(completedAt) : new Date());
    const resultData = {
      runId,
      topicId,
      topic: deck.topic || topicId,
      startedAt: startedAt || null,
      completedAt: completedAt || new Date().toISOString(),
      cards: scoredCards,
      score: { correct: correctCount, total, percent },
    };

    const resultFile = await storage.saveResult(topicId, runId, resultData);
    await storage.appendToIndex(topicId, {
      runId,
      startedAt: resultData.startedAt,
      completedAt: resultData.completedAt,
      percent,
      correct: correctCount,
      total,
      resultFile,
    });

    res.status(201).json(resultData);
  } catch (err) {
    next(err);
  }
});

// --- Error handling ---

app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: err.message || 'Internal server error' });
});

storage.ensureDirs().then(() => {
  app.listen(PORT, () => {
    console.log(`Flashcards server running at http://localhost:${PORT}`);
  });
});
