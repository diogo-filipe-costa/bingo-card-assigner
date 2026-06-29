const express = require('express');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');
const fs = require('fs');
const path = require('path');
const { sendCard, loadConfig, loadRawTemplate, saveTemplate } = require('./lib/mailer');

const app = express();
const PORT = 3000;

const DATA_FILE = process.env.BINGO_DATA_FILE || path.join(__dirname, 'data', 'assignments.json');
const CARDS_DIR = process.env.BINGO_CARDS_DIR || path.join(__dirname, 'cards');
const UPLOAD_DIR = process.env.BINGO_UPLOAD_DIR || path.join(__dirname, 'data');

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/cards', express.static(CARDS_DIR));

const upload = multer({ dest: UPLOAD_DIR });

function loadData() {
  if (!fs.existsSync(DATA_FILE)) {
    return { players: [] };
  }
  return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
}

function saveData(data) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}

function getAvailableCards(assignedCards) {
  const allCards = fs.readdirSync(CARDS_DIR)
    .filter(f => /\.(jpg|jpeg|png|gif|webp)$/i.test(f))
    .sort();
  return allCards.filter(c => !assignedCards.includes(c));
}

function pickRandomCard(assignedCards) {
  const available = getAvailableCards(assignedCards);
  if (available.length === 0) return null;
  return available[Math.floor(Math.random() * available.length)];
}

// GET /api/stats
app.get('/api/stats', (req, res) => {
  const data = loadData();
  const totalCards = fs.readdirSync(CARDS_DIR)
    .filter(f => /\.(jpg|jpeg|png|gif|webp)$/i.test(f)).length;
  const assigned = data.players.length;
  const checkedIn = data.players.filter(p => p.status === 'checked_in').length;

  const sent = data.players.filter(p => p.emailSentAt).length;

  res.json({
    totalCards,
    assigned,
    checkedIn,
    sent,
    remaining: totalCards - assigned,
  });
});

// GET /api/players
app.get('/api/players', (req, res) => {
  const data = loadData();
  res.json(data.players);
});

// POST /api/import-csv — upload and parse a CSV file (name, email)
app.post('/api/import-csv', upload.single('csv'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No file uploaded' });
  }

  const content = fs.readFileSync(req.file.path, 'utf8');
  fs.unlinkSync(req.file.path);

  const lines = content.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (lines.length === 0) {
    return res.status(400).json({ error: 'CSV file is empty' });
  }

  // Skip header row if first line contains "name" (case-insensitive)
  const firstLower = lines[0].toLowerCase();
  const rows = firstLower.startsWith('name') ? lines.slice(1) : lines;

  const parsed = [];
  for (const line of rows) {
    const [rawName, rawEmail] = line.split(',');
    const name = rawName?.trim();
    const email = rawEmail?.trim() || null;
    if (name) parsed.push({ name, email });
  }

  if (parsed.length === 0) {
    return res.status(400).json({ error: 'No valid rows found in CSV' });
  }

  const data = loadData();
  const existingNames = new Set(data.players.map(p => p.name.toLowerCase()));
  const existingEmails = new Set(data.players.map(p => p.email?.toLowerCase()).filter(Boolean));
  const assignedCards = data.players.map(p => p.card);

  const added = [];
  const skipped = [];

  for (const { name, email } of parsed) {
    if (email && existingEmails.has(email.toLowerCase())) {
      skipped.push(name);
      continue;
    }
    if (!email && existingNames.has(name.toLowerCase())) {
      skipped.push(name);
      continue;
    }

    const card = pickRandomCard([...assignedCards, ...added.map(p => p.card)]);
    if (!card) {
      return res.status(409).json({
        error: 'Ran out of available cards',
        added: added.length,
        skipped: skipped.length,
      });
    }

    const player = {
      id: uuidv4(),
      name,
      email,
      card,
      status: 'assigned',
      source: 'csv',
      addedAt: new Date().toISOString(),
    };

    added.push(player);
    assignedCards.push(card);
    if (email) existingEmails.add(email.toLowerCase());
    existingNames.add(name.toLowerCase());
  }

  data.players.push(...added);
  saveData(data);

  res.json({ added: added.length, skipped: skipped.length, players: added });
});

// POST /api/players — add a walk-in
app.post('/api/players', (req, res) => {
  const { name, email } = req.body;
  if (!name || !name.trim()) {
    return res.status(400).json({ error: 'Name is required' });
  }

  const data = loadData();
  const assignedCards = data.players.map(p => p.card);
  const card = pickRandomCard(assignedCards);

  if (!card) {
    return res.status(409).json({ error: 'No cards remaining' });
  }

  const player = {
    id: uuidv4(),
    name: name.trim(),
    email: email?.trim() || null,
    card,
    status: 'checked_in',
    source: 'walkin',
    addedAt: new Date().toISOString(),
  };

  data.players.push(player);
  saveData(data);

  res.status(201).json(player);
});

// PATCH /api/players/:id/checkin
app.patch('/api/players/:id/checkin', (req, res) => {
  const data = loadData();
  const player = data.players.find(p => p.id === req.params.id);
  if (!player) return res.status(404).json({ error: 'Player not found' });

  player.status = 'checked_in';
  player.checkedInAt = new Date().toISOString();
  saveData(data);

  res.json(player);
});

// PATCH /api/players/:id — edit name or email
app.patch('/api/players/:id', (req, res) => {
  const data = loadData();
  const player = data.players.find(p => p.id === req.params.id);
  if (!player) return res.status(404).json({ error: 'Player not found' });

  if (req.body.name !== undefined) player.name = req.body.name.trim();
  if (req.body.email !== undefined) player.email = req.body.email.trim() || null;
  saveData(data);

  res.json(player);
});

// DELETE /api/players/:id
app.delete('/api/players/:id', (req, res) => {
  const data = loadData();
  const index = data.players.findIndex(p => p.id === req.params.id);
  if (index === -1) return res.status(404).json({ error: 'Player not found' });

  data.players.splice(index, 1);
  saveData(data);

  res.json({ ok: true });
});

// GET /api/template — load current template for the editor
app.get('/api/template', (req, res) => {
  try {
    res.json(loadRawTemplate());
  } catch (e) {
    res.status(503).json({ error: e.message });
  }
});

// POST /api/template — save template edits
app.post('/api/template', (req, res) => {
  const { subject, body, htmlBody } = req.body;
  if (!subject || !subject.trim()) return res.status(400).json({ error: 'Subject is required' });
  if (!body && !htmlBody) return res.status(400).json({ error: 'Body is required' });
  saveTemplate({ subject: subject.trim(), body: body || '', htmlBody: htmlBody || null });
  res.json({ ok: true });
});

// POST /api/send-all
// Body {}              → preview: returns list of players who would be emailed
// Body {confirmed:true} → sends to all unsent players with an email address
app.post('/api/send-all', (req, res) => {
  try { loadConfig(); } catch (e) {
    return res.status(503).json({ error: e.message });
  }

  const data = loadData();
  const pending = data.players.filter(p => p.email && !p.emailSentAt);

  if (!req.body.confirmed) {
    return res.json({ pending: pending.map(p => ({ id: p.id, name: p.name, email: p.email })) });
  }

  if (pending.length === 0) {
    return res.json({ results: [], message: 'Everyone has already been sent a card.' });
  }

  const results = [];
  for (const player of pending) {
    const cardPath = path.join(CARDS_DIR, player.card);
    try {
      sendCard(player, cardPath);
      player.emailSentAt = new Date().toISOString();
      results.push({ name: player.name, email: player.email, ok: true });
    } catch (err) {
      results.push({ name: player.name, email: player.email, ok: false, error: err.message });
    }
  }

  saveData(data);
  res.json({ results });
});

// POST /api/players/:id/send — send card to a single player
app.post('/api/players/:id/send', (req, res) => {
  try { loadConfig(); } catch (e) {
    return res.status(503).json({ error: e.message });
  }

  const data = loadData();
  const player = data.players.find(p => p.id === req.params.id);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  if (!player.email) return res.status(400).json({ error: 'Player has no email address' });

  const cardPath = path.join(CARDS_DIR, player.card);
  try {
    sendCard(player, cardPath);
    player.emailSentAt = new Date().toISOString();
    saveData(data);
    res.json(player);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Bingo card assigner running at http://localhost:${PORT}`);
  });
}

module.exports = app;
