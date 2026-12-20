'use strict';
/* Spuštění: node tests/diff.test.js */
const assert = require('assert');
const D = require('../site/diff.js');

function P(id, ico, name, street, extra) {
  return Object.assign({ id: id, ico: ico, name: name, street: street, psc: '11000', dist: 'P1', cat: 'vecerka', nace: '47.11' }, extra || {});
}
function stateOf(list, events, closed) {
  const m = {}; list.forEach(p => { m[p.id] = p; });
  return { premises: m, events: events || [], closed: closed || [] };
}
let n = 0;
function t(name, fn) { fn(); n++; console.log('ok  ' + name); }

t('klíč adresy ignoruje popisné číslo, diakritiku a zkratky', () => {
  assert.strictEqual(D.addrKey('Vinohradská 1234/48'), D.addrKey('Vinohradská 48'));
  assert.strictEqual(D.addrKey('nám. Míru 12'), D.addrKey('náměstí Míru 12'));
  assert.notStrictEqual(D.addrKey('Dlouhá 22'), D.addrKey('Dlouhá 23'));
});

t('první import je jen výchozí stav, žádné události', () => {
  const r = D.applyDiff(stateOf([]), [P('1', '111', 'A', 'Dlouhá 22')], '2026-11-26');
  assert.strictEqual(r.created.length, 0);
  assert.strictEqual(Object.keys(r.state.premises).length, 1);
});

t('nová provozovna na nové adrese', () => {
  const s = stateOf([P('1', '111', 'A', 'Dlouhá 22')]);
  const r = D.applyDiff(s, [P('1', '111', 'A', 'Dlouhá 22'), P('2', '222', 'B', 'Celetná 5')], '2026-11-26');
  assert.deepStrictEqual(r.created.map(e => e.type), ['nova']);
  assert.strictEqual(r.created[0].name, 'B');
});

t('změna nájemce ve stejném běhu (jiné IČO, stejná adresa)', () => {
  const s = stateOf([P('1', '111', 'Starý', 'Vinohradská 1234/48')]);
  const r = D.applyDiff(s, [P('2', '222', 'Nový', 'Vinohradská 48')], '2026-11-26');
  assert.deepStrictEqual(r.created.map(e => e.type), ['najemce']);
  assert.strictEqual(r.created[0].prevName, 'Starý');
  assert.strictEqual(r.created[0].prevIco, '111');
});

t('stejná firma s novým IČP není změna nájemce', () => {
  const s = stateOf([P('1', '111', 'A', 'Dlouhá 22')]);
  const r = D.applyDiff(s, [P('9', '111', 'A', 'Dlouhá 22')], '2026-11-26');
  assert.strictEqual(r.created.length, 0);
});

t('zrušeno bez nástupce', () => {
  const s = stateOf([P('1', '111', 'A', 'Dlouhá 22'), P('2', '222', 'B', 'Celetná 5')]);
  const r = D.applyDiff(s, [P('2', '222', 'B', 'Celetná 5')], '2026-11-26');
  assert.deepStrictEqual(r.created.map(e => e.type), ['zruseno']);
  assert.strictEqual(r.state.closed.length, 1);
});

t('zrušeno a za pár dní nový nájemce => zrušení se nahradí změnou nájemce', () => {
  const s1 = stateOf([P('1', '111', 'Starý', 'Dlouhá 22'), P('2', '222', 'B', 'Celetná 5')]);
  const r1 = D.applyDiff(s1, [P('2', '222', 'B', 'Celetná 5')], '2026-11-20');
  assert.strictEqual(r1.state.events.length, 1);
  const r2 = D.applyDiff(r1.state, [P('2', '222', 'B', 'Celetná 5'), P('3', '333', 'Nový', 'Dlouhá 22')], '2026-11-26');
  assert.deepStrictEqual(r2.state.events.map(e => e.type), ['najemce']);
  assert.strictEqual(r2.state.events[0].prevName, 'Starý');
  assert.strictEqual(r2.state.closed.length, 0);
});

t('nová provozovna a později zánik staré => nová se změní na změnu nájemce', () => {
  const s1 = stateOf([P('1', '111', 'Starý', 'Dlouhá 22')]);
  /* nová provozovna vznikne, stará ještě existuje => zatím jen „nová“ */
  const r1 = D.applyDiff(s1, [P('1', '111', 'Starý', 'Dlouhá 22'), P('3', '333', 'Nový', 'Dlouhá 22')], '2026-11-20');
  assert.deepStrictEqual(r1.created.map(e => e.type), ['nova']);
  /* o pár dní později stará zanikne => událost se změní na změnu nájemce */
  const r2 = D.applyDiff(r1.state, [P('3', '333', 'Nový', 'Dlouhá 22')], '2026-11-26');
  assert.deepStrictEqual(r2.state.events.map(e => e.type), ['najemce']);
  assert.strictEqual(r2.state.events[0].prevName, 'Starý');
  assert.strictEqual(r2.state.events.length, 1);
});

t('CSV: středník, uvozovky, BOM', () => {
  const rows = D.parseCsv('﻿IČP;IČO;Název;Ulice;ČP;ČO;PSČ\r\n1000;21874306;"Večerka ""Dlouhá"" s.r.o.";Dlouhá;22;;11000\r\n');
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0]['Název'], 'Večerka "Dlouhá" s.r.o.');
  const r = D.rowsToPremises(rows);
  assert.strictEqual(r.premises[0].id, '1000');
  assert.strictEqual(r.premises[0].street, 'Dlouhá 22');
  assert.strictEqual(r.premises[0].dist, 'P1');
  assert.strictEqual(r.premises[0].cat, 'vecerka');
  assert.deepStrictEqual(r.warnings, []);
});

t('adresa v jednom sloupci i městská část z textu', () => {
  const r = D.rowsToPremises([{ 'Název': 'Tabák Havelská s.r.o.', 'IČO': '21911306', 'Adresa': 'Havelská 12, 110 00 Praha 1' }]);
  assert.strictEqual(r.premises[0].street, 'Havelská 12');
  assert.strictEqual(r.premises[0].psc, '11000');
  assert.strictEqual(r.premises[0].dist, 'P1');
  assert.strictEqual(r.premises[0].cat, 'tabak');
  assert.strictEqual(r.premises[0].id, '21911306@' + D.addrKey('Havelská 12'));
});

t('chybějící sloupce vrátí varování', () => {
  const r = D.rowsToPremises([{ 'Něco': 'x' }]);
  assert.strictEqual(r.warnings.length, 2);
});

console.log('\nHotovo, ' + n + ' testů prošlo.');
