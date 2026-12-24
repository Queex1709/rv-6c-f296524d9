'use strict';
/* Denní synchronizace: stáhne aktuální seznam provozoven (CSV), porovná ho s minulým stavem
   a zapíše site/data/data.json. Spouští ho GitHub Actions (.github/workflows/pages.yml).

   Nastavení (proměnné prostředí):
     SOURCE_URL        adresa CSV (nebo .zip s CSV) se seznamem provozoven
     SOURCE_FILE       místo URL cesta k lokálnímu CSV (pro zkoušku)
     DISTRICTS         které městské části sledovat, výchozí "P1,P2"
     GEOCODE           "0" vypne dohledání souřadnic nových míst (výchozí zapnuto)
     NTFY_TOPIC        téma na ntfy.sh pro oznámení na mobil (volitelné)
     NOTIFY_WEBHOOK_URL  adresa webhooku, kam se pošle JSON {"text": "..."} (volitelné)

   DŮLEŽITÉ: zdroj dat zatím není vyřešený. ČSÚ open data (res_data.csv) obsahují jen sídla, ne provozovny,
   a ARES vrací provozovny jen po jednotlivých IČO. Skript umí zpracovat jakékoli CSV, které má sloupce
   s názvem a adresou provozovny (viz CANDIDATES v site/diff.js). */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const D = require('../site/diff.js');
const G = require('./guards.js');
const S = require('./status.js');

const ROOT = path.join(__dirname, '..');
const FILE = path.join(ROOT, 'site', 'data', 'data.json');
const CACHE = path.join(ROOT, 'state', 'geocache.json');
const WANT = (process.env.DISTRICTS || 'P1,P2').split(',').map((s) => s.trim());

/* Návratový kód 2 = běh byl zablokován pojistkou (neúplný sken nebo podezřele velká změna). Platná data zůstala beze změny; workflow další kroky nespustí. */
const BLOCKED = 2;
function today() { return new Date().toISOString().slice(0, 10); }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function loadText() {
  if (process.env.SOURCE_FILE) return fs.readFileSync(process.env.SOURCE_FILE, 'utf8');
  const url = process.env.SOURCE_URL;
  if (!url) throw new Error('Nastavte SOURCE_URL (adresa CSV) nebo SOURCE_FILE (soubor).');
  const res = await fetch(url, { headers: { 'User-Agent': 'radar-provozoven' } });
  if (!res.ok) throw new Error('Stažení selhalo: HTTP ' + res.status + ' ' + url);
  const buf = Buffer.from(await res.arrayBuffer());
  if (/\.zip(\?|$)/i.test(url)) {
    const tmp = path.join(os.tmpdir(), 'radar-source.zip');
    fs.writeFileSync(tmp, buf);
    return execFileSync('unzip', ['-p', tmp], { maxBuffer: 1024 * 1024 * 1024 }).toString('utf8');
  }
  let text = new TextDecoder('utf-8').decode(buf);
  if (text.indexOf('�') !== -1) text = new TextDecoder('windows-1250').decode(buf);
  return text;
}

async function geocode(p, cache) {
  const q = p.street + ', ' + (p.psc || '') + ' Praha, Czechia';
  if (cache[q]) return cache[q];
  await sleep(1100); /* pravidla Nominatim: max. 1 dotaz za sekundu */
  const url = 'https://nominatim.openstreetmap.org/search?format=json&limit=1&q=' + encodeURIComponent(q);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'radar-provozoven (soukrome pouziti)' } });
    const j = await r.json();
    if (j && j[0]) { cache[q] = { lat: +(+j[0].lat).toFixed(5), lon: +(+j[0].lon).toFixed(5) }; return cache[q]; }
  } catch (e) { /* bez souřadnic */ }
  return null;
}

async function notify(created) {
  const items = created.filter((e) => e.type !== 'zruseno');
  if (!items.length) return;
  const label = { nova: 'Nová provozovna', najemce: 'Změna nájemce' };
  const lines = items.slice(0, 12).map((e) => label[e.type] + ': ' + e.name + ', ' + e.street);
  const text = items.length + ' nových nálezů v Praze 1 a 2\n' + lines.join('\n') + (items.length > 12 ? '\n… a další' : '');
  if (process.env.NTFY_TOPIC) {
    await fetch('https://ntfy.sh/' + encodeURIComponent(process.env.NTFY_TOPIC), { method: 'POST', headers: { Title: 'Radar provozoven' }, body: text })
      .catch((e) => console.log('ntfy selhalo:', e.message));
  }
  if (process.env.NOTIFY_WEBHOOK_URL) {
    await fetch(process.env.NOTIFY_WEBHOOK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: text }) })
      .catch((e) => console.log('webhook selhal:', e.message));
  }
}

(async () => {
  const useAres = process.env.MODE === 'ares';
  let cur = [], aresInfo = null;
  if (!useAres) {
    const text = await loadText();
    const rows = D.parseCsv(text);
    if (!rows.length) throw new Error('Zdroj neobsahuje žádné řádky.');
    const parsed = D.rowsToPremises(rows);
    if (parsed.warnings.length || !parsed.premises.length) {
      console.error('Nalezené sloupce:', Object.keys(rows[0]).join(' | '));
      console.error('Rozpoznáno:', JSON.stringify(parsed.map));
      throw new Error('Nepodařilo se rozpoznat sloupce. ' + parsed.warnings.join(' '));
    }
    cur = parsed.premises.filter((p) => WANT.indexOf(p.dist) !== -1);
    console.log('Načteno ' + rows.length + ' řádků, ' + cur.length + ' v ' + WANT.join('+') + ', přeskočeno ' + parsed.skipped + '.');
    if (!cur.length) throw new Error('Po filtru městských částí nezbylo nic. Zkontrolujte sloupce s PSČ nebo městskou částí.');
  }

  let prev = { premises: {}, events: [], closed: [] };
  if (fs.existsSync(FILE)) {
    const old = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (!old.demo) {
      old.premises.forEach((p) => { prev.premises[p.id] = p; });
      prev.events = old.events || []; prev.closed = old.closed || [];
    }
  }
  if (useAres) {
    const t0 = Date.now();
    try { aresInfo = await require('./ares-scan.js').run(prev, today()); }
    catch (e) { S.source('ares', false, { note: e.message }); S.run({ ok: false, blocked: false, mode: 'ares', note: 'Sken ARES selhal: ' + e.message + ' Předchozí data zůstala beze změny.' }); throw e; }
    cur = aresInfo.cur;
    const h = G.scanHealth({ calls: aresInfo.stats.calls, errors: aresInfo.stats.errors, queued: aresInfo.queued, scanned: aresInfo.scanned, mandatoryQueued: aresInfo.mandatoryQueued, mandatoryDone: aresInfo.mandatoryDone });
    S.source('ros', aresInfo.rosRows > 1000000, { rows: aresInfo.rosRows, note: aresInfo.rosRows > 1000000 ? '' : 'Podezřele málo řádků' });
    S.source('ares', h.ok, { calls: aresInfo.stats.calls, errors: aresInfo.stats.errors, throttled: aresInfo.stats.throttled, scanned: aresInfo.scanned, held: aresInfo.stats.held, minutes: Math.round((Date.now() - t0) / 60000), note: h.problems.join('; ') });
    if (!h.ok) { S.run({ ok: false, blocked: true, mode: 'ares', note: 'Neúplný sken, data nepřepsána: ' + h.problems.join('; ') }); console.error('Neúplný sken ARES, data se nepřepisují: ' + h.problems.join('; ')); process.exitCode = BLOCKED; return; }
  }
  const baseline = !Object.keys(prev.premises).length && !useAres;
  const out = D.applyDiff(prev, cur, today());

  if (process.env.GEOCODE !== '0') {
    /* souřadnice z RUIAN podle kódu adresního místa (všechna místa), událostem se zkopírují */
    try {
      await require('./geo.js').ruian(Object.keys(out.state.premises).map((k) => out.state.premises[k]));
      out.created.forEach((e) => { const p = out.state.premises[e.id]; if (p && typeof p.lat === 'number') { e.lat = p.lat; e.lon = p.lon; } });
      out.state.events.forEach((e) => { if (e.lat === undefined) { const p = out.state.premises[e.id]; if (p && typeof p.lat === 'number') { e.lat = p.lat; e.lon = p.lon; } } });
    S.source('ruian', true, {});
    } catch (e) { console.log('RUIAN selhalo: ' + e.message); S.source('ruian', false, { note: e.message }); }
    const cache = fs.existsSync(CACHE) ? JSON.parse(fs.readFileSync(CACHE, 'utf8')) : {};
    for (const e of out.created) {
      if (e.type === 'zruseno' || e.lat !== undefined) continue;
      const g = await geocode(e, cache);
      if (g) { e.lat = g.lat; e.lon = g.lon; const p = out.state.premises[e.id]; if (p) { p.lat = g.lat; p.lon = g.lon; } }
    }
    fs.mkdirSync(path.dirname(CACHE), { recursive: true });
    fs.writeFileSync(CACHE, JSON.stringify(cache, null, 1));
  }

  if (useAres && !cur.length && !Object.keys(prev.premises).length) {
    console.log('Zatím nebyla nalezena žádná provozovna v ' + WANT.join('+') + ', data se nepřepisují.');
    return;
  }
  /* kategorie se přepočítají pravidly z oboru (kanceláře, ubytování…) u všech míst i událostí */
  Object.keys(out.state.premises).forEach((k) => { const p = out.state.premises[k]; p.cat = D.inferCat(p.nace, p.name, p.obor); });
  out.state.events.forEach((e) => { const p = out.state.premises[e.id]; e.cat = p ? p.cat : D.inferCat(e.nace, e.name, e.obor); });
  if (aresInfo) out.state.events.forEach((e) => { if (e.type !== 'zruseno' && aresInfo.since[e.id]) e.since = aresInfo.since[e.id]; });
  const nZ = out.created.filter((e) => e.type === 'zruseno').length, nN = out.created.length - nZ;
  const mc = G.massChange(Object.keys(prev.premises).length, nZ, out.created.filter((e) => e.type !== 'zruseno').length);
  if (!baseline && mc.blocked) {
    const msg = 'Neobvykle velká změna, data nepřepsána a čeká se na kontrolu: ' + mc.reasons.join('; ') + '.';
    console.error(msg); S.run({ ok: false, blocked: true, mode: useAres ? 'ares' : 'csv', zruseno: nZ, nove: nN, note: msg }); process.exitCode = BLOCKED; return;
  }
  const data = {
    demo: false, generated: new Date().toISOString(),
    premises: Object.keys(out.state.premises).sort().map((k) => out.state.premises[k]),
    events: out.state.events, closed: out.state.closed
  };
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(data));
  if (useAres) require('./ares-scan.js').promoteState();   /* stav skenu se stane platným až teď, po schválení výsledku */
  const c = { nova: 0, najemce: 0, zruseno: 0 };
  out.created.forEach((e) => { c[e.type]++; });
  console.log(baseline ? 'První běh: uloženo jako výchozí stav, bez událostí.' : 'Nové: ' + c.nova + ', změna nájemce: ' + c.najemce + ', zrušeno: ' + c.zruseno + '.');
  S.run({ ok: true, blocked: false, mode: useAres ? 'ares' : 'csv', premises: data.premises.length, nove: c.nova, najemce: c.najemce, zruseno: c.zruseno, held: aresInfo ? aresInfo.stats.held : 0 });
  /* oznámení se posílají až po AI třídění (scripts/notify.js), aby neobsahovala kanceláře */
})().catch((e) => { console.error('CHYBA: ' + e.message); process.exit(1); });
