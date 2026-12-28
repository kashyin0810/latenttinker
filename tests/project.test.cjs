const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(ROOT, name), 'utf8');
const I18N = require('../src/i18n.js');

test('English and Chinese dictionaries have the same non-empty keys', () => {
  const en = Object.keys(I18N.en).sort();
  const zh = Object.keys(I18N.zh).sort();
  assert.deepEqual(en, zh);
  for (const lang of ['en', 'zh']) {
    for (const key of en) {
      assert.ok(typeof I18N[lang][key] === 'string' && I18N[lang][key].trim().length > 0, `${lang}.${key}`);
    }
  }
});

test('every data-i18n key in index.html exists', () => {
  const html = read('index.html');
  const keys = [...html.matchAll(/data-i18n-aria="([^"]+)"/g)].map((m) => m[1])
    .concat([...html.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]));
  const missing = [...new Set(keys.filter((key) => !(key in I18N.en)))];
  assert.deepEqual(missing, []);
});

test('all UI ids used by app.js exist in the page', () => {
  const html = read('index.html');
  const js = read('src/app.js');
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const refs = [...js.matchAll(/\$\('([^']+)'\)/g)].map((m) => m[1]);
  const missing = [...new Set(refs.filter((id) => !ids.has(id)))];
  assert.deepEqual(missing, []);
});

test('script and font references resolve to files', () => {
  const html = read('index.html');
  const css = read('styles.css');
  const fontCss = read('assets/fonts-inline.css');
  const sources = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(sources, ['src/core.js', 'src/i18n.js', 'src/app.js']);
  for (const rel of sources.concat(['styles.css'])) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), rel);
  }
  assert.ok((fontCss.match(/@font-face/g) || []).length === 4);
  assert.ok(fontCss.includes('data:font/woff2;base64,'));
  assert.ok(html.includes('assets/fonts-inline.css'));
  for (const font of ['space-grotesk-500.woff2', 'space-grotesk-700.woff2', 'ibm-plex-mono-400.woff2', 'ibm-plex-mono-500.woff2']) {
    assert.ok(fs.existsSync(path.join(ROOT, 'assets', 'fonts', font)), font);
  }
  assert.ok(!/url\(["']?https?:/.test(css), 'fonts and images must remain local');
});

test('dynamic translation keys in app.js exist', () => {
  const js = read('src/app.js');
  const keys = [...js.matchAll(/\bt\('([^']+)'/g)].map((m) => m[1]);
  for (const status of ['untrained', 'training', 'paused', 'ready', 'planning', 'success', 'failed']) {
    keys.push(`status.${status}`);
  }
  const missing = [...new Set(keys.filter((key) => !(key in I18N.en)))];
  assert.deepEqual(missing, []);
});

test('licence and package metadata are present', () => {
  assert.ok(fs.existsSync(path.join(ROOT, 'LICENSE')));
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.name, 'latenttinker');
  assert.equal(pkg.license, 'MIT');
  assert.equal(pkg.dependencies, undefined);
  assert.ok(pkg.files.includes('index.html'));
});
