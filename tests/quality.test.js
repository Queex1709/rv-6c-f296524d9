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
