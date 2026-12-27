(function () {
  'use strict';
  var D = window.RadarDiff;
  var CATS = D.CATS;

  var TYPE = {
    dohledano: { label: 'Nově dohledáno' },
    nova: { label: 'Nová provozovna', bg: '#E3F3E8', fg: '#14532D' },
    najemce: { label: 'Změna nájemce', bg: '#FFEFD0', fg: '#6B3A00' },
    zruseno: { label: 'Zrušeno', bg: '#E9EAEC', fg: '#43474F' }
  };
  var STATUS = {
    novy: { label: 'Nový lead', bg: '#FCE4E7', fg: '#8A0A20', bar: '#C8102E' },
    osloveno: { label: 'Osloveno', bg: '#E1ECFA', fg: '#133C75', bar: '#2F6DB5' },
    uzavreno: { label: 'Uzavřeno', bg: '#2B2E33', fg: '#FFFFFF', bar: '#2B2E33' }
  };
  var NEXT = { novy: 'osloveno', osloveno: 'uzavreno', uzavreno: 'novy' };
  var NACE_TXT = {
    '47.11': 'Nespecializované prodejny s převahou potravin', '47.21': 'Ovoce a zelenina', '47.24': 'Pečivo a cukrářské výrobky',
    '47.25': 'Nápoje', '47.26': 'Tabákové výrobky', '47.29': 'Ostatní potraviny', '47.78': 'Ostatní specializovaný maloobchod'
  };
  var POS_STEP = 300;

  var state = {
    posLimit: 300, view: 'events', district: 'all', type: 'all', dist: 'all', cat: 'all', q: '', hot: false, week: false, noOffice: lsGet('radar-office') !== '0',
    data: { premises: [], events: [], closed: [], demo: false }, mode: 'github',
    statuses: {}, hidden: {}, distrib: null, shared: null, lastSeen: null, evByPrem: {}, banner: ''
  };

  /* ---------- pomocné ---------- */
  function $(id) { return document.getElementById(id); }
  function esc(t) { return String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function pad2(n) { return ('0' + n).slice(-2); }
  function isoDate(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function fmtDate(iso) { return (+iso.slice(8, 10)) + '. ' + (+iso.slice(5, 7)) + '. ' + iso.slice(0, 4); }
  function fmtNum(n) { return Number(n).toLocaleString('cs-CZ'); }
  function distName(d) { return d === 'P1' ? 'Praha 1' : (d === 'P2' ? 'Praha 2' : '—'); }
  function mapUrl(x) { if (x.src === 'osm' && x.noAddr) return 'https://mapy.cz/zakladni?q=' + x.lat + '%2C' + x.lon; return 'https://mapy.cz/zakladni?q=' + encodeURIComponent(x.street + (x.psc ? ', ' + x.psc : '') + ' Praha'); }
  function icpOf(id) { var s = String(id).replace(/^z-/, ''); return /@|^osm-/.test(s) ? '' : s; }
  function naceText(x) {
    if (x.nace === 'ČNB') return 'Směnárna – licence ČNB';
    if (x.nace) return 'CZ-NACE ' + x.nace + (NACE_TXT[x.nace] ? ' – ' + NACE_TXT[x.nace] : '');
    if (x.obor) return x.obor.length > 90 ? x.obor.slice(0, 88) + '…' : x.obor;
    return '';
  }
  /* kategorie: AI určení (jen s jistotou vysoká/střední) má přednost před pravidly */
  function kindOf(x) { return D.salesKind(x, effCat(x), distribOf(x)); } /* patří sem SIM karty? ano / overit / ne */
  function checkTag(x) { return kindOf(x) === 'overit' ? ' <span class="aitag" title="Obecný obchod: sortiment z registru nevíme, ověřte na místě">ověřit</span>' : ''; }
  var SHOPCATS = { vecerka: 1, potraviny: 1, delikatesy: 1, tabak: 1, suvenyry: 1, smenarna: 1, vietnamska: 1, obchod: 1, stravovani: 1, ovoce: 1, pecivo: 1, napoje: 1 };
  function effCat(x) {
    var k = rawCat(x), byName = D.nameCat(x.name);
    return byName && !D.CARDCATS[k] ? byName : k;
  }
  function rawCat(x) {
    if (x.osmCat) return x.osmCat; /* mapa říká, co se v obchodě opravdu prodává */
    if (x.src === 'osm') return x.cat;
    var a = state.aity && state.aity[x.id];
    if (!a || a.j === 'n' || !CATS[a.k] || a.k === 'ostatni') return x.cat;
    if ((x.cat === 'kancelar' || x.cat === 'ubytovani') && !(a.j === 'v' && SHOPCATS[a.k])) return x.cat;
    return a.k;
  }
  function catName(x) { return CATS[effCat(x)] || 'Ostatní'; }
  function catHtml(x) { var a = state.aity && state.aity[x.id]; var ai = a && a.j !== 'n' && effCat(x) === a.k; return esc(catName(x)) + (ai ? ' <span class="aitag" title="Kategorie určila AI (' + (a.j === 'v' ? 'jistě' : 'spíše') + ')">AI</span>' : '') + checkTag(x); }
  function todayIso() { return isoDate(new Date()); }
  function addDays(iso, n) { var d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return isoDate(d); }

  var memStore = {};
  var dbp = new Promise(function (res) {
    try {
      var r = indexedDB.open('radar-provozoven', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('kv'); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { res(null); };
    } catch (e) { res(null); }
  });
  function kvGet(k) {
    return dbp.then(function (db) {
      if (!db) return memStore[k];
      return new Promise(function (res) {
        try { var q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = function () { res(q.result); }; q.onerror = function () { res(undefined); }; }
        catch (e) { res(memStore[k]); }
      });
    });
  }
  function kvSet(k, v) {
    memStore[k] = v;
    return dbp.then(function (db) {
      if (!db) return;
      return new Promise(function (res) {
        try { var tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(v, k); tx.oncomplete = res; tx.onerror = res; } catch (e) { res(); }
      });
    });
  }
  function kvDel(k) {
    delete memStore[k];
    return dbp.then(function (db) {
      if (!db) return;
      return new Promise(function (res) {
        try { var tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').delete(k); tx.oncomplete = res; tx.onerror = res; } catch (e) { res(); }
      });
    });
  }

  var keyCache = new WeakMap();
  function keyOf(x) { var k = keyCache.get(x); if (k === undefined) { k = D.addrKey(x.street); keyCache.set(x, k); } return k; }

  /* Sdílený seznam od Kláry se páruje podle adresy. V jedné budově bývá desítky firem, proto se za naše místo
     označí jen prodejní místa na dané adrese (kanceláře a ubytování ne) a při větším počtu jen ta s prodejním oborem. */
  var sharedSet = new Set();
  function buildShared() {
    sharedSet = new Set();
    if (!state.shared || !state.data) return;
    var idx = {};
    function add(x) { D.addrKeys(x.street).forEach(function (k) { (idx[k] = idx[k] || []).push(x); }); }
    state.data.premises.forEach(add); state.data.events.forEach(add);
    state.shared.rows.forEach(function (r) {
      var seen = new Set(), c = [];
      D.addrKeys(r.s).forEach(function (k) { (idx[k] || []).forEach(function (x) { if (!seen.has(x)) { seen.add(x); c.push(x); } }); });
      c = c.filter(function (x) { var k = effCat(x); return k !== 'kancelar' && k !== 'ubytovani'; });
      if (c.length > 4) { var sh = c.filter(function (x) { return SHOPCATS[effCat(x)]; }); if (sh.length) c = sh; }
      if (c.length > 6) c = [];
      c.forEach(function (x) { sharedSet.add(x); });
    });
    state.shared.matched = sharedSet.size;
  }
  function sharedHit(x) { return sharedSet.has(x); }
  /* stav zdrojů: kdy se který zdroj naposledy povedl a jak dopadly poslední běhy */
  function ageDays(iso) { return iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 864e5) : null; }
  function fmtDT(iso) { if (!iso) return 'nikdy'; var d = new Date(iso); return fmtDate(iso.slice(0, 10)) + ' ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  function loadStatus() {
    return fetch('data/status.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { state.status = j; }).catch(function () { state.status = null; });
  }
  /* obchody z OpenStreetMap: jen k datům ze serveru, neukládají se a nevytvářejí události */
  function loadOsm() {
    return fetch('data/osm.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
  }
  function addOsm(osm) {
    if (!osm || !osm.places || state.mode !== 'github' || !state.data.premises.length) return;
    var m = D.matchOsm(state.data.premises, osm.places);
    state.data.premises.forEach(function (p) { if (m.upgrades[p.id]) p.osmCat = m.upgrades[p.id]; });
    state.data.premises = state.data.premises.concat(m.extras);
    state.osmAdded = m.extras.length;
  }
  function osmTag(x) { return x.src === 'osm' ? ' <span class="aitag" title="Obchod je v mapě OpenStreetMap, v registru jsme ho na této adrese nenašli">z mapy</span>' : ''; }
  function renderStatus() {
    var el = $('srcStatus'); if (!el) return;
    var st = state.status, names = { ros: 'ČSÚ – registr osob (nové firmy)', ares: 'ARES – provozovny', ruian: 'RÚIAN – souřadnice' };
    if (!st || !st.sources) { el.innerHTML = '<h3>Stav zdrojů dat</h3><p class="sub">Stav se zapíše po první synchronizaci.</p>'; return; }
    var rows = Object.keys(names).filter(function (k) { return st.sources[k]; }).map(function (k) {
      var s = st.sources[k], age = ageDays(s.lastOk), bad = !s.ok || age === null || age > 2;
      return '<div class="srow"><span class="sdot ' + (bad ? 'bad' : 'ok') + '"></span><div><b>' + names[k] + '</b><div class="sub">Naposledy úspěšně: ' + fmtDT(s.lastOk) + (s.note ? ' · ' + esc(s.note) : '') + '</div></div></div>';
    }).join('');
    var runs = (st.runs || []).slice(0, 5).map(function (r) {
      return '<li>' + fmtDT(r.at) + ' · ' + (r.blocked ? '<b>zablokováno</b>' : (r.ok ? 'v pořádku' : '<b>chyba</b>')) + (r.ok && r.nove !== undefined ? ' · nové ' + r.nove + ', změny nájemce ' + (r.najemce || 0) + ', zrušeno ' + (r.zruseno || 0) : '') + (r.note ? ' · ' + esc(r.note) : '') + '</li>';
    }).join('');
    el.innerHTML = '<h3>Stav zdrojů dat</h3>' + rows + '<p class="sub" style="margin-top:8px"><b>Poslední běhy</b></p><ul class="runs">' + (runs || '<li>Zatím žádný záznam.</li>') + '</ul>' +
      '<p class="sub">Prázdná nebo neúplná odpověď zdroje se nebere jako zánik provozovny. Zánik se uzná až po opakovaném potvrzení.</p>';
  }
  /* Sdílený seznam distribuce je na webu jen zašifrovaný (AES-GCM). Heslo se zadá jednou na zařízení;
     v prohlížeči zůstane jen neexportovatelný klíč, seznam se rozšifruje při každém spuštění jen do paměti. */
  function b64d(t) { var bin = atob(t), a = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return a; }
  function normPass(p) { return String(p || '').toLowerCase().replace(/\s+/g, ''); }
  function deriveShared(enc, pass) {
    if (!window.crypto || !crypto.subtle) return Promise.reject(new Error('Prohlížeč nepodporuje šifrování (je potřeba https).'));
    return crypto.subtle.importKey('raw', new TextEncoder().encode(normPass(pass)), 'PBKDF2', false, ['deriveKey']).then(function (k) {
      return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: b64d(enc.salt), iterations: enc.iter, hash: 'SHA-256' }, k, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    });
  }
  function openShared(enc, key) {
    return crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64d(enc.iv) }, key, b64d(enc.data))
      .then(function (buf) { return JSON.parse(new TextDecoder().decode(buf)); });
  }
  /* klíč platí jen pro svou sůl; po novém zašifrování seznamu se heslo zadá znovu */
  function keepKey(enc, key) { return kvSet('sharedKey', { key: key, salt: enc.salt, iter: enc.iter }); }
  function applyShared(j) {
    var keys = new Set();
    j.rows.forEach(function (r) { D.addrKeys(r.s).forEach(function (k) { keys.add(k); }); });
    state.shared = { keys: keys, rows: j.rows, count: j.rows.length, source: j.source, at: j.at };
    state.sharedLocked = false;
  }
  function loadShared() {
    return Promise.all([kvGet('sharedKey'), kvGet('sharedPass'), fetch('data/distribution.enc.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; })]).then(function (v) {
      var saved = v[0], oldPass = v[1], enc = v[2];
      state.sharedEnc = enc;
      /* starší verze ukládala heslo a seznam čitelně – smazat */
      kvDel('sharedDist');
      if (!enc) return;
      var key = saved && saved.salt === enc.salt && saved.iter === enc.iter ? Promise.resolve(saved.key) : (oldPass ? deriveShared(enc, oldPass) : null);
      kvDel('sharedPass');
      if (!key) { state.sharedLocked = true; return; }
      return key.then(function (k) { return openShared(enc, k).then(function (j) { keepKey(enc, k); applyShared(j); }); })
        .catch(function () { state.sharedLocked = true; });
    }).catch(function () { /* bez sdíleného seznamu */ });
  }
  function unlockShared() {
    var inp = $('sharedPass'), res = $('resShared'), enc = state.sharedEnc;
    if (!enc) { show(res, 'Sdílený seznam na webu není.', true); return; }
    show(res, 'Odemykám…');
    deriveShared(enc, inp.value).then(function (key) {
      return openShared(enc, key).catch(function () { throw new Error('Heslo není správné.'); }).then(function (j) {
        keepKey(enc, key); applyShared(j); inp.value = '';
        prepare(); render(); renderShared();
        show(res, '<b>Odemčeno.</b> Načteno ' + fmtNum(j.rows.length) + ' míst s distribucí.');
      });
    }).catch(function (e) { show(res, esc(e.message), true); });
  }
  function renderShared() {
    renderHidden();
    var el = $('sharedBox'); if (!el) return;
    el.hidden = !state.sharedEnc && !state.shared;
    $('sharedState').textContent = state.shared ? 'Odemčeno: ' + fmtNum(state.shared.count) + ' míst (' + (state.shared.source || '') + ').' : 'Zamčeno. Zadejte heslo, které máte od správce.';
  }

  function distribOf(x) {
    if (sharedHit(x)) return true;
    if (state.distrib) return state.distrib.icos.has(x.ico) || state.distrib.keys.has(keyOf(x));
    return !!x.distrib;
  }
  function statusOf(e) { return state.statuses[e.id] || 'novy'; }

  /* ---------- data ---------- */
  function prepare() {
    var t = new Date();
    var data = state.data;
    data.premises = data.premises || []; data.events = data.events || []; data.closed = data.closed || [];
    data.events.forEach(function (e) {
      if (!e.d) e.d = isoDate(new Date(t.getFullYear(), t.getMonth(), t.getDate() - (e.ago || 0)));
    });
    data.events.forEach(function (e) { if (e.type !== 'zruseno' && D.isLate(e)) e.type = 'dohledano'; });
    state.virtual = D.virtualIds(data.premises, effCat);
    data.events.sort(function (a, b) { return a.d < b.d ? 1 : (a.d > b.d ? -1 : 0); });
    /* v rámci ulice podle orientačního čísla, ne podle popisného */
    var coll = new Intl.Collator('cs', { numeric: true }), keys = new Map();
    data.premises.forEach(function (p) { keys.set(p, D.addrKey(String(p.street || '').replace(/^poblíž /, ''))); });
    data.premises.sort(function (a, b) { return (a.dist || '').localeCompare(b.dist || '') || coll.compare(keys.get(a), keys.get(b)); });
    state.evByPrem = {};
    data.events.forEach(function (e) { if (e.type !== 'zruseno') state.evByPrem[e.id] = e; });
    buildShared();
  }

  function loadRemote() {
    return fetch('data/data.json', { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (data) {
      return fetch('data/ai-verify.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : {}; })
        .catch(function () { return {}; }).then(function (aiv) { state.aiv = aiv || {}; return data; })
        .then(function (d) {
          return fetch('data/ai-types.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : {}; })
            .catch(function () { return {}; }).then(function (t) { state.aity = t || {}; return d; });
        });
    });
  }

  /* ---------- filtry ---------- */
  /* skóre leadu: čerstvost + typ provozu (co operátora zajímá) + ověření AI; místa s naší distribucí nemají skóre */
  var CATW = { vecerka: 40, tabak: 40, vietnamska: 35, suvenyry: 35, smenarna: 30, potraviny: 25, delikatesy: 20, napoje: 20, pecivo: 15, ovoce: 15, obchod: 15, stravovani: 10, sluzby: 5, ostatni: 0, kancelar: -30, ubytovani: -30 };
  function leadScore(e) {
    if (!e || e.type === 'zruseno' || e.type === 'dohledano' || distribOf(e) || kindOf(e) === 'ne') return 0;
    var age = Math.max(0, D.daysBetween(e.d, todayIso()));
    var sc = (age <= 3 ? 30 : (age <= 7 ? 15 : (age <= 14 ? 5 : 0))) + (CATW[effCat(e)] || 0) + (e.type === 'najemce' ? 5 : 0);
    var a = state.aiv && state.aiv[e.id];
    if (a && a.g) sc += a.v === 'ano' ? 10 : (a.v === 'ne' ? -50 : 0);
    return sc;
  }
  function isHot(e) { return leadScore(e) >= 60; }
  function hotTag(e) { return isHot(e) ? ' <span class="hottag" title="Čerstvý lead v zajímavém oboru bez naší distribuce">HORKÝ</span>' : ''; }
  function pass(x, withType) {
    if (isHidden(x)) return false;
    var icoQuery = /^\s*\d{8}\s*$/.test(state.q); /* přesné IČO se najde i mezi kancelářemi a hotely */
    if (!icoQuery && isOffice(x)) return false;
    if (state.hot || state.week) {
      var ev0 = x.type ? x : state.evByPrem[x.id];
      if (!ev0) return false;
      if (state.hot && !isHot(ev0)) return false;
      if (state.week && ev0.type === 'dohledano') return false;
      if (state.week && ev0.d < addDays(todayIso(), -6)) return false;
    }
    if (state.district !== 'all' && x.dist !== state.district) return false;
    if (state.cat !== 'all' && effCat(x) !== state.cat) return false;
    if (state.dist !== 'all' && (state.dist === 'yes') !== distribOf(x)) return false;
    if (withType && state.type !== 'all' && x.type !== state.type) return false;
    if (state.q && !D.matchQuery(state.q, x, catName(x), state.fuzzy)) return false;
    return true;
  }
  function filteredEvents() { return state.data.events.filter(function (e) { return pass(e, true); }); }
  function filteredPremises() { return state.data.premises.filter(function (p) { return pass(p, false); }); }
  /* filtr „Jen prodejní místa“: v přehledu míst jen jisté prodejny, mezi změnami i neurčené obchody k ověření */
  function isOffice(x) {
    if (!state.noOffice) return false;
    if (state.cat !== 'all' && effCat(x) === state.cat) return false;
    var k = kindOf(x);
    if (k === 'ano') return false;
    if (state.cat === 'all' && state.virtual && state.virtual.has(x.id)) return true;
    return k === 'ne' || !x.type;
  }
  function isHidden(x) { return Object.prototype.hasOwnProperty.call(state.hidden, x.id); } /* „Sem karty nepatří“ */
  function inDistrict(list) { return list.filter(function (x) { return (state.district === 'all' || x.dist === state.district) && !isHidden(x) && !isOffice(x); }); }
  function hideBtn(x) { return '<button type="button" class="hidebtn" data-act="hide" data-val="' + esc(x.id) + '">Sem karty nepatří</button>'; }

  /* zvýraznění hledaných slov, bez ohledu na diakritiku */
  function hl(text) {
    text = String(text == null ? '' : text);
    var words = D.norm(state.q).split(/[\s,.;]+/).filter(function (w) { return w.length >= 2; });
    if (!words.length) return esc(text);
    var plain = Array.prototype.map.call(text, function (ch) { return ch.normalize('NFD').charAt(0).toLowerCase(); }).join('');
    var mark = [];
    words.forEach(function (w) { for (var i = plain.indexOf(w); i !== -1; i = plain.indexOf(w, i + 1)) for (var k = i; k < i + w.length; k++) mark[k] = true; });
    var out = '', i = 0;
    while (i < text.length) {
      var j = i; while (j < text.length && !mark[j] === !mark[i]) j++;
      out += mark[i] ? '<mark>' + esc(text.slice(i, j)) + '</mark>' : esc(text.slice(i, j));
      i = j;
    }
    return out;
  }
  /* při hledání jdou nahoru shody v názvu */
  function byRelevance(list) {
    if (!state.q) return list;
    var w = D.norm(state.q).split(' ')[0];
    function score(x) { var n = D.norm(x.name); return n.indexOf(w) === 0 ? 0 : (n.indexOf(w) !== -1 ? 1 : 2); }
    return list.map(function (x, i) { return [score(x), i, x]; }).sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; }).map(function (a) { return a[2]; });
  }
  /* proč něco nevidím: shody schované filtrem, shody v jiné záložce */
  function renderHints() {
    var el = $('hints'), v = state.view, out = '';
    if (state.q && v !== 'ai') {
      var fn = (v === 'events' || v === 'board') ? filteredEvents : filteredPremises;
      if (state.noOffice) {
        var shown = fn().length; state.noOffice = false; var all = fn().length; state.noOffice = true;
        if (all > shown) out += '<button type="button" class="hint" data-act="showall">Filtr „Jen prodejní místa“ skrývá další shody: ' + fmtNum(all - shown) + '. Ukázat</button>';
      }
      if (v === 'events' || v === 'board') {
        var n = filteredPremises().length;
        if (n) out += '<button type="button" class="hint" data-act="view" data-val="pos">Ve všech místech odpovídá ' + fmtNum(n) + '. Otevřít</button>';
      }
    }
    el.innerHTML = out; el.hidden = !out;
  }

  var toastTimer = null;
  function toast(text, undo) {
    var el = $('toast');
    el.innerHTML = '<span></span>' + (undo ? '<button type="button">Vrátit</button>' : '');
    el.firstChild.textContent = text;
    if (undo) el.lastChild.onclick = function () { el.hidden = true; undo(); };
    el.hidden = true; void el.offsetWidth; el.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { el.hidden = true; }, 6000);
  }
  function unhide(id) { delete state.hidden[id]; kvSet('hidden', state.hidden); render(); renderHidden(); }
  function hide(id, btn) {
    var x = state.data.premises.filter(function (p) { return p.id === id; })[0] || state.data.events.filter(function (e) { return e.id === id; })[0];
    if (!x) return;
    state.hidden[id] = { name: x.name, street: x.street }; kvSet('hidden', state.hidden);
    var row = btn.closest ? btn.closest('.row, .kc') : null;
    if (map) map.closePopup();
    if (row) { row.classList.add('leaving'); setTimeout(render, 220); } else render();
    toast('Schováno: ' + x.name, function () { unhide(id); });
  }
  function renderHidden() {
    var ids = Object.keys(state.hidden);
    $('hiddenState').textContent = ids.length ? 'Schovali jste ' + ids.length + '. Platí jen v tomto zařízení.' : 'Zatím nic. Místo schováte tlačítkem „Sem karty nepatří“.';
    $('hiddenList').innerHTML = ids.map(function (id) {
      var h = state.hidden[id];
      return '<div class="hrow"><span><b>' + esc(h.name) + '</b><br>' + esc(h.street) + '</span><button type="button" class="btn sec" data-act="unhide" data-val="' + esc(id) + '">Vrátit</button></div>';
    }).join('');
  }

  /* ---------- týdenní souhrn ---------- */
  function weekText() {
    var today = todayIso(), since = addDays(today, -6);
    var evs = state.data.events.filter(function (e) { return e.d >= since && !isHidden(e) && kindOf(e) !== 'ne' && !state.virtual.has(e.id); });
    var out = ['Radar provozoven: ' + fmtDate(since) + ' – ' + fmtDate(today), 'Praha 1 a 2, jen místa vhodná pro SIM karty'];
    [['nova', 'NOVÉ PRODEJNY'], ['najemce', 'ZMĚNA NÁJEMCE'], ['zruseno', 'ZRUŠENÉ']].forEach(function (t) {
      var list = evs.filter(function (e) { return e.type === t[0]; });
      out.push('', t[1] + ' (' + list.length + ')');
      ['P1', 'P2'].forEach(function (d) {
        var part = list.filter(function (e) { return e.dist === d; });
        if (!part.length) return;
        out.push(distName(d) + ':');
        part.forEach(function (e) {
          out.push('• ' + e.name + ', ' + e.street + ' (' + catName(e) + ')' +
            (e.type === 'najemce' && e.prevName ? ', dříve ' + e.prevName : '') +
            (kindOf(e) === 'overit' ? ' – ověřit' : '') + (distribOf(e) ? ' – máme distribuci' : ''));
        });
      });
    });
    return out.join('\n');
  }
  function openWeek() {
    $('weekText').value = weekText();
    $('weekShare').hidden = !navigator.share;
    $('weekDlg').showModal();
  }

  /* ---------- vykreslení ---------- */
  function btns(defs, cur, act, chip) {
    return defs.map(function (d) {
      var on = cur === d[0];
      return '<button type="button" class="btn' + (chip ? ' chip' : '') + (on ? ' on' : '') + '" data-act="' + act +
        '" data-val="' + d[0] + '" aria-pressed="' + on + '">' + esc(d[1]) + '</button>';
    }).join('');
  }
  function typeBadge(e, sm) { var t = TYPE[e.type]; return '<span class="badge' + (sm ? ' sm' : '') + ' t-' + e.type + '">' + t.label + '</span>'; }
  function distBadge(x, sm) { if (x.type === 'zruseno') return '<span class="sub">—</span>'; var y = distribOf(x); return '<span class="badge' + (sm ? ' sm' : '') + ' ' + (y ? 'd-yes' : 'd-no') + '">' + (y ? 'Máme distribuci' : 'Bez distribuce') + '</span>'; }
  function aiBadge(e) {
    var a = state.aiv && state.aiv[e.id]; if (!a || !a.g) return '';
    var cls = a.v === 'ano' ? 't-nova' : (a.v === 'ne' ? 'd-no' : 'd-yes');
    var lab = !a.g ? 'AI: odhad typu' : (a.v === 'ano' ? 'AI: potvrzeno' : (a.v === 'ne' ? 'AI: nesedí' : 'AI: nejasné'));
    if (!a.g) cls = 'd-yes';
    var src = (a.src && a.src[0]) ? ' <a class="maplink" href="' + esc(a.src[0]) + '" target="_blank" rel="noopener noreferrer"><span>zdroj</span></a>' : '';
    return '<div class="sub" style="margin-top:4px"><span class="badge sm ' + cls + '" title="Gemini s vyhledáváním na webu, jen orientační">' + lab + '</span>' + (a.t ? ' ' + esc(a.t) : '') + src + (a.n ? '<br>' + esc(a.n) : '') + '</div>';
  }
  function statusPill(e) {
    var st = statusOf(e), s = STATUS[st];
    return '<span class="p s-' + st + '"><span>' + s.label + '</span>' +
      '<svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg></span>';
  }
  function mapLink(x) {
    return '<a class="maplink" href="' + mapUrl(x) + '" target="_blank" rel="noopener noreferrer" aria-label="Otevřít adresu ' + esc(x.street) + ' na Mapy.cz v nové záložce"><span>Mapy.cz</span>' +
      '<svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17L17 7"/><path d="M8 7h9v9"/></svg></a>';
  }

  function renderFilters() {
    var evs = state.data.events, prs = state.data.premises;
    var all = (state.view === 'events' || state.view === 'board') ? evs : prs;
    function cd(d) { return all.filter(function (x) { return d === 'all' || x.dist === d; }).length; }
    var scope = inDistrict(evs);
    function ct(t) { return scope.filter(function (x) { return t === 'all' || x.type === t; }).length; }
    var scopeAll = inDistrict(all);
    function cx(v) { return scopeAll.filter(function (x) { return v === 'all' || (v === 'yes') === distribOf(x); }).length; }
    $('districtBtns').innerHTML = btns([['all', 'Vše (' + cd('all') + ')'], ['P1', 'Praha 1 (' + cd('P1') + ')'], ['P2', 'Praha 2 (' + cd('P2') + ')']], state.district, 'district', false);
    $('typeBtns').innerHTML = btns([['all', 'Všechny typy (' + ct('all') + ')'], ['nova', 'Nová provozovna (' + ct('nova') + ')'],
      ['najemce', 'Změna nájemce (' + ct('najemce') + ')'], ['dohledano', 'Nově dohledáno (' + ct('dohledano') + ')'], ['zruseno', 'Zrušeno (' + ct('zruseno') + ')']], state.type, 'type', true);
    $('distBtns').innerHTML = btns([['all', 'Vše (' + cx('all') + ')'], ['yes', 'Máme distribuci (' + cx('yes') + ')'], ['no', 'Bez distribuce (' + cx('no') + ')']], state.dist, 'dist', true);
    var qdefs = [['hot', 'Horké leady', state.hot], ['week', 'Posledních 7 dní', state.week], ['office', 'Jen prodejní místa', state.noOffice]].concat(['tabak', 'vecerka', 'vietnamska', 'suvenyry', 'smenarna'].map(function (c) { return ['cat:' + c, CATS[c], state.cat === c]; }));
    $('quick').innerHTML = qdefs.map(function (d) { return '<button type="button" class="qchip' + (d[2] ? ' on' : '') + '" data-act="quick" data-val="' + d[0] + '" aria-pressed="' + (d[2] ? 'true' : 'false') + '">' + d[1] + '</button>'; }).join('');
    $('cat').value = state.cat;
    Array.prototype.forEach.call(document.querySelectorAll('#tabs .tab'), function (t) {
      var on = t.getAttribute('data-val') === state.view;
      t.classList.toggle('on', on); t.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    $('nEvents').textContent = evs.length ? fmtNum(evs.length) : '';
    $('nPos').textContent = prs.length ? fmtNum(prs.length) : '';
  }

  /* grafy: týdenní přibývání provozoven a obory za 30 dní (SVG bez knihoven) */
  function renderTop() {
    var el = $('topleads'); if (!el) return;
    var list = inDistrict(state.data.events).map(function (e) { return [e, leadScore(e)]; }).filter(function (x) { return x[1] > 0; })
      .sort(function (a, b) { return b[1] - a[1] || (a[0].d < b[0].d ? 1 : -1); }).slice(0, 6);
    if (!list.length) { el.innerHTML = ''; return; }
    el.innerHTML = '<div class="card topc"><div class="h"><div>Nejlepší příležitosti teď <span class="sub" style="font-weight:500">· čerstvé a v oboru, který se hodí pro SIM karty</span></div></div><div class="tl">' +
      list.map(function (x, i) {
        var e = x[0], age = Math.max(0, D.daysBetween(e.d, todayIso()));
        return '<a class="tli" href="' + mapUrl(e) + '" target="_blank" rel="noopener"><span class="rk">' + (i + 1) + '</span><span class="tb"><b>' + esc(e.name) + '</b><span>' + esc(e.street) + ' · ' + esc(distName(e.dist)) + '</span>' +
          '<span class="tm">' + esc(catName(e)) + ' · ' + (e.type === 'najemce' ? 'změna nájemce' : 'nová provozovna') + ' · ' + (age === 0 ? 'dnes' : age === 1 ? 'včera' : 'před ' + age + ' dny') + '</span></span>' + (isHot(e) ? '<span class="hottag">HORKÝ</span>' : '') + '</a>';
      }).join('') + '</div></div>';
  }
  function renderCharts() {
    var el = $('charts'); if (!el) return;
    var evs = inDistrict(state.data.events).filter(function (e) { return e.type === 'nova' || e.type === 'najemce'; });
    var today = todayIso(), W = 8, weeks = [], max = 1, i;
    for (i = W - 1; i >= 0; i--) {
      var to = addDays(today, -7 * i), from = addDays(to, -6);
      var n = evs.filter(function (e) { return e.d >= from && e.d <= to && e.type === 'nova'; }).length;
      var c = evs.filter(function (e) { return e.d >= from && e.d <= to && e.type === 'najemce'; }).length;
      weeks.push({ from: from, to: to, n: n, c: c }); if (n + c > max) max = n + c;
    }
    while (weeks.length > 4 && !(weeks[0].n + weeks[0].c)) weeks.shift();
    W = weeks.length;
    function sd(d) { return parseInt(d.slice(8), 10) + '.' + parseInt(d.slice(5, 7), 10) + '.'; }
    var bw = 38, gap = 22, h = 105, pad = 24, svgW = W * (bw + gap) + gap, bars = '';
    weeks.forEach(function (w, k) {
      var x = gap + k * (bw + gap), hn = Math.round(w.n / max * h), hc = Math.round(w.c / max * h), tot = w.n + w.c;
      bars += '<g><title>' + sd(w.from) + ' – ' + sd(w.to) + ': ' + w.n + ' nových, ' + w.c + ' změn nájemce</title>' +
        '<rect x="' + x + '" y="' + (pad + h - hn - hc) + '" width="' + bw + '" height="' + Math.max(hc, 0) + '" rx="4" fill="#F0A63C"/>' +
        '<rect x="' + x + '" y="' + (pad + h - hn) + '" width="' + bw + '" height="' + Math.max(hn, tot ? 0 : 2) + '" rx="4" fill="var(--accent)"' + (tot ? '' : ' opacity=".25"') + '/>' +
        (tot ? '<text x="' + (x + bw / 2) + '" y="' + (pad + h - hn - hc - 6) + '" text-anchor="middle" class="cv">' + tot + '</text>' : '') +
        '<text x="' + (x + bw / 2) + '" y="' + (pad + h + 18) + '" text-anchor="middle" class="cl">' + sd(w.from) + '</text></g>';
    });
    var since = addDays(today, -30), cnt = {};
    evs.filter(function (e) { return e.d >= since && !distribOf(e); }).forEach(function (e) { var k = effCat(e); if (k !== 'ostatni') cnt[k] = (cnt[k] || 0) + 1; else cnt.ostatni = (cnt.ostatni || 0) + 1; });
    var rows = Object.keys(cnt).map(function (k) { return [k, cnt[k]]; }).sort(function (a, b) { return b[1] - a[1]; }).slice(0, 6), rm = rows.length ? rows[0][1] : 1;
    var cat = rows.length ? rows.map(function (r) {
      return '<div class="hb"><span class="hl">' + esc(CATS[r[0]]) + '</span><span class="ht"><i style="width:' + Math.max(4, Math.round(r[1] / rm * 100)) + '%"></i></span><b>' + r[1] + '</b></div>';
    }).join('') : '<div class="sub">Zatím žádné leady.</div>';
    var total = weeks.reduce(function (a, w) { return a + w.n + w.c; }, 0);
    el.innerHTML =
      '<div class="card chart"><div class="h"><div>Přibývání provozoven po týdnech <span class="sub" style="font-weight:500">· <span style="color:var(--accent)">■</span> nové <span style="color:#F0A63C">■</span> změna nájemce</span></div></div>' +
      '<svg class="wk" viewBox="0 0 ' + svgW + ' ' + (pad + h + 30) + '" role="img" aria-label="Počet nových provozoven a změn nájemců za posledních ' + W + ' týdnů">' + bars + '</svg>' +
      '<div class="sub">Za ' + W + ' týdnů celkem ' + total + '. Sledování běží od ' + fmtDate(weeks[0].from) + '.</div></div>' +
      '<div class="card chart"><div class="h"><div>Nové leady bez distribuce podle oboru <span class="sub" style="font-weight:500">· 30 dní</span></div></div><div class="hbars">' + cat + '</div></div>';
  }
  function renderCards() {
    var weekStart = addDays(todayIso(), -6);
    var evs = inDistrict(state.data.events), prs = inDistrict(state.data.premises);
    var wk = evs.filter(function (e) { return e.d >= weekStart && e.type !== 'dohledano'; });
    var wkNew = wk.filter(function (e) { return e.type === 'nova'; });
    var wkSwap = wk.filter(function (e) { return e.type === 'najemce'; });
    var open = evs.filter(function (e) { return e.type !== 'zruseno' && e.type !== 'dohledano' && statusOf(e) === 'novy' && !distribOf(e); });
    function split(list, base) {
      if (state.district !== 'all') return base + ' · ' + distName(state.district);
      return base + ' · P1: ' + list.filter(function (x) { return x.dist === 'P1'; }).length + ' · P2: ' + list.filter(function (x) { return x.dist === 'P2'; }).length;
    }
    var withD = prs.filter(distribOf).length;
    var pct = prs.length ? Math.round(withD / prs.length * 100) : 0;
    var p1 = prs.filter(function (x) { return x.dist === 'P1'; }).length;
    var p2 = prs.filter(function (x) { return x.dist === 'P2'; }).length;
    var totalSub = (state.district === 'all' ? 'P1: ' + fmtNum(p1) + ' · P2: ' + fmtNum(p2) : distName(state.district)) + ' · distribuce ' + pct + ' %';
    var a = 'aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
    function card(title, style, svg, num, sub) {
      return '<div class="card"><div class="h"><div>' + title + '</div><div class="ico" style="' + style + '">' + svg + '</div></div><div class="num">' + num + '</div><div class="s">' + esc(sub) + '</div></div>';
    }
    /* aktivita za 14 dní */
    var days = [], max = 1;
    for (var i = 13; i >= 0; i--) {
      var d = addDays(todayIso(), -i);
      var n1 = evs.filter(function (e) { return e.d === d && e.type === 'nova'; }).length;
      var n2 = evs.filter(function (e) { return e.d === d && e.type === 'najemce'; }).length;
      days.push({ d: d, a: n1, b: n2 }); if (n1 + n2 > max) max = n1 + n2;
    }
    var bars = days.map(function (x) {
      var h1 = Math.round(x.a / max * 100), h2 = Math.round(x.b / max * 100);
      return '<div class="bar" title="' + fmtDate(x.d) + ': ' + x.a + ' nových, ' + x.b + ' změn nájemce">' +
        (x.a + x.b ? (x.b ? '<i class="b" style="height:' + h2 + '%"></i>' : '') + (x.a ? '<i class="a" style="height:' + h1 + '%"></i>' : '') : '<span class="zero"></span>') + '</div>';
    }).join('');
    var labels = days.map(function (x, i) { return '<span>' + (i % 2 === 0 || days.length < 8 ? (+x.d.slice(8, 10)) + '.' + (+x.d.slice(5, 7)) + '.' : '') + '</span>'; }).join('');
    $('cards').innerHTML =
      card('Nové provozovny (7 dní)', 'background:var(--accent-soft);color:var(--accent)', '<svg ' + a + '><path d="M3 9l1.5-5h15L21 9"/><path d="M4 9v11h16V9"/><path d="M12 13v4M10 15h4"/></svg>', wkNew.length, split(wkNew, 'Za posledních 7 dní')) +
      card('Změna nájemce na stejné adrese', 'background:var(--amber-soft);color:var(--amber-ink)', '<svg ' + a + '><path d="M4 8h14l-3-3"/><path d="M20 16H6l3 3"/></svg>', wkSwap.length, split(wkSwap, 'Za posledních 7 dní')) +
      card('Nové leady bez naší distribuce', 'background:var(--blue-soft);color:var(--blue)', '<svg ' + a + '><circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/></svg>', open.length, 'Sem poslat OZ jako první') +
      card(state.noOffice ? 'Prodejní místa pro SIM karty' : 'Celkem sledovaných POS', 'background:var(--gray-soft);color:var(--gray-ink)', '<svg ' + a + '><path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>', fmtNum(prs.length), totalSub) +
      '<div class="card act"><div class="h"><div>Aktivita za posledních 14 dní <span class="sub" style="font-weight:500">· <span style="color:var(--accent)">■</span> nové provozovny <span style="color:#F0A63C">■</span> změny nájemce</span></div></div><div class="bars">' + bars + '</div><div class="bars-l">' + labels + '</div></div>';
  }

  function renderEvents(list) {
    var today = todayIso(), yest = addDays(today, -1);
    var lastDay = '';
    $('evRows').innerHTML = list.map(function (e) {
      var rel = e.d === today ? 'dnes' : (e.d === yest ? 'včera' : '');
      var hd = '';
      if (e.d !== lastDay) {
        lastDay = e.d;
        var dn = list.filter(function (x) { return x.d === e.d; }).length;
        hd = '<div class="dayhd"><b>' + (rel ? rel.charAt(0).toUpperCase() + rel.slice(1) + ' · ' : '') + fmtDate(e.d) + '</b><span>' + dn + (dn === 1 ? ' změna' : (dn < 5 ? ' změny' : ' změn')) + '</span></div>';
      }
      return hd + '<div class="row" role="row">' +
        '<div role="cell"><div class="b num-t">' + fmtDate(e.d) + '</div>' + (rel ? '<div class="sub">' + rel + '</div>' : '') + (e.since && e.type !== 'zruseno' ? '<div class="sub">zahájeno ' + fmtDate(e.since) + '</div>' : '') + '</div>' +
        '<div role="cell">' + typeBadge(e) + '</div>' +
        '<div role="cell" style="min-width:0"><div class="b">' + hl(e.name) + hotTag(e) + '</div><div class="sub num-t">IČO ' + esc(e.ico || '—') + (icpOf(e.id) ? ' · IČP ' + esc(icpOf(e.id)) : '') + '</div>' +
          (e.type === 'najemce' && e.prevName ? '<div class="prev">Dříve: ' + esc(e.prevName) + (e.prevIco ? ' (IČO ' + esc(e.prevIco) + ')' : '') + '</div>' : '') + '</div>' +
        '<div role="cell" style="min-width:0"><div style="font-weight:500">' + hl(e.street) + '</div><div class="sub">' + esc((e.psc || '') + ' ' + distName(e.dist)) + '</div>' + mapLink(e) + '</div>' +
        '<div role="cell" style="min-width:0"><div class="b">' + catHtml(e) + '</div><div class="sub">' + esc(naceText(e)) + '</div>' + aiBadge(e) + hideBtn(e) + '</div>' +
        '<div role="cell">' + distBadge(e) + '</div>' +
        '<div role="cell">' + (e.type === 'zruseno' ? '<span class="sub">—</span>' :
          '<button type="button" class="cycle" title="' + esc(whoText(e.id)) + '" data-act="cycle" data-val="' + esc(e.id) + '" aria-label="Stav oslovení: ' + STATUS[statusOf(e)].label + '. Změnit na ' + STATUS[NEXT[statusOf(e)]].label + '">' + statusPill(e) + '</button>') + '</div>' +
        '</div>';
    }).join('');
  }

  function renderBoard(list) {
    var leads = list.filter(function (e) { return e.type !== 'zruseno' && !distribOf(e); });
    $('view-board').innerHTML = '<div class="boardnote">Obchodní příležitosti: jen místa, kde ještě nemáme distribuci. Karty posouváte mezi sloupci a stav se ukládá.</div><div class="boardcols">' + ['novy', 'osloveno', 'uzavreno'].map(function (s) {
      var items = leads.filter(function (e) { return statusOf(e) === s; }).sort(function (a, b) { return leadScore(b) - leadScore(a) || (a.d < b.d ? 1 : -1); });
      var body = items.length ? items.map(function (e) {
        return '<div class="kc" draggable="true" data-id="' + esc(e.id) + '">' +
          '<div class="irow">' + typeBadge(e, true) + distBadge(e, true) + '</div>' +
          '<div class="b">' + hl(e.name) + hotTag(e) + '</div><div class="sub num-t">IČO ' + esc(e.ico || '—') + '</div>' +
          '<div style="margin-top:2px;font-size:13px">' + esc(e.street) + ', ' + esc(distName(e.dist)) + '</div>' +
          (e.type === 'najemce' && e.prevName ? '<div class="prev">Dříve: ' + esc(e.prevName) + '</div>' : '') +
          '<div class="sub">' + catHtml(e) + ' · ' + fmtDate(e.d) + '</div>' + aiBadge(e) + mapLink(e) +
          (whoText(e.id) ? '<small class="kwho">' + esc(whoText(e.id)) + '</small>' : '') +
          hideBtn(e) + '<button type="button" class="kmove" data-act="cycle" data-val="' + esc(e.id) + '">' + (s === 'uzavreno' ? 'Vrátit na Nový lead' : 'Posunout na: ' + STATUS[NEXT[s]].label) + '</button></div>';
      }).join('') : '<div class="colempty">Zatím nic. Karty sem můžete přetáhnout myší.</div>';
      return '<div class="col" data-drop="' + s + '"><div class="colhd" style="border-top-color:' + STATUS[s].bar + '"><b>' + STATUS[s].label + '</b><span class="cnt">' + items.length + '</span></div><div class="colbody">' + body + '</div></div>';
    }).join('') + '</div>';
    return leads.length;
  }

  function renderPos(list) {
    var shown = list.slice(0, state.posLimit);
    $('posRows').innerHTML = shown.map(function (p) {
      var ev = state.evByPrem[p.id];
      return '<div class="row" role="row">' +
        '<div role="cell" style="min-width:0"><div class="b">' + hl(p.name) + osmTag(p) + '</div><div class="sub num-t">IČO ' + esc(p.ico || '—') + (icpOf(p.id) ? ' · IČP ' + esc(icpOf(p.id)) : '') + '</div>' +
          (ev ? '<div style="margin-top:2px">' + typeBadge(ev, true) + '</div>' : '') + '</div>' +
        '<div role="cell" style="min-width:0"><div style="font-weight:500">' + hl(p.street) + '</div><div class="sub">' + esc(p.psc || '') + '</div>' + mapLink(p) + hideBtn(p) + '</div>' +
        '<div role="cell" style="min-width:0"><div class="b">' + catHtml(p) + '</div><div class="sub">' + esc(naceText(p)) + '</div></div>' +
        '<div role="cell">' + distBadge(p) + '</div>' +
        '<div role="cell">' + esc(distName(p.dist)) + '</div></div>';
    }).join('');
    var more = $('posMore');
    more.hidden = list.length <= state.posLimit;
    more.innerHTML = 'Zobrazeno prvních ' + fmtNum(state.posLimit) + ' z ' + fmtNum(list.length) + ' míst. <button type="button" class="btn sec" data-act="more" style="margin-left:8px">Zobrazit dalších ' + POS_STEP + '</button> Celý seznam získáte exportem do Excelu.';
  }

  /* ---------- mapa ---------- */
  var map = null, clusterLayer = null, ringLayer = null, tiles = null, meMarker = null, mapFitKey = '';
  var OSM_ATT = '&copy; přispěvatelé <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
  var TILE = {
    light: { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', sub: 'abc', att: OSM_ATT },
    dark: { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', sub: 'abc', att: OSM_ATT }
  };

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* bez ukládání */ } }
  function themeNow() { return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'; }
  function applyTiles() {
    if (!map) return;
    var st = state.mapStyle || 'auto';
    var key = st === 'auto' ? themeNow() : (st === 'dark' ? 'dark' : 'light');
    var t = TILE[key];
    if (tiles) map.removeLayer(tiles);
    tiles = L.tileLayer(t.url, { subdomains: t.sub, maxZoom: 19, attribution: t.att, detectRetina: false }).addTo(map);
    tiles.bringToBack();
    map.getContainer().classList.toggle('tiles-dark', key === 'dark');
    Array.prototype.forEach.call(document.querySelectorAll('#mapStyle button'), function (b) { b.classList.toggle('on', b.getAttribute('data-style') === st); });
  }
  function popupHtml(p, ev) {
    var gm = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(p.street + ', ' + (p.psc || '') + ' Praha');
    return '<div class="pop"><div class="nm">' + esc(p.name) + osmTag(p) + '</div><div class="sub num-t">IČO ' + esc(p.ico || '—') + (icpOf(p.id) ? ' · IČP ' + esc(icpOf(p.id)) : '') + '</div>' +
      '<div class="ad">' + esc(p.street) + ', ' + esc(distName(p.dist)) + '</div><div class="sub">' + catHtml(p) + (naceText(p) ? ' · ' + esc(naceText(p)) : '') + '</div>' +
      '<div class="irow" style="margin-top:8px">' + distBadge(p, true) + (ev ? typeBadge(ev, true) : '') + '</div>' +
      (ev && ev.type === 'najemce' && ev.prevName ? '<div class="prev">Dříve: ' + esc(ev.prevName) + '</div>' : '') +
      '<div class="acts"><a href="' + mapUrl(p) + '" target="_blank" rel="noopener noreferrer">Mapy.cz</a><a class="g" href="' + gm + '" target="_blank" rel="noopener noreferrer">Google Mapy</a></div>' + hideBtn(p) + '</div>';
  }
  function clusterIcon(c) {
    var n = c.getChildCount(), cls = n < 25 ? '' : (n < 150 ? ' m' : ' l'), sz = n < 25 ? 38 : (n < 150 ? 46 : 56);
    return L.divIcon({ html: '<div class="cl' + cls + '" style="width:' + sz + 'px;height:' + sz + 'px">' + n + '</div>', className: '', iconSize: [sz, sz] });
  }
  function initMap() {
    map = L.map('map', { preferCanvas: true, zoomControl: false }).setView([50.0825, 14.4260], 14);
    L.control.zoom({ position: 'topright' }).addTo(map);
    state.mapStyle = lsGet('radar-mapstyle') || 'auto';
    applyTiles();
    /* bublina na mapě nepouští kliknutí dál, proto vlastní posluchač */
    map.on('popupopen', function (e) {
      var b = e.popup.getElement().querySelector('[data-act=hide]');
      if (b) b.onclick = function (ev) { ev.stopPropagation(); hide(b.getAttribute('data-val'), b); };
    });
    ringLayer = L.layerGroup().addTo(map);
    /* pulzující kruhy kolem nových nálezů se ukážou až při přiblížení, jinak se kryjí se shluky */
    map.on('zoomend', function () {
      var show = map.getZoom() >= 15;
      if (show && !map.hasLayer(ringLayer)) ringLayer.addTo(map);
      if (!show && map.hasLayer(ringLayer)) map.removeLayer(ringLayer);
    });
  }
  function renderMap(list) {
    if (!map) initMap();
    if (clusterLayer) map.removeLayer(clusterLayer);
    ringLayer.clearLayers();
    var pts = list.filter(function (p) { return typeof p.lat === 'number' && typeof p.lon === 'number'; });
    var useCluster = pts.length > 150;
    clusterLayer = useCluster
      ? L.markerClusterGroup({ chunkedLoading: true, maxClusterRadius: 46, showCoverageOnHover: false, spiderfyOnMaxZoom: true, disableClusteringAtZoom: 18, iconCreateFunction: clusterIcon })
      : L.layerGroup();
    var bounds = [], rings = 0, markers = [];
    pts.forEach(function (p) {
      var d = distribOf(p), ev = state.evByPrem[p.id];
      var isNew = !!ev && ev.type !== 'dohledano' && statusOf(ev) === 'novy';
      var ll = [p.lat, p.lon];
      if (isNew && rings < 400) {
        rings++;
        L.marker(ll, { icon: L.divIcon({ className: '', html: '<div class="pulse"></div>', iconSize: [34, 34], iconAnchor: [17, 17] }), interactive: false, keyboard: false }).addTo(ringLayer);
      }
      var m = L.circleMarker(ll, { radius: isNew ? 9 : 7, color: d ? '#FFFFFF' : '#E60000', weight: d ? 2 : 3, fillColor: d ? '#2B2E33' : '#FFFFFF', fillOpacity: 1 })
        .bindPopup(function () { return popupHtml(p, ev); }, { maxWidth: 300, autoPanPadding: [30, 80] });
      markers.push(m); bounds.push(ll);
    });
    if (useCluster) clusterLayer.addLayers(markers); else markers.forEach(function (m) { clusterLayer.addLayer(m); });
    clusterLayer.addTo(map);
    var note = 'Na mapě: ' + fmtNum(pts.length) + ' z ' + fmtNum(list.length) + ' míst' + (pts.length < list.length ? ' (u ostatních se souřadnice teprve doplňují).' : '.');
    if (!state.distrib && !state.shared && !state.sharedLocked && !state.data.demo && !list.some(function (p) { return p.distrib; })) note += ' Seznam distribuce není nahrán, proto jsou všechna místa bez distribuce.';
    $('mapNote').textContent = note;
    var fitKey = [state.district, state.cat, state.dist, state.q, state.type, pts.length].join('|');
    setTimeout(function () {
      map.invalidateSize();
      if (bounds.length && fitKey !== mapFitKey) map.fitBounds(bounds, { padding: [40, 40], maxZoom: 16 });
      mapFitKey = fitKey;
    }, 30);
    return pts.length;
  }
  function locateMe() {
    if (!map || !navigator.geolocation) { alert('Poloha není v tomto zařízení dostupná.'); return; }
    navigator.geolocation.getCurrentPosition(function (pos) {
      var ll = [pos.coords.latitude, pos.coords.longitude];
      if (meMarker) map.removeLayer(meMarker);
      meMarker = L.marker(ll, { icon: L.divIcon({ className: '', html: '<div class="me"></div>', iconSize: [16, 16], iconAnchor: [8, 8] }), interactive: false, keyboard: false }).addTo(map);
      map.setView(ll, 16);
    }, function () { alert('Polohu se nepodařilo zjistit. Zkontrolujte oprávnění prohlížeče.'); }, { enableHighAccuracy: true, timeout: 10000 });
  }

  function renderChrome() {
    var m = state.mode, d = state.data;
    var dot = $('modeDot'), txt = $('modeText'), tag = $('dataTag');
    dot.className = 'dot' + (d.demo ? ' warn' : '');
    if (d.demo) { txt.textContent = 'Ukázková data'; }
    else if (m === 'local') { txt.textContent = 'Vlastní data (nahráno ' + fmtDate(String(d.generated || todayIso()).slice(0, 10)) + ')'; }
    else { txt.textContent = d.generated ? 'Aktualizováno ' + fmtDate(String(d.generated).slice(0, 10)) : 'Data načtena'; }
    tag.className = 'tag' + (d.demo ? ' demo' : '');
    tag.textContent = d.demo ? 'Ukázková data: firmy, IČO a polohy jsou smyšlené' : fmtNum(d.premises.length) + ' POS · ' + fmtNum(d.events.length) + ' událostí';
    var sh = state.shared ? 'Sdílený seznam distribuce: ' + state.shared.source + ' (' + fmtNum(state.shared.count) + ' míst, ' + fmtDate(state.shared.at) + '). ' : '';
    $('foot').textContent = (state.osmAdded ? 'Obchody označené „z mapy“: © přispěvatelé OpenStreetMap (ODbL). ' : '') + sh + (state.distrib
      ? 'Seznam distribuce: ' + state.distrib.name + ' (' + fmtNum(state.distrib.count) + ' záznamů, nahráno ' + fmtDate(String(state.distrib.at).slice(0, 10)) + '). Zůstává jen v tomto prohlížeči.'
      : (d.demo ? 'U ukázkových dat je distribuce vymyšlená.' : (state.shared ? '' : 'Seznam distribuce zatím není nahrán (Data a import).')));
    var b = $('banner');
    if (state.sharedLocked && !state.banner) {
      b.hidden = false;
      b.innerHTML = '<div class="banner"><span>Seznam míst s naší distribucí je zamčený, proto jsou všechna místa „bez distribuce“. Zadejte heslo.</span><span class="group"><button type="button" class="btn sec" data-act="openDlg">Odemknout</button></span></div>';
    } else if (state.banner) {
      b.hidden = false;
      b.innerHTML = '<div class="banner"><span>' + esc(state.banner) + '</span><span class="group"><button type="button" class="btn sec" data-act="showNew">Zobrazit</button><button type="button" class="btn sec" data-act="hideBanner">Skrýt</button></span></div>';
    } else { b.hidden = true; b.innerHTML = ''; }
  }

  var lastView = null;
  function render() {
    var strict = function (x) { return D.matchQuery(state.q, x, catName(x)); };
    state.fuzzy = !!state.q && !state.data.premises.some(strict) && !state.data.events.some(strict);
    renderChrome();
    renderFilters();
    renderCards();
    renderTop();
    renderCharts();
    var v = state.view, count = 0, total = 0, text = '';
    ['events', 'board', 'map', 'pos', 'ai'].forEach(function (k) { $('view-' + k).hidden = k !== v; });
    $('typeWrap').hidden = (v === 'map' || v === 'pos');
    $('exportBtn').hidden = (v === 'ai'); $('exportNewBtn').hidden = (v === 'ai'); $('weekBtn').hidden = (v === 'ai');
    document.body.className = 'v-' + v;
    if (lastView !== v) {
      lastView = v;
      var box = $('view-' + v); box.classList.remove('enter'); void box.offsetWidth; box.classList.add('enter');
      var narrow = window.matchMedia && window.matchMedia('(max-width:700px)').matches;
      var coll = narrow || v === 'map' || v === 'ai' || v === 'board';
      $('filters').classList.toggle('collapsed', coll); $('filtBtn').setAttribute('aria-expanded', coll ? 'false' : 'true');
    }
    if (v === 'events') {
      var evs = filteredEvents(); renderEvents(evs); count = evs.length; total = state.data.events.length;
      text = 'Zobrazeno ' + count + ' z ' + total + ' událostí';
    } else if (v === 'board') {
      var n = renderBoard(filteredEvents()); count = n; total = state.data.events.filter(function (e) { return e.type !== 'zruseno' && !distribOf(e); }).length;
      text = 'Leadů: ' + n + ' z ' + total;
    } else if (v === 'map') {
      var pl = filteredPremises(); count = renderMap(pl); total = state.data.premises.length;
      text = 'Na mapě ' + fmtNum(count) + ' míst';
    } else if (v === 'ai') {
      var ae = filteredEvents(); count = ae.length; total = state.data.events.length;
      text = 'AI pracuje s daty podle aktuálních filtrů';
    } else {
      var pp = byRelevance(filteredPremises()); renderPos(pp); count = pp.length; total = state.data.premises.length;
      text = 'Zobrazeno ' + fmtNum(Math.min(count, state.posLimit)) + ' z ' + fmtNum(count) + ' míst (celkem ' + fmtNum(total) + ')';
    }
    renderHints();
    stagger(); countUp(); moveInk();
    if (state.fuzzy && count) text = 'Nic přesného, ukazuji podobné. ' + text;
    $('resultText').textContent = text;
    $('empty').hidden = !(count === 0 && v !== 'board' && v !== 'ai');
    if (v === 'board' || v === 'ai') $('empty').hidden = true;
    if (window.RadarAI) window.RadarAI.refresh(v === 'ai');
  }

  /* ---------- export ---------- */
  function exportNew() {
    var since = addDays(todayIso(), -6);
    var evs = state.data.events.filter(function (e) { return (e.type === 'nova' || e.type === 'najemce') && e.d >= since && !isHidden(e) && !distribOf(e) && kindOf(e) !== 'ne' && !state.virtual.has(e.id); })
      .sort(function (a, b) { return a.d < b.d ? 1 : (a.d > b.d ? -1 : 0); });
    if (!evs.length) { alert('Za posledních 7 dní nejsou žádné nové leady bez distribuce.'); return; }
    var rows = [['Datum', 'Typ', 'Subjekt', 'IČO', 'Adresa', 'PSČ', 'Městská část', 'Kategorie', 'AI ověření', 'Stav oslovení', 'Dříve (název)', 'Mapy.cz']]
      .concat(evs.map(function (e) {
        var a = state.aiv && state.aiv[e.id];
        return [fmtDate(e.d), TYPE[e.type].label, e.name, e.ico || '', e.street, e.psc || '', distName(e.dist), catName(e),
          a ? (a.g ? (a.v === 'ano' ? 'potvrzeno' : (a.v === 'ne' ? 'nesedí' : 'nejasné')) : 'odhad: ' + (a.t || '')) + (a.n ? ' – ' + a.n : '') : '',
          STATUS[statusOf(e)].label, e.prevName || '', mapUrl(e)];
      }));
    var ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = [{ wch: 12 }, { wch: 18 }, { wch: 34 }, { wch: 11 }, { wch: 26 }, { wch: 8 }, { wch: 12 }, { wch: 22 }, { wch: 40 }, { wch: 13 }, { wch: 28 }, { wch: 40 }];
    var wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Nové leady');
    XLSX.writeFile(wb, 'radar-nove-leady-' + todayIso() + '.xlsx');
  }
  function exportXlsx() {
    var evs = filteredEvents(), pos = filteredPremises();
    var wb = XLSX.utils.book_new();
    var ev = [['Datum zjištění', 'Typ změny', 'Subjekt', 'IČO', 'IČP provozovny', 'Adresa provozovny', 'PSČ', 'Městská část', 'Obor činnosti', 'CZ-NACE', 'Naše distribuce', 'Stav oslovení', 'Dříve (název)', 'Dříve (IČO)', 'Mapy.cz']]
      .concat(evs.map(function (e) {
        return [fmtDate(e.d), TYPE[e.type].label, e.name, e.ico || '', icpOf(e.id), e.street, e.psc || '', distName(e.dist), catName(e), e.nace || '',
          distribOf(e) ? 'Ano' : 'Ne', e.type === 'zruseno' ? '' : STATUS[statusOf(e)].label, e.prevName || '', e.prevIco || '', mapUrl(e)];
      }));
    var ps = [['Subjekt', 'IČO', 'IČP provozovny', 'Adresa provozovny', 'PSČ', 'Městská část', 'Obor činnosti', 'CZ-NACE', 'Naše distribuce', 'Mapy.cz']]
      .concat(pos.map(function (p) {
        return [p.name, p.ico || '', icpOf(p.id), p.street, p.psc || '', distName(p.dist), catName(p), p.nace || '', distribOf(p) ? 'Ano' : 'Ne', mapUrl(p)];
      }));
    var w1 = XLSX.utils.aoa_to_sheet(ev), w2 = XLSX.utils.aoa_to_sheet(ps);
    w1['!cols'] = [{ wch: 14 }, { wch: 18 }, { wch: 36 }, { wch: 11 }, { wch: 14 }, { wch: 24 }, { wch: 9 }, { wch: 12 }, { wch: 22 }, { wch: 9 }, { wch: 14 }, { wch: 13 }, { wch: 30 }, { wch: 11 }, { wch: 40 }];
    w2['!cols'] = [{ wch: 36 }, { wch: 11 }, { wch: 14 }, { wch: 24 }, { wch: 9 }, { wch: 12 }, { wch: 22 }, { wch: 9 }, { wch: 14 }, { wch: 40 }];
    XLSX.utils.book_append_sheet(wb, w1, 'Změny');
    XLSX.utils.book_append_sheet(wb, w2, 'Všechna POS');
    XLSX.writeFile(wb, 'radar-provozoven-' + todayIso() + '.xlsx');
  }

  /* ---------- import ---------- */
  function decodeText(buf) {
    var t = new TextDecoder('utf-8').decode(buf);
    if (t.indexOf('�') !== -1) { try { t = new TextDecoder('windows-1250').decode(buf); } catch (e) { /* nechat utf-8 */ } }
    return t;
  }
  function readTable(file) {
    return file.arrayBuffer().then(function (buf) {
      if (/\.(csv|txt)$/i.test(file.name)) return D.parseCsv(decodeText(buf));
      var wb = XLSX.read(buf, { type: 'array' });
      return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '', raw: false });
    });
  }
  function show(el, html, err) { el.hidden = false; el.className = 'res' + (err ? ' err' : ''); el.innerHTML = html; }
  function mapList(map) {
    return Object.keys(map).map(function (k) { return '<li>' + esc(k) + ' ← „' + esc(map[k]) + '“</li>'; }).join('');
  }
  var pending = null;

  function onPremFile(ev) {
    var f = ev.target.files[0]; if (!f) return;
    var res = $('resPrem'); pending = null;
    show(res, 'Načítám…');
    readTable(f).then(function (rows) {
      if (!rows.length) throw new Error('Soubor neobsahuje žádné řádky.');
      var r = D.rowsToPremises(rows);
      if (!r.premises.length) throw new Error(r.warnings.join(' ') || 'Nepodařilo se načíst žádná prodejní místa.');
      var inScope = r.premises.filter(function (p) { return p.dist === 'P1' || p.dist === 'P2'; });
      var dropped = 0;
      if (inScope.length && inScope.length < r.premises.length) { dropped = r.premises.length - inScope.length; r.premises = inScope; }
      var hadLocal = state.mode === 'local';
      var prevIdx = {};
      if (hadLocal) state.data.premises.forEach(function (p) { prevIdx[p.id] = p; });
      var out = D.applyDiff({ premises: prevIdx, events: hadLocal ? state.data.events : [], closed: hadLocal ? state.data.closed : [] }, r.premises, todayIso());
      var c = { P1: 0, P2: 0, x: 0 };
      r.premises.forEach(function (p) { if (p.dist === 'P1') c.P1++; else if (p.dist === 'P2') c.P2++; else c.x++; });
      var cnt = { nova: 0, najemce: 0, zruseno: 0 };
      out.created.forEach(function (e) { cnt[e.type]++; });
      var html = '<b>Načteno ' + fmtNum(r.premises.length) + ' míst</b> (Praha 1: ' + c.P1 + ', Praha 2: ' + c.P2 + (c.x ? ', nezařazeno: ' + c.x : '') + (r.skipped ? ', přeskočeno: ' + r.skipped : '') + (dropped ? ', mimo Prahu 1 a 2 vynecháno: ' + dropped : '') + ').' +
        '<ul>' + mapList(r.map) + '</ul>' +
        (r.warnings.length ? '<div><b>Pozor:</b> ' + esc(r.warnings.join(' ')) + '</div>' : '') +
        (hadLocal ? '<div style="margin-top:6px">Oproti předchozímu nahrání: nové ' + cnt.nova + ', změna nájemce ' + cnt.najemce + ', zrušeno ' + cnt.zruseno + '.</div>'
          : '<div style="margin-top:6px">První nahrání se uloží jako výchozí stav. Změny se začnou ukazovat od dalšího nahrání.</div>') +
        '<div class="group"><button type="button" class="btn dl" data-act="applyPrem">Použít tento seznam</button><button type="button" class="btn sec" data-act="cancelPrem">Zrušit</button></div>';
      pending = out.state;
      show(res, html);
    }).catch(function (e) { show(res, esc(e.message || e), true); });
  }

  function applyPrem() {
    if (!pending) return;
    state.data = { demo: false, generated: new Date().toISOString(), premises: Object.keys(pending.premises).map(function (k) { return pending.premises[k]; }), events: pending.events, closed: pending.closed };
    state.mode = 'local'; pending = null;
    kvSet('local', state.data);
    prepare(); render();
    show($('resPrem'), 'Hotovo. Seznam je uložen v tomto prohlížeči.');
    $('fPrem').value = '';
  }

  function onDistFile(ev) {
    var f = ev.target.files[0]; if (!f) return;
    var res = $('resDist');
    show(res, 'Načítám…');
    readTable(f).then(function (rows) {
      if (!rows.length) throw new Error('Soubor neobsahuje žádné řádky.');
      var map = D.detectColumns(Object.keys(rows[0]));
      if (!map.ico && !map.address && !map.street) throw new Error('Nenalezen sloupec IČO ani Adresa/Ulice. Přejmenujte záhlaví sloupců.');
      var icos = [], keys = [], seenI = {}, seenK = {};
      rows.forEach(function (r) {
        if (map.ico) {
          var i = String(r[map.ico]).replace(/\D/g, '');
          if (i) { i = ('00000000' + i).slice(-8); if (!seenI[i]) { seenI[i] = 1; icos.push(i); } }
        }
      });
      if (map.address || map.street) {
        D.rowsToPremises(rows, map).premises.forEach(function (p) {
          var k = D.addrKey(p.street); if (k && !seenK[k]) { seenK[k] = 1; keys.push(k); }
        });
      }
      var cand = { icos: new Set(icos), keys: new Set(keys) };
      var hit = state.data.premises.filter(function (p) { return cand.icos.has(p.ico) || cand.keys.has(keyOf(p)); }).length;
      var obj = { icos: icos, keys: keys, name: f.name, at: new Date().toISOString(), count: rows.length };
      state.distrib = { icos: cand.icos, keys: cand.keys, name: obj.name, at: obj.at, count: obj.count };
      kvSet('distrib', obj);
      render();
      var n = state.data.premises.length;
      show(res, '<b>Uloženo.</b> Načteno ' + fmtNum(rows.length) + ' řádků (IČO: ' + icos.length + ', adres: ' + keys.length + ').<ul>' + mapList(map) + '</ul>' +
        '<div>Shoda s ' + fmtNum(hit) + ' z ' + fmtNum(n) + ' prodejních míst' + (n ? ' (' + Math.round(hit / n * 100) + ' %)' : '') + '.</div>');
      $('fDist').value = '';
    }).catch(function (e) { show(res, esc(e.message || e), true); });
  }

  function resetLocal() {
    kvDel('local'); kvDel('statuses'); state.statuses = {}; pending = null;
    return Promise.all([loadRemote(), loadOsm()]).then(function (v) { var d = D.dropCarriers(v[0]); state.data = d; state.mode = d.demo ? 'demo' : 'github'; addOsm(v[1]); }).catch(function () { state.data = { premises: [], events: [], closed: [], demo: false }; state.mode = 'github'; })
      .then(function () { prepare(); render(); show($('resReset'), 'Nahraná data a stavy oslovení byly smazány.'); if (C.info().email) location.reload(); });
  }
  function resetDist() {
    kvDel('distrib'); state.distrib = null; render(); show($('resReset'), 'Seznam distribuce byl smazán.');
  }

  /* ---------- sdílené stavy ---------- */
  var C = window.RadarCloud;
  function whoText(id) {
    var m = C.who(id); if (!m || !m.by) return '';
    return 'Změnil(a) ' + m.by.split('@')[0] + (m.at ? ', ' + fmtDate(isoDate(new Date(m.at))) : '');
  }
  function renderCloud() {
    var i = C.info();
    $('cloudForm').hidden = !!i.email; $('cloudOut').hidden = !i.email;
    $('cloudState').textContent = !i.email ? 'Po přihlášení uvidí stavy oslovení celý tým. Bez přihlášení zůstávají jen v tomto zařízení.'
      : 'Přihlášen(a): ' + i.email + '. ' + (i.error ? i.error + ' ' : '') + (i.waiting ? 'Čeká na odeslání: ' + i.waiting + '.' : (i.error ? '' : 'Vše je uložené.'));
  }
  function startCloud() {
    C.init({
      getStatuses: function () { return state.statuses; },
      apply: function (changes) {
        var diff = false;
        Object.keys(changes).forEach(function (id) { if (statusOf({ id: id }) !== changes[id]) { state.statuses[id] = changes[id]; diff = true; } });
        if (diff) { kvSet('statuses', state.statuses); if (dragId === null) render(); }
      },
      changed: renderCloud
    });
    var res = $('resCloud');
    $('cloudForm').addEventListener('submit', function (e) {
      e.preventDefault(); res.hidden = true;
      C.login($('cloudMail').value.trim(), $('cloudPass').value).then(function () { $('cloudPass').value = ''; render(); renderCloud(); })
        .catch(function (x) { show(res, esc(x.message), true); });
    });
    $('cloudReset').addEventListener('click', function () {
      var mail = $('cloudMail').value.trim();
      if (!mail) { show(res, 'Nejdřív vyplňte e-mail.', true); return; }
      C.resetPassword(mail).then(function () { show(res, 'Pokud účet existuje, přijde e-mail s odkazem na nové heslo.'); }).catch(function (x) { show(res, esc(x.message), true); });
    });
    $('cloudSync').addEventListener('click', function () { C.sync().then(render); });
    $('cloudLogout').addEventListener('click', function () { C.logout(); res.hidden = true; render(); });
    function tick() { if (!document.hidden && !state.data.demo) C.sync(); }
    setInterval(tick, 60000);
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('online', tick);
    renderCloud();
    if (state.data.demo) $('cloudBox').hidden = true; else C.sync();
  }

  /* ---------- našeptávač ---------- */
  var sugItems = [], sugAt = -1;
  function recent() { try { return JSON.parse(lsGet('radar-recent')) || []; } catch (e) { return []; } }
  function remember(q) {
    q = q.trim(); if (q.length < 2) return;
    lsSet('radar-recent', JSON.stringify([q].concat(recent().filter(function (r) { return D.norm(r) !== D.norm(q); })).slice(0, 5)));
  }
  function suggestions(q) {
    var n = D.norm(q);
    if (n.length < 2) return n ? [] : recent().map(function (r) { return { kind: 'Nedávné', label: r, q: r }; });
    var out = [];
    Object.keys(CATS).forEach(function (k) {
      if (out.length < 2 && D.norm(CATS[k]).indexOf(n) !== -1) out.push({ kind: 'Obor', label: CATS[k], cat: k });
    });
    var pool = inDistrict(state.data.premises), streets = {}, places = [], seen = {};
    pool.forEach(function (p) {
      var st = p.street.replace(/^poblíž /, '').replace(/\s*\d.*$/, '').trim(), ns = D.norm(st);
      if (st && (ns.indexOf(n) === 0 || ns.indexOf(' ' + n) !== -1)) streets[st] = (streets[st] || 0) + 1;
      var nm = D.norm(p.name);
      if (places.length < 200 && !seen[nm] && nm.indexOf(n) !== -1) { seen[nm] = 1; places.push(p); }
    });
    Object.keys(streets).sort(function (a, b) { return streets[b] - streets[a]; }).slice(0, 4)
      .forEach(function (s) { out.push({ kind: 'Ulice', label: s, q: s, n: streets[s] }); });
    byStart(places, n).slice(0, 4).forEach(function (p) { out.push({ kind: 'Místo', label: p.name, q: p.name, sub: p.street }); });
    return out;
  }
  function byStart(list, n) { return list.slice().sort(function (a, b) { return (D.norm(a.name).indexOf(n) === 0 ? 0 : 1) - (D.norm(b.name).indexOf(n) === 0 ? 0 : 1); }); }
  function closeSug() { $('sug').hidden = true; sugAt = -1; $('q').setAttribute('aria-expanded', 'false'); $('q').removeAttribute('aria-activedescendant'); }
  function openSug() {
    var el = $('sug'); sugItems = suggestions($('q').value); sugAt = -1;
    if (!sugItems.length) { closeSug(); return; }
    el.innerHTML = sugItems.map(function (s, i) {
      return '<div class="sugi" role="option" id="sug' + i + '" data-i="' + i + '" aria-selected="false"><span class="sugk">' + s.kind + '</span><span class="sugl">' + esc(s.label) +
        (s.sub ? '<small>' + esc(s.sub) + '</small>' : '') + '</span>' + (s.n ? '<b>' + s.n + '</b>' : '') + '</div>';
    }).join('');
    el.hidden = false; $('q').setAttribute('aria-expanded', 'true');
  }
  function pickSug(i) {
    var s = sugItems[i]; if (!s) return;
    if (s.cat) { state.cat = s.cat; state.q = ''; } else { state.q = s.q; remember(s.q); }
    $('q').value = state.q; state.posLimit = 300; closeSug(); $('q').blur();
    /* když mezi změnami nic není, ukáže rovnou místa */
    if ((state.view === 'events' || state.view === 'board') && !filteredEvents().length && filteredPremises().length) state.view = 'pos';
    render();
  }
  function startSuggest() {
    var q = $('q'), el = $('sug'), t = null;
    q.addEventListener('input', function () { clearTimeout(t); t = setTimeout(openSug, 120); });
    q.addEventListener('focus', openSug);
    q.addEventListener('blur', function () { clearTimeout(t); closeSug(); });
    q.addEventListener('change', function () { remember(q.value); });
    /* výběr myší i prstem dřív, než pole ztratí zaměření */
    el.addEventListener('mousedown', function (e) { e.preventDefault(); });
    el.addEventListener('click', function (e) { var it = e.target.closest('[data-i]'); if (it) pickSug(+it.getAttribute('data-i')); });
    q.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { closeSug(); return; }
      if (e.key === 'Enter') { e.preventDefault(); if (sugAt >= 0) pickSug(sugAt); else { remember(q.value); closeSug(); q.blur(); } return; }
      if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || el.hidden) return;
      e.preventDefault();
      var len = sugItems.length;
      sugAt = e.key === 'ArrowDown' ? (sugAt + 1) % len : (sugAt <= 0 ? len - 1 : sugAt - 1);
      Array.prototype.forEach.call(el.children, function (c, i) { c.setAttribute('aria-selected', i === sugAt ? 'true' : 'false'); });
      q.setAttribute('aria-activedescendant', 'sug' + sugAt);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && !document.querySelector('dialog[open]')) { e.preventDefault(); q.focus(); }
    });
  }

  /* ---------- pohyb ---------- */
  var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion:reduce)').matches;
  var listKey = null, lastNums = [];
  /* řádky naskočí postupně jen po změně filtru, hledání nebo záložky, ne při každém překreslení */
  function stagger() {
    var key = [state.view, state.district, state.cat, state.q, state.type, state.dist, state.hot, state.week, state.noOffice].join('|');
    var el = { events: 'evRows', pos: 'posRows', board: 'view-board' }[state.view];
    ['evRows', 'posRows', 'view-board'].forEach(function (id) { $(id).classList.remove('stagger'); });
    if (el && key !== listKey) { void $(el).offsetWidth; $(el).classList.add('stagger'); }
    listKey = key;
  }
  function countUp() {
    Array.prototype.forEach.call(document.querySelectorAll('#cards .num'), function (el, i) {
      var text = el.textContent, to = +text.replace(/\D/g, ''), from = lastNums[i] || 0, t0 = null;
      lastNums[i] = to;
      if (still || from === to || !window.requestAnimationFrame) return;
      requestAnimationFrame(function step(now) {
        if (t0 === null) t0 = now;
        var k = Math.min(1, (now - t0) / 500);
        el.textContent = k < 1 ? fmtNum(Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3)))) : text;
        if (k < 1) requestAnimationFrame(step);
      });
    });
  }
  /* podtržení aktivní záložky se plynule přesune */
  function moveInk() {
    var on = document.querySelector('#tabs .tab.on'), ink = $('tabInk');
    if (!on || !ink) return;
    ink.style.width = on.offsetWidth + 'px'; ink.style.transform = 'translateX(' + on.offsetLeft + 'px)';
  }

  /* ---------- události ---------- */
  function cycle(id) {
    var cur = state.statuses[id] || 'novy';
    setStatus(id, NEXT[cur]);
  }
  function setStatus(id, status) {
    state.statuses[id] = status;
    kvSet('statuses', state.statuses);
    C.set(id, status);
  }
  document.addEventListener('click', function (e) {
    var el = e.target.closest ? e.target.closest('[data-act]') : null;
    if (e.target.closest && e.target.closest('#exportNewBtn')) { try { exportNew(); } catch (x) { alert('Export se nepodařil: ' + x.message); } return; }
    if (e.target.closest && e.target.closest('#exportBtn')) { try { exportXlsx(); } catch (x) { alert('Export se nepodařil: ' + x.message); } return; }
    if (!el) return;
    var act = el.getAttribute('data-act'), val = el.getAttribute('data-val');
    if (act === 'district') { state.district = val; state.posLimit = 300; }
    else if (act === 'quick') {
      if (val === 'office') { state.noOffice = !state.noOffice; lsSet('radar-office', state.noOffice ? '1' : '0'); }
      else if (val === 'hot') state.hot = !state.hot; else if (val === 'week') state.week = !state.week;
      else { var c = val.slice(4); state.cat = state.cat === c ? 'all' : c; }
      state.posLimit = 300;
    }
    else if (act === 'type') state.type = val;
    else if (act === 'dist') { state.dist = val; state.posLimit = 300; }
    else if (act === 'view') { state.view = val; try { window.scrollTo({ top: 0 }); } catch (x) { /* nic */ } }
    else if (act === 'more') state.posLimit += POS_STEP;
    else if (act === 'cycle') {
      cycle(val); render();
      var pill = Array.prototype.filter.call(document.querySelectorAll('[data-act=cycle]'), function (b) { return b.getAttribute('data-val') === val && b.offsetParent; })[0];
      if (pill) pill.classList.add('pop');
      return;
    }
    else if (act === 'hide') { var hb = e.target.closest('[data-act=hide]'); hide(val, hb); return; }
    else if (act === 'unhide') { unhide(val); return; }
    else if (act === 'showall') state.noOffice = false;
    else if (act === 'hideBanner') state.banner = '';
    else if (act === 'openDlg') { $('dlg').showModal(); renderShared(); }
    else if (act === 'showNew') { state.banner = ''; state.view = 'events'; state.type = 'all'; }
    else if (act === 'applyPrem') { applyPrem(); return; }
    else if (act === 'cancelPrem') { pending = null; $('resPrem').hidden = true; $('fPrem').value = ''; return; }
    render();
  });

  var dragId = null;
  document.addEventListener('dragstart', function (e) {
    var kc = e.target.closest ? e.target.closest('.kc') : null; if (!kc) return;
    dragId = kc.getAttribute('data-id');
    try { e.dataTransfer.setData('text/plain', dragId); e.dataTransfer.effectAllowed = 'move'; } catch (x) { /* nic */ }
  });
  document.addEventListener('dragover', function (e) {
    var col = e.target.closest ? e.target.closest('[data-drop]') : null; if (!col || dragId === null) return;
    e.preventDefault(); col.classList.add('over');
  });
  document.addEventListener('dragleave', function (e) { var col = e.target.closest ? e.target.closest('[data-drop]') : null; if (col) col.classList.remove('over'); });
  document.addEventListener('drop', function (e) {
    var col = e.target.closest ? e.target.closest('[data-drop]') : null; if (!col || dragId === null) return;
    e.preventDefault();
    setStatus(dragId, col.getAttribute('data-drop'));
    dragId = null; render();
  });
  document.addEventListener('dragend', function () { dragId = null; render(); });

  var qTimer = null;
  $('q').addEventListener('input', function (e) { state.q = e.target.value; state.posLimit = 300; clearTimeout(qTimer); qTimer = setTimeout(render, 180); });
  $('cat').innerHTML = '<option value="all">Všechny obory</option>' + Object.keys(CATS).map(function (k) { return '<option value="' + k + '">' + CATS[k] + '</option>'; }).join('');
  $('cat').addEventListener('change', function (e) { state.cat = e.target.value; state.posLimit = 300; render(); });
  $('themeBtn').addEventListener('click', function () {
    var t = themeNow() === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', t); lsSet('radar-theme', t);
    var m = document.querySelector('meta[name=theme-color]'); if (m) m.setAttribute('content', t === 'dark' ? '#101113' : '#E60000');
    applyTiles();
  });
  document.getElementById('mapStyle').addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('button[data-style]') : null; if (!b) return;
    state.mapStyle = b.getAttribute('data-style'); lsSet('radar-mapstyle', state.mapStyle); applyTiles();
  });
  $('locBtn').addEventListener('click', locateMe);
  $('weekBtn').addEventListener('click', openWeek);
  $('weekClose').addEventListener('click', function () { $('weekDlg').close(); });
  $('weekCopy').addEventListener('click', function () {
    var t = $('weekText');
    function done() { $('weekCopy').textContent = 'Zkopírováno'; setTimeout(function () { $('weekCopy').textContent = 'Kopírovat'; }, 2000); }
    function old() { t.select(); document.execCommand('copy'); done(); }
    if (navigator.clipboard) navigator.clipboard.writeText(t.value).then(done, old); else old();
  });
  $('weekShare').addEventListener('click', function () { navigator.share({ text: $('weekText').value }).catch(function () { /* zrušeno uživatelem */ }); });
  var filtersEl = $('filters');
  $('filtBtn').addEventListener('click', function () {
    var c = filtersEl.classList.toggle('collapsed'); $('filtBtn').setAttribute('aria-expanded', c ? 'false' : 'true');
    if (state.view === 'map' && map) setTimeout(function () { map.invalidateSize(); }, 50);
  });
  $('dataBtn').addEventListener('click', function () { $('dlg').showModal(); renderShared(); });
  if ($('sharedUnlock')) $('sharedUnlock').addEventListener('click', unlockShared);
  $('dlgClose').addEventListener('click', function () { $('dlg').close(); });
  $('fPrem').addEventListener('change', onPremFile);
  $('fDist').addEventListener('change', onDistFile);
  $('resetLocal').addEventListener('click', resetLocal);
  $('resetDist').addEventListener('click', resetDist);

  var installEvt = null;
  var standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone;
  if (standalone) $('installBtn').hidden = true;
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); installEvt = e; $('installBtn').classList.add('can'); });
  $('installBtn').addEventListener('click', function () {
    if (installEvt) { installEvt.prompt(); installEvt = null; } else $('instDlg').showModal();
  });
  window.addEventListener('appinstalled', function () { $('installBtn').hidden = true; });

  /* ---------- rozhraní pro AI záložku ---------- */
  var STAT_TXT = { novy: 'nový lead', osloveno: 'osloveno', uzavreno: 'uzavřeno' };
  function filterText() {
    var f = [];
    if (state.district !== 'all') f.push('městská část ' + distName(state.district));
    if (state.cat !== 'all') f.push('obor ' + (CATS[state.cat] || state.cat));
    if (state.type !== 'all') f.push('typ ' + TYPE[state.type].label);
    if (state.dist !== 'all') f.push(state.dist === 'yes' ? 'jen s naší distribucí' : 'jen bez naší distribuce');
    if (state.q) f.push('hledání „' + state.q + '“');
    return f.length ? f.join(', ') : 'žádný (vše)';
  }
  function countBy(list, fn) { var o = {}; list.forEach(function (x) { var k = fn(x); o[k] = (o[k] || 0) + 1; }); return o; }
  function topOf(o, n) { return Object.keys(o).sort(function (a, b) { return o[b] - o[a]; }).slice(0, n).map(function (k) { return k + ' (' + o[k] + ')'; }).join(', '); }
  function evLine(e) {
    return [e.d, TYPE[e.type].label, e.name, 'IČO ' + (e.ico || '—'), e.street + ', ' + distName(e.dist), catName(e) + (e.obor ? ' – ' + String(e.obor).slice(0, 80) : ''),
      distribOf(e) ? 'distribuce: ANO' : 'distribuce: NE', e.type === 'zruseno' ? '' : 'stav: ' + STAT_TXT[statusOf(e)],
      e.type === 'najemce' && e.prevName ? 'dříve: ' + e.prevName : ''].filter(Boolean).join(' | ');
  }
  window.RadarApp = {
    digest: function (maxRows) {
      maxRows = maxRows || 60;
      var evs = filteredEvents(), prs = filteredPremises();
      var c = countBy(evs, function (e) { return e.type; });
      var out = ['Dnes je ' + fmtDate(todayIso()) + '. Aktivní filtr: ' + filterText() + '.',
        'Sledovaná prodejní místa ve filtru: ' + prs.length + ' (Praha 1: ' + prs.filter(function (p) { return p.dist === 'P1'; }).length + ', Praha 2: ' + prs.filter(function (p) { return p.dist === 'P2'; }).length +
          '), z toho s naší distribucí: ' + prs.filter(distribOf).length + '.',
        'Podle oboru: ' + topOf(countBy(prs, catName), 12) + '.',
        'Události ve filtru: nové provozovny ' + (c.nova || 0) + ', změny nájemce ' + (c.najemce || 0) + ', zrušené ' + (c.zruseno || 0) + '.',
        'Ulice s nejvíce událostmi: ' + (topOf(countBy(evs, function (e) { return e.street.replace(/\s*\d.*$/, ''); }), 8) || '—') + '.',
        '', 'Nejnovější události (nejnovější první, max ' + maxRows + '):'];
      evs.slice(0, maxRows).forEach(function (e, i) { out.push((i + 1) + '. ' + evLine(e)); });
      if (evs.length > maxRows) out.push('… a dalších ' + (evs.length - maxRows) + ' starších událostí.');
      if (!evs.length) out.push('(ve filtru nejsou žádné události)');
      return { text: out.join('\n'), shown: Math.min(evs.length, maxRows), total: evs.length, places: prs.length };
    },
    leads: function () {
      return filteredEvents().filter(function (e) { return e.type !== 'zruseno'; }).slice(0, 80).map(function (e) {
        return { id: e.id, label: fmtDate(e.d) + ' · ' + e.name + ' · ' + e.street, line: evLine(e) };
      });
    },
    leadLine: function (id) { var e = state.data.events.filter(function (x) { return x.id === id; })[0]; return e ? evLine(e) : ''; },
    kvGet: kvGet, kvSet: kvSet, kvDel: kvDel
  };

  /* ---------- start ---------- */
  function init() {
    Promise.all([kvGet('local'), kvGet('statuses'), kvGet('distrib'), kvGet('lastSeen'), loadShared(), loadStatus(), loadOsm(), kvGet('hidden')]).then(function (v) {
      state.statuses = v[1] || {};
      state.hidden = v[7] || {};
      if (v[2]) state.distrib = { icos: new Set(v[2].icos), keys: new Set(v[2].keys), name: v[2].name, at: v[2].at, count: v[2].count };
      state.lastSeen = v[3] || null;
      if (v[0]) { state.data = v[0]; state.mode = 'local'; return; }
      return loadRemote().then(function (d) { state.data = D.dropCarriers(d); state.mode = d.demo ? 'demo' : 'github'; addOsm(v[6]); })
        .catch(function () { state.data = { premises: [], events: [], closed: [], demo: false }; state.mode = 'github'; state.banner = 'Data se nepodařilo načíst. Zkontrolujte připojení nebo nahrajte seznam v části Data a import.'; });
    }).then(function () {
      prepare();
      renderStatus();
      var sa = state.status && state.status.sources && state.status.sources.ares;
      if (sa && (!sa.ok || ageDays(sa.lastOk) > 2)) state.banner = 'Pozor: zdroj ARES se naposledy úspěšně aktualizoval ' + fmtDT(sa.lastOk) + '. Data nemusí být aktuální.';
      if (state.lastSeen) {
        var n = state.data.events.filter(function (e) { return e.type !== 'zruseno' && e.d > state.lastSeen; }).length;
        if (n > 0 && !state.data.demo) state.banner = 'Od poslední návštěvy (' + fmtDate(state.lastSeen) + ') přibylo ' + n + ' nových nálezů.';
      }
      kvSet('lastSeen', todayIso());
      render();
      startCloud();
      startSuggest();
      window.addEventListener('resize', moveInk);
      if (document.fonts) document.fonts.ready.then(moveInk);
      if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register('sw.js').then(function (reg) { try { reg.update(); } catch (x) { /* nic */ } }).catch(function () { /* bez offline režimu */ });
    });
  }
  init();
})();

