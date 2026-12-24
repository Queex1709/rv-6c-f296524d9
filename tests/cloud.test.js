/* Sdílené stavy proti napodobenině Firebase. Spuštění: node tests/cloud.test.js */
const C = require('../site/cloud.js');
let fail = 0;
const ok = (c, m) => { if (!c) { fail++; console.error('CHYBA: ' + m); } else console.log('ok: ' + m); };
const server = new Map(); let history = 0, clock = 0, offline = false, denied = false;
const res = (j, status = 200) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(j) });
const fake = (url, o) => {
  if (offline) return Promise.reject(new TypeError('Failed to fetch'));
  if (url.includes('signInWithPassword')) {
    const b = JSON.parse(o.body);
    return b.password === 'ok' ? res({ idToken: 't', refreshToken: 'r', expiresIn: '3600', email: b.email }) : res({ error: { message: 'INVALID_LOGIN_CREDENTIALS' } }, 400);
  }
  if (url.includes('securetoken')) return res({ id_token: 't', refresh_token: 'r', expires_in: '3600' });
  if (denied) return res([{ error: { message: 'Missing or insufficient permissions.' } }], 403);
  const b = JSON.parse(o.body);
  if (url.endsWith(':commit')) {
    b.writes.forEach(w => {
      if (w.update.name.includes('/history/')) { history++; return; }
      server.set(w.update.name, { ...w.update.fields, at: { timestampValue: new Date(Date.UTC(2026, 0, 1, 0, 0, ++clock)).toISOString() } });
    });
    return res({});
  }
  const from = b.structuredQuery.where ? b.structuredQuery.where.fieldFilter.value.timestampValue : '';
  return res([...server.values()].filter(f => f.at.timestampValue >= from).sort((a, c) => a.at.timestampValue < c.at.timestampValue ? -1 : 1).map(fields => ({ document: { fields } })));
};
const mem = () => { const m = {}; return { getItem: k => k in m ? m[k] : null, setItem: (k, v) => { m[k] = v; }, removeItem: k => { delete m[k]; } }; };
const device = (statuses, storage = mem()) => {
  const start = () => C.init({ fetch: fake, storage, getStatuses: () => statuses, apply: ch => Object.assign(statuses, ch), changed: () => {} });
  start(); return { statuses, start };
};

(async () => {
  const a = device({ 'x/1': 'osloveno', y: 'novy' });
  await C.login('a@b.cz', 'spatne').then(() => ok(false, 'špatné heslo projde'), e => ok(/Nesprávný/.test(e.message), 'špatné heslo dá českou hlášku'));
  await C.login('a@b.cz', 'ok');
  ok(server.size === 1 && history === 1, 'po přihlášení se nahraje jen rozpracovaný místní stav, i s historií');
  await C.set('y', 'uzavreno');
  ok(server.size === 2 && history === 2, 'změna se odešle');

  const b = device({ 'x/1': 'uzavreno' });
  await C.login('c@b.cz', 'ok');
  ok(b.statuses['x/1'] === 'osloveno' && b.statuses.y === 'uzavreno', 'druhé zařízení převezme stavy týmu a nepřepíše je svými');
  ok(C.who('y').by === 'a@b.cz', 'je vidět, kdo stav změnil');

  offline = true; await C.set('z', 'osloveno');
  ok(C.info().waiting === 1 && /připojení/.test(C.info().error), 'bez internetu změna čeká');
  b.start(); ok(C.info().waiting === 1, 'čekající změna přežije znovuotevření aplikace');
  offline = false; await C.sync();
  ok(C.info().waiting === 0 && server.size === 3, 'po připojení se odešle');

  C.logout(); ok(!C.info().email && C.who('y') === null, 'odhlášení');
  denied = true;
  await C.login('cizi@b.cz', 'ok').then(() => ok(false, 'cizí účet projde'), e => ok(/nemá přístup/.test(e.message), 'účet mimo pravidla je odmítnut'));
  ok(!C.info().email, 'a zůstane odhlášený');
  process.exit(fail ? 1 : 0);
})();
