'use strict';
/* Vygeneruje ukázková data (smyšlené firmy, IČO a IČP) do site/data/data.json.
   Spuštění: node scripts/make-demo.js */
const fs = require('fs');
const path = require('path');

function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const R = rng(26112026);
const pick = (arr) => arr[Math.floor(R() * arr.length)];
const int = (a, b) => a + Math.floor(R() * (b - a + 1));

/* [ulice, městská část, lat, lon, PSČ] – přibližné polohy */
const STREETS = [
  ['Dlouhá', 'P1', 50.0902, 14.4254, '11000'], ['Celetná', 'P1', 50.0875, 14.4290, '11000'],
  ['Na Příkopě', 'P1', 50.0835, 14.4285, '11000'], ['Vodičkova', 'P1', 50.0800, 14.4260, '11000'],
  ['Jindřišská', 'P1', 50.0830, 14.4305, '11000'], ['Spálená', 'P1', 50.0820, 14.4200, '11000'],
  ['Národní', 'P1', 50.0818, 14.4160, '11000'], ['Karlova', 'P1', 50.0861, 14.4172, '11000'],
  ['Melantrichova', 'P1', 50.0868, 14.4207, '11000'], ['Havelská', 'P1', 50.0848, 14.4235, '11000'],
  ['Perštýn', 'P1', 50.0830, 14.4180, '11000'], ['Na Poříčí', 'P1', 50.0890, 14.4315, '11000'],
  ['Revoluční', 'P1', 50.0925, 14.4310, '11000'], ['Husova', 'P1', 50.0840, 14.4170, '11000'],
  ['Mostecká', 'P1', 50.0895, 14.4085, '11800'], ['Újezd', 'P1', 50.0795, 14.4070, '11800'],
  ['Rytířská', 'P1', 50.0850, 14.4250, '11000'], ['Železná', 'P1', 50.0865, 14.4235, '11000'],
  ['Hybernská', 'P1', 50.0885, 14.4345, '11000'], ['Senovážná', 'P1', 50.0855, 14.4315, '11000'],
  ['Vinohradská', 'P2', 50.0786, 14.4345, '12000'], ['Mánesova', 'P2', 50.0805, 14.4430, '12000'],
  ['Sokolská', 'P2', 50.0737, 14.4254, '12000'], ['Americká', 'P2', 50.0738, 14.4330, '12000'],
  ['Belgická', 'P2', 50.0768, 14.4360, '12000'], ['náměstí Míru', 'P2', 50.0753, 14.4375, '12000'],
  ['Korunní', 'P2', 50.0760, 14.4400, '12000'], ['Slezská', 'P2', 50.0755, 14.4470, '12000'],
  ['Francouzská', 'P2', 50.0715, 14.4410, '12000'], ['Rumunská', 'P2', 50.0765, 14.4255, '12000'],
  ['Anglická', 'P2', 50.0745, 14.4300, '12000'], ['Legerova', 'P2', 50.0740, 14.4285, '12000'],
  ['Ječná', 'P2', 50.0757, 14.4200, '12000'], ['Resslova', 'P2', 50.0760, 14.4170, '12000'],
  ['Vyšehradská', 'P2', 50.0735, 14.4170, '12800'], ['Štěpánská', 'P2', 50.0790, 14.4245, '12000'],
  ['Neklanova', 'P2', 50.0655, 14.4210, '12800'], ['Čechova', 'P2', 50.0780, 14.4380, '12000'],
  ['Žitná', 'P2', 50.0777, 14.4230, '12000'], ['Londýnská', 'P2', 50.0740, 14.4410, '12000']
];

const TEMPLATES = {
  vecerka: ['Večerka {s}', 'Mini Market {s}', 'Nonstop {s}'],
  potraviny: ['Potraviny {s}', 'Potraviny u {s}'],
  delikatesy: ['Delikatesy {s}', 'Lahůdky {s}'],
  ovoce: ['Ovoce a zelenina {s}'],
  pecivo: ['Pekařství {s}'],
  napoje: ['Víno a nápoje {s}'],
  tabak: ['Tabák {s}', 'Trafika {s}'],
  suvenyry: ['Suvenýry {s}', 'Souvenir {s}'],
  smenarna: ['Směnárna {s}', 'Exchange {s}']
};
const NACE = { vecerka: '47.11', potraviny: '47.11', delikatesy: '47.29', ovoce: '47.21', pecivo: '47.24', napoje: '47.25', tabak: '47.26', suvenyry: '47.78', smenarna: 'ČNB' };
const CAT_WEIGHTS = [['vecerka', 30], ['potraviny', 14], ['tabak', 14], ['suvenyry', 12], ['smenarna', 6], ['delikatesy', 8], ['ovoce', 6], ['pecivo', 5], ['napoje', 5]];

function pickCat() {
  const total = CAT_WEIGHTS.reduce((a, c) => a + c[1], 0);
  let x = R() * total;
  for (const [k, w] of CAT_WEIGHTS) { if ((x -= w) < 0) return k; }
  return 'vecerka';
}
const base = (s) => s.replace(/^náměstí /, 'nám. ');

const premises = [];
const usedAddr = new Set();
let icpSeq = 1000450000;
function mkIco() { return String(int(21000000, 28999999)); }

STREETS.forEach(([street, dist, lat, lon, psc]) => {
  const count = int(5, 8);
  for (let i = 0; i < count; i++) {
    const cat = pickCat();
    const num = int(1, 58);
    const addr = street + ' ' + num;
    if (usedAddr.has(addr)) continue;
    usedAddr.add(addr);
    const nameBase = pick(TEMPLATES[cat]).replace('{s}', base(street));
    premises.push({
      id: String(icpSeq++), ico: mkIco(), name: nameBase + ' s.r.o.', street: addr, psc: psc.slice(0, 3) + ' ' + psc.slice(3),
      dist, cat, nace: NACE[cat],
      lat: +(lat + (R() - 0.5) * 0.0016).toFixed(5), lon: +(lon + (R() - 0.5) * 0.0024).toFixed(5),
      distrib: R() < 0.58
    });
  }
});

/* události: `ago` = před kolika dny (aplikace si z toho u ukázkových dat spočítá datum) */
const events = [];
const pool = premises.slice();
function takePremise(filter) {
  const list = pool.filter(filter);
  const p = list[Math.floor(R() * list.length)];
  pool.splice(pool.indexOf(p), 1);
  return p;
}
const prevNames = ['Papírnictví', 'Potraviny', 'Večerka', 'Bio Zdraví', 'Lahůdky', 'Tabák', 'Květiny'];
function ev(type, p, ago, prev) {
  events.push({
    id: type === 'zruseno' ? 'z-' + p.id : p.id, ago, type, ico: p.ico, name: p.name, street: p.street, psc: p.psc, dist: p.dist,
    cat: p.cat, nace: p.nace, lat: p.lat, lon: p.lon, distrib: p.distrib,
    prevName: prev ? prev.name : '', prevIco: prev ? prev.ico : ''
  });
}
[0, 0, 1, 1, 2, 3, 6, 9, 12, 15].forEach((ago) => ev('nova', takePremise(() => true), ago));
[0, 1, 3, 5, 8, 10, 13].forEach((ago) => {
  const p = takePremise(() => true);
  ev('najemce', p, ago, { name: pick(prevNames) + ' ' + p.street.replace(/ \d+$/, '') + ' s.r.o.', ico: mkIco() });
});
/* zrušené provozovny nejsou v seznamu aktivních POS */
[1, 4, 11].forEach((ago) => {
  const [street, dist, lat, lon, psc] = pick(STREETS);
  const cat = pickCat();
  ev('zruseno', {
    id: String(icpSeq++), ico: mkIco(), name: pick(TEMPLATES[cat]).replace('{s}', base(street)) + ' s.r.o.', street: street + ' ' + int(1, 58),
    psc: psc.slice(0, 3) + ' ' + psc.slice(3), dist, cat, nace: NACE[cat],
    lat: +(lat + (R() - 0.5) * 0.0016).toFixed(5), lon: +(lon + (R() - 0.5) * 0.0024).toFixed(5), distrib: R() < 0.5
  }, ago);
});

const out = { demo: true, generated: '2026-11-26T04:30:00Z', premises, events, closed: [] };
const file = path.join(__dirname, '..', 'site', 'data', 'data.json');
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, JSON.stringify(out));
console.log('Ukázková data: ' + premises.length + ' provozoven, ' + events.length + ' událostí -> ' + file);
