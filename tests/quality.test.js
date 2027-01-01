'use strict';
const assert = require('assert');
const D = require('../site/diff.js');

/* pozdě dohledaný záznam není novinka */
assert.strictEqual(D.isLate({ d: '2026-12-22', since: '2020-05-01' }), true);
assert.strictEqual(D.isLate({ d: '2026-12-22', since: '2026-11-30' }), false);
assert.strictEqual(D.isLate({ d: '2026-12-22' }), false);

/* adresa s mnoha firmami a málo obchody = virtuální sídla; konkrétní obchody se neschovávají */
const mk = (n, cat, street, pref) => Array.from({ length: n }, (_, i) => ({ id: pref + i, street, cat }));
const office = [].concat(mk(30, 'sluzby', 'Rybná 716/24', 'a'), mk(2, 'vecerka', 'Rybná 716/24', 'b'), mk(3, 'obchod', 'Rybná 716/24', 'c'));
const mall = [].concat(mk(20, 'suvenyry', 'Na příkopě 1', 'm'), mk(10, 'obchod', 'Na příkopě 1', 'n'));
const small = mk(5, 'obchod', 'Dlouhá 1', 's');
const v = D.virtualIds(office.concat(mall, small), (p) => p.cat);
assert.ok(v.has('a0'));
assert.ok(!v.has('c0'), 'obchody v centrech zůstávají');
assert.ok(!v.has('b0') && !v.has('m0') && !v.has('n0') && !v.has('s0'));
console.log('OK   dohledané vs. nové, virtuální adresy');

/* kam se dávají karty */
{
  const k = (name, cat, extra, distrib) => D.salesKind(Object.assign({ name }, extra), cat, distrib);
  const eq = require('assert').strictEqual;
  eq(k('Hotel Praha', 'obchod'), 'ne'); eq(k('Restaurace U Malířů', 'potraviny'), 'ne'); eq(k('IF Cafe', 'pecivo'), 'ne');
  eq(k('ARTE Hair Salon', 'obchod'), 'ne'); eq(k('Anna Jírová', 'sluzby'), 'ne'); eq(k('Základní škola', 'ostatni'), 'ne');
  eq(k('Bistro And Market', 'stravovani'), 'ano'); eq(k('HDS Relay', 'obchod'), 'ano'); eq(k('Minimarket Perlova', 'sluzby'), 'ano');
  eq(k('MobilEko.cz', 'obchod'), 'ano'); eq(k('Phi Nguyen', 'vietnamska'), 'ano'); eq(k('Vladimír Hnilička', 'obchod'), 'overit');
  eq(k('Optika Nova', 'obchod'), 'ne'); eq(k('Cokoli', 'kancelar', {}, true), 'ano'); eq(k('Vodafone', 'obchod'), 'ne');
  eq(D.nameCat('Marketing Group s.r.o.'), '');
  eq(k('Zastavárna Vinohrady', 'obchod'), 'ano'); eq(k('BLACK POINT PARFÉMY', 'obchod'), 'ne'); eq(k('Pekárna Kabát', 'pecivo'), 'ne');
  /* řetězce potravin mívají v registru jako první živnost pekařskou nebo hostinskou, karty se u nich ale prodávají */
  eq(k('ALBERT', 'pecivo'), 'ano'); eq(k('Albert Česká republika, s.r.o.', 'pecivo'), 'ano'); eq(k('Prodejna Lidl', 'stravovani'), 'ano');
  eq(k('Lidl Česká republika s.r.o.', 'pecivo'), 'ano'); eq(k('BILLA, spol. s r.o.', 'pecivo'), 'ano'); eq(k('Tesco Express Praha Bělehradská', 'pecivo'), 'ano');
  eq(k('Tesco Franchise Stores ČR s.r.o.', 'obchod'), 'ano'); eq(k('Prodejna Žabka', 'pecivo'), 'ano'); eq(k('PENNY', 'obchod'), 'ano');
  eq(D.nameCat('ALBERT'), 'potraviny'); eq(D.nameCat('Žabka'), 'vecerka');
  eq(k('TESCOMA s.r.o.', 'obchod'), 'overit'); eq(k('Albert Novák', 'sluzby'), 'ne'); eq(k('BILLANC PARTNERS ČR s.r.o.', 'stravovani'), 'ne'); eq(D.nameCat('Penny Lane bar'), '');
  console.log('OK   kam se dávají SIM karty');
}

{
  const eq = require('assert').strictEqual, x = { id: '1', name: 'U Nováka', street: 'Vodičkova 1', dist: 'P1' };
  eq(D.matchQuery('trafika', x, 'Tabák'), true); eq(D.matchQuery('samoška', x, 'Večerka / minimarket'), true); eq(D.matchQuery('trafika', x, 'Potraviny'), false);
  console.log('OK   hledání i podle toho, jak se věcem říká');
}

{
  const eq = require('assert').strictEqual, x = { id: '1', ico: '27636593', name: 'K-mart', street: 'Vodičkova 30/12', dist: 'P1' };
  ['vodickova30', 'ulice Vodičkova', '276 36 593', 'IČO 27636593', 'kmart', 'K-mart'].forEach(q => eq(D.matchQuery(q, x, ''), true, q));
  eq(D.matchQuery('vodickova 99', x, ''), false);
  console.log('OK   hledání snese různé zápisy');
}

/* lékaři se neukazují */
{
  const assert = require('assert');
  const D = require('../site/diff.js');
  ['MUDr. Jan Adam', 'Zubní ordinace', 'Městská poliklinika Praha', 'MVDr. Alžběta Kozubová', 'Prague Dental Clinic, s.r.o.', 'Čínský Lékař'].forEach((n) => assert.ok(D.isDoctor(n), n));
  ['Dominik Mudra', 'Radka Mudrochová', 'Jana Mudrová, DiS.', 'Lékárna U Anděla', 'Večerka Na Florenci'].forEach((n) => assert.ok(!D.isDoctor(n), n));
  assert.strictEqual(D.dropCarriers({ premises: [{ name: 'MUDr. X' }, { name: 'Potraviny Y' }] }).premises.length, 1);
}
