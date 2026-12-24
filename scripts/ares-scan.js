'use strict';
/* Automatické zjišťování provozoven přes ARES (živnostenský rejstřík) po jednotlivých IČO.

   Jak se hledá, aby nic neuniklo i při sídle jinde:
   1) NOVÉ FIRMY: z otevřených dat ČSÚ (res_data.csv) se vezmou všechny subjekty, které vznikly v posledních
      WATCH_DAYS dnech (výchozí 90), BEZ OHLEDU NA SÍDLO. Každá se zkontroluje v ARES jednou za 7 dní,
      protože provozovna se v rejstříku často objeví až s odstupem.
   2) ZNÁMÉ FIRMY V P1/P2: každé IČO, které už má provozovnu v Praze 1/2, se kontroluje každé 3 dny
      (nová provozovna, zrušení, změna).
   3) POMALÝ PRŮCHOD: všechny firmy se sídlem v Praze 1/2 (CRAWL_SEAT) se postupně projdou podle IČO,
      v dávkách (MAX_CALLS na běh). Tím se najdou i staré firmy, které teprve otevřely provozovnu.
   Co zůstává mimo dosah: stará firma se sídlem mimo Prahu 1/2, která si otevře první provozovnu v P1/P2
   (není nová a není v seznamu známých). To veřejná data nedovolí zjistit.

   Nastavení (prostředí): ROS_URL, ROS_FILE, ARES_BASE, MAX_CALLS (60000), MAX_MINUTES (300), CONCURRENCY (4), ARES_RPS (6),
   WATCH_DAYS (90), CRAWL_SEAT (regulární výraz, výchozí "Praha ?[12]($|[^0-9])"), SCAN_ICO (seznam IČO čárkou – jen na zkoušku). */
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { spawn } = require('child_process');
const D = require('../site/diff.js');
const G = require('./guards.js');

const ROOT = path.join(__dirname, '..');
const STATE_FILE = path.join(ROOT, 'state', 'ares.json');
const ARES = (process.env.ARES_BASE || 'https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty-rzp').replace(/\/$/, '');
const ROS_URL = process.env.ROS_URL || 'https://opendata.csu.gov.cz/soubory/od/od_org03/res_data.csv';
const num = (v, d) => (v !== undefined && v !== '' && !isNaN(+v) ? +v : d);

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function addDays(iso, n) { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function pad8(s) { s = String(s).replace(/\D/g, ''); return s && s.length < 8 ? ('00000000' + s).slice(-8) : s; }

/* ---------- ARES: odpověď -> řádky pro rowsToPremises ---------- */
/* Struktura odpovědi se hledá tolerantně: pole „provozovny“ a „obchodniJmeno“ kdekoli v JSONu. */
function walk(node, fn) {
  if (Array.isArray(node)) { node.forEach((n) => walk(n, fn)); return; }
  if (node && typeof node === 'object') {
    Object.keys(node).forEach((k) => { fn(k, node[k], node); walk(node[k], fn); });
  }
}
function addressText(a) {
  if (!a) return { text: '', part: '', am: '' };
  if (typeof a === 'string') return { text: a, part: '', am: '' };
  let text = a.textovaAdresa || '';
  const part = [a.nazevMestskeCastiObvodu, a.nazevCastiObce, a.nazevObce].filter(Boolean).join(' ');
  if (!text) {
    const street = a.nazevUlice || a.nazevCastiObce || a.nazevObce || '';
    const cd = a.cisloDomovni, co = a.cisloOrientacni ? a.cisloOrientacni + (a.cisloOrientacniPismeno || '') : '';
    const no = cd ? cd + (co ? '/' + co : '') : co;
    text = [street + (no ? ' ' + no : ''), a.nazevObce, [a.psc, a.nazevObce].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  }
  return { text: text, part: part, am: a.kodAdresnihoMista ? String(a.kodAdresnihoMista) : '' };
}
/* vrací { rows, found } – found = kolik provozoven odpověď obsahovala (včetně neaktivních).
   Skutečný tvar odpovědi: zaznamy[].zivnosti[].provozovny[] (provozovna má sidloProvozovny, platnostOd, popř. platnostDo,
   obor je v předmětu podnikání živnosti). Zaniklé živnosti a provozovny se přeskočí. */
function extractRows(json, ico, today) {
  let name = '';
  const lists = [];
  walk(json, (k, v, parent) => {
    if (k === 'obchodniJmeno' && typeof v === 'string' && !name) name = v;
    if (k === 'provozovny' && Array.isArray(v)) lists.push({ list: v, parent: parent || {} });
  });
  const byIcp = {}; const order = []; let found = 0;
  lists.forEach((L) => L.list.forEach((p) => {
    found++;
    if (p.platnostDo && String(p.platnostDo).slice(0, 10) < today) return; /* zaniklá */
    if (L.parent.datumZaniku && String(L.parent.datumZaniku).slice(0, 10) < today) return; /* zaniklá živnost */
    const a = addressText(p.sidloProvozovny || p.adresaProvozovny || p.adresa);
    const obory = (p.oboryCinnosti || []).filter((o) => !o.platnostDo).map((o) => o.oborNazev).filter(Boolean);
    if (L.parent.predmetPodnikani) obory.push(String(L.parent.predmetPodnikani).replace(/\s+/g, ' ').trim());
    const key = p.icp !== undefined && p.icp !== null ? String(p.icp) : ico + '@' + a.text;
    if (byIcp[key]) { byIcp[key]['Obor'] += '; ' + obory.join('; '); return; }
    byIcp[key] = {
      'IČP': p.icp !== undefined && p.icp !== null ? String(p.icp) : '',
      'IČO': ico, 'Název': p.nazev || name, 'Adresa': a.text, 'Městská část': a.part,
      'Obor': obory.join('; '), 'Od': p.platnostOd ? String(p.platnostOd).slice(0, 10) : '', 'AM': a.am
    };
    order.push(key);
  }));
  return { rows: order.map((k) => byIcp[k]), found: found, name: name };
}
function rowsToPrem(rows) {
  if (!rows.length) return [];
  const map = { id: 'IČP', ico: 'IČO', name: 'Název', address: 'Adresa', district: 'Městská část', cat: 'Obor' };
  const res = D.rowsToPremises(rows, map);
  const extra = {};
  rows.forEach((r) => { extra[r['IČP'] || (r['IČO'] + '@' + D.addrKey(r['Adresa']))] = r; });
  res.premises.forEach((p) => {
    const r = extra[p.id] || {};
    p.since = r['Od'] || '';
    if (r['AM']) p.am = r['AM'];
    const o = String(r['Obor'] || '').replace(/\s+/g, ' ').trim();
    if (o) p.obor = o.length > 300 ? o.slice(0, 298) + '…' : o;
  });
  return res.premises;
}

/* ---------- klient ARES ---------- */
const stats = { calls: 0, notFound: 0, errors: 0, empty: 0, throttled: 0, held: 0, codes: {} };
/* společný omezovač rychlosti: ARES občas odpoví 403 při příliš rychlém sledu dotazů, proto se při 403 zpomalí a chvíli počká */
const BASE_GAP = 1000 / num(process.env.ARES_RPS, 6);
const rate = { gap: BASE_GAP, slot: 0, pausedUntil: 0, ok: 0, sample: '' };
async function throttle() {
  const now = Date.now();
  const start = Math.max(now, rate.slot, rate.pausedUntil);
  rate.slot = start + rate.gap;
  if (start > now) await sleep(start - now);
}
async function fetchIco(ico) {
  for (let attempt = 0; attempt < 4; attempt++) {
    await throttle();
    stats.calls++;
    try {
      const r = await fetch(ARES + '/' + ico, { headers: { Accept: 'application/json', 'User-Agent': 'radar-provozoven' } });
      if (r.status === 404) { stats.notFound++; rate.ok++; return { missing: true }; }
      if (r.status === 403 || r.status === 429 || r.status >= 500) {
        stats.codes[r.status] = (stats.codes[r.status] || 0) + 1; stats.throttled++;
        if (!rate.sample) { rate.sample = r.status + ' ' + (await r.text().catch(() => '')).slice(0, 200); console.log('Ukázka odmítnutí ARES: ' + rate.sample); }
        rate.pausedUntil = Date.now() + 15000 * (attempt + 1);
        rate.gap = Math.min(rate.gap * 1.4, 1000);
        continue;
      }
      if (!r.ok) { stats.codes[r.status] = (stats.codes[r.status] || 0) + 1; stats.errors++; return { error: 'HTTP ' + r.status }; }
      if (++rate.ok % 300 === 0) rate.gap = Math.max(BASE_GAP, rate.gap * 0.85);
      return { json: await r.json() };
    } catch (e) { stats.codes[(e.cause && e.cause.code) || e.name] = (stats.codes[(e.cause && e.cause.code) || e.name] || 0) + 1; await sleep(1500 * (attempt + 1)); }
  }
  stats.errors++;
  return { error: 'neodpovídá' };
}

/* ---------- ROS (ČSÚ) ---------- */
function splitLine(line, delim) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === delim) { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur); return out;
}
/* Stáhne velký soubor s opakováním; po přerušení naváže (Range), a když server Range neumí, začne znovu. */
async function downloadResumable(url, file) {
  const fsp = fs.promises;
  fs.rmSync(file, { force: true });
  let total = 0, lastErr = null;
  for (let attempt = 1; attempt <= 8; attempt++) {
    let have = 0; try { have = fs.statSync(file).size; } catch (e) { have = 0; }
    try {
      const headers = { 'User-Agent': 'radar-provozoven' };
      if (have > 0) headers.Range = 'bytes=' + have + '-';
      const res = await fetch(url, { headers });
      if (res.status === 416 && have > 0) return; /* už je celé */
      if (!res.ok) throw new Error('HTTP ' + res.status);
      let flags = 'w';
      if (have > 0 && res.status === 206) flags = 'a'; else have = 0;
      if (!total) { const cl = +res.headers.get('content-length'); if (cl) total = cl + have; }
      await require('stream/promises').pipeline(require('stream').Readable.fromWeb(res.body), fs.createWriteStream(file, { flags }));
      const size = (await fsp.stat(file)).size;
      if (total && size < total) throw new Error('neúplné: ' + size + ' z ' + total);
      return;
    } catch (e) {
      lastErr = e; console.log('Stažení ROS: pokus ' + attempt + ' přerušen (' + e.message + '), zkouším znovu.');
      await new Promise((r) => setTimeout(r, 4000 * attempt));
    }
  }
  throw new Error('Stažení ROS selhalo: ' + (lastErr && lastErr.message));
}
async function openRos(url, local, label) {
  url = url || ROS_URL; local = local === undefined ? process.env.ROS_FILE : local;
  if (local) return { stream: fs.createReadStream(local, 'utf8'), done: () => {} };
  const tmp = path.join(os.tmpdir(), 'radar-' + (label || 'ros') + '.' + (/\.zip(\?|$)/i.test(url) ? 'zip' : 'csv'));
  await downloadResumable(url, tmp);
  if (/\.zip$/.test(tmp)) {
    const p = spawn('unzip', ['-p', tmp]); p.stdout.setEncoding('utf8');
    return { stream: p.stdout, done: () => fs.rmSync(tmp, { force: true }) };
  }
  return { stream: fs.createReadStream(tmp, 'utf8'), done: () => fs.rmSync(tmp, { force: true }) };
}
const hn = (s) => D.norm(s).replace(/[^a-z0-9]/g, '');
/* Projde ROS a vrátí { fresh: [ico...] (vznik v okně), seat: [ico...] (sídlo v P1/P2) } */
async function readRos(today) {
  const watchFrom = addDays(today, -num(process.env.WATCH_DAYS, 90));
  const seatRe = new RegExp(process.env.CRAWL_SEAT || 'Praha ?[12]($|[^0-9])', 'i');
  const src = await openRos();
  const rl = readline.createInterface({ input: src.stream, crlfDelay: Infinity });
  let delim = ';', idx = null, header = null;
  const fresh = [], seatHi = [], seatLo = [];
  const forms = (process.env.FORMS || '101,105,107,111,112,113,117,118,121,141,145,161,205').split(',');
  const hiRe = new RegExp(process.env.PRIORITY_NACE || '^(47|56|96|55|82|79)');
  let n = 0;
  for await (const line of rl) {
    if (!line) continue;
    if (!header) {
      const clean = line.replace(/^﻿/, '');
      delim = (clean.split(';').length >= clean.split(',').length) ? ';' : ',';
      header = splitLine(clean, delim);
      const H = header.map(hn);
      const find = (re) => H.findIndex((h) => re.test(h));
      idx = {
        ico: H.findIndex((h) => h === 'ico'),
        born: find(/vznik|datumvz|dtvz|ddatvzn|zalozen/),
        ended: find(/zanik|datumza|dtza|ddatzan/),
        forma: H.findIndex((h) => h === 'forma'),
        nace: H.findIndex((h) => h === 'nace' || h === 'naceprevazujici' || h === 'cznace'),
        seat: H.map((h, i) => (/sidlo|adr|psc|obec|obce|ulice/.test(h) ? i : -1)).filter((i) => i >= 0)
      };
      if (idx.ico < 0 || idx.born < 0) {
        throw new Error('V ROS nenalezen sloupec IČO nebo data vzniku. Sloupce: ' + header.join(' | '));
      }
      continue;
    }
    n++;
    const f = splitLine(line, delim);
    const ico = pad8(f[idx.ico]);
    if (!ico) continue;
    if (idx.ended >= 0 && f[idx.ended] && /\d/.test(f[idx.ended])) continue; /* zaniklé */
    const born = String(f[idx.born] || '').trim().replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3').slice(0, 10).replace(/^(\d{1,2})\.(\d{1,2})\.(\d{4}).*$/, (m, d, mo, y) => y + '-' + ('0' + mo).slice(-2) + '-' + ('0' + d).slice(-2));
    if (idx.forma >= 0 && forms.indexOf(String(f[idx.forma]).trim()) === -1) continue; /* spolky, SVJ apod. nemají živnostenské provozovny */
    if (/^\d{4}-\d\d-\d\d$/.test(born) && born >= watchFrom) fresh.push({ ico: ico, born: born });
    if (idx.seat.length && seatRe.test(idx.seat.map((i) => f[i]).join(' '))) {
      (idx.nace >= 0 && hiRe.test(String(f[idx.nace]).trim()) ? seatHi : seatLo).push(ico);
    }
  }
  src.done();
  seatHi.sort(); seatLo.sort();
  console.log('ROS: ' + n + ' řádků, nové firmy (od ' + watchFrom + '): ' + fresh.length + ', sídlo P1/P2: ' + (seatHi.length + seatLo.length) + ' (z toho obchod, stravování a služby ' + seatHi.length + ').');
  if (!idx.seat.length) console.log('Upozornění: v ROS jsem nenašel sloupce se sídlem, průchod podle sídla se přeskočí.');
  return { fresh: fresh, seatHi: seatHi, seatLo: seatLo, rows: n };
}

/* ---------- seznam všech provozoven z registru osob (měsíční) ----------
   Zachytí i firmy se sídlem mimo Prahu 1 a 2, které tu mají provozovnu. Vrací [{ ico, since }], nejnovější zahájení první. */
/* Kódy adresních míst v MČ Praha 1 a 2 (RÚIAN, měsíční CSV ČÚZK). Seznam provozoven ROS má u většiny řádků jen tento kód, ne text adresy. */
const RUIAN_ADR = (ymd) => 'https://vdp.cuzk.gov.cz/vymenny_format/csv/' + ymd + '_OB_554782_ADR.csv.zip';
function parseAreaCodes(text) {
  const set = new Set();
  text.split(/\r?\n/).forEach((l) => { const f = l.split(';'); if (f[4] === 'Praha 1' || f[4] === 'Praha 2') set.add(f[0]); });
  return set;
}
async function readAreaCodes(today) {
  if (process.env.RUIAN_ADR_FILE) return parseAreaCodes(fs.readFileSync(process.env.RUIAN_ADR_FILE, 'latin1'));
  const tmp = path.join(os.tmpdir(), 'radar-adr.zip');
  let last;
  const d = new Date(today + 'T00:00:00Z');
  for (let back = 0; back < 3; back++) { /* soubor nese datum posledního dne měsíce */
    const ymd = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - back, 0)).toISOString().slice(0, 10).replace(/-/g, '');
    try {
      const r = await fetch(RUIAN_ADR(ymd), { headers: { 'User-Agent': 'radar-provozoven' }, signal: AbortSignal.timeout(180000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      fs.writeFileSync(tmp, Buffer.from(await r.arrayBuffer()));
      const text = require('child_process').execFileSync('unzip', ['-p', tmp], { maxBuffer: 1 << 28 }).toString('latin1');
      const set = parseAreaCodes(text);
      if (set.size < 1000) throw new Error('jen ' + set.size + ' adres');
      return set;
    } catch (e) { last = e; }
  }
  throw last;
}

/* ROS od 11/2024 spravuje Digitální a informační agentura; adresa u ČSÚ je jen záloha */
const PROV_URLS = process.env.ROS_PROV_URL ? [process.env.ROS_PROV_URL] : [
  'https://www.szrcr.cz/images/dokumenty/ROS/Otevrena%20data/ros02_data.csv',
  'https://opendata.csu.gov.cz/soubory/od/od_ros01/ros02_data.csv'];
async function openProv() {
  if (process.env.ROS_PROV_FILE) return openRos(PROV_URLS[0], process.env.ROS_PROV_FILE, 'provozovny');
  let last;
  for (const u of PROV_URLS) {
    try { return await openRos(u, '', 'provozovny'); } catch (e) { last = e; console.log('Provozovny ROS: ' + u + ' selhalo: ' + e.message); }
  }
  throw last;
}
const PROV_AREA = /Praha ?[12](?![0-9])|(^|[^0-9])(11[08]|12[018]) ?[0-9]{2}[ ,]+Praha/i;
async function readProvozovny(today) {
  let codes = new Set();
  if (!process.env.ROS_PROV_FILE || process.env.RUIAN_ADR_FILE) {
    try { codes = await readAreaCodes(today); } catch (e) { console.log('::warning title=Provozovny ROS::adresy RÚIAN se nenačetly (' + e.message + '), hledám jen podle textu adresy'); }
  }
  const src = await openProv();
  const rl = readline.createInterface({ input: src.stream, crlfDelay: Infinity });
  let idx = null, delim = ',', rows = 0;
  const by = {};
  for await (const line of rl) {
    if (!line) continue;
    if (!idx) {
      const clean = line.replace(/^\uFEFF/, '');
      delim = clean.split(';').length > clean.split(',').length ? ';' : ',';
      const H = splitLine(clean, delim).map(hn);
      idx = { ico: H.indexOf('ico'), from: H.indexOf('datzah'), to: H.indexOf('datukon'), adr: H.indexOf('ptextadr'), kod: H.indexOf('pkodadm') };
      if (idx.ico < 0 || idx.adr < 0) throw new Error('neznámé sloupce: ' + clean.slice(0, 200));
      continue;
    }
    rows++;
    const f = splitLine(line, delim);
    const to = idx.to >= 0 ? String(f[idx.to] || '').slice(0, 10) : '';
    if (/^\d{4}-\d\d-\d\d$/.test(to) && to < today) continue;
    if (!(idx.kod >= 0 && codes.has(f[idx.kod])) && !PROV_AREA.test(f[idx.adr] || '')) continue;
    const ico = pad8(f[idx.ico] || '');
    if (!ico) continue;
    const since = idx.from >= 0 ? String(f[idx.from] || '').slice(0, 10) : '';
    if (!by[ico] || since > by[ico]) by[ico] = since;
  }
  src.done();
  return { rows: rows, list: Object.keys(by).map((ico) => ({ ico: ico, since: by[ico] })).sort((a, b) => (a.since < b.since ? 1 : -1)) };
}

/* ---------- hlavní běh ---------- */
/* prev = { premises: {id: premise} }; vrací { cur: [premise], silent: počet tiše přidaných, stats } */
async function run(prev, today) {
  const st = fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) : { fresh: {}, known: {}, cursor: '' };
  st.miss = st.miss || {};
  const maxCalls = num(process.env.MAX_CALLS, 60000);
  const deadline = Date.now() + num(process.env.MAX_MINUTES, 280) * 60000;
  const conc = num(process.env.CONCURRENCY, 4);

  /* fronta */
  let fresh = [], seatHi = [], seatLo = [], rosRows = 0;
  if (process.env.SCAN_ICO) fresh = process.env.SCAN_ICO.split(',').map((i) => ({ ico: pad8(i), born: today }));
  else { const r = await readRos(today); fresh = r.fresh; seatHi = r.seatHi; seatLo = r.seatLo; rosRows = r.rows; }
  const queue = []; const queued = {};
  const add = (ico, kind) => { if (!queued[ico]) { queued[ico] = kind; queue.push({ ico: ico, kind: kind }); } };
  /* nové firmy: čím mladší, tím častěji (do 14 dní každé 2 dny, do 45 dní každých 5 dní, pak po 10 dnech) */
  fresh.sort((a, b) => (a.born < b.born ? 1 : -1)).forEach((f) => {
    const age = D.daysBetween(f.born, today), every = age <= 14 ? 2 : (age <= 45 ? 5 : 10);
    const last = st.fresh[f.ico];
    if (!last || last <= addDays(today, -every)) add(f.ico, 'fresh');
  });
  Object.keys(st.known).forEach((i) => { if (st.known[i] <= addDays(today, -3)) add(i, 'known'); });
  /* seznam provozoven: firmy s provozovnou v P1/P2, které ještě nesledujeme. Znovu až po 30 dnech nebo při novějším zahájení.
     Výpadek tohoto zdroje sken neblokuje. */
  st.prov = st.prov || {};
  if (!process.env.SCAN_ICO && (!process.env.ROS_FILE || process.env.ROS_PROV_FILE)) {
    try {
      const pr = await readProvozovny(today);
      let n = 0;
      pr.list.forEach((x) => {
        const last = st.prov[x.ico];
        if (!st.known[x.ico] && (!last || last <= addDays(today, -30) || x.since > last) && !queued[x.ico]) { add(x.ico, 'prov'); n++; }
      });
      console.log('::notice title=Provozovny ROS::řádků ' + pr.rows + ', firem s provozovnou v P1/P2 ' + pr.list.length + ', z toho dosud nesledovaných ve frontě ' + n);
    } catch (e) { console.log('::warning title=Provozovny ROS::seznam provozoven se nenačetl: ' + e.message); }
  }
  /* pomalý průchod sídel v P1/P2: nejdřív obor (obchod, stravování, služby), pak ostatní; každá skupina má vlastní kurzor */
  const cur0 = { hi: st.cursorHi || '', lo: st.cursorLo || st.cursor || '' };
  const restHi = seatHi.filter((i) => i > cur0.hi), restLo = seatLo.filter((i) => i > cur0.lo);
  const wrapped = !restHi.length && !restLo.length && (seatHi.length + seatLo.length) > 0;
  (restHi.length || seatHi.length === 0 ? restHi : seatHi).forEach((i) => add(i, 'crawlHi'));
  (restLo.length || seatLo.length === 0 ? restLo : seatLo).forEach((i) => add(i, 'crawlLo'));
  const mandatoryQueued = queue.filter((j) => j.kind === 'fresh' || j.kind === 'known').length; let mandatoryDone = 0;
  console.log('Fronta: ' + queue.length + ' IČO (limit ' + maxCalls + ' dotazů).');

  /* uzavřené/zachované provozovny */
  const prevBy = {};
  Object.keys(prev.premises).forEach((id) => { const p = prev.premises[id]; (prevBy[p.ico] = prevBy[p.ico] || []).push(p); });
  const result = {};            /* ico -> aktuální provozovny (jen pro prohledaná IČO) */
  const origin = {};            /* ico -> kind */
  let pos = 0, maxHi = '', maxLo = '', silent = 0;
  const wantDist = (process.env.DISTRICTS || 'P1,P2').split(',');

  async function worker() {
    while (pos < queue.length && stats.calls < maxCalls && Date.now() < deadline) {
      const job = queue[pos++];
      const r = await fetchIco(job.ico);
      if (r.error) continue;                       /* zkusí se příště */
      if (job.kind === 'fresh' || job.kind === 'known') mandatoryDone++;
      if (job.kind === 'crawlHi' && job.ico > maxHi) maxHi = job.ico;
      if (job.kind === 'crawlLo' && job.ico > maxLo) maxLo = job.ico;
      if (job.kind === 'fresh') st.fresh[job.ico] = today;
      if (job.kind === 'prov') st.prov[job.ico] = today;
      let ex = { found: 0, rows: [] };
      if (!r.missing) { ex = extractRows(r.json, job.ico, today); if (!ex.found) stats.empty++; }
      const prems = r.missing ? [] : rowsToPrem(ex.rows).filter((p) => wantDist.indexOf(p.dist) !== -1);
      /* prázdná odpověď nebo 404 u IČO, které provozovny mělo, nestačí k zániku: zrušení až po opakovaném prázdném výsledku */
      const m0 = st.miss[job.ico]; const m = typeof m0 === 'number' ? { n: m0, last: '' } : (m0 || { n: 0, last: '' });
      const outside = ex.rows.length - prems.length;
      const dec = G.decideIco({ known: !!prevBy[job.ico], missing: !!r.missing, found: ex.found, rows: prems.length, outside: outside, streak: m.n, last: m.last, today: today });
      if (dec.streak) st.miss[job.ico] = { n: dec.streak, last: dec.last }; else delete st.miss[job.ico];
      if (dec.reason === 'mimo_oblast') stats.outside = (stats.outside || 0) + 1;
      if (dec.action === 'keep') { stats.held++; continue; }
      result[job.ico] = prems; origin[job.ico] = job.kind;
      if (prems.length) st.known[job.ico] = today; else if (st.known[job.ico]) st.known[job.ico] = today;
    }
  }
  await Promise.all(Array.from({ length: conc }, worker));
  /* kurzor průchodu: nejvyšší hotové IČO; když už ve frontě nic z průchodu nezbylo, začne se příště znovu */
  const left = queue.slice(pos);
  st.cursorHi = left.some((j) => j.kind === 'crawlHi') ? (maxHi || cur0.hi) : '';
  st.cursorLo = left.some((j) => j.kind === 'crawlLo') ? (maxLo || cur0.lo) : '';
  delete st.cursor;
  /* IČO, která už nemají žádnou provozovnu v P1/P2, ze „známých“ vypadnou po 30 dnech */
  Object.keys(st.known).forEach((i) => { if (st.known[i] < addDays(today, -30) && !(result[i] && result[i].length)) delete st.known[i]; });
  Object.keys(st.fresh).forEach((i) => { if (st.fresh[i] < addDays(today, -120)) delete st.fresh[i]; });

  /* složení výsledku: neprohledaná IČO zůstávají beze změny */
  const cur = [];
  Object.keys(prev.premises).forEach((id) => { const p = prev.premises[id]; if (!(p.ico in result)) cur.push(p); });
  const recent = addDays(today, -45);
  Object.keys(result).forEach((ico) => {
    result[ico].forEach((p) => {
      const isNew = !prev.premises[p.id];
      /* při průchodu starých firem se dávno existující provozovny uloží potichu jako výchozí stav */
      if (isNew && /^(crawl|prov)/.test(origin[ico]) && !(p.since && p.since >= (origin[ico] === 'prov' ? addDays(today, -75) : recent))) { prev.premises[p.id] = Object.assign({}, p); silent++; }
      const q = Object.assign({}, p); delete q.since;
      const old = prev.premises[p.id];
      if (old && typeof old.lat === 'number' && (!old.am || !q.am || old.am === q.am)) { q.lat = old.lat; q.lon = old.lon; }
      cur.push(q);
    });
  });
  Object.keys(prev.premises).forEach((id) => { const p = prev.premises[id]; delete p.since; });
  /* datum zahájení prohledaných provozoven; k událostem ho doplní sync.js */
  const since = {};
  Object.keys(result).forEach((ico) => result[ico].forEach((p) => { if (p.since) since[p.id] = p.since; }));

  Object.keys(st.miss).forEach((i) => { if (!prevBy[i]) delete st.miss[i]; });
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE + '.next', JSON.stringify(st));   /* platným se stane až po schválení výsledku (promoteState) */
  console.log('ARES: dotazů ' + stats.calls + ', bez záznamu ' + stats.notFound + ', chyb ' + stats.errors + ', odpovědí bez provozoven ' + stats.empty +
    ', zpomaleno kvůli odmítnutí ' + stats.throttled + 'x, kódy ' + JSON.stringify(stats.codes) + ', konečná rychlost ' + (1000 / rate.gap).toFixed(1) + '/s, prohledáno ' + Object.keys(result).length + ' IČO, tiše přidáno ' + silent + '.');
  if (stats.calls > 50 && stats.errors > stats.calls * 0.5) throw new Error('ARES odpovídá chybami u většiny dotazů, zkontrolujte ARES_BASE a dostupnost.');
  console.log('Pojistka: ' + stats.held + ' IČO s prázdnou odpovědí ponecháno beze změny (zánik až po ' + G.EMPTY_STREAK + ' opakováních).');
  return { since: since, cur: cur, silent: silent, stats: stats, queued: queue.length, scanned: Object.keys(result).length, mandatoryQueued: mandatoryQueued, mandatoryDone: mandatoryDone, rosRows: rosRows };
}

/* Po schválení výsledku (úplný sken, žádná podezřelá změna) se rozpracovaný stav stane platným. */
function promoteState() { if (fs.existsSync(STATE_FILE + '.next')) fs.renameSync(STATE_FILE + '.next', STATE_FILE); }

module.exports = { parseAreaCodes, promoteState, readProvozovny, PROV_AREA, splitLine, run, extractRows, rowsToPrem, addressText, readRos };
