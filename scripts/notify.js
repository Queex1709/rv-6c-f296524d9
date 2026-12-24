'use strict';
/* Push notifikace do mobilu přes ntfy.sh (aplikace ntfy, odběr tématu NTFY_TOPIC).
   Spouští se po AI třídění: posílá jen nové leady, které ještě nebyly oznámeny, bez kanceláří.
   První běh jen zapamatuje stávající a pošle zkušební zprávu. Stav: state/notified.json */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const DATA = path.join(ROOT, 'site', 'data', 'data.json');
const TYPES = path.join(ROOT, 'site', 'data', 'ai-types.json');
const STATE = path.join(ROOT, 'state', 'notified.json');
const TOPIC = process.env.NTFY_TOPIC;
const SITE = process.env.SITE_URL || 'https://queex1709.github.io/rv-6c-f296524d9/';
const { isCarrier, isLate, salesKind, nameCat } = require('../site/diff.js');
const NAMES = { vecerka: 'večerka', potraviny: 'potraviny', delikatesy: 'delikatesy', ovoce: 'ovoce', pecivo: 'pečivo', napoje: 'nápoje', tabak: 'tabák', suvenyry: 'suvenýry', smenarna: 'směnárna', vietnamska: 'vietnamská prodejna', obchod: 'obchod', stravovani: 'stravování', sluzby: 'služby', kancelar: 'kancelář', ubytovani: 'ubytování', ostatni: '' };
const W = { vecerka: 40, tabak: 40, vietnamska: 35, suvenyry: 35, smenarna: 30, potraviny: 25, delikatesy: 20, napoje: 20, pecivo: 15, ovoce: 15, obchod: 15, stravovani: 10, sluzby: 5, ostatni: 0, kancelar: -30, ubytovani: -30 };
const today = new Date().toISOString().slice(0, 10);
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

async function push(title, message, hot) {
  const r = await fetch((process.env.NTFY_BASE || 'https://ntfy.sh') + '/', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ topic: TOPIC, title, message, click: SITE, tags: [hot ? 'fire' : 'round_pushpin'], priority: hot ? 4 : 3 }) });
  if (!r.ok) throw new Error('ntfy HTTP ' + r.status);
}

(async () => {
  if (!TOPIC) { console.log('Notifikace přeskočeny: chybí NTFY_TOPIC.'); return; }
  const data = JSON.parse(fs.readFileSync(DATA, 'utf8'));
  let types = {}; try { types = JSON.parse(fs.readFileSync(TYPES, 'utf8')); } catch (x) {}
  let st = null; try { st = JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch (x) {}
  const evs = (data.events || []).filter((e) => e.type !== 'zruseno');
  const cat = (e) => { const a = types[e.id]; const k = a && a.j !== 'n' && !(a.k === 'ostatni' && e.cat !== 'ostatni') ? a.k : e.cat; return nameCat(e.name) || k; };
  fs.mkdirSync(path.dirname(STATE), { recursive: true });
  if (!st) {
    fs.writeFileSync(STATE, JSON.stringify({ sent: evs.map((e) => e.id), at: today }));
    await push('Radar provozoven: notifikace zapnuty', 'Od teď vám sem přijdou nové provozovny a změny nájemců v Praze 1 a 2 (bez kanceláří, hotelů a restaurací).', false);
    console.log('První běh: stávající události zapamatovány, zkušební zpráva odeslána.'); return;
  }
  const sent = new Set(st.sent || []);
  const fresh = evs.filter((e) => !sent.has(e.id) && !isLate(e) && salesKind(e, cat(e), false) !== 'ne' && !isCarrier(e.name) && days(e.d, today) <= 7);
  fresh.sort((a, b) => (W[cat(b)] || 0) - (W[cat(a)] || 0));
  if (fresh.length) {
    const hot = fresh.filter((e) => (W[cat(e)] || 0) >= 30);
    const line = (e) => '• ' + (NAMES[cat(e)] ? NAMES[cat(e)] + ': ' : '') + e.name + ', ' + e.street + (e.type === 'najemce' ? ' (nový nájemce)' : '');
    const msg = fresh.slice(0, 8).map(line).join('\n') + (fresh.length > 8 ? '\n… a ' + (fresh.length - 8) + ' dalších' : '');
    await push(fresh.length + (fresh.length === 1 ? ' nové místo' : (fresh.length < 5 ? ' nová místa' : ' nových míst')) + ' v Praze 1 a 2' + (hot.length ? ' · ' + hot.length + ' zajímavých' : ''), msg, hot.length > 0);
    console.log('Odesláno ' + fresh.length + ' oznámení.');
  } else console.log('Žádné nové leady k oznámení.');
  evs.forEach((e) => sent.add(e.id));
  const ids = new Set(evs.map((e) => e.id));
  fs.writeFileSync(STATE, JSON.stringify({ sent: [...sent].filter((i) => ids.has(i)), at: today }));
})().catch((e) => console.log('Notifikace selhaly: ' + e.message));
