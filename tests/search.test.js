'use strict';
/* Chování hledání. Každý blok popisuje jednu věc, kterou obchodník napíše do pole. */
const assert = require('assert');
const S = require('../site/search.js');

const items = {
  ruze: { id: '1000000001', ico: '12345678', name: 'Potraviny U Růže s.r.o.', street: 'Vinohradská 1234/48', psc: '12000', dist: 'P2' },
  vaclav: { id: '2', name: 'Trafika', street: 'Václavské náměstí 802/56', psc: '11000', dist: 'P1' },
  zabka: { id: '3', name: 'Nguyen Van Minh', aka: 'Žabka', street: 'Jindřišská 901/5', psc: '11000', dist: 'P1' },
  kmart: { id: '4', ico: '27636593', name: 'K-mart', street: 'Vodičkova 30/12', psc: '11000', dist: 'P1' },
  dm: { id: '5', name: 'dm drogerie markt s.r.o.', street: 'Národní 63/26', psc: '11000', dist: 'P1', obor: 'Velkoobchod a maloobchod' },
  optik: { id: '6', name: 'Jan Novák', street: 'náměstí Republiky 1078/1', psc: '11000', dist: 'P1', obor: 'Oční optika' },
  hospoda: { id: '7', name: 'Hospoda U Lva', street: 'Nerudova 5', psc: '11800', dist: 'P1' },
  marketing: { id: '8', name: 'WDM Marketing Group', street: 'Lublaňská 1', psc: '12000', dist: 'P2' },
  relay: { id: '9', name: 'RELAY', street: 'Wilsonova 300/8', psc: '12000', dist: 'P2' },
  change: { id: '10', name: 'Rudolf Grossmann', street: 'Politických vězňů 915/7', psc: '11000', dist: 'P1' },
  tylak: { id: '11', name: 'Trafika Tylák', street: 'Tylovo náměstí 3', psc: '12000', dist: 'P2' },
  dlouha: { id: '12', name: 'Večerka', street: 'Dlouhá 2', psc: '11000', dist: 'P1' },
  stare: { id: '13', name: 'František Valentin', street: '11000 Praha - Staré Město', psc: '11000', dist: 'P1' }
};
const info = {
  ruze: ['vecerka', 'Večerka / minimarket', 'Vinohrady'], vaclav: ['tabak', 'Tabák', 'Nové Město'], zabka: ['potraviny', 'Potraviny', 'Nové Město'],
  kmart: ['vecerka', 'Večerka / minimarket', 'Nové Město'], dm: ['obchod', 'Ostatní obchod', 'Nové Město'], optik: ['obchod', 'Ostatní obchod', 'Nové Město'],
  hospoda: ['stravovani', 'Stravování', 'Malá Strana'], marketing: ['kancelar', 'Kancelář / bez prodeje', 'Vinohrady'], relay: ['tabak', 'Tabák', 'Vinohrady'],
  change: ['smenarna', 'Směnárna', 'Nové Město'], tylak: ['tabak', 'Tabák', 'Vinohrady'], dlouha: ['vecerka', 'Večerka / minimarket', 'Staré Město'], stare: ['ostatni', 'Ostatní', undefined]
};
const keyOf = new Map(Object.keys(items).map((k) => [items[k], k]));
const engine = S.create((x) => { const i = info[keyOf.get(x)]; return { cat: i[0], catName: i[1], hood: i[2] }; });
engine.setItems(Object.values(items));

const found = (q) => { const p = engine.parse(q); return Object.keys(items).filter((k) => engine.score(p, items[k]) > 0).sort(); };
const has = (q, ...keys) => { const f = found(q); keys.forEach((k) => assert.ok(f.includes(k), `„${q}“ má najít ${k}, našlo [${f}]`)); };
const not = (q, ...keys) => { const f = found(q); keys.forEach((k) => assert.ok(!f.includes(k), `„${q}“ nemá najít ${k}, našlo [${f}]`)); };
const only = (q, ...keys) => assert.deepStrictEqual(found(q), keys.sort(), `„${q}“`);
let n = 0;
const test = (name, fn) => { try { fn(); n++; } catch (e) { console.error('FAIL ' + name + '\n     ' + e.message); process.exitCode = 1; } };

test('prázdný dotaz najde všechno', () => assert.strictEqual(found('').length, Object.keys(items).length));

test('číslo domu jen celé, popisné i orientační', () => {
  has('vinohradska 48', 'ruze'); has('48 vinohradská', 'ruze'); has('Vinohradská 1234', 'ruze'); has('vinohradská 1234/48', 'ruze');
  not('vinohradska 4', 'ruze'); not('vinohradska 23', 'ruze');
});

test('městská část se pozná v několika zápisech a neplete se s číslem domu', () => {
  has('vecerka praha 2', 'ruze'); not('vecerka praha 2', 'kmart', 'dlouha');
  ['p1 vecerka', 'vecerka praha1', 'vecerka P 1', 'večerka, Praha 1'].forEach((q) => { has(q, 'kmart', 'dlouha'); not(q, 'ruze'); });
  not('praha 2', 'dlouha');
});

test('IČO, DIČ, IČP a PSČ v různých zápisech', () => {
  only('12345678', 'ruze'); only('1000000001', 'ruze'); has('120 00', 'ruze');
  ['27636593', '276 36 593', 'IČO 27636593', 'ičo: 27636593', 'CZ27636593'].forEach((q) => only(q, 'kmart'));
});

test('různé zápisy jména a ulice', () => {
  ['vodickova30', 'ulice Vodičkova', 'VODIČKOVA', 'kmart', 'K-mart', 'Vodičkova 30, Praha 1'].forEach((q) => has(q, 'kmart'));
});

test('skloňování a předložky', () => {
  has('vinohradské večerky', 'ruze'); has('na vinohradske', 'ruze'); has('v jindrisske', 'zabka'); has('na narodni', 'dm'); has('národní třída', 'dm'); has('u ruze', 'ruze');
});

test('přezdívky míst', () => {
  ['václavák', 'na václaváku', 'vaclavske nam. 56', 'trafiky václavak'].forEach((q) => has(q, 'vaclav'));
  has('hlavák', 'relay'); has('tylák', 'tylak');
});

test('obory lidskými slovy', () => {
  has('trafika', 'vaclav', 'relay', 'tylak'); not('trafika', 'ruze', 'kmart');
  has('samoška', 'ruze', 'kmart'); has('minimarket', 'ruze', 'kmart'); not('vecerka', 'marketing'); not('minimarket', 'marketing');
  has('směnárny', 'change'); has('hospoda', 'hospoda'); has('optika', 'optik'); has('drogerie', 'dm');
  only('dm', 'dm');
});

test('obory mimo prodej karet vypnou filtr prodejních míst', () => {
  assert.strictEqual(engine.parse('optika').allPlaces, true);
  assert.strictEqual(engine.parse('hotel').allPlaces, true);
  assert.strictEqual(engine.parse('vecerka').allPlaces, false);
});

test('název z výlohy (z mapy) se hledá také', () => { has('zabka', 'zabka'); has('žabka jindřišská', 'zabka'); });

test('přirozené fráze se stanou filtry', () => {
  const f = (q) => engine.parse(q).filters;
  assert.strictEqual(f('nové večerky').type, 'nova'); assert.strictEqual(f('nove trafiky praha 2').district, 'P2');
  assert.strictEqual(f('tabak bez distribuce').distrib, 'no'); assert.strictEqual(f('máme distribuci').distrib, 'yes');
  assert.strictEqual(f('zrušené potraviny').type, 'zruseno'); assert.strictEqual(f('změna nájemce').type, 'najemce');
  assert.strictEqual(f('nové tento týden').period, 'week'); assert.strictEqual(f('dnes').period, 'today'); assert.strictEqual(f('horké').hot, true);
  assert.strictEqual(f('potraviny nova').type, null); assert.strictEqual(f('Jan Nový').type, null); assert.strictEqual(f('nový svět').type, null);
  assert.strictEqual(f('nove mesto').type, null); assert.strictEqual(f('nove mesto').hood, 'Nové Město');
  has('nové večerky', 'kmart'); has('tabak bez distribuce', 'vaclav');
});

test('rozpoznané filtry jdou vidět a zrušit', () => {
  const p = engine.parse('nové večerky bez distribuce praha 2');
  assert.deepStrictEqual(p.chips.map((c) => c.label).sort(), ['Bez distribuce', 'Nové', 'Praha 2'].sort());
  const chip = p.chips.find((c) => c.label === 'Bez distribuce');
  assert.strictEqual(S.dropWords(p, chip), 'nové večerky praha 2');
});

test('čtvrti', () => {
  has('vinohrady večerky', 'ruze'); not('vinohrady večerky', 'kmart', 'dlouha');
  has('mala strana', 'hospoda'); has('na malé straně', 'hospoda'); not('malá strana', 'kmart');
  has('staré město', 'dlouha', 'stare'); not('staré město', 'kmart');
});

test('čtvrť mimo Prahu 1 a 2 se ohlásí', () => {
  assert.deepStrictEqual(engine.parse('smíchov večerka').outside, ['Smíchov']);
  assert.deepStrictEqual(engine.parse('na žižkově').outside, ['Žižkov']);
  assert.deepStrictEqual(engine.parse('vinohrady').outside, []);
});

test('vyloučení slova', () => {
  has('potraviny', 'ruze', 'zabka'); not('potraviny -zabka', 'zabka'); has('potraviny -zabka', 'ruze'); not('potraviny bez žabky', 'zabka');
});

test('nebo a čárka mezi obory', () => {
  has('tabák nebo směnárna', 'vaclav', 'change'); not('tabák nebo směnárna', 'ruze'); has('tabák, večerka', 'vaclav', 'ruze');
});

test('uvozovky hledají přesnou frázi', () => { only('"u ruze"', 'ruze'); only('"u lva"', 'hospoda'); });

test('překlepy se opraví po slovech a oprava se ohlásí', () => {
  has('vodickva', 'kmart'); has('vaclvaske', 'vaclav'); has('vaclavske namnesti', 'vaclav'); has('smennarna', 'change'); has('trafka', 'vaclav'); has('zabkaa', 'zabka');
  has('vecerka vinohradksa', 'ruze'); not('vecerka vinohradksa', 'kmart');
  assert.deepStrictEqual(engine.parse('vodickva').corrections.map((c) => [c.from, c.to[0]]), [['vodickva', 'Vodičkova']]);
  assert.deepStrictEqual(engine.parse('vodickova').corrections, []);
});

test('předložky samy nic neomezí', () => { has('na malé straně', 'hospoda'); has('ve vinohradech', 'ruze'); });
test('krátké rozepsané slovo funguje jako začátek', () => { has('vo', 'kmart'); has('tr', 'vaclav', 'tylak'); only('dm', 'dm'); });

test('při stejně blízké shodě má ulice z dat přednost před přezdívkou', () => {
  assert.deepStrictEqual(engine.parse('vinohradksa').corrections.map((c) => c.to[0]), ['Vinohradská']);
});

test('čísla se neopravují a nesmysl nic nenajde', () => { not('57', 'vaclav'); only('qqqwwwx'); not('karlovo', 'vaclav'); });

test('nedopsané slovo při psaní', () => { has('smenar', 'change'); has('vodic', 'kmart'); has('jindris', 'zabka'); });

test('přesnější shoda má vyšší skóre', () => {
  const sc = (q, k) => engine.score(engine.parse(q), items[k]);
  assert.ok(sc('trafika', 'vaclav') > sc('trafika', 'relay'), 'název před samotným oborem');
  assert.ok(sc('trafika tylak', 'tylak') > 0 && sc('vinohradska 48', 'ruze') > sc('vinohradska 1234', 'ruze'), 'orientační číslo má přednost');
});

test('hranice čtvrtí: bod uvnitř a venku', () => {
  const at = S.hoodLocator({ Vinohrady: [[[50, 14], [50, 15], [51, 15]], [[51, 15], [51, 14], [50, 14]]] });
  assert.strictEqual(at(50.5, 14.5), 'Vinohrady'); assert.strictEqual(at(52, 14.5), ''); assert.strictEqual(at(undefined, undefined), undefined);
});

if (!process.exitCode) console.log('OK   hledání: ' + n + ' chování');
