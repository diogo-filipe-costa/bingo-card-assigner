# Bingo Card Assigner

A local web app that assigns game cards to event attendees, tracks check-ins, and sends cards by email. Built for a virtual bingo event, but designed to work for any card-assignment game.

---

## Contents

- [What it does](#what-it-does)
- [What it does not do](#what-it-does-not-do)
- [Tech stack](#tech-stack)
- [Setup](#setup)
- [Running the app](#running-the-app)
- [Features](#features)
  - [Importing players from a CSV](#importing-players-from-a-csv)
  - [Adding walk-ins on the day](#adding-walk-ins-on-the-day)
  - [Check-ins](#check-ins)
  - [Editing player details](#editing-player-details)
  - [Removing a player](#removing-a-player)
  - [Editing the email template](#editing-the-email-template)
  - [Sending cards by email](#sending-cards-by-email)
  - [Stats bar](#stats-bar)
  - [Search and filters](#search-and-filters)
- [Command-line sending (alternative to the UI)](#command-line-sending-alternative-to-the-ui)
- [Files and data](#files-and-data)
- [Reusing for a future event](#reusing-for-a-future-event)

---

## What it does

- Imports attendees from a CSV file
- Assigns each player a random card from the `cards/` folder — no two players get the same card
- Tracks player status: **Assigned** (has a card, not yet confirmed on the call) or **Checked In** (confirmed present)
- Handles walk-ins on the day — add them by name, they get a card immediately
- Sends each player their card as an email attachment via macOS Mail.app, either one at a time or in bulk
- Lets you edit the email subject and body in the browser before sending, with a live preview
- Keeps a persistent record of all assignments, check-ins, and emails sent

---

## What it does not do

| Limitation | Notes |
|---|---|
| Email sending requires macOS | The current email integration uses macOS Mail.app and AppleScript. Supporting other operating systems or other sending methods (Slack, SMTP, etc.) would require additional implementation. |
| macOS Mail.app must have an account configured | The app sends via whichever account is set up in Mail.app. If Mail.app has no account, sending will fail. |
| Walk-ins without an email cannot be emailed from the app | Their card will need to be shared manually (e.g. Slack DM, screen share). Alternatively, add their email via the Edit button and send from the app. |
| Does not sync with Google Calendar or any other calendar | Build your attendee list manually and import it as a CSV. |
| Does not generate or design bingo cards | Card images must be provided in the `cards/` folder. |
| Does not support more players than available cards | Maximum players equals the number of card images in `cards/`. |

---

## Tech stack

| Layer | Technology |
|---|---|
| Server | Node.js + Express |
| Frontend | Plain HTML, CSS, JavaScript — no framework, no build step |
| File uploads | multer |
| Email sending | macOS Mail.app via AppleScript (`osascript`) |
| Card attachment | macOS `zip` (built-in) |
| Data storage | JSON file (`data/assignments.json`) — no database |
| Player IDs | uuid |

---

## Setup

### Requirements

- macOS (required for email sending)
- Node.js 18 or later
- macOS Mail.app configured with your email account

### 1. Install dependencies

```bash
npm install
```

### 2. Add your card images

Drop your card image files into the `cards/` folder. The filenames become the card identifiers shown in the UI.

```
cards/
  BINGO_100.jpg
  BINGO_101.jpg
  ...
```

Supported formats: `.jpg`, `.jpeg`, `.png`, `.gif`, `.webp`

The `cards/` folder is gitignored — images are never committed to the repo.

### 3. Configure the email sender

Copy the example config and fill in your details:

```bash
cp scripts/share-config.example.js scripts/share-config.js
```

Open `scripts/share-config.js` and set:

- `testEmail` — your own email address, used when running `--test` mode
- `subject` — the email subject (can be a plain string or a function receiving `firstName`)
- `body` — the plain text email body (function receiving `firstName`)
- `htmlBody` — optional HTML email body (function receiving `firstName`); if set, takes priority over `body`

The email template can also be edited at any time from the browser UI without touching this file — see [Editing the email template](#editing-the-email-template).

`scripts/share-config.js` is gitignored and never committed.

---

## Running the app

```bash
npm start
```

Then open [http://localhost:3000](http://localhost:3000) in your browser.

To restart automatically when files change (development):

```bash
npm run dev
```

---

## Features

### Importing players from a CSV

Click **Import CSV** in the app and select your `.csv` file. Each player in the file gets a card assigned immediately.

#### CSV format

The file must have two columns: `name` and `email`. One player per line.

```
name,email
Alice Smith,alice@example.com
Bob Jones,bob@example.com
Carol White,carol@example.com
```

**Header row** — optional. If the first line starts with `name` (case-insensitive), it is treated as a header and skipped.

**Email column** — optional per row. If a player has no email yet, leave it blank:

```
name,email
Alice Smith,alice@example.com
Bob Jones,
Carol White,carol@example.com
```

Players without an email get a card assigned but cannot be sent it from the app. You can add their email later by editing their record.

**Column order** — name must be first, email second. No other column arrangements are supported.

**Encoding** — save the file as UTF-8. Most spreadsheet apps (Google Sheets, Excel, Numbers) let you choose this when exporting as CSV.

#### Building your list

The simplest approach is to maintain a spreadsheet with a name column and an email column, then export it as CSV when you're ready to import.

If your attendee list comes from a Google Calendar invite, Google only shows RSVP status to the event organiser. If you're not the organiser, ask them to share the list, or build it manually from whatever source you have (email threads, Slack confirmations, a shared doc).

#### Re-importing

You can import the same file again or import additional files as more people confirm. The app skips anyone already in the system:
- If the row has an email, it checks for a matching email.
- If the row has no email, it checks for a matching name.

Duplicates are skipped silently — the import summary tells you how many were added vs skipped.

---

### Adding walk-ins on the day

Walk-ins are people who show up without having been pre-assigned a card.

1. Click **+ Add Walk-in**
2. Enter their name (required) and email (optional)
3. A card is assigned immediately and they are marked **Checked In**

Walk-ins without an email address get a card but cannot receive it by email from the app. You can add their email later by editing their record.

---

### Check-ins

Players imported from a calendar or CSV start with status **Assigned** — they have a card but have not yet been confirmed as present.

When a player joins the event, click **Check In** on their row. Their status changes to **Checked In**.

This gives you a live count of who is actually on the call vs who accepted the invite but hasn't shown up. If you run short on unassigned cards, assigned-but-not-checked-in players are candidates to free up.

---

### Editing player details

Click **Edit** on any player row to update their name or email. Changes are saved immediately.

This is useful for:
- Adding an email to a walk-in added without one
- Correcting a name typo
- Updating an email address

---

### Removing a player

Click **Remove** on a player row. This frees their card back into the available pool. There is a confirmation prompt before the deletion happens.

---

### Editing the email template

Click **✏ Edit Template** in the actions bar. The modal shows the current template loaded from `scripts/share-config.js` (or a previously saved version).

**Plain Text mode** — body is a simple text block. Suitable for straightforward emails.

**HTML mode** — body is written in HTML. A live preview panel on the right shows how the email will render, updated as you type.

In both modes:
- Use `{firstName}` anywhere in the subject or body — it is replaced with each player's first name when the email is sent
- The preview substitutes `{firstName}` with "Alex" so you can see what it looks like

Click **Save Template** to save. The saved template is stored in `data/email-template.json` and takes effect immediately for all subsequent sends. It persists across server restarts.

To revert to the original template from `scripts/share-config.js`, delete `data/email-template.json`.

---

### Sending cards by email

Cards are sent as `.zip` file attachments (containing the card image). Zip files arrive as downloadable files rather than images rendered inline, which works better on mobile.

**Send to everyone (bulk)**

1. Click **✉ Send All Cards**
2. A confirmation modal lists every player who has an email and has not yet been sent a card
3. Type `YES` and click **Send**
4. The app sends each card in sequence and marks each player with a **Sent** badge

Players without an email address, and anyone already marked Sent, are skipped automatically.

**Send to one player**

Click **✉ Send** on an individual player row. A simple confirmation prompt appears before the email is sent. Useful for walk-ins added after the bulk send.

**Requirements for sending:**
- macOS Mail.app must be open and have your sending account configured
- `scripts/share-config.js` must exist (or a template must be saved via the UI)
- The player must have an email address

---

### Stats bar

The bar at the top of the app shows live counts:

| Stat | What it means |
|---|---|
| Assigned | Total players in the system (all statuses) |
| Checked In | Players confirmed present on the call |
| Emails Sent | Players who have been sent their card by email |
| Cards Remaining | Cards not yet assigned to anyone |
| Total Cards | Total card images in the `cards/` folder |

---

### Search and filters

**Search** — the search box filters the player list by name or email as you type.

**Filter tabs:**

| Tab | Shows |
|---|---|
| All | Everyone |
| Assigned | Players not yet checked in |
| Checked In | Players confirmed on the call |
| Walk-ins | Players added manually on the day |

---

## Command-line sending (alternative to the UI)

A standalone script is available for sending from the terminal. Useful if you prefer the command line or want to create drafts in Mail.app before committing to a send.

```bash
# Create drafts for all players (review in Mail.app before sending)
node scripts/share-cards.js

# Create a draft for your own email only (for testing)
node scripts/share-cards.js --test

# Create a draft for one specific person
node scripts/share-cards.js --to alice@example.com

# Send to all players immediately (asks for YES confirmation)
node scripts/share-cards.js --send

# Send to your own email only
node scripts/share-cards.js --send --test
```

The script reads from `data/assignments.json` and uses the same template and email logic as the in-app send. It does not update the `emailSentAt` timestamp in the assignments file — use the UI send buttons if you want the Sent badge to be tracked.

---

## Files and data

### What is committed to git

| File | Purpose |
|---|---|
| `server.js` | Express server and API |
| `public/index.html` | Web UI |
| `lib/mailer.js` | Email sending logic |
| `scripts/share-cards.js` | Command-line sending script |
| `scripts/share-config.example.js` | Template for email config (no real data) |
| `package.json` | Node dependencies |
| `README.md` | This file |

### What is gitignored (never committed)

| File / folder | Why |
|---|---|
| `cards/` | Card images — drop in your own per event |
| `data/assignments.json` | Live player data — contains names and emails |
| `data/email-template.json` | Saved email template edits |
| `scripts/share-config.js` | Your email address and message content |
| `node_modules/` | Installed packages |

---

## Reusing for a future event

1. Delete `data/assignments.json` — clears all player assignments
2. Delete `data/email-template.json` (if it exists) — resets the template to `share-config.js`
3. Replace the contents of `cards/` with the new event's card images
4. Update `scripts/share-config.js` with the new event details and email template
5. Run `npm start` and import the new attendee list
