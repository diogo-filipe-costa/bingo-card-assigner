#!/usr/bin/env node

/**
 * Share assigned bingo cards via macOS Mail.app.
 *
 * Usage:
 *   node scripts/share-cards.js                  # draft mode, all players
 *   node scripts/share-cards.js --send           # send immediately, all players
 *   node scripts/share-cards.js --test           # draft mode, your email only
 *   node scripts/share-cards.js --send --test    # send immediately, your email only
 *   node scripts/share-cards.js --to alice@yld.com  # single specific player
 */

const fs = require('fs');
const path = require('path');
const { sendCard, loadConfig } = require('../lib/mailer');

// ─── Config ───────────────────────────────────────────────────────────────────

let config;
try {
  config = loadConfig();
} catch (e) {
  console.error(e.message);
  process.exit(1);
}

const TEST_EMAIL = config.testEmail;

// ─── Argument parsing ─────────────────────────────────────────────────────────

const args = process.argv.slice(2);
const shouldSend = args.includes('--send');
const isTest = args.includes('--test');
const toIndex = args.indexOf('--to');
const targetEmail = toIndex !== -1 ? args[toIndex + 1] : null;

// ─── Load assignments ─────────────────────────────────────────────────────────

const dataFile = path.join(__dirname, '..', 'data', 'assignments.json');
if (!fs.existsSync(dataFile)) {
  console.error('No assignments.json found. Run the app and assign cards first.');
  process.exit(1);
}

const { players } = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
const cardsDir = path.resolve(path.join(__dirname, '..', 'cards'));

// ─── Filter players ───────────────────────────────────────────────────────────

let targets = players.filter(p => p.email);

if (targetEmail) {
  targets = targets.filter(p => p.email.toLowerCase() === targetEmail.toLowerCase());
  if (targets.length === 0) {
    console.error(`No player found with email: ${targetEmail}`);
    process.exit(1);
  }
} else if (isTest) {
  targets = targets.filter(p => p.email.toLowerCase() === TEST_EMAIL.toLowerCase());
  if (targets.length === 0) {
    console.error(`Test email ${TEST_EMAIL} not found in assignments. Are you in the player list?`);
    process.exit(1);
  }
}

// ─── Confirm before sending to everyone ──────────────────────────────────────

console.log(`\nMode: ${shouldSend ? 'SEND' : 'DRAFT'}`);
console.log(`Players to process: ${targets.length}`);
targets.forEach(p => console.log(`  • ${p.name} <${p.email}> → ${p.card}`));

if (shouldSend && !isTest && !targetEmail) {
  const readline = require('readline').createInterface({ input: process.stdin, output: process.stdout });
  readline.question('\n⚠️  You are about to SEND to all players. Type YES to confirm: ', answer => {
    readline.close();
    if (answer.trim() !== 'YES') { console.log('Cancelled.'); process.exit(0); }
    run();
  });
} else {
  run();
}

// ─── Main ─────────────────────────────────────────────────────────────────────

function run() {
  let successCount = 0;
  let failCount = 0;

  for (const player of targets) {
    const cardPath = path.join(cardsDir, player.card);

    if (!fs.existsSync(cardPath)) {
      console.error(`  ✗ Card file not found: ${cardPath}`);
      failCount++;
      continue;
    }

    try {
      sendCard(player, cardPath, { draft: !shouldSend });
      console.log(`  ✓ ${shouldSend ? 'Sent' : 'Drafted'}: ${player.name} <${player.email}>`);
      successCount++;
    } catch (err) {
      const stderr = err.stderr ? err.stderr.toString().trim() : err.message;
      console.error(`  ✗ Failed for ${player.name}: ${stderr}`);
      failCount++;
    }
  }

  console.log(`\nDone. ${successCount} ${shouldSend ? 'sent' : 'drafted'}, ${failCount} failed.`);
  if (!shouldSend) console.log('Open Mail.app to review your drafts before sending.');
}
