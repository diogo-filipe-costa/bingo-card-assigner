'use strict';

const os = require('os');
const fs = require('fs');
const path = require('path');

// Isolated temp directory — env vars must be set before requiring mailer.
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bingo-mailer-test-'));
const testTemplateFile = path.join(tmpDir, 'email-template.json');
const testConfigPath = path.join(tmpDir, 'share-config.js');

process.env.BINGO_TEMPLATE_FILE = testTemplateFile;
process.env.BINGO_CONFIG_PATH = testConfigPath;

// Functions are re-required in beforeEach after jest.resetModules() so each
// test gets a fresh module — necessary because loadConfig() uses require()
// internally and Jest's module registry caches it across calls otherwise.
let loadRawTemplate, saveTemplate, appleScriptString, resolveTemplate;

// ─── Helpers ─────────────────────────────────────────────────────────────────

function writeConfig({ subject, body, htmlBody } = {}) {
  const subjectFn = subject || ((firstName) => `Subject for ${firstName}`);
  const bodyFn = body || ((firstName) => `Hello ${firstName}`);
  const lines = [
    'module.exports = {',
    `  testEmail: 'test@example.com',`,
    `  subject: ${subjectFn.toString()},`,
    `  body: ${bodyFn.toString()},`,
  ];
  if (htmlBody) {
    lines.push(`  htmlBody: ${htmlBody.toString()},`);
  }
  lines.push('};');
  fs.writeFileSync(testConfigPath, lines.join('\n'));
}

function clearTemplate() {
  if (fs.existsSync(testTemplateFile)) fs.unlinkSync(testTemplateFile);
}

function clearConfig() {
  if (fs.existsSync(testConfigPath)) fs.unlinkSync(testConfigPath);
}

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  clearTemplate();
  clearConfig();
  jest.resetModules();
  ({ loadRawTemplate, saveTemplate, appleScriptString, resolveTemplate } = require('../lib/mailer'));
});

// ─── appleScriptString ────────────────────────────────────────────────────────

describe('appleScriptString', () => {
  it('wraps a single line in double quotes', () => {
    expect(appleScriptString('Hello world')).toBe('"Hello world"');
  });

  it('joins multiple lines with & return &', () => {
    expect(appleScriptString('Line one\nLine two')).toBe('"Line one" & return & "Line two"');
  });

  it('handles three lines', () => {
    expect(appleScriptString('a\nb\nc')).toBe('"a" & return & "b" & return & "c"');
  });

  it('escapes double quotes inside the string', () => {
    expect(appleScriptString('Say "hi"')).toBe('"Say \\"hi\\""');
  });

  it('escapes backslashes', () => {
    expect(appleScriptString('C:\\path')).toBe('"C:\\\\path"');
  });

  it('escapes both backslashes and quotes in the same string', () => {
    expect(appleScriptString('path\\"value')).toBe('"path\\\\\\"value"');
  });

  it('handles an empty string', () => {
    expect(appleScriptString('')).toBe('""');
  });

  it('passes emoji through without escaping', () => {
    expect(appleScriptString('Hello 🎱')).toBe('"Hello 🎱"');
  });

  it('handles a string with only a newline', () => {
    expect(appleScriptString('\n')).toBe('"" & return & ""');
  });
});

// ─── saveTemplate ─────────────────────────────────────────────────────────────

describe('saveTemplate', () => {
  it('writes the template as JSON', () => {
    saveTemplate({ subject: 'My Subject', body: 'My body', htmlBody: null });
    const saved = JSON.parse(fs.readFileSync(testTemplateFile, 'utf8'));
    expect(saved).toEqual({ subject: 'My Subject', body: 'My body', htmlBody: null });
  });

  it('overwrites an existing template', () => {
    saveTemplate({ subject: 'First', body: 'First body', htmlBody: null });
    saveTemplate({ subject: 'Second', body: 'Second body', htmlBody: null });
    const saved = JSON.parse(fs.readFileSync(testTemplateFile, 'utf8'));
    expect(saved.subject).toBe('Second');
  });

  it('saves an HTML template with body cleared', () => {
    saveTemplate({ subject: 'HTML', body: '', htmlBody: '<p>Hello</p>' });
    const saved = JSON.parse(fs.readFileSync(testTemplateFile, 'utf8'));
    expect(saved.htmlBody).toBe('<p>Hello</p>');
    expect(saved.body).toBe('');
  });

  it('preserves {firstName} placeholders verbatim', () => {
    saveTemplate({ subject: 'Card for {firstName}', body: 'Hi {firstName}!', htmlBody: null });
    const saved = JSON.parse(fs.readFileSync(testTemplateFile, 'utf8'));
    expect(saved.subject).toBe('Card for {firstName}');
    expect(saved.body).toBe('Hi {firstName}!');
  });
});

// ─── loadRawTemplate ──────────────────────────────────────────────────────────

describe('loadRawTemplate', () => {
  it('reads from the saved template file when it exists', () => {
    fs.writeFileSync(testTemplateFile, JSON.stringify({
      subject: 'Saved Subject',
      body: 'Saved body',
      htmlBody: null,
    }));
    expect(loadRawTemplate()).toEqual({ subject: 'Saved Subject', body: 'Saved body', htmlBody: null });
  });

  it('falls back to share-config.js when no saved template exists', () => {
    writeConfig();
    const result = loadRawTemplate();
    expect(result.subject).toBe('Subject for {firstName}');
    expect(result.body).toBe('Hello {firstName}');
    expect(result.htmlBody).toBeNull();
  });

  it('includes htmlBody from config when defined', () => {
    writeConfig({ htmlBody: (firstName) => `<p>Hello ${firstName}</p>` });
    const result = loadRawTemplate();
    expect(result.htmlBody).toBe('<p>Hello {firstName}</p>');
  });

  it('saved template takes priority over share-config.js', () => {
    writeConfig({ subject: () => 'Config subject' });
    fs.writeFileSync(testTemplateFile, JSON.stringify({ subject: 'Saved subject', body: 'Body', htmlBody: null }));
    expect(loadRawTemplate().subject).toBe('Saved subject');
  });

  it('returns empty defaults when neither template file nor config exists', () => {
    expect(loadRawTemplate()).toEqual({ subject: '', body: '', htmlBody: null });
  });

  it('handles a config where subject is a plain string (not a function)', () => {
    fs.writeFileSync(testConfigPath, `module.exports = {
      subject: 'Plain string subject',
      body: (firstName) => \`Hello \${firstName}\`,
    };`);
    const result = loadRawTemplate();
    expect(result.subject).toBe('Plain string subject');
  });
});

// ─── resolveTemplate ──────────────────────────────────────────────────────────

describe('resolveTemplate', () => {
  it('substitutes firstName in a saved plain text template', () => {
    fs.writeFileSync(testTemplateFile, JSON.stringify({
      subject: 'Card for {firstName}',
      body: 'Hi {firstName}, here is your card.',
      htmlBody: null,
    }));
    const result = resolveTemplate('Alice');
    expect(result.subject).toBe('Card for Alice');
    expect(result.body).toBe('Hi Alice, here is your card.');
    expect(result.useHtml).toBe(false);
  });

  it('uses htmlBody from saved template when present and non-empty', () => {
    fs.writeFileSync(testTemplateFile, JSON.stringify({
      subject: 'Subject',
      body: 'ignored',
      htmlBody: '<p>Hello {firstName}!</p>',
    }));
    const result = resolveTemplate('Bob');
    expect(result.body).toBe('<p>Hello Bob!</p>');
    expect(result.useHtml).toBe(true);
  });

  it('uses plain body when htmlBody is present but empty', () => {
    fs.writeFileSync(testTemplateFile, JSON.stringify({
      subject: 'Subject',
      body: 'Plain {firstName}',
      htmlBody: '   ',
    }));
    const result = resolveTemplate('Carol');
    expect(result.body).toBe('Plain Carol');
    expect(result.useHtml).toBe(false);
  });

  it('substitutes multiple occurrences of {firstName}', () => {
    fs.writeFileSync(testTemplateFile, JSON.stringify({
      subject: '{firstName}!',
      body: 'Dear {firstName}, hi {firstName}.',
      htmlBody: null,
    }));
    const result = resolveTemplate('Dana');
    expect(result.subject).toBe('Dana!');
    expect(result.body).toBe('Dear Dana, hi Dana.');
  });

  it('falls back to share-config.js and calls subject/body functions with firstName', () => {
    writeConfig({
      subject: (firstName) => `Card for ${firstName}`,
      body: (firstName) => `Hi ${firstName}`,
    });
    const result = resolveTemplate('Eve');
    expect(result.subject).toBe('Card for Eve');
    expect(result.body).toBe('Hi Eve');
    expect(result.useHtml).toBe(false);
  });

  it('uses htmlBody function from share-config.js when defined', () => {
    writeConfig({ htmlBody: (firstName) => `<b>${firstName}</b>` });
    const result = resolveTemplate('Frank');
    expect(result.body).toBe('<b>Frank</b>');
    expect(result.useHtml).toBe(true);
  });

  it('saved template takes priority over share-config.js', () => {
    writeConfig({ subject: (firstName) => `Config: ${firstName}` });
    fs.writeFileSync(testTemplateFile, JSON.stringify({
      subject: 'Saved: {firstName}',
      body: 'Body for {firstName}',
      htmlBody: null,
    }));
    const result = resolveTemplate('Grace');
    expect(result.subject).toBe('Saved: Grace');
  });

  it('handles a firstName that contains regex special characters safely', () => {
    fs.writeFileSync(testTemplateFile, JSON.stringify({
      subject: 'Hi {firstName}',
      body: 'Dear {firstName}',
      htmlBody: null,
    }));
    const result = resolveTemplate('O\'Brien');
    expect(result.subject).toBe("Hi O'Brien");
    expect(result.body).toBe("Dear O'Brien");
  });
});
