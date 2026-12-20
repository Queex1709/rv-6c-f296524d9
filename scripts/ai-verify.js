'use strict';
/* Noční AI ověření nových provozoven: Gemini + Google Search grounding.
   Čte site/data/data.json, výsledky ukládá do site/data/ai-verify.json (klíč = id události).
   Posílá se jen název firmy, obor a adresa provozovny. Nikdy nic nemaže ani neschvaluje, jen přidává štítek. */
const fs = require('fs');
const path = require('path');
const DATA = path.join(__dirname, '..', 'site', 'data', 'data.json');
const OUT = path.join(__dirname, '..', 'site', 'data', 'ai-verify.json');
const KEY = process.env.GEMINI_API_KEY;
const MODELS = (process.env.GEMINI_MODEL || 'gemini-flash-latest,gemini-3.5-flash,gemini-3.5-flash-lite').split(',');
let searchOn = true;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX = +process.env.AI_MAX || 40;
const DAYS = +process.env.AI_DAYS || 30;
const GAP_MS = +process.env.AI_GAP_MS || 6000;

function prompt(e, grounded) {
  if (!grounded) return 'Jsi pomocník obchodního týmu operátora. K webu nemáš přístup, odhaduj jen z názvu a oboru. Firma: ' + e.name + '\nAdresa: ' + e.street + ', Praha\n' + (e.obor ? 'Předmět podnikání: ' + String(e.obor).slice(0, 200) + '\n' : '') + 'Odpověz POUZE JSON objektem: {"typ":"večerka|tabák|vietnamská prodejna|suvenýry|směnárna|potraviny|gastro|služby|jiné","poznamka":"max 100 znaků česky, proč tento typ"}. Při nejistotě typ "jiné".';
  return 'Jsi pomocník obchodního týmu operátora. Ověř pomocí vyhledávání na webu, zda na této adrese v Praze skutečně funguje (nebo se otevírá) prodejna či provozovna.\n' +
    'Firma: ' + e.name + (e.ico ? ' (IČO ' + e.ico + ')' : '') + '\nAdresa provozovny: ' + e.street + ', ' + (e.psc || '') + ' Praha (' + (e.dist === 'P1' ? 'Praha 1' : 'Praha 2') + ')\n' +
    (e.obor ? 'Předmět podnikání: ' + String(e.obor).slice(0, 200) + '\n' : '') +
    'Odpověz POUZE jedním JSON objektem bez dalšího textu: {"verdikt":"ano|ne|nejasne","typ":"večerka|tabák|vietnamská prodejna|suvenýry|směnárna|potraviny|gastro|služby|jiné","poznamka":"max 140 znaků česky, co jsi zjistil"}. ' +
    '"ano" = našel jsi doklad, že tam provozovna je. "ne" = zjevně zrušená/nesedí. "nejasne" = nenašel jsi nic spolehlivého. Nevymýšlej si, při nejistotě dej "nejasne".';
}

async function call(model, e, grounded) {
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent';
  const body = { contents: [{ role: 'user', parts: [{ text: prompt(e, grounded) }] }], generationConfig: { temperature: 0.1 } };
  if (grounded) body.tools = [{ google_search: {} }];
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': KEY }, body: JSON.stringify(body) });
  if (!r.ok) { const err = new Error('HTTP ' + r.status + ' ' + model); err.status = r.status; throw err; }
  const j = await r.json();
  const c = j.candidates && j.candidates[0];
  const text = ((c && c.content && c.content.parts) || []).map((p) => p.text || '').join('');
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('bez JSON: ' + text.slice(0, 100));
  const o = JSON.parse(m[0]);
  const chunks = (c.groundingMetadata && c.groundingMetadata.groundingChunks) || [];
  const src = chunks.map((x) => x.web && x.web.uri).filter(Boolean).slice(0, 2);
  const v = grounded && ['ano', 'ne', 'nejasne'].includes(o.verdikt) ? o.verdikt : 'nejasne';
  return { v, g: grounded && src.length > 0, t: String(o.typ || '').slice(0, 40), n: String(o.poznamka || '').slice(0, 160), src, at: new Date().toISOString().slice(0, 10) };
}

/* Zkouší modely v pořadí; 503/500 zkusí znovu, 429 u vyhledávání vypne web a pokračuje bez něj. */
async function ask(e) {
  for (const model of MODELS) {
    for (let k = 0; k < 3; k++) {
      try { return await call(model, e, searchOn); }
      catch (err) {
        if (err.status === 429) { const q = new Error('limit'); q.limit = true; throw q; }
        if (err.status === 429) { const q = new Error('limit'); q.limit = true; throw q; }
        if (err.status === 503 || err.status === 500) { await sleep(5000 * (k + 1)); continue; }
        if (err.status === 404) break;
        throw err;
      }
    }
  }
  throw new Error('žádný model neodpověděl');
}

(async () => {
  if (!KEY) { console.log('AI ověření přeskočeno: chybí GEMINI_API_KEY.'); return; }
  if (!fs.existsSync(DATA)) return;
  const data = JSON.parse(fs.readFileSync(DATA, 'utf8'));
  let out = {};
  try { out = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch (x) {}
  const since = new Date(Date.now() - DAYS * 864e5).toISOString().slice(0, 10);
  const todo = (data.events || []).filter((e) => e.type !== 'zruseno' && e.d >= since && !out[e.id]).slice(0, MAX);
  console.log('AI ověření: ' + todo.length + ' událostí ke kontrole, modely ' + MODELS.join(','));
  let ok = 0;
  for (const e of todo) {
    try { out[e.id] = await ask(e); ok++; console.log('  ' + e.name + ' → ' + out[e.id].v + ' (' + out[e.id].t + ')'); }
    catch (err) { console.log('  chyba: ' + err.message); if (err.limit) { console.log('  denní limit, končím.'); break; } }
    await new Promise((r) => setTimeout(r, GAP_MS));
  }
  const ids = new Set((data.events || []).map((e) => e.id));
  Object.keys(out).forEach((k) => { if (!ids.has(k)) delete out[k]; });
  fs.writeFileSync(OUT, JSON.stringify(out));
  console.log('Hotovo, ověřeno ' + ok + '.');
})().catch((e) => { console.log('AI ověření selhalo: ' + e.message); });
