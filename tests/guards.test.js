'use strict';
/* Spuštění: node tests/guards.test.js – pojistky proti falešným zánikům, výpadky ARES, neúplná data, duplicity */
const assert = require('assert');
const G = require('../scripts/guards.js');
const A = require('../scripts/ares-scan.js');
const D = require('../site/diff.js');
let n = 0;
function t(name, fn) { fn(); n++; console.log('ok  ' + name); }

/* --- výpadky ARES a neúplné odpovědi --- */
t('404 u známého IČO provozovny neruší hned', () => {
  { const d = G.decideIco({ known: true, missing: true, found: 0, rows: 0, streak: 0 }); assert.deepStrictEqual([d.action, d.streak], ['keep', 1]); }
});
t('prázdná odpověď bez provozoven neruší hned (změna formátu API)', () => {
  assert.strictEqual(G.decideIco({ known: true, missing: false, found: 0, rows: 0, streak: 1 }).action, 'keep');
});
t('po třetí prázdné odpovědi se zánik uzná', () => {
  assert.strictEqual(G.decideIco({ known: true, missing: true, found: 0, rows: 0, streak: 2 }).action, 'apply');
});
t('platná odpověď vynuluje počítadlo', () => {
  { const d = G.decideIco({ known: true, missing: false, found: 2, rows: 1, streak: 2 }); assert.deepStrictEqual([d.action, d.streak], ['apply', 0]); }
});
t('výslovně ukončené provozovny jsou důkaz zániku hned', () => {
  assert.strictEqual(G.decideIco({ known: true, missing: false, found: 2, rows: 0, streak: 0 }).action, 'apply');
});
t('neznámé IČO s prázdnou odpovědí nic neničí', () => {
  assert.strictEqual(G.decideIco({ known: false, missing: true, found: 0, rows: 0, streak: 0 }).action, 'apply');
});

/* --- hromadné změny --- */
t('běžný den projde', () => { assert.strictEqual(G.massChange(7000, 6, 12).blocked, false); });
t('hromadné zrušení se zablokuje', () => {
  const r = G.massChange(7000, 900, 3); assert.strictEqual(r.blocked, true); assert.ok(/zrušeno 900/.test(r.reasons[0]));
});
t('hromadný přírůstek se zablokuje', () => { assert.strictEqual(G.massChange(7000, 0, 2000).blocked, true); });
t('na malých datech platí minimální limit', () => { assert.strictEqual(G.massChange(100, 20, 0).blocked, false); });

/* --- zdraví skenu --- */
t('většina chyb = neúplný sken', () => { assert.strictEqual(G.scanHealth({ calls: 1000, errors: 400, queued: 1000, scanned: 600 }).ok, false); });
t('prohledáno málo IČO z fronty = neúplný sken', () => { assert.strictEqual(G.scanHealth({ calls: 300, errors: 0, queued: 5000, scanned: 40 }).ok, false); });
t('zdravý sken projde', () => { assert.strictEqual(G.scanHealth({ calls: 40000, errors: 3, queued: 41000, scanned: 40800 }).ok, true); });

/* --- chybné odpovědi API --- */
t('odpověď bez provozoven nespadne', () => { const r = A.extractRows({ ico: '1' }, '00000001', '2026-12-19'); assert.strictEqual(r.found, 0); assert.deepStrictEqual(r.rows, []); });
t('prázdný seznam provozoven nespadne', () => { assert.strictEqual(A.extractRows({ zivnosti: [{ provozovny: [] }] }, '00000001', '2026-12-19').found, 0); });
t('ukončená provozovna se nepočítá jako platná, ale je „found“', () => {
  const j = { obchodniJmeno: 'X', zivnosti: [{ provozovny: [{ icp: 1, platnostDo: '2026-01-01', sidloProvozovny: { textovaAdresa: 'Karlova 1, Praha 1' } }] }] };
  const r = A.extractRows(j, '00000001', '2026-12-19'); assert.strictEqual(r.found, 1); assert.strictEqual(r.rows.length, 0);
});
t('poškozená odpověď (řetězec místo objektu) nespadne', () => { assert.doesNotThrow(() => A.extractRows('chyba', '00000001', '2026-12-19')); });

/* --- více provozoven na jedné adrese, duplicity, neúplná data --- */
function P(id, ico, name, street) { return { id: id, ico: ico, name: name, street: street, psc: '11000', dist: 'P1', cat: 'vecerka', nace: '' }; }
function st(list) { const m = {}; list.forEach((p) => { m[p.id] = p; }); return { premises: m, events: [], closed: [] }; }
t('dvě provozovny v budově: nová firma není automaticky změna nájemce', () => {
  const prev = st([P('1', '111', 'Večerka A', 'Karlova 12'), P('2', '222', 'Kavárna B', 'Karlova 12')]);
  const cur = [P('1', '111', 'Večerka A', 'Karlova 12'), P('2', '222', 'Kavárna B', 'Karlova 12'), P('3', '333', 'Nový obchod', 'Karlova 12')];
  const out = D.applyDiff(prev, cur, '2026-12-19');
  assert.strictEqual(out.created.length, 1); assert.strictEqual(out.created[0].type, 'nova');
});
t('duplicitní záznamy ve zdroji se slijí na jedno místo', () => {
  const out = D.applyDiff(st([P('1', '111', 'A', 'Karlova 12')]), [P('1', '111', 'A', 'Karlova 12'), P('1', '111', 'A', 'Karlova 12')], '2026-12-19');
  assert.strictEqual(Object.keys(out.state.premises).length, 1); assert.strictEqual(out.created.length, 0);
});
t('stejná firma s novým číslem provozovny není změna nájemce', () => {
  const out = D.applyDiff(st([P('1', '111', 'A', 'Karlova 12')]), [P('9', '111', 'A', 'Karlova 12')], '2026-12-19');
  assert.strictEqual(out.created.length, 0);
});
t('záznam bez ulice nespadne', () => {
  assert.doesNotThrow(() => D.applyDiff(st([P('1', '111', 'A', 'Karlova 12')]), [P('1', '111', 'A', 'Karlova 12'), P('2', '', 'Bez adresy', '')], '2026-12-19'));
});

/* --- opravy po kontrole (pravidlo tří po dnech, přestěhování, úplnost povinné části, stav po schválení) --- */
const base = { known: true, missing: true, found: 0, rows: 0, outside: 0 };
t('tři prázdné odpovědi v jednom dni nejsou tři kontroly', () => {
  let st = { streak: 0, last: '' };
  for (let i = 0; i < 3; i++) { const d = G.decideIco(Object.assign({}, base, st, { today: '2026-12-21' })); assert.strictEqual(d.action, 'keep'); st = { streak: d.streak, last: d.last }; }
  assert.strictEqual(st.streak, 1);
});
t('zánik až po třech RŮZNÝCH dnech', () => {
  let st = { streak: 0, last: '' }, res = [];
  ['2026-12-21', '2026-12-22', '2026-12-23'].forEach((day) => { const d = G.decideIco(Object.assign({}, base, st, { today: day })); res.push(d.action); st = { streak: d.streak, last: d.last }; });
  assert.deepStrictEqual(res, ['keep', 'keep', 'apply']);
});
t('stejný den po dvou dnech nezvýší počítadlo na tři', () => {
  const d = G.decideIco(Object.assign({}, base, { streak: 2, last: '2026-12-23', today: '2026-12-23' }));
  assert.strictEqual(d.action, 'keep'); assert.strictEqual(d.streak, 2);
});
t('přestěhování mimo oblast (Praha 1 → Praha 3) není automatický zánik', () => {
  const d = G.decideIco({ known: true, missing: false, found: 1, rows: 0, outside: 1, streak: 2, last: '2026-12-20', today: '2026-12-21' });
  assert.strictEqual(d.action, 'keep'); assert.strictEqual(d.reason, 'mimo_oblast'); assert.strictEqual(d.streak, 0);
});
t('výslovně ukončená provozovna (nikde jinde aktivní) je zánik', () => {
  const d = G.decideIco({ known: true, missing: false, found: 1, rows: 0, outside: 0, streak: 0, today: '2026-12-21' });
  assert.strictEqual(d.action, 'apply'); assert.strictEqual(d.reason, 'ukonceno');
});
t('nález provozovny po dvou prázdných dnech vynuluje počítadlo', () => {
  const d = G.decideIco({ known: true, missing: false, found: 1, rows: 1, outside: 0, streak: 2, last: '2026-12-22', today: '2026-12-23' });
  assert.deepStrictEqual([d.action, d.streak], ['apply', 0]);
});
t('TEST 1: fronta 5000 povinných, dokončeno 500, chyb 0 = neúplný běh', () => {
  const h = G.scanHealth({ calls: 500, errors: 0, queued: 5000, scanned: 500, mandatoryQueued: 5000, mandatoryDone: 500 });
  assert.strictEqual(h.ok, false);
});
t('pomalý průchod sídel (crawl) se nedokončí a běh je přesto zdravý', () => {
  const h = G.scanHealth({ calls: 40000, errors: 5, queued: 90000, scanned: 40000, mandatoryQueued: 1200, mandatoryDone: 1200 });
  assert.strictEqual(h.ok, true);
});
t('povinná část dokončena z 94 % = neúplný běh, z 96 % je v pořádku', () => {
  assert.strictEqual(G.scanHealth({ calls: 100, errors: 0, mandatoryQueued: 1000, mandatoryDone: 940 }).ok, false);
  assert.strictEqual(G.scanHealth({ calls: 100, errors: 0, mandatoryQueued: 1000, mandatoryDone: 960 }).ok, true);
});
t('rozpracovaný stav skenu se bez schválení nestane platným', () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-')); const root = path.join(dir, 'state'); fs.mkdirSync(root);
  const real = path.join(__dirname, '..', 'state', 'ares.json'); const nxt = real + '.next';
  const had = fs.existsSync(real) ? fs.readFileSync(real) : null; const hadNext = fs.existsSync(nxt) ? fs.readFileSync(nxt) : null;
  try {
    fs.writeFileSync(real, '{"x":"platny"}'); fs.writeFileSync(nxt, '{"x":"rozpracovany"}');
    assert.strictEqual(fs.readFileSync(real, 'utf8'), '{"x":"platny"}');          /* blokovaný běh: .next se nepovýší */
    A.promoteState();
    assert.strictEqual(fs.readFileSync(real, 'utf8'), '{"x":"rozpracovany"}');     /* schválený běh: povýší se */
    assert.strictEqual(fs.existsSync(nxt), false);
  } finally { if (had) fs.writeFileSync(real, had); else fs.rmSync(real, { force: true }); if (hadNext) fs.writeFileSync(nxt, hadNext); else fs.rmSync(nxt, { force: true }); }
});

console.log('\nHotovo, ' + n + ' testů pojistek prošlo.');
