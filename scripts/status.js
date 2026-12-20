'use strict';
/* Stav zdrojů a poslední běhy. Zapisuje site/data/status.json, aplikace z něj ukazuje, kdy se který zdroj naposledy povedl. */
const fs = require('fs');
const path = require('path');
const FILE = path.join(__dirname, '..', 'site', 'data', 'status.json');

function load() {
  try { const s = JSON.parse(fs.readFileSync(FILE, 'utf8')); s.sources = s.sources || {}; s.runs = s.runs || []; return s; }
  catch (e) { return { sources: {}, runs: [] }; }
}
function save(s) { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(s)); }

/* zdroj: key = ros | ares | ruian | ai; ok = povedlo se; info = čísla a poznámka */
function source(key, ok, info) {
  const s = load(), now = new Date().toISOString();
  const cur = s.sources[key] || {};
  s.sources[key] = Object.assign({}, cur, info || {}, { lastTry: now, ok: !!ok, lastOk: ok ? now : (cur.lastOk || null) });
  save(s);
}
/* záznam běhu (posledních 30) */
function run(info) {
  const s = load();
  s.runs.unshift(Object.assign({ at: new Date().toISOString(), runId: process.env.GITHUB_RUN_ID || '' }, info));
  s.runs = s.runs.slice(0, 30); s.updated = new Date().toISOString();
  save(s);
}
module.exports = { source, run, load };
