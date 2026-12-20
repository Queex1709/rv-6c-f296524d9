'use strict';
/* Souřadnice z RUIAN (ČÚZK) podle kódu adresního místa, který vrací ARES u provozovny. Dotazuje se po dávkách, takže 7 000 míst je pár desítek dotazů. */
const BASE = process.env.RUIAN_URL || 'https://ags.cuzk.cz/arcgis/rest/services/RUIAN/Vyhledavaci_sluzba_nad_daty_RUIAN/MapServer/1/query';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function batch(codes) {
  const url = BASE + '?where=' + encodeURIComponent('kod IN (' + codes.join(',') + ')') + '&outFields=kod&returnGeometry=true&outSR=4326&f=json';
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'radar-provozoven' } });
      if (!r.ok) { await sleep(2000 * (i + 1)); continue; }
      const j = await r.json();
      if (j.error) { await sleep(2000 * (i + 1)); continue; }
      const out = {};
      (j.features || []).forEach((f) => { if (f.geometry && typeof f.geometry.x === 'number') out[String(f.attributes.kod)] = [+f.geometry.y.toFixed(5), +f.geometry.x.toFixed(5)]; });
      return out;
    } catch (e) { await sleep(2000 * (i + 1)); }
  }
  return null;
}

/* doplní lat/lon provozovnám, které mají am (kód adresního místa) a souřadnice ještě ne; vrací počet doplněných */
async function ruian(premises, size) {
  size = size || 100;
  const need = premises.filter((p) => p.am && typeof p.lat !== 'number');
  const codes = Array.from(new Set(need.map((p) => p.am)));
  const found = {};
  let failed = 0;
  for (let i = 0; i < codes.length; i += size) {
    const res = await batch(codes.slice(i, i + size));
    if (res === null) { failed++; continue; }
    Object.assign(found, res);
    await sleep(150);
  }
  let n = 0;
  need.forEach((p) => { const c = found[p.am]; if (c) { p.lat = c[0]; p.lon = c[1]; n++; } });
  console.log('RUIAN: souřadnice doplněny ' + n + ' z ' + need.length + ' míst' + (failed ? ' (' + failed + ' dávek selhalo, zkusí se příště)' : '') + '.');
  return n;
}

module.exports = { ruian, batch };
