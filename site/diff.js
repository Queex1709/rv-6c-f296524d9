/* Sdílená logika: načtení seznamů provozoven a porovnání (nová provozovna / změna nájemce / zrušeno).
   Používá ji prohlížeč (site/app.js) i denní skript (scripts/sync.js). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RadarDiff = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var CATS = {
    vecerka: 'Večerka / minimarket', potraviny: 'Potraviny', delikatesy: 'Delikatesy',
    ovoce: 'Ovoce a zelenina', pecivo: 'Pečivo', napoje: 'Nápoje',
    tabak: 'Tabák', suvenyry: 'Suvenýry', smenarna: 'Směnárna',
    vietnamska: 'Vietnamská prodejna', ubytovani: 'Hotel / ubytování', obchod: 'Ostatní obchod', stravovani: 'Stravování', sluzby: 'Služby', kancelar: 'Kancelář / bez prodeje', ostatni: 'Ostatní'
  };

  function stripDia(s) { return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, ''); }
  function norm(s) { return stripDia(s).toLowerCase().replace(/\s+/g, ' ').trim(); }

  function normStreet(s) {
    var t = norm(s).replace(/\./g, ' ');
    t = t.replace(/\bnam\b/g, 'namesti').replace(/\btr\b/g, 'trida').replace(/\bnabr\b/g, 'nabrezi').replace(/\bul\b/g, '');
    t = t.replace(/\bna prikopech\b/g, 'na prikope');
    return t.replace(/[^a-z0-9\/ ]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  /* Všechny klíče adresy: ulice + každé číslo (popisné i orientační), protože zdroje čísla zapisují různě. */
  function addrKeys(street) {
    var t = normStreet(street);
    var m = t.match(/^(.*?)(\d.*)$/);
    if (!m) return [];
    var name = m[1].trim(), out = [];
    (m[2].match(/\d+[a-z]?/g) || []).slice(0, 2).forEach(function (n) { out.push(name + ' ' + n); });
    return out;
  }

  /* Klíč místa: normalizovaný název ulice + orientační číslo ("Vinohradská 1234/48" = "Vinohradská 48"). */
  function addrKey(street) {
    var t = normStreet(street);
    var m = t.match(/^(.*?)(\d.*)$/);
    var name = m ? m[1].trim() : t;
    var numPart = m ? m[2] : '';
    var num = '';
    var slash = numPart.match(/(\d+[a-z]?)\s*\/\s*(\d+[a-z]?)/);
    if (slash) num = slash[2];
    else { var one = numPart.match(/\d+[a-z]?/); if (one) num = one[0]; }
    return (name + ' ' + num).trim();
  }

  /* Hledání: musí sedět všechna slova, v libovolném pořadí a bez ohledu na diakritiku.
     Krátké číslo (do 4 číslic) je číslo domu, takže se hledá jen v adrese a od začátku čísla. */
  var NICK = { vaclavak: 'vaclavske namesti', staromak: 'staromestske namesti', karlak: 'karlovo namesti', mirak: 'namesti miru', jirak: 'jiriho z podebrad', pavlak: 'pavlova' };
  function longForm(s) { return s.replace(/(^|[^a-z])nam(\.| )/g, '$1namesti ').replace(/(^|[^a-z])nabr(\.| )/g, '$1nabrezi ').replace(/(^|[^a-z])tr\./g, '$1trida ').replace(/\s+/g, ' '); }
  function queryWords(q) {
    var t = norm(q)
      .replace(/\b(\d{3}) (\d{2}) (\d{3})\b/g, '$1$2$3') /* IČO psané s mezerami */
      .replace(/([a-z]{4,})(\d)/g, '$1 $2');            /* vodickova30 */
    return longForm(t + ' ').replace(/(\d{3}) (\d{2})(?!\d)/g, '$1$2').split(/[\s,.;]+/)
      .filter(function (w) { return w && !/^(ulice|ul|ico|icp|ip|cislo)$/.test(w); })
      .reduce(function (o, w) { return o.concat(NICK[w] ? NICK[w].split(' ') : [w]); }, []);
  }
  /* jak se věcem říká → jak se jmenuje obor nebo název */
  var SYN = { trafika: 'tabak', trafiky: 'tabak', kiosk: 'tabak', cigarety: 'tabak', samoska: 'vecerka', nonstop: 'vecerka', vinoteka: 'napoje', suvenyry: 'suvenyr', souvenir: 'suvenyr',
    exchange: 'smenarna', vietnamci: 'vietnamska', vietnamec: 'vietnamska', zastavarny: 'zastavarn', bazar: 'zastavarn' };
  var hayCache = typeof WeakMap === 'function' ? new WeakMap() : null;
  function hayOf(x, extra) {
    var c = hayCache && hayCache.get(x);
    if (c && c.extra === extra && c.name === x.name && c.street === x.street) return c;
    c = { extra: extra, name: x.name, street: x.street, st: longForm(norm(x.street)),
      hay: longForm(norm([x.name, x.street, x.psc, x.ico, /@/.test(String(x.id)) ? '' : String(x.id).replace(/^z-/, ''), x.dist === 'P1' ? 'praha1' : 'praha2', extra, x.prevName].join(' '))) };
    if (hayCache) hayCache.set(x, c);
    return c;
  }
  /* překlep: nejvýš jedna chyba (záměna, chybějící či přebývající písmeno, prohozená dvojice) proti začátku slova */
  function near(w, token) {
    for (var len = w.length - 1; len <= w.length + 1; len++) {
      var t = token.slice(0, len), i = 0;
      if (Math.abs(t.length - w.length) > 1) continue;
      while (i < w.length && w[i] === t[i]) i++;
      if (w.slice(i + 1) === t.slice(i + 1) || w.slice(i + 1) === t.slice(i) || w.slice(i) === t.slice(i + 1) ||
          (w[i] === t[i + 1] && w[i + 1] === t[i] && w.slice(i + 2) === t.slice(i + 2))) return true;
    }
    return false;
  }
  function matchQuery(q, x, extra, fuzzy) {
    var words = queryWords(q);
    if (!words.length) return true;
    var c = hayOf(x, extra), tokens = null;
    var district = x.dist === 'P1' ? '1' : '2';
    for (var i = 0; i < words.length; i++) {
      var w = words[i];
      if (w === 'praha' && words[i + 1] === district) { i++; continue; }
      if (/^\d{1,4}[a-z]?$/.test(w)) { if (!new RegExp('(^|[^0-9])' + w + '($|[^0-9])').test(c.st)) return false; continue; }
      if (c.hay.indexOf(w) !== -1) continue;
      /* K-mart = kmart, Q-mart = qmart */
      var tight = w.replace(/[^a-z0-9]/g, '');
      if (tight.length >= 4 && norm(x.name).replace(/[^a-z0-9]/g, '').indexOf(tight) !== -1) continue;
      if (SYN.hasOwnProperty(w) && c.hay.indexOf(SYN[w]) !== -1) continue;
      /* skloňování: večerky, trafiky, směnárny, Vinohradské */
      if (w.length >= 6 && /[aeiouy]$/.test(w) && c.hay.indexOf(w.slice(0, -1)) !== -1) continue;
      if (!fuzzy || w.length < 5 || /\d/.test(w)) return false;
      tokens = tokens || c.hay.split(/[^a-z0-9]+/);
      if (!tokens.some(function (t) { return near(w, t); })) return false;
    }
    return true;
  }

  /* ---------- párování obchodů z mapy (OpenStreetMap) s registrem ---------- */
  var COMMON = /^(praha|market|mini|shop|store|potraviny|vecerka|tabak|tobacco|exchange|smenarna|souvenir|souvenirs|gift|gifts|bohemia|czech|prague|group|trade|company|spol)$/;
  function nameWords(n) { return norm(n).split(/[^a-z0-9]+/).filter(function (w) { return w.length >= 4 && !COMMON.test(w); }); }
  function meters(a, b) { var y = (a.lat - b.lat) * 111200, x = (a.lon - b.lon) * 71500; return Math.sqrt(x * x + y * y); }
  /* Operátoři mají vlastní distribuci, obchodnímu týmu nepatří mezi leady ani do přehledů. */
  /* Kam se dávají SIM karty (podle seznamu distribuce): večerky, potraviny, trafiky, suvenýry, směnárny, mobily a foto, zastavárny.
     Ne do hotelů, restaurací, kanceláří, služeb. */
  var CARDCATS = { vecerka: 1, potraviny: 1, delikatesy: 1, tabak: 1, suvenyry: 1, smenarna: 1, vietnamska: 1, napoje: 1, ovoce: 1 };
  var NOT_PLACE = /hotel|hostel|penzion|pension|apartm|restaur|kavarn|\bcafe|coffee|bistr|pizz|vytopn|\bbar\b|\bpub\b|pivnic|hospod|hostinec|jidelna|klinik|advokat|salon|studio|kadern|masaz/;
  var NOT_SHOP = /optik|lekarn|drogeri|flower|galler|apop?theka|parfum|parfem|kvetin|klenot|zlatnict|jewel|fashion|\bmoda\b|obuv|shoes|boutique|butik|knih|galeri|nabytek|kosmet|textil|sport|\bauto|stavb|realit|design|interier|antik|starozit/;
  /* kategorie, kterou prozradí sám název (má přednost před obecnou živností) */
  function nameCat(name) {
    var n = norm(name);
    if (/skola|gymnazium/.test(n)) return '';
    if (/\brelay\b|trafik|tabak|tobacco|\bkiosk|\bvape/.test(n)) return 'tabak';
    if (/smenarn|exchange|\bchange\b/.test(n)) return 'smenarna';
    if (/souvenir|suvenyr/.test(n)) return 'suvenyry';
    if (/potraviny/.test(n)) return 'potraviny';
    if (/vecerk|mini ?market|super ?market|\bmarket\b|\bmart\b|grocery/.test(n)) return 'vecerka';
    /* řetězce: v registru mívají jako první pekařskou nebo hostinskou živnost, a tím by vypadly z prodejních míst */
    if (/^(prodejna\s*-?\s*)?zabka($|[^a-z])/.test(n)) return 'vecerka';
    if (/\btesco\b|^(prodejna\s*-?\s*)?(albert|billa|lidl|penny)($|\s*[,(]|\s+(ceska|market|supermarket|hypermarket|praha|spol))/.test(n)) return 'potraviny';
    return '';
  }
  /* 'ano' = sem karty patří, 'overit' = obecný obchod, sortiment z registru nevíme, 'ne' = nepatří */
  function salesKind(x, cat, distrib) {
    if (distrib) return 'ano';
    var n = norm(x.name);
    if (isCarrier(x.name) || isDoctor(x.name) || /skola|gymnazium/.test(n)) return 'ne';
    if (nameCat(x.name) || /zastavarn|pawn/.test(n)) return 'ano';
    if (NOT_PLACE.test(n)) return 'ne';
    if (CARDCATS[cat]) return 'ano';
    if (cat !== 'obchod') return 'ne';
    /* z mapy se jako „obchod“ berou jen prodejny mobilů a zastavárny */
    if (x.src === 'osm' || /mobil|\bgsm\b|telefon|iphone|\bfoto/.test(n)) return 'ano';
    return NOT_SHOP.test(n) ? 'ne' : 'overit';
  }

  function isCarrier(name) {
    var n = norm(name);
    return /(^|[^a-z0-9])(t-mobile|vodafone)($|[^a-z0-9])/.test(n) || /(^|[^a-z0-9])o2 (czech|family|prodejna|store)/.test(n) || /^\s*o2\s*$/.test(n);
  }
  /* lékaři, zubaři, kliniky a veterináři: SIM karty se tam nedávají, neukazují se vůbec */
  var DOCTOR = /(^|[^a-z])((mudr|mddr|mvdr|lekar)($|[^a-z])|lekarsk|ordinac|poliklinik|klinik|stomatolog|zubn|dental|dentist|dentaln|dentalo|gynekolog|pediatr|ortopedi|chirurg|dermatolog|fyzioterap|rehabilitac|veterin)/;
  function isDoctor(name) { return DOCTOR.test(norm(name)); }
  function dropCarriers(data) {
    ['premises', 'events', 'closed'].forEach(function (k) { if (data && data[k]) data[k] = data[k].filter(function (x) { return !isCarrier(x.name) && !isDoctor(x.name); }); });
    return data;
  }
  /* obchod v mapě bez adresy: nejbližší známá adresa do 40 m, ať jde najít podle ulice */
  function nearStreet(o, grid, cell) {
    var la = Math.round(o.lat * 1000), lo = Math.round(o.lon * 700), best = null, d = 40;
    for (var i = -1; i <= 1; i++) for (var j = -1; j <= 1; j++) (grid[(la + i) + ':' + (lo + j)] || []).forEach(function (p) {
      var m = meters(p, o); if (m <= d && /\d/.test(p.street || '')) { d = m; best = p; }
    });
    return best;
  }
  /* premises = provozovny z registru, places = obchody z mapy.
     Stejné místo: stejná adresa nebo do 40 m, a k tomu shodné slovo v názvu nebo (na stejné adrese) stejná kategorie.
     Vrací { upgrades: {id: kategorie z mapy}, aliases: {id: jméno z výlohy}, extras: obchody, které v registru nenašel }. */
  function signName(o) { return [o.name, o.brand].filter(Boolean).join(', '); }
  function matchOsm(premises, places) {
    var byAddr = {}, grid = {}, upgrades = {}, aliases = {}, extras = [], used = {};
    function cell(p) { return Math.round(p.lat * 1000) + ':' + Math.round(p.lon * 700); }
    premises.forEach(function (p) {
      addrKeys(p.street).forEach(function (k) { (byAddr[k] = byAddr[k] || []).push(p); });
      if (typeof p.lat === 'number') (grid[cell(p)] = grid[cell(p)] || []).push(p);
    });
    var GENERIC = { obchod: 1, ostatni: 1, sluzby: 1, kancelar: 1 };
    places.forEach(function (o) {
      if (o.carrier || isCarrier(o.name) || isDoctor(o.name)) return;
      var same = {}, cand = [];
      addrKeys(o.street).forEach(function (k) { (byAddr[k] || []).forEach(function (p) { if (p.dist === o.dist && !same[p.id]) { same[p.id] = 1; cand.push(p); } }); });
      var la = Math.round(o.lat * 1000), lo = Math.round(o.lon * 700);
      for (var i = -1; i <= 1; i++) for (var j = -1; j <= 1; j++) (grid[(la + i) + ':' + (lo + j)] || []).forEach(function (p) { if (!same[p.id] && meters(p, o) <= 40) cand.push(p); });
      var words = nameWords([o.name, o.brand, o.operator].join(' ')), hit = null;
      cand.forEach(function (p) { if (!hit && !used[p.id] && nameWords(p.name).some(function (w) { return words.indexOf(w) !== -1; })) hit = p; });
      if (!hit) cand.forEach(function (p) { if (!hit && !used[p.id] && same[p.id] && p.cat === o.cat) hit = p; });
      if (hit) {
        used[hit.id] = 1;
        if (GENERIC[hit.cat] && o.cat !== 'obchod') upgrades[hit.id] = o.cat;
        var sign = signName(o);
        if (sign && norm(hit.name).indexOf(norm(sign)) === -1) aliases[hit.id] = sign;
        return;
      }
      var near = o.street ? null : nearStreet(o, grid, cell);
      extras.push({ id: o.id, ico: '', name: o.name || CATS[o.cat] || 'Obchod', street: o.street || (near ? 'poblíž ' + near.street : 'bez adresy v mapě'), noAddr: !o.street, psc: o.psc || '', dist: o.dist, cat: o.cat, nace: '', obor: '', lat: o.lat, lon: o.lon, src: 'osm' });
      if (o.brand) extras[extras.length - 1].aka = o.brand;
    });
    return { upgrades: upgrades, aliases: aliases, extras: extras };
  }

  /* Kategorie provozovny z názvu, oboru (předmět podnikání; více živností odděleno „;“) a NACE.
     Pořadí: konkrétní zboží → stravování → ubytování → osobní služby → prodej → kancelář (první živnost) → ostatní. */
  function inferCat(nace, name, obor) {
    var first = norm(String(obor || '').split(';')[0]);
    var n = norm(name) + ' ' + norm(obor);
    var c = String(nace || '').replace(/[^0-9.]/g, '');
    if (/smenarn|exchange|eurochange|interchange/.test(n)) return 'smenarna';
    if (/tabak|tobacco/.test(n) || c.indexOf('47.26') === 0) return 'tabak';
    if (/suvenyr|souvenir/.test(n)) return 'suvenyry';
    if (c.indexOf('47.21') === 0 || /ovoce|zelenin/.test(n)) return 'ovoce';
    if (c.indexOf('47.24') === 0 || /pekarn|pekarstvi|cukrarn/.test(n)) return 'pecivo';
    if (c.indexOf('47.25') === 0 || /vinotek|napoj|vino /.test(n)) return 'napoje';
    if (c.indexOf('47.29') === 0 || /delikates|lahudk/.test(n)) return 'delikatesy';
    if (c.indexOf('47.11') === 0 || /vecerk|minimarket|mini market|nonstop|potravin/.test(n)) {
      return /potravin/.test(n) ? 'potraviny' : 'vecerka';
    }
    if (/hostinsk|restaurac|stravov|kavarn|pizz|bufet|bistro|\bbar\b|\bpub\b|hospod|hostinec|vinarn|jidelna|rychle obcerstveni|kebab|sushi|catering/.test(n)) return 'stravovani';
    if (/ubytov|hotel|hostel|penzion|apartm/.test(n)) return 'ubytovani';
    if (/kadern|kosmet|masaz|holic|pedikur|manikur|nehtov|cistirn|pradeln|tetovan|fitness|solari|integrita lidske kuze|osobni hygien|rekondicn|fotograf|taxi|cestovn[i]? (agentur|kancelar)/.test(n)) return 'sluzby';
    var nm = norm(name);
    if (!/s\.r\.o|a\.s\.|spol|v\.o\.s|\bk\.s\./.test(nm) && /\b(nguyen|tran|pham|hoang|dang|bui|truong|dinh|duong|trinh|phan|thi|van|duc|huu|minh|thanh|linh|hong|hai|quang|huy|thuy|ngoc|tuan|anh|lan|mai|nam|long|khanh)\b/.test(nm) && /maloobchod|koupe zbozi|prodej|obchod/.test(first + ' ' + norm(obor).slice(0, 80))) return 'vietnamska';
    if (/kulturn|zabavn/.test(first)) return 'sluzby';
    /* kancelář / bez prodeje: rozhoduje první živnost nebo název firmy */
    if (/poradensk|konzultac|ucetn|danov|reklamn|marketing|medialn|administrativn|organizacne|software|informacnich technolog|nemovitost|realit|prekladatel|tlumocn|projekt|provadeni staveb|stavebn|navrhar|designersk|vydavatel|polygraf|zprostredkov|vzdelavani|vychova|kurz|skolen|skladovani|zasilatelstv|technick|testovani|ostraha|odpad|tepeln|zpravodajsk|zpracovani dat|databank|pozemkovych|pronajem|podnikatelsk|financn|ekonomick|sprava|autoskol|psycholog|zemedelstv|zahradnic|lesnic|velkoobchod$|vyroba|montaz|instalac|dopravn|kuryr|logisti/.test(first) ||
        /consult|holding|invest|capital|advisory|\bgroup\b|\breal\b|trading|solutions|partners|management|finance|\bit\b|software|media/.test(norm(name))) return 'kancelar';
    if (/koupe zbozi|maloobchod|prodejn|prodej (zbozi|vyrobk|potravin|textil|obuvi|kvasneho)|obchod s |obchodni cinnost|bazar|zastavarn|second hand|e-?shop|telefon|mobil|elektro|knihkup|papirnictv|kvetin|drogerie|optik|lekarn|zlatnictvi|klenotnictvi|kulturnich pamatek/.test(n)) return 'obchod';
    if (/oprav|sluzby|poradenstv/.test(n)) return 'sluzby';
    return 'ostatni';
  }

  /* zahájení o víc než 75 dní starší než zjištění = jen nově dohledaný záznam, ne novinka */
  function isLate(e) { return !!(e && e.since && daysBetween(e.since, e.d) > 75); }
  /* adresa s více než 20 místy, kde konkrétní obchody tvoří méně než 30 %: služby a nezařazené záznamy jsou nejspíš virtuální sídla.
     Kategorie obchod se neschovává, jinak by zmizely prodejny v obchodních centrech (Palladium). */
  var SPECIFIC = { vecerka: 1, potraviny: 1, delikatesy: 1, ovoce: 1, pecivo: 1, napoje: 1, tabak: 1, suvenyry: 1, smenarna: 1, vietnamska: 1 };
  function virtualIds(premises, catOf) {
    var by = {}, out = new Set();
    premises.forEach(function (p) { var k = addrKey(p.street); (by[k] = by[k] || []).push(p); });
    Object.keys(by).forEach(function (k) {
      var list = by[k];
      if (!k || list.length <= 20) return;
      var shops = list.filter(function (p) { return SPECIFIC[catOf(p)]; }).length;
      if (shops / list.length >= 0.3) return;
      list.forEach(function (p) { if ((catOf(p) === 'sluzby' || catOf(p) === 'ostatni') && p.src !== 'osm' && !p.osmCat) out.add(p.id); });
    });
    return out;
  }

  function daysBetween(a, b) { return Math.round((Date.parse(b) - Date.parse(a)) / 86400000); }

  /* ---------- CSV ---------- */
  function parseCsv(text) {
    text = String(text).replace(/^﻿/, '');
    var first = text.split(/\r?\n/, 1)[0] || '';
    var counts = { ';': 0, ',': 0, '\t': 0 };
    var q = false, i, ch;
    for (i = 0; i < first.length; i++) {
      ch = first.charAt(i);
      if (ch === '"') q = !q; else if (!q && counts[ch] !== undefined) counts[ch]++;
    }
    var delim = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; })[0];
    var rows = [], row = [], cur = '', inQ = false;
    for (i = 0; i < text.length; i++) {
      var c = text.charAt(i);
      if (inQ) {
        if (c === '"') { if (text.charAt(i + 1) === '"') { cur += '"'; i++; } else inQ = false; }
        else cur += c;
      } else if (c === '"') inQ = true;
      else if (c === delim) { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text.charAt(i + 1) === '\n') i++;
        row.push(cur); cur = '';
        if (row.length > 1 || row[0] !== '') rows.push(row);
        row = [];
      } else cur += c;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    if (!rows.length) return [];
    var head = rows[0].map(function (h) { return String(h).trim(); });
    return rows.slice(1).map(function (r) {
      var o = {};
      head.forEach(function (h, j) { o[h] = r[j] === undefined ? '' : r[j]; });
      return o;
    });
  }

  /* ---------- sloupce a řádky -> provozovny ---------- */
  var CANDIDATES = {
    id: ['icp', 'idprovozovny', 'cisloprovozovny'],
    ico: ['ico'],
    name: ['nazev', 'nazevsubjektu', 'obchodnijmeno', 'obchodnifirma', 'subjekt', 'nazevprovozovny', 'provozovna', 'firma'],
    address: ['adresa', 'adresaprovozovny', 'adresamista', 'sidloprovozovny', 'textadresy'],
    street: ['ulice', 'ulicetext', 'nazevulice'],
    cp: ['cp', 'cislopopisne', 'cdom', 'cislodomovni'],
    co: ['co', 'cisloorientacni', 'cor'],
    psc: ['psc'],
    district: ['mestskacast', 'mc', 'obvod', 'mestskyobvod'],
    nace: ['nace', 'cznace', 'kodnace'],
    cat: ['obor', 'kategorie', 'druh', 'typ'],
    lat: ['lat', 'latitude', 'sirka', 'gpslat'],
    lon: ['lon', 'lng', 'long', 'longitude', 'delka', 'gpslon'],
    distrib: ['distribuce', 'mamedistribuci']
  };
  var PSC_DIST = { '11000': 'P1', '11800': 'P1', '12000': 'P2', '12800': 'P2' };

  function colKey(h) { return norm(h).replace(/[^a-z0-9]/g, ''); }
  function detectColumns(headers) {
    var map = {};
    headers.forEach(function (h) {
      var k = colKey(h);
      Object.keys(CANDIDATES).forEach(function (f) {
        if (!map[f] && CANDIDATES[f].indexOf(k) !== -1) map[f] = h;
      });
    });
    return map;
  }

  function detectDistrict(text, psc) {
    var t = norm(text);
    if (/praha\s*1(?!\d)/.test(t)) return 'P1';
    if (/praha\s*2(?!\d)/.test(t)) return 'P2';
    var p = String(psc || '').replace(/\s/g, '');
    return PSC_DIST[p] || '';
  }

  /* "Dlouhá 22, 110 00 Praha 1" -> ulice, psč, městská část */
  function parseAddress(text) {
    var s = String(text || '').trim();
    var psc = '';
    var m = s.match(/(\d{3})\s?(\d{2})(?!\d)/);
    if (m) psc = m[1] + m[2];
    var street = s.split(',')[0].trim();
    return { street: street, psc: psc, dist: detectDistrict(s, psc) };
  }

  function buildStreet(r, map) {
    var st = map.street ? String(r[map.street]).trim() : '';
    var cp = map.cp ? String(r[map.cp]).trim() : '';
    var co = map.co ? String(r[map.co]).trim() : '';
    var num = cp && co ? cp + '/' + co : (cp || co);
    return (st + ' ' + num).trim();
  }

  function toNum(v) {
    var n = parseFloat(String(v).replace(',', '.'));
    return isFinite(n) ? n : null;
  }

  function rowsToPremises(rows, map) {
    map = map || detectColumns(rows.length ? Object.keys(rows[0]) : []);
    var warnings = [];
    if (!map.name) warnings.push('Nenalezen sloupec s názvem (např. „Název“).');
    if (!map.address && !map.street) warnings.push('Nenalezen sloupec s adresou (např. „Adresa“ nebo „Ulice“).');
    var out = [], skipped = 0, seen = {};
    rows.forEach(function (r) {
      var name = String(map.name ? r[map.name] : '').trim();
      var street, psc = map.psc ? String(r[map.psc]).replace(/\s/g, '') : '', dist = '';
      if (map.address) {
        var pa = parseAddress(r[map.address]);
        street = pa.street; if (!psc) psc = pa.psc; dist = pa.dist;
      } else street = buildStreet(r, map);
      if (!name && !street) { skipped++; return; }
      var ico = map.ico ? String(r[map.ico]).replace(/\D/g, '') : '';
      if (ico && ico.length < 8) ico = ('00000000' + ico).slice(-8);
      var nace = map.nace ? String(r[map.nace]).trim() : '';
      var d2 = detectDistrict(map.district ? r[map.district] : '', psc);
      if (d2) dist = d2;
      if (!dist) dist = PSC_DIST[psc] || '';
      var cat = inferCat(nace, name, map.cat ? r[map.cat] : '');
      var icp = map.id ? String(r[map.id]).trim() : '';
      var id = icp || (ico + '@' + addrKey(street));
      if (seen[id]) { skipped++; return; }
      seen[id] = 1;
      var p = { id: id, ico: ico, name: name, street: street, psc: psc, dist: dist, cat: cat, nace: nace };
      if (map.lat && map.lon) {
        var la = toNum(r[map.lat]), lo = toNum(r[map.lon]);
        if (la !== null && lo !== null) { p.lat = la; p.lon = lo; }
      }
      out.push(p);
    });
    return { premises: out, skipped: skipped, map: map, warnings: warnings };
  }

  /* ---------- porovnání ----------
     state: { premises: {id: premise}, events: [], closed: [] }
     cur:   pole aktuálních provozoven
     Vrací { state, created } – created jsou události z tohoto běhu. */
  function mkEvent(type, p, prev, today) {
    var e = {
      id: p.id, d: today, type: type, ico: p.ico, name: p.name, street: p.street, psc: p.psc,
      dist: p.dist, cat: p.cat, nace: p.nace, prevName: prev ? prev.name : '', prevIco: prev ? prev.ico : ''
    };
    if (p.obor) e.obor = p.obor;
    if (p.lat !== undefined) { e.lat = p.lat; e.lon = p.lon; }
    if (p.distrib !== undefined) e.distrib = p.distrib;
    return e;
  }

  function applyDiff(state, cur, today, opts) {
    opts = opts || {};
    var win = opts.windowDays || 90, keep = opts.keepDays || 365;
    var prev = state.premises || {};
    var events = (state.events || []).map(function (e) { return Object.assign({}, e); });
    var closed = (state.closed || []).map(function (c) { return Object.assign({}, c); });
    var curMap = {};
    cur.forEach(function (p) { curMap[p.id] = p; });
    var created = [];

    if (Object.keys(prev).length) {
      var added = cur.filter(function (p) { return !prev[p.id]; });
      var removed = Object.keys(prev).filter(function (id) { return !curMap[id]; }).map(function (id) { return prev[id]; });
      var byKey = {}, used = {};
      removed.forEach(function (r) { var k = addrKey(r.street); (byKey[k] = byKey[k] || []).push(r); });

      added.forEach(function (a) {
        var k = addrKey(a.street);
        var cand = (byKey[k] || []).filter(function (r) { return !used[r.id]; });
        var same = cand.filter(function (r) { return r.ico && r.ico === a.ico; })[0];
        if (same) { used[same.id] = true; return; } /* stejná firma, nové číslo provozovny */
        if (cand.length) { used[cand[0].id] = true; created.push(mkEvent('najemce', a, cand[0], today)); return; }
        for (var i = 0; i < closed.length; i++) {
          var c = closed[i];
          if (c.key === k && c.ico !== a.ico && daysBetween(c.d, today) <= win) {
            closed.splice(i, 1);
            events = events.filter(function (e) { return e.id !== c.eventId; });
            created.push(mkEvent('najemce', a, c, today));
            return;
          }
        }
        created.push(mkEvent('nova', a, null, today));
      });

      removed.forEach(function (r) {
        if (used[r.id]) return;
        var k = addrKey(r.street);
        var pair = events.filter(function (e) {
          return e.type === 'nova' && addrKey(e.street) === k && e.ico !== r.ico && daysBetween(e.d, today) <= win;
        })[0];
        if (pair) { pair.type = 'najemce'; pair.prevName = r.name; pair.prevIco = r.ico; return; }
        var ev = mkEvent('zruseno', r, null, today);
        ev.id = 'z-' + r.id;
        created.push(ev);
        closed.push({ id: r.id, key: k, ico: r.ico, name: r.name, d: today, eventId: ev.id });
      });
    }

    events = created.concat(events).filter(function (e) { return daysBetween(e.d, today) <= keep; });
    closed = closed.filter(function (c) { return daysBetween(c.d, today) <= win; });
    return { state: { premises: curMap, events: events, closed: closed }, created: created };
  }

  return {
    CATS: CATS, norm: norm, matchQuery: matchQuery, matchOsm: matchOsm, isCarrier: isCarrier, isDoctor: isDoctor, nameCat: nameCat, salesKind: salesKind, CARDCATS: CARDCATS, dropCarriers: dropCarriers, addrKey: addrKey, addrKeys: addrKeys, inferCat: inferCat, daysBetween: daysBetween,
    parseCsv: parseCsv, detectColumns: detectColumns, rowsToPremises: rowsToPremises, applyDiff: applyDiff, isLate: isLate, virtualIds: virtualIds
  };
});
