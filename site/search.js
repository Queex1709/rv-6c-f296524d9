/* Hledání: rozbor dotazu (fráze, přezdívky, obory, čísla domů, překlepy) a ohodnocení shody.
   Bez DOM, používá ho aplikace i testy. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./diff.js'));
  else root.RadarSearch = factory(root.RadarDiff);
})(typeof self !== 'undefined' ? self : this, function (D) {
  'use strict';

  function canon(s) { return D.norm(s).replace(/express/g, 'expres'); }
  function longForm(s) {
    return (s + ' ').replace(/(^|[^a-z])nam(\.| )\s*/g, '$1namesti ').replace(/(^|[^a-z])nabr?(\.| )\s*/g, '$1nabrezi ').replace(/(^|[^a-z])tr\./g, '$1trida ').replace(/\s+/g, ' ').trim();
  }
  function words(s) { return s.match(/[a-z0-9]+/g) || []; }
  function tightOf(s) { return s.replace(/[^a-z0-9]/g, ''); }

  /* skloňování: odtrhne pádovou koncovku (večerky → večerk, Vodičkově → vodičkov) */
  var ENDINGS = /(ech|ach|ich|ami|emi|ovi|eho|emu|ym|im|em|om|ou|um|[aeiouy])$/;
  function stem(w) {
    if (w.length < 5 || /\d/.test(w)) return '';
    var s = w.replace(ENDINGS, '');
    return s !== w && s.length >= 4 ? s : '';
  }

  /* Obory, jak se jim říká. forms = co lze napsat, cats = kategorie, text = začátky slov v názvu (=celé slovo),
     obor = hledat i v předmětu podnikání, all = sem karty nedáváme, takže se nefiltruje na prodejní místa. */
  var CONCEPTS = {
    tabak: { show: 'trafika', forms: 'trafika trafiky trafiku trafice trafik trafikach tabak tabaky tabaku tabacni tabakovy cigarety cigaret doutniky kurivo kiosk kiosky vape vapes tobacco noviny', cats: ['tabak'], text: ['tabak', 'trafik', 'tobacco', 'kiosk', 'vape', 'doutnik', 'cigar'] },
    vecerka: { show: 'večerka', forms: 'vecerka vecerky vecerek vecerce vecerku vecerkach minimarket minimarkety minimarketu market markety samoska samosky nonstop', cats: ['vecerka'], text: ['vecerk', 'minimarket', 'samosk', '=market', '=nonstop'] },
    potraviny: { show: 'potraviny', forms: 'potraviny potravin potravinach potravinami potravinarstvi supermarket supermarkety', cats: ['potraviny'], text: ['potravin', 'supermarket'] },
    smenarna: { show: 'směnárna', forms: 'smenarna smenarny smenarnu smenaren smenarne smenarnou exchange change', cats: ['smenarna'], text: ['smenarn', 'exchange', 'eurochange', 'interchange', '=change'] },
    suvenyry: { show: 'suvenýry', forms: 'suvenyr suvenyry suvenyru suvenyrovy souvenir souvenirs darky darkove darkovy gift gifts upominky', cats: ['suvenyry'], text: ['suvenyr', 'souvenir', '=gift', '=gifts', 'darkov'] },
    vietnamska: { show: 'vietnamská', forms: 'vietnamska vietnamske vietnamsky vietnamskou vietnamci vietnamec vietnamcu vietnam', cats: ['vietnamska'], text: ['vietnam'] },
    zastavarna: { show: 'zastavárna', forms: 'zastavarna zastavarny zastavarnu zastavaren bazar bazary vykup pawn', cats: [], text: ['zastavarn', 'pawn', 'bazar', 'vykup'], obor: true },
    mobily: { show: 'mobily', forms: 'mobil mobily mobilu mobilni mobilech telefon telefony telefonu gsm iphone', cats: [], text: ['mobil', '=gsm', 'telefon', 'iphone', '=phone', '=phones'] },
    napoje: { show: 'nápoje', forms: 'napoje napoju vinoteka vinoteky vinoteku vino vina alkohol lihoviny pivo piva', cats: ['napoje'], text: ['vinotek', 'napoj', 'alkohol', '=vino', '=wine', 'lihovin', '=pivo', '=beer'] },
    delikatesy: { show: 'delikatesy', forms: 'delikatesy delikates delikatesa lahudky lahudek lahudkarstvi', cats: ['delikatesy'], text: ['delikates', 'lahud'] },
    ovoce: { show: 'ovoce', forms: 'ovoce zelenina zeleniny zeleninu', cats: ['ovoce'], text: ['ovoce', 'zelenin'] },
    pecivo: { show: 'pekárna', forms: 'pecivo pekarna pekarny pekarnu pekarstvi cukrarna cukrarny chleb chleba', cats: ['pecivo'], text: ['pecivo', 'pekar', 'cukrar', '=bakery'], obor: true, all: true },
    drogerie: { show: 'drogerie', forms: 'drogerie drogerii', cats: [], text: ['drogeri', 'drogisti', '=rossmann', '=teta', '=dm'], obor: true, all: true },
    lekarna: { show: 'lékárna', forms: 'lekarna lekarny lekarnu lekaren pharmacy apatyka', cats: [], text: ['lekarn', 'apothek', 'pharm'], obor: true, all: true },
    kvetiny: { show: 'květiny', forms: 'kvetiny kvetinarstvi kvetinarna kvetin', cats: [], text: ['kvetin', 'flower'], obor: true, all: true },
    optika: { show: 'optika', forms: 'optika optiky optiku bryle', cats: [], text: ['optik', 'optic'], obor: true, all: true },
    papir: { show: 'papírnictví', forms: 'papirnictvi papirnictvim papirenske', cats: [], text: ['papirnictv', '=papir'], obor: true, all: true },
    knihy: { show: 'knihkupectví', forms: 'knihkupectvi knihy knizni antikvariat', cats: [], text: ['knih', '=book', '=books', 'antikvar'], obor: true, all: true },
    klenoty: { show: 'zlatnictví', forms: 'zlatnictvi klenotnictvi sperky sperk klenoty bizuterie', cats: [], text: ['zlatnic', 'zlatnict', 'klenot', 'jewel', 'sperk', 'bizuter'], obor: true, all: true },
    stravovani: { show: 'restaurace', forms: 'restaurace restauraci hospoda hospody kavarna kavarny kavarnu bar bary bistro bistra pizzerie pizza jidelna', cats: ['stravovani'], text: ['restaur', 'kavarn', '=bar', 'bistro', 'pizz', 'hospod', '=pub', 'jidelna', '=cafe'], all: true },
    ubytovani: { show: 'hotel', forms: 'hotel hotely hotelu hostel hostely penzion penziony ubytovani', cats: ['ubytovani'], text: ['hotel', 'hostel', 'penzion'], all: true },
    sluzby: { show: 'služby', forms: 'kadernictvi kadernik kadernice holic holicstvi barber kosmetika masaze nehty manikura fitness sluzby', cats: ['sluzby'], text: ['kadern', 'holic', 'barber', 'kosmet', 'masaz', 'nehtov', 'manikur', 'fitness'], obor: true, all: true },
    kancelar: { show: 'kancelář', forms: 'kancelar kancelare', cats: ['kancelar'], text: ['kancelar'], all: true }
  };
  var FORM = {};
  Object.keys(CONCEPTS).forEach(function (k) { CONCEPTS[k].forms.split(' ').forEach(function (f) { FORM[f] = k; }); });
  function conceptOf(w) {
    if (FORM.hasOwnProperty(w)) return FORM[w];
    if (w.length < 5) return '';
    var hit = '', many = false;
    Object.keys(FORM).forEach(function (f) { if (f.lastIndexOf(w, 0) === 0) { if (hit && hit !== FORM[f]) many = true; hit = FORM[f]; } });
    return many ? '' : hit;
  }

  var NICK = { vaclavak: 'vaclavske namesti', staromak: 'staromestske namesti', karlak: 'karlovo namesti', mirak: 'namesti miru', jirak: 'jiriho z podebrad', pavlak: 'pavlova', ipak: 'pavlova',
    tylak: 'tylovo namesti', palacak: 'palackeho namesti', republak: 'namesti republiky', hlavak: 'wilsonova', narodka: 'narodni', vinohradka: 'vinohradska', prikopy: 'na prikope', prikopech: 'na prikope', mustek: 'na mustku', malostranak: 'malostranske namesti' };
  function nickOf(w) {
    if (NICK.hasOwnProperty(w)) return NICK[w];
    var m = w.match(/^(vaclavak|staromak|karlak|mirak|jirak|pavlak|ipak|tylak|palacak|republak|hlavak|malostranak)(u|em|y)$/);
    return m ? NICK[m[1]] : '';
  }
  var PLACES = { 'hlavni nadrazi': 'wilsonova', 'hlavnim nadrazi': 'wilsonova', 'hlavnim nadrazim': 'wilsonova', 'ip pavlova': 'pavlova', 'i p pavlova': 'pavlova' };

  var HOODS = {
    'stare mesto': 'Staré Město', 'starem meste': 'Staré Město', 'stareho mesta': 'Staré Město', 'nove mesto': 'Nové Město', 'novem meste': 'Nové Město', 'noveho mesta': 'Nové Město',
    'mala strana': 'Malá Strana', 'male strane': 'Malá Strana', 'malou stranu': 'Malá Strana', 'male strany': 'Malá Strana', josefov: 'Josefov', josefove: 'Josefov',
    hradcany: 'Hradčany', hradcanech: 'Hradčany', vinohrady: 'Vinohrady', vinohradech: 'Vinohrady', vysehrad: 'Vyšehrad', vysehrade: 'Vyšehrad', nusle: 'Nusle', nuslich: 'Nusle'
  };
  var OUTSIDE = [['Žižkov', /^zizkov(e|a|u)?$/], ['Smíchov', /^smichov(e|a|u)?$/], ['Karlín', /^karlin(e|a)?$/], ['Holešovice', /^holesovic(e|ich)$/], ['Letná', /^letn[ae]$/],
    ['Dejvice', /^dejvic(e|ich)$/], ['Břevnov', /^brevnov(e|a)?$/], ['Vršovice', /^vrsovic(e|ich)$/], ['Libeň', /^(liben|libni)$/], ['Anděl', /^andel(u)?$/], ['Strašnice', /^strasnic(e|ich)$/],
    ['Pankrác', /^pankrac(i)?$/], ['Podolí', /^podoli$/], ['Košíře', /^kosir(e|ich)$/], ['Vysočany', /^vysocan(y|ech)$/], ['Bubeneč', /^(bubenec|bubenci)$/]];

  /* slova, která nic neomezují (shoda jen zlepší pořadí) */
  var SOFT = /^(na|v|ve|u|pod|nad|za|do|k|ke|po|z|ze|od|a|i|s|r|o|sro|spol|trida|praha|prahy|praze|prodejna|prodejny|prodejen|obchod|obchody|obchodu|provozovna|provozovny|mista|mist|vsechny|vse)$/;

  /* fráze, ze kterých se stanou filtry */
  var INTENTS = [
    ['distrib', 'no', 'Bez distribuce', 'bez distribuce|bez nasi distribuce|nemame distribuci|kde nemame distribuci|kde nemame|nemame|kde nejsme|nejsme'],
    ['distrib', 'yes', 'Máme distribuci', 's distribuci|s nasi distribuci|mame distribuci|kde mame distribuci|kde mame|nase distribuce|mame'],
    ['type', 'zruseno', 'Zrušené', 'zrusene provozovny|zrusene|zrusena|zrusenych|zruseno|zruseny|zanikle|zavrene|skoncile|ukoncene'],
    ['type', 'najemce', 'Změna nájemce', 'zmena najemce|zmeny najemce|zmeny najemcu|zmena najemcu|vymena najemce|novy najemce|novi najemci|novych najemcu|najemce|najemci'],
    ['type', 'nova', 'Nové', 'nova provozovna|nova prodejna|nova mista|nove otevrene|nove provozovny|nove prodejny|nove obchody|novootevrene|novinky|nove'],
    ['period', 'today', 'Dnes', 'dnes|dnesni|dnesek'],
    ['period', 'yesterday', 'Včera', 'vcera|vcerejsi'],
    ['period', 'week', 'Posledních 7 dní', 'za posledni tyden|za posledni 7 dni|posledni 7 dni|tento tyden|tenhle tyden|posledni tyden|za tyden|za 7 dni|7 dni|tydenni|tyden'],
    ['period', 'month', 'Posledních 30 dní', 'za posledni mesic|posledni 30 dni|za 30 dni|30 dni|tento mesic|posledni mesic|za mesic|mesic'],
    ['hot', true, 'Horké leady', 'horke leady|horky lead|horke|horky']
  ];
  var PHRASES = [];
  INTENTS.forEach(function (it) { it[3].split('|').forEach(function (p) { PHRASES.push({ w: p.split(' '), key: it[0], val: it[1], label: it[2] }); }); });
  PHRASES.sort(function (a, b) { return b.w.length - a.w.length; });

  function matchAt(tokens, i, list) {
    for (var j = 0; j < list.length; j++) { var t = tokens[i + j]; if (!t || t.used || t.neg || t.n !== list[j]) return false; }
    return true;
  }

  function tokenize(raw) {
    var quoted = [];
    var rest = String(raw || '').replace(/["„“”]([^"„“”]+)["„“”]/g, function (_, p) { quoted.push(p); return ' \u0001' + (quoted.length - 1) + ' '; });
    var list = [];
    rest.replace(/[,;]/g, ' , ').replace(/\|/g, ' | ').split(/\s+/).filter(Boolean).forEach(function (r) {
      if (r.charAt(0) === '\u0001') { var p = quoted[+r.slice(1)]; list.push({ raw: '"' + p + '"', n: '', phrase: longForm(canon(p)) }); return; }
      if (r === ',' || r === '|') { list.push({ raw: r, n: r }); return; }
      var neg = /^-./.test(r);
      var n = canon(r).replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '').replace(/\./g, '');
      if (n === 'nam' || n === 'nabr' || n === 'nab') n = n === 'nam' ? 'namesti' : 'nabrezi';
      else if (n === 'tr' && /\.$/.test(r)) n = 'trida';
      var m = n.match(/^(?:cz)?(\d{8})$/); if (m) n = m[1];
      var glued = n.match(/^([a-z]{4,})(\d+[a-z]?)$/);
      if (glued) { list.push({ raw: r, n: glued[1], neg: neg }); list.push({ raw: '', n: glued[2], neg: neg }); return; }
      if (n) list.push({ raw: r, n: n, neg: neg });
    });
    /* IČO 276 36 593 a PSČ 110 00 psané s mezerami */
    for (var i = 0; i < list.length; i++) {
      var a = list[i], b = list[i + 1], c = list[i + 2];
      if (!b || !/^\d{3}$/.test(a.n) || !/^\d{2}$/.test(b.n)) continue;
      if (c && /^\d{3}$/.test(c.n)) { list.splice(i, 3, { raw: a.raw + ' ' + b.raw + ' ' + c.raw, n: a.n + b.n + c.n }); }
      else list.splice(i, 2, { raw: a.raw + ' ' + b.raw, n: a.n + b.n });
    }
    return list;
  }

  /* vzdálenost překlepu: záměna, chybějící či přebývající písmeno, prohozená dvojice */
  function dist(a, b, max) {
    var n = a.length, m = b.length;
    if (Math.abs(n - m) > max) return max + 1;
    var prev2 = null, prev = [], cur, i, j;
    for (j = 0; j <= m; j++) prev[j] = j;
    for (i = 1; i <= n; i++) {
      cur = [i]; var low = i;
      for (j = 1; j <= m; j++) {
        var v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
        cur[j] = v; if (v < low) low = v;
      }
      if (low > max) return max + 1;
      prev2 = prev; prev = cur;
    }
    return prev[m];
  }

  function startsAny(list, w) { for (var i = 0; i < list.length; i++) if (list[i].lastIndexOf(w, 0) === 0) return list[i].length === w.length ? 2 : 1; return 0; }
  function stemAny(list, s) { for (var i = 0; i < list.length; i++) if (list[i].lastIndexOf(s, 0) === 0 && list[i].length <= s.length + 4) return true; return false; }

  function create(info) {
    var items = [], cache = new WeakMap(), oborCache = new Map(), vocab = null;
    function oborWords(o) { var w = oborCache.get(o); if (!w) { w = words(canon(o)); oborCache.set(o, w); } return w; }
    function docOf(x) {
      var i = info(x) || {}, d = cache.get(x);
      if (d && d.cat === i.cat && d.hood === i.hood && d.rawName === x.name && d.rawAka === x.aka && d.rawStreet === x.street) return d;
      var name = canon(x.name), aka = canon(x.aka || ''), street = longForm(canon(String(x.street || '').replace(/^poblíž /, '')));
      var nums = street.match(/\d+[a-z]?/g) || [], slash = street.match(/\d+[a-z]?\s*\/\s*(\d+[a-z]?)/);
      var id = String(x.id || '').replace(/^z-/, '');
      d = { rawName: x.name, rawAka: x.aka, rawStreet: x.street, obor: String(x.obor || ''), cat: i.cat, hood: i.hood, dist: x.dist,
        name: name, nameT: words(name), tight: tightOf(name), aka: aka, akaT: words(aka), akaTight: tightOf(aka), street: street, streetT: words(street),
        nums: nums, orient: slash ? slash[1] : nums[nums.length - 1], catT: words(canon(i.catName || '')), prevT: words(canon(x.prevName || '')),
        ids: [String(x.ico || ''), /@|^osm-/.test(id) ? '' : id, String(x.psc || '')] };
      cache.set(x, d);
      return d;
    }

    /* slovník ze všech názvů a adres: podle něj se pozná překlep a čím ho nahradit */
    function vocabulary() {
      if (vocab) return vocab;
      var seen = new Map(), extra = new Set(), short = new Set();
      function add(text) {
        String(text || '').split(/[^0-9A-Za-zÀ-ž]+/).forEach(function (w) {
          var k = canon(w); if (k.length === 2) short.add(k);
          if (k.length < 3 || /\d/.test(k)) return;
          var v = seen.get(k); if (v) v.n++; else seen.set(k, { n: 1, show: w });
        });
      }
      items.forEach(function (x) {
        add(x.name); add(x.street); add(x.aka);
        if (x.obor && !oborCache.has(x.obor)) oborWords(x.obor).forEach(function (w) { extra.add(w); });
        var i = info(x) || {}; if (i.catName) words(canon(i.catName)).forEach(function (w) { extra.add(w); });
      });
      oborCache.forEach(function (list) { list.forEach(function (w) { extra.add(w); }); });
      vocab = { map: seen, list: Array.from(seen.keys()), extra: Array.from(extra), short: short };
      return vocab;
    }
    function known(w, list) {
      var s = stem(w);
      for (var i = 0; i < list.length; i++) {
        var t = list[i];
        if (t.lastIndexOf(w, 0) === 0 || (w.length >= 4 && t.indexOf(w) !== -1) || (s && t.lastIndexOf(s, 0) === 0 && t.length <= s.length + 4)) return true;
      }
      return false;
    }
    /* neznámé slovo: nejbližší obor, přezdívka nebo slovo z dat */
    function correct(w) {
      var v = vocabulary();
      if (known(w, v.list)) return null;
      var max = w.length >= 8 ? 2 : 1, best = max + 1, form = '';
      Object.keys(FORM).concat(Object.keys(NICK)).forEach(function (f) { var d = dist(w, f, max); if (d < best) { best = d; form = f; } });
      var inObor = known(w, v.extra);
      if (form && best <= 1 && FORM.hasOwnProperty(form)) return { concept: FORM[form], show: CONCEPTS[FORM[form]].show };
      if (inObor) return null;
      var top = max + 1, hits = [];
      v.list.forEach(function (t) {
        if (t.length < w.length - max || !(t[0] === w[0] || t[1] === w[1] || t[0] === w[1] || t[1] === w[0])) return;
        var d = dist(w, t, max);
        if (d > max && w.length >= 5 && t.length > w.length) d = Math.min(dist(w, t.slice(0, w.length), max), dist(w, t.slice(0, w.length + 1), max)) + 0.5;
        if (d > max + 0.5) return;
        if (d < top) { top = d; hits = [t]; } else if (d === top) hits.push(t);
      });
      /* při stejné vzdálenosti má obor přednost před slovem z dat, slovo z dat před přezdívkou */
      if (form && FORM.hasOwnProperty(form) && best <= top) return { concept: FORM[form], show: CONCEPTS[FORM[form]].show };
      if (form && !FORM.hasOwnProperty(form) && best < top) return { place: NICK[form], show: form };
      if (!hits.length) return null;
      hits.sort(function (a, b) { return v.map.get(b).n - v.map.get(a).n; });
      hits = hits.slice(0, 5);
      return { alts: hits, show: hits.map(function (t) { return v.map.get(t).show; }) };
    }

    function parse(raw) {
      var tokens = tokenize(raw);
      var p = { raw: String(raw || ''), tokens: tokens, groups: [], excludes: [], district: null, filters: { district: null, type: null, distrib: null, period: null, hot: false, hood: null },
        chips: [], corrections: [], outside: [], allPlaces: false, phrase: '', ico: null, marks: [] };
      var i, j, t, next;
      function use(from, len) { var drop = []; for (var k = from; k < from + len; k++) { tokens[k].used = true; drop.push(k); } return drop; }
      function district(val, label, drop) { p.district = p.filters.district = val; p.chips.push({ label: label, drop: drop }); }

      for (i = 0; i < tokens.length; i++) {
        t = tokens[i]; next = tokens[i + 1];
        if (t.used || t.neg) continue;
        var one = t.n.replace(/-/g, '').match(/^(?:p|praha)([12])$/);
        if (one) { district('P' + one[1], 'Praha ' + one[1], use(i, 1)); continue; }
        if (/^(p|praha|prahy|praze)$/.test(t.n) && next && /^\d{1,2}$/.test(next.n) && +next.n >= 1 && +next.n <= 22) {
          if (+next.n <= 2) district('P' + next.n, 'Praha ' + next.n, use(i, 2));
          else { p.district = 'mimo'; p.outside.push('Praha ' + next.n); p.chips.push({ label: 'Praha ' + next.n, drop: use(i, 2) }); }
        }
      }
      for (i = 0; i < tokens.length; i++) {
        if (tokens[i].used) continue;
        var two = tokens[i + 1] ? tokens[i].n + ' ' + tokens[i + 1].n : '';
        var hood = HOODS[two] ? [HOODS[two], 2] : (HOODS[tokens[i].n] ? [HOODS[tokens[i].n], 1] : null);
        if (hood && !tokens[i].neg) { p.filters.hood = hood[0]; p.chips.push({ label: hood[0], drop: use(i, hood[1]) }); }
      }
      for (i = 0; i < tokens.length; i++) {
        for (j = 0; j < PHRASES.length; j++) {
          var ph = PHRASES[j];
          if (!matchAt(tokens, i, ph.w)) continue;
          if (ph.w[0] === 'nove' && tokens[i + 1] && /^(mlyny|butovice)$/.test(tokens[i + 1].n)) continue;
          p.filters[ph.key] = ph.val; p.chips.push({ label: ph.label, drop: use(i, ph.w.length) });
          break;
        }
      }

      var group = [], text = [];
      function split() { if (group.length) p.groups.push(group); group = []; }
      function term(tk) {
        if (tk.phrase !== undefined) return { t: 'phrase', s: tk.phrase };
        var n = tk.n;
        if (/^\d{1,4}[a-z]?$/.test(n)) return { t: 'num', n: n };
        if (/^\d{5,}$/.test(n)) return { t: 'id', d: n };
        var w = tightOf(n);
        if (SOFT.test(w)) return { t: 'text', w: w, soft: true };
        var nick = nickOf(w); if (nick) return { t: 'place', w: w, phrase: nick };
        var c = conceptOf(w); if (c) return { t: 'concept', w: w, key: c };
        return { t: 'text', w: w };
      }
      function isConcept(tk) { return tk && !tk.used && tk.phrase === undefined && !!conceptOf(tk.n); }
      for (i = 0; i < tokens.length; i++) {
        t = tokens[i];
        if (t.used) continue;
        if (t.n === '|' || t.n === 'nebo') { split(); continue; }
        if (t.n === ',') { if (isConcept(tokens[i - 1]) && isConcept(tokens[i + 1])) split(); continue; }
        if (/^(ulice|ul|ico|ic|dic|icp|ip|cislo|c|psc)$/.test(t.n) && tokens[i + 1] && !(t.n === 'ip' && tokens[i + 1].n === 'pavlova')) continue;
        var two2 = tokens[i + 1] ? t.n + ' ' + tokens[i + 1].n : '', three = tokens[i + 2] ? two2 + ' ' + tokens[i + 2].n : '';
        if (PLACES[three]) { group.push({ t: 'place', w: tightOf(tokens[i + 2].n), phrase: PLACES[three] }); i += 2; continue; }
        if (PLACES[two2]) { group.push({ t: 'place', w: tightOf(tokens[i + 1].n), phrase: PLACES[two2] }); i += 1; continue; }
        if (t.n === 'bez' && tokens[i + 1] && !tokens[i + 1].used) { p.excludes.push(term(tokens[i + 1])); i++; continue; }
        /* „681/18“ jsou dvě čísla téhož domu */
        var sl = t.n.match(/^(\d+[a-z]?)\/(\d+[a-z]?)$/);
        if (sl) { group.push({ t: 'num', n: sl[1] }, { t: 'num', n: sl[2] }); continue; }
        if (t.neg) { p.excludes.push(term(t)); continue; }
        var made = term(t);
        if (!made.soft && made.t !== 'phrase') {
          var outside = OUTSIDE.filter(function (o) { return o[1].test(t.n); })[0];
          if (outside) p.outside.push(outside[0]);
        }
        if (made.t === 'text' && !made.soft && made.w.length >= 4 && /^[a-z]+$/.test(made.w)) {
          var fix = correct(made.w);
          if (fix) {
            p.corrections.push({ from: t.raw, to: [].concat(fix.show) });
            if (fix.concept) made = { t: 'concept', w: made.w, key: fix.concept };
            else if (fix.place) made = { t: 'place', w: made.w, phrase: fix.place };
            else made.alts = fix.alts;
          }
        }
        /* „dm“ je celé slovo; „vo“ nebo „b“ je teprve rozepsaný začátek */
        if (made.t === 'text' && !made.soft && made.w.length <= 2) made.prefix = made.w.length === 1 || !vocabulary().short.has(made.w);
        group.push(made);
        if (made.t === 'text' || made.t === 'concept') text.push(made.w);
      }
      split();

      p.groups.forEach(function (g) {
        /* „vietnamské potraviny“: rozhoduje, že jsou vietnamské */
        if (g.some(function (x) { return x.key === 'vietnamska'; })) g.forEach(function (x) { if (x.key === 'potraviny' || x.key === 'vecerka') x.soft = true; });
        g.forEach(function (x) { if (x.t === 'concept' && CONCEPTS[x.key].all) p.allPlaces = true; });
      });
      p.phrase = text.join(' ');
      var hard = [].concat.apply([], p.groups).filter(function (x) { return !x.soft; });
      if (hard.length === 1 && hard[0].t === 'id' && hard[0].d.length === 8) p.ico = hard[0].d;
      p.marks = marks(p);
      return p;
    }

    function marks(p) {
      var out = [];
      [].concat.apply([], p.groups).forEach(function (x) {
        if (x.t === 'text' && !x.soft) { [x.w].concat(x.alts || []).forEach(function (w) { out.push(w); if (stem(w)) out.push(stem(w)); }); }
        else if (x.t === 'concept') { out.push(x.w); if (stem(x.w)) out.push(stem(x.w)); CONCEPTS[x.key].text.forEach(function (w) { out.push(w.replace('=', '')); }); }
        else if (x.t === 'place') out = out.concat(words(x.phrase), [x.w]);
        else if (x.t === 'num') out.push(x.n);
        else if (x.t === 'id') out.push(x.d);
        else if (x.t === 'phrase') out.push(x.s);
      });
      if (p.filters.hood) out = out.concat(words(canon(p.filters.hood)));
      return out.filter(function (w, i) { return w && out.indexOf(w) === i; });
    }

    function textScore(w, d, prefix) {
      var h;
      if (w.length <= 2) { /* „dm“, „o2“: jen celá slova, rozepsané i jako začátek */
        h = d.nameT.indexOf(w) !== -1 ? 10 : (d.akaT.indexOf(w) !== -1 ? 9 : (d.streetT.indexOf(w) !== -1 ? 8 : 0));
        if (h || !prefix) return h;
        return startsAny(d.nameT, w) ? 6 : (startsAny(d.akaT, w) ? 5 : (startsAny(d.streetT, w) ? 4 : 0));
      }
      if ((h = startsAny(d.nameT, w))) return 9 + h;
      if ((h = startsAny(d.akaT, w))) return 8 + h;
      if ((h = startsAny(d.streetT, w))) return 7 + h;
      var long = w.length >= 4, s = stem(w);
      if (s && stemAny(d.nameT, s)) return 7;
      if (s && (stemAny(d.streetT, s) || stemAny(d.akaT, s))) return 6;
      if (long && (d.name.indexOf(w) !== -1 || d.tight.indexOf(w) !== -1)) return 5;
      if (long && d.akaTight.indexOf(w) !== -1) return 4;
      if (startsAny(d.catT, w) || (s && stemAny(d.catT, s))) return 4;
      if (long && d.street.indexOf(w) !== -1) return 3;
      if (startsAny(d.prevT, w)) return 3;
      if (w.length >= 5 && d.obor) { var ob = oborWords(d.obor); if (startsAny(ob, w) || (s && stemAny(ob, s))) return 1; }
      return 0;
    }
    function conceptScore(c, d) {
      var best = c.cats.indexOf(d.cat) !== -1 ? 8 : 0;
      for (var i = 0; i < c.text.length; i++) {
        var exact = c.text[i].charAt(0) === '=', w = exact ? c.text[i].slice(1) : c.text[i];
        var has = function (list) { return exact ? list.indexOf(w) !== -1 : startsAny(list, w) > 0; };
        if (has(d.nameT)) return best ? 11 : 10;
        if (has(d.akaT)) best = Math.max(best, 9);
        else if (c.obor && d.obor && !best && has(oborWords(d.obor))) best = 2;
      }
      return best;
    }
    function termScore(x, d) {
      var i, m, s, best = 0;
      if (x.t === 'text') {
        best = textScore(x.w, d, x.prefix);
        (x.alts || []).forEach(function (w) { best = Math.max(best, textScore(w, d) * 0.7); });
        return best;
      }
      if (x.t === 'concept') return conceptScore(CONCEPTS[x.key], d);
      if (x.t === 'num') {
        for (i = 0; i < d.nums.length; i++) { m = d.nums[i]; if (m === x.n || m.replace(/[a-z]$/, '') === x.n) best = Math.max(best, m === d.orient ? 10 : 8); }
        return best || (d.nameT.indexOf(x.n) !== -1 ? 6 : 0);
      }
      if (x.t === 'id') {
        if (d.ids.some(function (v) { return v.indexOf(x.d) !== -1; })) return 8;
        return d.name.indexOf(x.d) !== -1 || d.street.indexOf(x.d) !== -1 ? 4 : 0;
      }
      if (x.t === 'place') { s = d.street.indexOf(x.phrase) !== -1 ? 10 : 0; return s || textScore(x.w, d); }
      return d.name.indexOf(x.s) !== -1 ? 10 : (d.aka.indexOf(x.s) !== -1 ? 9 : (d.street.indexOf(x.s) !== -1 ? 8 : 0));
    }
    function hoodScore(name, d) {
      if (d.hood) return d.hood === name ? 8 : 0;
      var h = canon(name);
      return d.street.indexOf(h) !== -1 ? 7 : (d.name.indexOf(h) !== -1 ? 3 : 0);
    }

    /* 0 = neodpovídá; čím víc, tím přesnější shoda */
    function score(p, x) {
      var d = docOf(x), bonus = 1, best = 0, i, j;
      if (p.district && d.dist !== p.district) return 0;
      if (p.filters.hood) { var h = hoodScore(p.filters.hood, d); if (!h) return 0; bonus += h; }
      for (i = 0; i < p.excludes.length; i++) { var ex = termScore(p.excludes[i], d); if (ex > 2) return 0; }
      if (!p.groups.length) return bonus;
      for (i = 0; i < p.groups.length; i++) {
        var g = p.groups[i], optional = p.chips.length > 0 || g.some(function (t) { return !t.soft; }), sum = 0;
        for (j = 0; j < g.length; j++) {
          var s = termScore(g[j], d);
          if (optional && g[j].soft) sum += s ? 1 : 0;
          else if (!s) break;
          else sum += s;
        }
        if (j === g.length) best = Math.max(best, sum + 1);
      }
      if (!best) return 0;
      if (p.phrase) {
        if (d.name === p.phrase || d.aka === p.phrase) bonus += 30;
        else if (d.name.lastIndexOf(p.phrase, 0) === 0) bonus += 12;
        else if (d.aka && d.aka.lastIndexOf(p.phrase, 0) === 0) bonus += 10;
      }
      return best + bonus;
    }

    return {
      setItems: function (list) { items = list; vocab = null; cache = new WeakMap(); oborCache = new Map(); },
      warm: function () { items.forEach(docOf); vocabulary(); },
      parse: parse, score: score
    };
  }

  /* dotaz bez slov, která patří k jednomu rozpoznanému filtru */
  function dropWords(p, chip) {
    return p.tokens.filter(function (t, i) { return chip.drop.indexOf(i) === -1; }).map(function (t) { return t.raw; }).filter(Boolean).join(' ')
      .replace(/\s+,/g, ',').replace(/^[,\s|]+|[,\s|]+$/g, '');
  }

  /* bod → katastrální čtvrť; polys = { název: [lomené čáry [lat, lon]] } z OpenStreetMap */
  function hoodLocator(polys) {
    var names = Object.keys(polys || {}), boxes = {}, memo = new Map();
    names.forEach(function (n) {
      var b = [90, 180, -90, -180];
      polys[n].forEach(function (line) { line.forEach(function (p) { b = [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])]; }); });
      boxes[n] = b;
    });
    function inside(lines, lat, lon) {
      var odd = false;
      for (var i = 0; i < lines.length; i++) for (var j = 1; j < lines[i].length; j++) {
        var a = lines[i][j - 1], b = lines[i][j];
        if ((a[0] > lat) !== (b[0] > lat) && lon < a[1] + (lat - a[0]) / (b[0] - a[0]) * (b[1] - a[1])) odd = !odd;
      }
      return odd;
    }
    return function (lat, lon) {
      if (typeof lat !== 'number' || typeof lon !== 'number' || !names.length) return undefined;
      var key = lat + ',' + lon, hit = memo.get(key);
      if (hit !== undefined) return hit;
      hit = '';
      for (var i = 0; i < names.length && !hit; i++) {
        var b = boxes[names[i]];
        if (lat >= b[0] && lat <= b[2] && lon >= b[1] && lon <= b[3] && inside(polys[names[i]], lat, lon)) hit = names[i];
      }
      memo.set(key, hit);
      return hit;
    };
  }

  return { create: create, dropWords: dropWords, hoodLocator: hoodLocator, CONCEPTS: CONCEPTS, NICK: NICK, canon: canon, stem: stem };
});
