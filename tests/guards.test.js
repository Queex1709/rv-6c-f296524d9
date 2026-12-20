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
  assert.deepStrictEqual(G.decideIco({ known: true, missing: true, found: 0, rows: 0, streak: 0 }), { action: 'keep', streak: 1 });
});
t('prázdná odpověď bez provozoven neruší hned (změna formátu API)', () => {
  assert.strictEqual(G.decideIco({ known: true, missing: false, found: 0, rows: 0, streak: 1 }).action, 'keep');
});
t('po třetí prázdné odpovědi se zánik uzná', () => {
  assert.strictEqual(G.decideIco({ known: true, missing: true, found: 0, rows: 0, streak: 2 }).action, 'apply');
});
t('platná odpověď vynuluje počítadlo', () => {
  assert.deepStrictEqual(G.decideIco({ known: true, missing: false, found: 2, rows: 1, streak: 2 }), { action: 'apply', streak: 0 });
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
console.log('\nHotovo, ' + n + ' testů pojistek prošlo.');
