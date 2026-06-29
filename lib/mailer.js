const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const configPath = process.env.BINGO_CONFIG_PATH || path.join(__dirname, '..', 'scripts', 'share-config.js');
const templateFile = process.env.BINGO_TEMPLATE_FILE || path.join(__dirname, '..', 'data', 'email-template.json');

function loadConfig() {
  if (!fs.existsSync(configPath)) {
    throw new Error('scripts/share-config.js not found — copy share-config.example.js and fill in your details.');
  }
  delete require.cache[require.resolve(configPath)];
  return require(configPath);
}

// Returns { subject, body, useHtml } with {firstName} already substituted
function resolveTemplate(firstName) {
  // Saved template in data/ takes priority over share-config.js
  if (fs.existsSync(templateFile)) {
    const t = JSON.parse(fs.readFileSync(templateFile, 'utf8'));
    const replace = str => (str || '').replace(/\{firstName\}/g, firstName);
    const useHtml = !!(t.htmlBody && t.htmlBody.trim());
    return {
      subject: replace(t.subject),
      body: replace(useHtml ? t.htmlBody : t.body),
      useHtml,
    };
  }

  // Fall back to share-config.js
  const config = loadConfig();
  const useHtml = typeof config.htmlBody === 'function';
  return {
    subject: typeof config.subject === 'function' ? config.subject(firstName) : config.subject,
    body: useHtml ? config.htmlBody(firstName) : config.body(firstName),
    useHtml,
  };
}

// Returns the raw template with {firstName} as literal placeholder — for the editor UI
function loadRawTemplate() {
  if (fs.existsSync(templateFile)) {
    return JSON.parse(fs.readFileSync(templateFile, 'utf8'));
  }

  try {
    const config = loadConfig();
    const PLACEHOLDER = '{firstName}';
    return {
      subject: typeof config.subject === 'function' ? config.subject(PLACEHOLDER) : config.subject,
      body: config.body ? config.body(PLACEHOLDER) : '',
      htmlBody: config.htmlBody ? config.htmlBody(PLACEHOLDER) : null,
    };
  } catch {
    return { subject: '', body: '', htmlBody: null };
  }
}

function saveTemplate(template) {
  fs.writeFileSync(templateFile, JSON.stringify(template, null, 2));
}

function appleScriptString(str) {
  return str.split('\n')
    .map(line => `"${line.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`)
    .join(' & return & ');
}

function sendCard(player, cardPath, { draft = false } = {}) {
  const firstName = player.name.split(' ')[0];
  const { subject, body, useHtml } = resolveTemplate(firstName);
  const contentKey = useHtml ? 'html content' : 'content';

  const cardBasename = path.basename(cardPath, path.extname(cardPath));
  const zipPath = path.join(os.tmpdir(), `${cardBasename}-${Date.now()}.zip`);
  execFileSync('zip', ['-j', zipPath, cardPath], { stdio: 'pipe' });

  const subjectLiteral = `"${subject.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const bodyLiteral = appleScriptString(body);
  const emailLiteral = `"${player.email.replace(/"/g, '\\"')}"`;
  const zipLiteral = `"${zipPath.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const sendLine = draft ? '' : '\n        send newMessage';

  const script = `tell application "Mail"
  set msgBody to ${bodyLiteral}
  set newMessage to make new outgoing message with properties {subject:${subjectLiteral}, ${contentKey}:msgBody, visible:false}
  tell newMessage
    make new to recipient with properties {address:${emailLiteral}}
    make new attachment with properties {file name:POSIX file ${zipLiteral}}${sendLine}
  end tell
end tell`;

  const tmpFile = path.join(os.tmpdir(), `bingo-mail-${Date.now()}.applescript`);
  try {
    fs.writeFileSync(tmpFile, script, 'utf8');
    execFileSync('osascript', [tmpFile], { stdio: 'pipe' });
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
  }
}

module.exports = { sendCard, loadConfig, loadRawTemplate, saveTemplate, appleScriptString, resolveTemplate };
