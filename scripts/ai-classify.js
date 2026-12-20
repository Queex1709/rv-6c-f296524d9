'use strict';
/* AI třídění provozoven: ke každé určí, co to je (večerka, tabák, vietnamská prodejna, kancelář…).
   Vstup: site/data/data.json. Výstup: site/data/ai-types.json { id: { k: kategorie, j: v|s|n, h: otisk vstupu, at } }.
   Posílá se jen název firmy, předmět podnikání, NACE a ulice. Dávky po BATCH položkách; pokračuje při dalším běhu. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const DATA = path.join(__dirname, '..', 'site', 'data', 'data.json');
const OUT = path.join(__dirname, '..', 'site', 'data', 'ai-types.json');
const KEY = process.env.GEMINI_API_KEY;
const BASE = process.env.GEMINI_BASE || 'https://generativelanguage.googleapis.com/v1beta';
const MODELS = (process.env.GEMINI_MODEL || 'gemini-flash-latest,gemini-3.5-flash,gemini-3.5-flash-lite').split(',');
const BATCH = +process.env.AI_BATCH || 25;
const MAX_CALLS = +process.env.AI_CLS_MAX || 120;
const GAP_MS = +process.env.AI_GAP_MS || 7000;
const CATS = ['ubytovani', 'vecerka', 'potraviny', 'delikatesy', 'ovoce', 'pecivo', 'napoje', 'tabak', 'suvenyry', 'smenarna', 'vietnamska', 'obchod', 'stravovani', 'sluzby', 'kancelar', 'ostatni'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hash = (p) => crypto.createHash('md5').update([p.name, p.obor || '', p.nace || ''].join('|')).digest('hex').slice(0, 8);

const GUIDE = 'Klasifikuješ provozovny v centru Prahy (Praha 1 a 2) pro obchodní tým mobilního operátora, který hledá prodejny pro svou distribuci. ' +
  'Každé položce přiřaď přesně jednu kategorii (kód):\n' +
  'vecerka = večerka, minimarket, samoobsluha se smíšeným zbožím, non-stop prodejna, malé potraviny s pitím a cigaretami (např. Žabka, "Večerka", "Non stop")\n' +
  'potraviny = klasické potraviny a supermarkety, řetězce (Albert, Billa, Penny, Tesco, Lidl)\n' +
  'delikatesy = delikatesy, lahůdky, řeznictví, uzeniny, sýry, specializované potraviny, víno a lihoviny\n' +
  'ovoce = ovoce a zelenina\n' +
  'pecivo = pekárna, pečivo, cukrárna, koláče\n' +
  'napoje = prodej nápojů, vinotéka, pivo, čaj, káva k odnosu\n' +
  'tabak = trafika, tabák, e-cigarety, vape\n' +
  'suvenyry = suvenýry, turistické a dárkové zboží, česká skla, matrjošky, trdelník s dárky\n' +
  'smenarna = směnárna, výměna valut\n' +
  'vietnamska = prodejna provozovaná Vietnamci: smíšené nepotravinové a drobné zboží, textil, hračky, elektronika, "Asia" market (typicky vietnamské jméno jako Nguyen, Tran, Le, Pham, Hoang, Dang, Vu, Do, Bui, Dao, Ngo, Truong, Pham + obor smíšené zboží); potraviny od Vietnamců dej vietnamska, pokud nejde zjevně o večerku\n' +
  'obchod = jiný maloobchod (oblečení, obuv, elektro, knihy, drogerie, lékárna, optika, květiny, galerie, nábytek)\n' +
  'stravovani = restaurace, bar, hospoda, kavárna, bistro, fast food, hotelová restaurace, catering\n' +
  'sluzby = kadeřnictví, kosmetika, masáže, opravny, pošta, banka, ubytování, hotel, cestovní kancelář, fitness\n' +
  'ubytovani = hotel, hostel, penzion, apartmány, ubytovací služby (nezajímavé, tam se karty nedistribuují)\n' +
  'kancelar = firma bez zjevného provozu pro zákazníky: konzultace, IT, právo, účetnictví, reklama, nemovitosti, holding, virtuální sídlo\n' +
  'ostatni = nelze rozumně určit\n' +
  'Důležité: obchodní tým hledá prodejny, kam se dají distribuovat SIM karty, takže kancelář je pro něj k ničemu. Firmy s názvem jako Consulting, Holding, Invest, Capital, Trade, Group, Advisory, Real Estate, Media, Solutions, Services a s předmětem podnikání jako poradenství, správa majetku, pronájem nemovitostí, zprostředkování, IT nebo reklama bez prodejního provozu dej kancelar. Když název ani obor nenapovídá prodejnu či službu pro zákazníky a jde o s.r.o./a.s., dej kancelar se střední jistotou.\n' +
  'Zásady: rozhoduj podle názvu, předmětu podnikání a oboru (NACE). Jméno osoby bez dalšího oboru znamená ostatni s nízkou jistotou. ' +
  'Hádej jen tehdy, když je to opravdu pravděpodobné; jinak ostatni. U každé položky uveď jistotu j: "v" = vysoká (název nebo obor to jasně říká), "s" = střední, "n" = nízká (jen odhad). ' +
  'Odpověz POUZE JSON polem ve tvaru [{"id":"...","k":"kód","j":"v|s|n"}], pro každou vstupní položku jedna.';

function line(p) { return [p.id, p.name, (p.obor || '').slice(0, 160), p.nace || '', p.street].join(' | '); }

async function call(model, batch) {
  const body = {
    contents: [{ role: 'user', parts: [{ text: GUIDE + '\n\nPoložky (id | název | předmět podnikání | NACE | ulice):\n' + batch.map(line).join('\n') }] }],
    generationConfig: { temperature: 0, responseMimeType: 'application/json' }
  };
  const r = await fetch(BASE + '/models/' + model + ':generateContent', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': KEY }, body: JSON.stringify(body) });
  if (!r.ok) {
    const t = await r.text().catch(() => ''); const e = new Error('HTTP ' + r.status + ' ' + model); e.status = r.status;
    if (r.status === 429) { e.daily = /PerDay/i.test(t); const m = t.match(/retryDelay"?:\s*"?(\d+)/); e.wait = m ? Math.min(+m[1] + 2, 70) : 30; e.body = t.replace(/\s+/g, ' ').slice(0, 220); }
    throw e;
  }
  const j = await r.json();
  const c = j.candidates && j.candidates[0];
  const text = ((c && c.content && c.content.parts) || []).map((x) => x.text || '').join('');
  const m = text.match(/\[[\s\S]*\]/);
  if (!m) throw new Error('bez JSON pole: ' + text.slice(0, 100));
  return JSON.parse(m[0]);
}
async function ask(batch) {
  for (const model of MODELS) {
    for (let k = 0; k < 3; k++) {
      try { return await call(model, batch); }
      catch (e) {
        if (e.status === 429) {
          console.log('  429: ' + e.body);
          if (e.daily || k >= 2) { const q = new Error('limit'); q.limit = true; throw q; }
          await sleep(e.wait * 1000); continue;
        }
        if (e.status === 503 || e.status === 500) { await sleep(5000 * (k + 1)); continue; }
        if (e.status === 404) break;
        throw e;
      }
    }
  }
  throw new Error('žádný model neodpověděl');
}

(async () => {
  if (!KEY) { console.log('AI třídění přeskočeno: chybí GEMINI_API_KEY.'); return; }
  if (!fs.existsSync(DATA)) return;
  const data = JSON.parse(fs.readFileSync(DATA, 'utf8'));
  let out = {}; try { out = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch (x) {}
  const evIds = new Set((data.events || []).map((e) => e.id));
  const prem = Array.isArray(data.premises) ? data.premises : Object.values(data.premises || {});
  const premIds = new Set(prem.map((p) => p.id));
  /* pořadí: nejdřív místa z událostí, pak ta, kde pravidla nic nepoznala a je znám obor, pak zbytek */
  const rank = (p) => (p.cat === 'kancelar' || p.cat === 'ubytovani' ? 9 : evIds.has(p.id) ? 0 : (p.cat === 'ostatni' && p.obor ? 1 : (p.cat === 'ostatni' ? 2 : 3)));
  const todo = prem.filter((p) => !out[p.id] || out[p.id].h !== hash(p)).sort((a, b) => rank(a) - rank(b));
  console.log('AI třídění: ' + todo.length + ' provozoven čeká, dávka ' + BATCH + ', max ' + MAX_CALLS + ' dotazů.');
  let calls = 0, done = 0;
  for (let i = 0; i < todo.length && calls < MAX_CALLS; i += BATCH) {
    const batch = todo.slice(i, i + BATCH); calls++;
    try {
      const res = await ask(batch);
      const byId = {}; batch.forEach((p) => byId[p.id] = p);
      res.forEach((o) => {
        const p = byId[String(o.id)]; if (!p) return;
        const k = CATS.includes(o.k) ? o.k : 'ostatni', j = ['v', 's', 'n'].includes(o.j) ? o.j : 'n';
        out[p.id] = { k, j, h: hash(p), at: new Date().toISOString().slice(0, 10) }; done++;
      });
    } catch (e) { console.log('  chyba dávky ' + calls + ': ' + e.message); if (e.limit) { console.log('  denní limit, končím.'); break; } }
    if (calls % 10 === 0) { fs.writeFileSync(OUT, JSON.stringify(out)); console.log('  ' + done + ' určeno…'); }
    await sleep(GAP_MS);
  }
  Object.keys(out).forEach((k) => { if (!premIds.has(k)) delete out[k]; });
  fs.writeFileSync(OUT, JSON.stringify(out));
  const cnt = {}; Object.values(out).forEach((o) => { if (o.j !== 'n') cnt[o.k] = (cnt[o.k] || 0) + 1; });
  console.log('Hotovo: ' + done + ' nově určeno, celkem ' + Object.keys(out).length + '. Jisté/střední: ' + JSON.stringify(cnt));
  try { require('./status.js').source('ai', done > 0 || todo.length === 0, { classified: Object.keys(out).length, pending: Math.max(0, todo.length - done), batch: done, note: done > 0 || todo.length === 0 ? '' : 'AI nedostupná nebo vyčerpaný limit, systém běží s pravidly z oboru' }); } catch (e) { /* stav není kritický */ }
})().catch((e) => { console.log('AI třídění selhalo: ' + e.message); try { require('./status.js').source('ai', false, { note: 'AI selhala: ' + e.message + '. Systém běží s pravidly z oboru.' }); } catch (x) { /* nic */ } });
