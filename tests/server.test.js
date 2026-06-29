'use strict';

const os = require('os');
const fs = require('fs');
const path = require('path');

// Set up isolated temp directories before requiring the server.
// These env vars are read at server module load time.
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bingo-server-test-'));
const testDataFile = path.join(tmpDir, 'assignments.json');
const testCardsDir = path.join(tmpDir, 'cards');

fs.mkdirSync(testCardsDir);
for (let i = 1; i <= 10; i++) {
  fs.writeFileSync(path.join(testCardsDir, `BINGO_${String(i).padStart(3, '0')}.jpg`), '');
}

process.env.BINGO_DATA_FILE = testDataFile;
process.env.BINGO_CARDS_DIR = testCardsDir;
process.env.BINGO_UPLOAD_DIR = tmpDir;

// jest.mock is hoisted above all requires, so the server gets the mock when it loads.
jest.mock('../lib/mailer', () => ({
  sendCard: jest.fn(),
  loadConfig: jest.fn().mockReturnValue({ testEmail: 'test@example.com' }),
  loadRawTemplate: jest.fn().mockReturnValue({ subject: 'Test Subject', body: 'Hello {firstName}', htmlBody: null }),
  saveTemplate: jest.fn(),
}));

const request = require('supertest');
const app = require('../server');
const mailer = require('../lib/mailer');

// ─── Helpers ─────────────────────────────────────────────────────────────────

function resetData() {
  fs.writeFileSync(testDataFile, JSON.stringify({ players: [] }));
}

function seedPlayers(players) {
  fs.writeFileSync(testDataFile, JSON.stringify({ players }));
}

function makePlayer(overrides = {}) {
  return {
    id: `player-${Math.random().toString(36).slice(2)}`,
    name: 'Alice Smith',
    email: 'alice@example.com',
    card: 'BINGO_001.jpg',
    status: 'assigned',
    source: 'csv',
    addedAt: new Date().toISOString(),
    ...overrides,
  };
}

function allCards() {
  return fs.readdirSync(testCardsDir).filter(f => /\.jpg$/i.test(f));
}

// ─── Lifecycle ───────────────────────────────────────────────────────────────

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  resetData();
  jest.clearAllMocks();
  mailer.loadConfig.mockReturnValue({ testEmail: 'test@example.com' });
  mailer.loadRawTemplate.mockReturnValue({ subject: 'Test Subject', body: 'Hello {firstName}', htmlBody: null });
});

// ─── GET /api/stats ───────────────────────────────────────────────────────────

describe('GET /api/stats', () => {
  it('returns zero counts and full card pool when no players exist', async () => {
    const res = await request(app).get('/api/stats');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ assigned: 0, checkedIn: 0, sent: 0, totalCards: 10, remaining: 10 });
  });

  it('counts assigned players and reduces remaining accordingly', async () => {
    seedPlayers([
      makePlayer({ id: '1', card: 'BINGO_001.jpg', status: 'assigned' }),
      makePlayer({ id: '2', card: 'BINGO_002.jpg', status: 'assigned' }),
    ]);
    const res = await request(app).get('/api/stats');
    expect(res.body.assigned).toBe(2);
    expect(res.body.remaining).toBe(8);
  });

  it('counts checked-in players separately from assigned', async () => {
    seedPlayers([
      makePlayer({ id: '1', card: 'BINGO_001.jpg', status: 'assigned' }),
      makePlayer({ id: '2', card: 'BINGO_002.jpg', status: 'checked_in' }),
      makePlayer({ id: '3', card: 'BINGO_003.jpg', status: 'checked_in' }),
    ]);
    const res = await request(app).get('/api/stats');
    expect(res.body.assigned).toBe(3);
    expect(res.body.checkedIn).toBe(2);
  });

  it('counts sent emails correctly', async () => {
    seedPlayers([
      makePlayer({ id: '1', card: 'BINGO_001.jpg', emailSentAt: new Date().toISOString() }),
      makePlayer({ id: '2', card: 'BINGO_002.jpg' }),
    ]);
    const res = await request(app).get('/api/stats');
    expect(res.body.sent).toBe(1);
  });
});

// ─── GET /api/players ─────────────────────────────────────────────────────────

describe('GET /api/players', () => {
  it('returns an empty array when no players exist', async () => {
    const res = await request(app).get('/api/players');
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it('returns all players', async () => {
    seedPlayers([
      makePlayer({ id: '1', name: 'Alice', card: 'BINGO_001.jpg' }),
      makePlayer({ id: '2', name: 'Bob', card: 'BINGO_002.jpg' }),
    ]);
    const res = await request(app).get('/api/players');
    expect(res.body).toHaveLength(2);
    expect(res.body.map(p => p.name)).toEqual(['Alice', 'Bob']);
  });
});

// ─── POST /api/import-csv ────────────────────────────────────────────────────

describe('POST /api/import-csv', () => {
  const buf = content => Buffer.from(content);

  it('imports players with a header row', async () => {
    const res = await request(app)
      .post('/api/import-csv')
      .attach('csv', buf('name,email\nAlice Smith,alice@example.com\nBob Jones,bob@example.com'), 'p.csv');
    expect(res.status).toBe(200);
    expect(res.body.added).toBe(2);
    expect(res.body.skipped).toBe(0);
    expect(res.body.players).toHaveLength(2);
  });

  it('imports players without a header row', async () => {
    const res = await request(app)
      .post('/api/import-csv')
      .attach('csv', buf('Alice Smith,alice@example.com\nBob Jones,bob@example.com'), 'p.csv');
    expect(res.status).toBe(200);
    expect(res.body.added).toBe(2);
  });

  it('imports players with a blank email column', async () => {
    const res = await request(app)
      .post('/api/import-csv')
      .attach('csv', buf('Alice Smith,\nBob Jones,bob@example.com'), 'p.csv');
    expect(res.status).toBe(200);
    expect(res.body.added).toBe(2);
    const alice = res.body.players.find(p => p.name === 'Alice Smith');
    expect(alice.email).toBeNull();
  });

  it('imports players with no email column at all', async () => {
    const res = await request(app)
      .post('/api/import-csv')
      .attach('csv', buf('Alice Smith\nBob Jones'), 'p.csv');
    expect(res.status).toBe(200);
    expect(res.body.added).toBe(2);
    expect(res.body.players.every(p => p.email === null)).toBe(true);
  });

  it('assigns a unique card to each imported player', async () => {
    const res = await request(app)
      .post('/api/import-csv')
      .attach('csv', buf('Alice,a@x.com\nBob,b@x.com\nCarol,c@x.com'), 'p.csv');
    const cards = res.body.players.map(p => p.card);
    expect(new Set(cards).size).toBe(3);
  });

  it('sets source to csv and status to assigned', async () => {
    const res = await request(app)
      .post('/api/import-csv')
      .attach('csv', buf('Alice,alice@example.com'), 'p.csv');
    expect(res.body.players[0].source).toBe('csv');
    expect(res.body.players[0].status).toBe('assigned');
  });

  it('skips a player already in the system matched by email', async () => {
    seedPlayers([makePlayer({ id: '1', email: 'alice@example.com', card: 'BINGO_001.jpg' })]);
    const res = await request(app)
      .post('/api/import-csv')
      .attach('csv', buf('Alice Smith,alice@example.com\nBob Jones,bob@example.com'), 'p.csv');
    expect(res.body.added).toBe(1);
    expect(res.body.skipped).toBe(1);
  });

  it('skips a player already in the system matched by name when no email', async () => {
    seedPlayers([makePlayer({ id: '1', name: 'Alice Smith', email: null, card: 'BINGO_001.jpg' })]);
    const res = await request(app)
      .post('/api/import-csv')
      .attach('csv', buf('Alice Smith,'), 'p.csv');
    expect(res.body.added).toBe(0);
    expect(res.body.skipped).toBe(1);
  });

  it('returns 400 when no file is uploaded', async () => {
    const res = await request(app).post('/api/import-csv');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/no file/i);
  });

  it('returns 400 for an empty CSV file', async () => {
    const res = await request(app)
      .post('/api/import-csv')
      .attach('csv', buf(''), 'p.csv');
    expect(res.status).toBe(400);
  });

  it('returns 409 when cards run out mid-import', async () => {
    const existingPlayers = allCards().map((card, i) =>
      makePlayer({ id: `e${i}`, email: `e${i}@x.com`, card })
    );
    seedPlayers(existingPlayers);

    const res = await request(app)
      .post('/api/import-csv')
      .attach('csv', buf('Extra,extra@x.com'), 'p.csv');
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/ran out/i);
  });
});

// ─── POST /api/players (walk-in) ─────────────────────────────────────────────

describe('POST /api/players', () => {
  it('adds a walk-in with name only', async () => {
    const res = await request(app)
      .post('/api/players')
      .send({ name: 'John Doe' });
    expect(res.status).toBe(201);
    expect(res.body.name).toBe('John Doe');
    expect(res.body.email).toBeNull();
    expect(res.body.card).toBeTruthy();
  });

  it('adds a walk-in with name and email', async () => {
    const res = await request(app)
      .post('/api/players')
      .send({ name: 'Jane Doe', email: 'jane@example.com' });
    expect(res.status).toBe(201);
    expect(res.body.email).toBe('jane@example.com');
  });

  it('trims whitespace from name', async () => {
    const res = await request(app)
      .post('/api/players')
      .send({ name: '  John Doe  ' });
    expect(res.body.name).toBe('John Doe');
  });

  it('sets status to checked_in and source to walkin', async () => {
    const res = await request(app)
      .post('/api/players')
      .send({ name: 'Walk In' });
    expect(res.body.status).toBe('checked_in');
    expect(res.body.source).toBe('walkin');
  });

  it('returns 400 when name is missing', async () => {
    const res = await request(app)
      .post('/api/players')
      .send({ email: 'noname@example.com' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/name/i);
  });

  it('returns 400 when name is blank whitespace', async () => {
    const res = await request(app)
      .post('/api/players')
      .send({ name: '   ' });
    expect(res.status).toBe(400);
  });

  it('returns 409 when all cards are taken', async () => {
    const existingPlayers = allCards().map((card, i) =>
      makePlayer({ id: `e${i}`, email: `e${i}@x.com`, card })
    );
    seedPlayers(existingPlayers);

    const res = await request(app)
      .post('/api/players')
      .send({ name: 'Late Arrival' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/no cards/i);
  });
});

// ─── PATCH /api/players/:id/checkin ──────────────────────────────────────────

describe('PATCH /api/players/:id/checkin', () => {
  it('changes status to checked_in', async () => {
    seedPlayers([makePlayer({ id: 'p1', status: 'assigned', card: 'BINGO_001.jpg' })]);
    const res = await request(app).patch('/api/players/p1/checkin');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('checked_in');
  });

  it('sets a checkedInAt timestamp', async () => {
    const before = Date.now();
    seedPlayers([makePlayer({ id: 'p1', card: 'BINGO_001.jpg' })]);
    const res = await request(app).patch('/api/players/p1/checkin');
    expect(new Date(res.body.checkedInAt).getTime()).toBeGreaterThanOrEqual(before);
  });

  it('persists the status change', async () => {
    seedPlayers([makePlayer({ id: 'p1', status: 'assigned', card: 'BINGO_001.jpg' })]);
    await request(app).patch('/api/players/p1/checkin');
    const list = await request(app).get('/api/players');
    expect(list.body[0].status).toBe('checked_in');
  });

  it('returns 404 for an unknown id', async () => {
    const res = await request(app).patch('/api/players/nobody/checkin');
    expect(res.status).toBe(404);
  });
});

// ─── PATCH /api/players/:id ───────────────────────────────────────────────────

describe('PATCH /api/players/:id', () => {
  it('updates the player name', async () => {
    seedPlayers([makePlayer({ id: 'p1', name: 'Old Name', card: 'BINGO_001.jpg' })]);
    const res = await request(app)
      .patch('/api/players/p1')
      .send({ name: 'New Name' });
    expect(res.status).toBe(200);
    expect(res.body.name).toBe('New Name');
  });

  it('updates the player email', async () => {
    seedPlayers([makePlayer({ id: 'p1', email: 'old@x.com', card: 'BINGO_001.jpg' })]);
    const res = await request(app)
      .patch('/api/players/p1')
      .send({ email: 'new@x.com' });
    expect(res.body.email).toBe('new@x.com');
  });

  it('clears email when an empty string is sent', async () => {
    seedPlayers([makePlayer({ id: 'p1', email: 'has@email.com', card: 'BINGO_001.jpg' })]);
    const res = await request(app)
      .patch('/api/players/p1')
      .send({ email: '' });
    expect(res.body.email).toBeNull();
  });

  it('does not change fields that are not sent', async () => {
    seedPlayers([makePlayer({ id: 'p1', name: 'Alice', email: 'alice@x.com', card: 'BINGO_001.jpg' })]);
    const res = await request(app)
      .patch('/api/players/p1')
      .send({ name: 'Alicia' });
    expect(res.body.email).toBe('alice@x.com');
  });

  it('returns 404 for an unknown id', async () => {
    const res = await request(app)
      .patch('/api/players/ghost')
      .send({ name: 'Ghost' });
    expect(res.status).toBe(404);
  });
});

// ─── DELETE /api/players/:id ──────────────────────────────────────────────────

describe('DELETE /api/players/:id', () => {
  it('removes the player', async () => {
    seedPlayers([makePlayer({ id: 'p1', card: 'BINGO_001.jpg' })]);
    const res = await request(app).delete('/api/players/p1');
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    const list = await request(app).get('/api/players');
    expect(list.body).toHaveLength(0);
  });

  it('frees the card — remaining count goes back up', async () => {
    seedPlayers([makePlayer({ id: 'p1', card: 'BINGO_001.jpg' })]);
    await request(app).delete('/api/players/p1');
    const stats = await request(app).get('/api/stats');
    expect(stats.body.remaining).toBe(10);
  });

  it('does not remove other players', async () => {
    seedPlayers([
      makePlayer({ id: 'p1', card: 'BINGO_001.jpg' }),
      makePlayer({ id: 'p2', name: 'Bob', card: 'BINGO_002.jpg' }),
    ]);
    await request(app).delete('/api/players/p1');
    const list = await request(app).get('/api/players');
    expect(list.body).toHaveLength(1);
    expect(list.body[0].name).toBe('Bob');
  });

  it('returns 404 for an unknown id', async () => {
    const res = await request(app).delete('/api/players/nobody');
    expect(res.status).toBe(404);
  });
});

// ─── GET /api/template ────────────────────────────────────────────────────────

describe('GET /api/template', () => {
  it('returns the template from loadRawTemplate', async () => {
    const res = await request(app).get('/api/template');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ subject: 'Test Subject', body: 'Hello {firstName}' });
  });

  it('returns 503 when loadRawTemplate throws', async () => {
    mailer.loadRawTemplate.mockImplementationOnce(() => { throw new Error('No config'); });
    const res = await request(app).get('/api/template');
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/no config/i);
  });
});

// ─── POST /api/template ───────────────────────────────────────────────────────

describe('POST /api/template', () => {
  it('saves a plain text template', async () => {
    const res = await request(app)
      .post('/api/template')
      .send({ subject: 'Your card', body: 'Hi {firstName}!', htmlBody: null });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(mailer.saveTemplate).toHaveBeenCalledWith({
      subject: 'Your card',
      body: 'Hi {firstName}!',
      htmlBody: null,
    });
  });

  it('saves an HTML template', async () => {
    const res = await request(app)
      .post('/api/template')
      .send({ subject: 'HTML', body: '', htmlBody: '<p>Hello {firstName}</p>' });
    expect(res.status).toBe(200);
    expect(mailer.saveTemplate).toHaveBeenCalledWith(
      expect.objectContaining({ htmlBody: '<p>Hello {firstName}</p>' })
    );
  });

  it('trims whitespace from the subject', async () => {
    await request(app)
      .post('/api/template')
      .send({ subject: '  Trimmed  ', body: 'Body' });
    expect(mailer.saveTemplate).toHaveBeenCalledWith(
      expect.objectContaining({ subject: 'Trimmed' })
    );
  });

  it('returns 400 when subject is missing', async () => {
    const res = await request(app)
      .post('/api/template')
      .send({ body: 'Hello' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/subject/i);
  });

  it('returns 400 when subject is blank whitespace', async () => {
    const res = await request(app)
      .post('/api/template')
      .send({ subject: '   ', body: 'Hello' });
    expect(res.status).toBe(400);
  });

  it('returns 400 when both body and htmlBody are absent', async () => {
    const res = await request(app)
      .post('/api/template')
      .send({ subject: 'Test' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/body/i);
  });
});

// ─── POST /api/send-all ───────────────────────────────────────────────────────

describe('POST /api/send-all', () => {
  it('returns pending recipients in preview mode (no confirmed flag)', async () => {
    seedPlayers([
      makePlayer({ id: 'p1', name: 'Alice', email: 'alice@x.com', card: 'BINGO_001.jpg' }),
      makePlayer({ id: 'p2', name: 'Bob', email: 'bob@x.com', card: 'BINGO_002.jpg' }),
    ]);
    const res = await request(app).post('/api/send-all').send({});
    expect(res.status).toBe(200);
    expect(res.body.pending).toHaveLength(2);
    expect(res.body.pending[0]).toMatchObject({ name: 'Alice', email: 'alice@x.com' });
  });

  it('excludes players without email from the pending list', async () => {
    seedPlayers([
      makePlayer({ id: 'p1', email: 'alice@x.com', card: 'BINGO_001.jpg' }),
      makePlayer({ id: 'p2', name: 'No Email', email: null, card: 'BINGO_002.jpg' }),
    ]);
    const res = await request(app).post('/api/send-all').send({});
    expect(res.body.pending).toHaveLength(1);
    expect(res.body.pending[0].email).toBe('alice@x.com');
  });

  it('excludes already-sent players from the pending list', async () => {
    seedPlayers([
      makePlayer({ id: 'p1', email: 'sent@x.com', card: 'BINGO_001.jpg', emailSentAt: new Date().toISOString() }),
      makePlayer({ id: 'p2', email: 'unsent@x.com', card: 'BINGO_002.jpg' }),
    ]);
    const res = await request(app).post('/api/send-all').send({});
    expect(res.body.pending).toHaveLength(1);
    expect(res.body.pending[0].email).toBe('unsent@x.com');
  });

  it('sends to all pending players and marks them as sent', async () => {
    seedPlayers([
      makePlayer({ id: 'p1', name: 'Alice', email: 'alice@x.com', card: 'BINGO_001.jpg' }),
      makePlayer({ id: 'p2', name: 'Bob', email: 'bob@x.com', card: 'BINGO_002.jpg' }),
    ]);
    const res = await request(app).post('/api/send-all').send({ confirmed: true });
    expect(res.status).toBe(200);
    expect(res.body.results).toHaveLength(2);
    expect(res.body.results.every(r => r.ok)).toBe(true);
    expect(mailer.sendCard).toHaveBeenCalledTimes(2);

    const list = await request(app).get('/api/players');
    expect(list.body.every(p => p.emailSentAt)).toBe(true);
  });

  it('passes the correct card path to sendCard', async () => {
    seedPlayers([makePlayer({ id: 'p1', email: 'alice@x.com', card: 'BINGO_005.jpg' })]);
    await request(app).post('/api/send-all').send({ confirmed: true });
    expect(mailer.sendCard).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'p1' }),
      expect.stringContaining('BINGO_005.jpg')
    );
  });

  it('records individual send failures without stopping the rest', async () => {
    seedPlayers([
      makePlayer({ id: 'p1', email: 'alice@x.com', card: 'BINGO_001.jpg' }),
      makePlayer({ id: 'p2', email: 'bob@x.com', card: 'BINGO_002.jpg' }),
    ]);
    mailer.sendCard
      .mockImplementationOnce(() => {})
      .mockImplementationOnce(() => { throw new Error('Mail.app timed out'); });

    const res = await request(app).post('/api/send-all').send({ confirmed: true });
    expect(res.body.results[0].ok).toBe(true);
    expect(res.body.results[1].ok).toBe(false);
    expect(res.body.results[1].error).toBe('Mail.app timed out');
  });

  it('returns an empty results list when everyone is already sent', async () => {
    seedPlayers([
      makePlayer({ id: 'p1', email: 'alice@x.com', card: 'BINGO_001.jpg', emailSentAt: new Date().toISOString() }),
    ]);
    const res = await request(app).post('/api/send-all').send({ confirmed: true });
    expect(res.body.results).toHaveLength(0);
  });

  it('returns 503 when config is not set up', async () => {
    mailer.loadConfig.mockImplementationOnce(() => { throw new Error('Config missing'); });
    const res = await request(app).post('/api/send-all').send({});
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/config missing/i);
  });
});

// ─── POST /api/players/:id/send ───────────────────────────────────────────────

describe('POST /api/players/:id/send', () => {
  it('sends the card and marks the player as sent', async () => {
    seedPlayers([makePlayer({ id: 'p1', email: 'alice@x.com', card: 'BINGO_001.jpg' })]);
    const res = await request(app).post('/api/players/p1/send');
    expect(res.status).toBe(200);
    expect(res.body.emailSentAt).toBeTruthy();
    expect(mailer.sendCard).toHaveBeenCalledTimes(1);
  });

  it('passes the correct player and card path to sendCard', async () => {
    seedPlayers([makePlayer({ id: 'p1', email: 'alice@x.com', card: 'BINGO_003.jpg' })]);
    await request(app).post('/api/players/p1/send');
    expect(mailer.sendCard).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'p1' }),
      expect.stringContaining('BINGO_003.jpg')
    );
  });

  it('persists the emailSentAt timestamp to the data file', async () => {
    seedPlayers([makePlayer({ id: 'p1', email: 'alice@x.com', card: 'BINGO_001.jpg' })]);
    await request(app).post('/api/players/p1/send');
    const list = await request(app).get('/api/players');
    expect(list.body[0].emailSentAt).toBeTruthy();
  });

  it('returns 404 for an unknown player', async () => {
    const res = await request(app).post('/api/players/ghost/send');
    expect(res.status).toBe(404);
  });

  it('returns 400 when the player has no email address', async () => {
    seedPlayers([makePlayer({ id: 'p1', email: null, card: 'BINGO_001.jpg' })]);
    const res = await request(app).post('/api/players/p1/send');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/email/i);
  });

  it('returns 503 when config is not set up', async () => {
    seedPlayers([makePlayer({ id: 'p1', email: 'alice@x.com', card: 'BINGO_001.jpg' })]);
    mailer.loadConfig.mockImplementationOnce(() => { throw new Error('No config'); });
    const res = await request(app).post('/api/players/p1/send');
    expect(res.status).toBe(503);
  });

  it('returns 500 when sendCard throws', async () => {
    seedPlayers([makePlayer({ id: 'p1', email: 'alice@x.com', card: 'BINGO_001.jpg' })]);
    mailer.sendCard.mockImplementationOnce(() => { throw new Error('osascript failed'); });
    const res = await request(app).post('/api/players/p1/send');
    expect(res.status).toBe(500);
    expect(res.body.error).toBe('osascript failed');
  });

  it('does not set emailSentAt when sendCard fails', async () => {
    seedPlayers([makePlayer({ id: 'p1', email: 'alice@x.com', card: 'BINGO_001.jpg' })]);
    mailer.sendCard.mockImplementationOnce(() => { throw new Error('failed'); });
    await request(app).post('/api/players/p1/send');
    const list = await request(app).get('/api/players');
    expect(list.body[0].emailSentAt).toBeUndefined();
  });
});
