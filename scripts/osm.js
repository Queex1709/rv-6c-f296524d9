'use strict';
/* Skutečné obchody z OpenStreetMap (Praha 1 a 2): večerky, tabáky a trafiky, suvenýry, směnárny, mobily.
   Data © přispěvatelé OpenStreetMap, licence ODbL. Když server neodpoví nebo vrátí podezřele málo,
   zůstane předchozí soubor a aplikace běží dál. */
const fs = require('fs');
const path = require('path');
const { isCarrier } = require('../site/diff.js');

const OUT = path.join(__dirname, '..', 'site', 'data', 'osm.json');
const URLS = process.env.OVERPASS_URL ? [process.env.OVERPASS_URL] : ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
/* naposledy nasazená mapa: nasazení bez nové mapy ji nesmí z webu smazat */
const PREV = process.env.OSM_PREV_URL || 'https://queex1709.github.io/rv-6c-f296524d9/data/osm.json';
const SHOPS = { convenience: 'vecerka', supermarket: 'potraviny', tobacco: 'tabak', 'e-cigarette': 'tabak', kiosk: 'tabak', newsagent: 'tabak',
  gift: 'suvenyry', souvenir: 'suvenyry', mobile_phone: 'obchod', pawnbroker: 'obchod',
  general: 'vecerka', food: 'potraviny', alcohol: 'napoje', beverages: 'napoje' };

function query(district) {
  const re = '^(' + Object.keys(SHOPS).join('|') + ')$';
  return '[out:json][timeout:90];area["boundary"="administrative"]["name"="' + district + '"]->.a;' +
    '(nwr(area.a)["shop"~"' + re + '"];nwr(area.a)["amenity"="bureau_de_change"];);out tags center;';
}
/* prvek Overpass -> záznam aplikace; null = nepoužitelný */
function toPlace(el, dist) {
  const t = el.tags || {};
  const cat = t.amenity === 'bureau_de_change' ? 'smenarna' : SHOPS[t.shop];
  const lat = el.lat !== undefined ? el.lat : el.center && el.center.lat;
  const lon = el.lon !== undefined ? el.lon : el.center && el.center.lon;
  if (!cat || typeof lat !== 'number' || typeof lon !== 'number') return null;
  const no = [t['addr:conscriptionnumber'], t['addr:streetnumber']].filter(Boolean).join('/') || t['addr:housenumber'] || '';
  const street = [t['addr:street'] || t['addr:place'] || '', no].filter(Boolean).join(' ');
  const carrier = [t.name, t.brand, t.operator].some((v) => v && isCarrier(v));
  const name = t.name || t.brand || t.operator || '';
  /* značka a provozovatel pomáhají spárovat obchod s registrem; co je už v názvu, se neukládá */
  const more = (v) => (v && name.toLowerCase().indexOf(v.toLowerCase()) === -1 ? v : undefined);
  return { carrier: carrier || undefined, id: 'osm-' + el.type[0] + el.id, name: name, brand: more(t.brand), operator: more(t.operator), street: street,
    psc: String(t['addr:postcode'] || '').replace(/\s/g, ''), dist: dist, cat: cat, lat: +lat.toFixed(5), lon: +lon.toFixed(5) };
}

async function ask(q) {
  let last;
  for (let i = 0; i < 6; i++) {
    try {
      const r = await fetch(URLS[i % URLS.length], { method: 'POST', headers: { 'User-Agent': 'radar-provozoven (github actions)', 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(q), signal: AbortSignal.timeout(120000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      if (j.remark && /error|timed out/i.test(j.remark)) throw new Error(j.remark);
      return j.elements || [];
    } catch (e) { last = e; console.log(new URL(URLS[i % URLS.length]).host + ': ' + e.message.slice(0, 200)); await new Promise((res) => setTimeout(res, 10000 * (i + 1))); }
  }
  throw last;
}

async function keepPrevious() {
  if (fs.existsSync(OUT)) return;
  const r = await fetch(PREV, { signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json();
  if (!Array.isArray(j.places)) throw new Error('neplatný soubor');
  fs.writeFileSync(OUT, JSON.stringify(j));
  console.log('::notice title=OSM::Zachována minulá mapa: ' + j.places.length + ' obchodů');
}

async function main() {
  const places = [], seen = {};
  for (const [district, code] of [['Praha 1', 'P1'], ['Praha 2', 'P2']]) {
    (await ask(query(district))).forEach((el) => { const p = toPlace(el, code); if (p && !seen[p.id]) { seen[p.id] = 1; places.push(p); } });
  }
  let old = 0;
  try { old = JSON.parse(fs.readFileSync(OUT, 'utf8')).places.length; } catch (e) { old = 0; }
  if (places.length < 30 || (old && places.length < old * 0.6)) throw new Error('podezřele málo obchodů: ' + places.length + ' (minule ' + old + ')');
  fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), source: '© OpenStreetMap contributors (ODbL)', places: places }));
  const by = places.reduce((o, p) => { const k = p.dist + ':' + p.cat; o[k] = (o[k] || 0) + 1; return o; }, {});
  console.log('::notice title=OSM::' + places.length + ' obchodů, s adresou ' + places.filter((p) => p.street).length + ', ' + JSON.stringify(by));
}

module.exports = { toPlace, query };
if (require.main === module) main().catch((e) => { console.log('::warning title=OSM::Mapa obchodů se neaktualizovala: ' + e.message); return keepPrevious().catch((x) => console.log('::warning title=OSM::Minulou mapu nešlo stáhnout: ' + x.message)).then(() => process.exit(1)); });
