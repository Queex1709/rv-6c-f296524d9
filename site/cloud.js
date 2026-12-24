/* Sdílené stavy oslovení přes Firebase (tarif Spark, zdarma). Bez SDK, jen REST.
   apiKey webové aplikace Firebase není tajný: přístup hlídají pravidla v souboru firestore.rules. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RadarCloud = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var CFG = { apiKey: 'AIzaSyAc4YCm5JETAy6IkL-5oWZc2jvvTmgJdIQ', projectId: 'c-f296524d9' };
  var ROOT = 'projects/' + CFG.projectId + '/databases/(default)/documents';
  var DB = 'https://firestore.googleapis.com/v1/' + ROOT;
  var AUTH = 'https://identitytoolkit.googleapis.com/v1/accounts:';
  var VALID = { novy: 1, osloveno: 1, uzavreno: 1 };

  var fetchFn, store, hooks;
  var session = null;            /* { email, refresh } */
  var token = null, tokenUntil = 0;
  var pending = {};              /* změny, které ještě nejsou na serveru: id → stav */
  var meta = {};                 /* id → { by, at } */
  var lastAt = null, firstPull = true, busy = null, lastError = '', gen = 0;

  function save(k, v) { try { if (v === null) store.removeItem(k); else store.setItem(k, JSON.stringify(v)); } catch (e) { /* bez ukládání */ } }
  function load(k) { try { return JSON.parse(store.getItem(k)); } catch (e) { return null; } }

  function init(opts) {
    fetchFn = opts.fetch || function (u, o) { return fetch(u, o); };
    store = opts.storage || localStorage;
    hooks = opts;                /* getStatuses(), apply(changes), changed() */
    session = load('radar-cloud');
    pending = (session && load('radar-cloud-pending')) || {};
    token = null; tokenUntil = 0; lastAt = null; firstPull = true; busy = null; lastError = ''; meta = {};
  }

  function err(msg, code) { var e = new Error(msg); e.code = code; return e; }
  function call(url, body, headers) {
    return fetchFn(url, { method: 'POST', headers: headers || { 'Content-Type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (r.ok) return j;
          var x = (Array.isArray(j) ? j[0] : j) || {};
          throw err((x.error && x.error.message) || ('HTTP ' + r.status), r.status);
        });
      });
  }

  var MSG = [
    [/INVALID_LOGIN_CREDENTIALS|INVALID_PASSWORD|EMAIL_NOT_FOUND|INVALID_EMAIL/, 'Nesprávný e-mail nebo heslo.'],
    [/TOO_MANY_ATTEMPTS/, 'Příliš mnoho pokusů. Zkuste to za chvíli.'],
    [/USER_DISABLED/, 'Účet je zablokovaný.'],
    [/PERMISSION_DENIED|insufficient permissions/i, 'Tento účet nemá přístup. Správce musí e-mail přidat do pravidel Firestore.'],
    [/OPERATION_NOT_ALLOWED/, 'Přihlašování e-mailem není ve Firebase zapnuté.']
  ];
  function explain(e) {
    var m = String((e && e.message) || e);
    for (var i = 0; i < MSG.length; i++) if (MSG[i][0].test(m)) return MSG[i][1];
    return /fetch|network/i.test(m) ? 'Bez připojení k internetu.' : 'Chyba: ' + m;
  }

  function setSession(s) { session = s; save('radar-cloud', s); }

  function login(email, password) {
    return call(AUTH + 'signInWithPassword?key=' + CFG.apiKey, { email: email, password: password, returnSecureToken: true }).then(function (j) {
      gen++; pending = {}; meta = {}; lastAt = null; firstPull = true; busy = null; lastError = '';
      token = j.idToken; tokenUntil = Date.now() + (+j.expiresIn - 60) * 1000;
      setSession({ email: j.email.toLowerCase(), refresh: j.refreshToken });
      return sync().then(function () { if (lastError) { var m = lastError; logout(); throw new Error(m); } });
    }).catch(function (e) { throw new Error(e.code ? explain(e) : e.message); });
  }

  function logout() {
    gen++; setSession(null); save('radar-cloud-pending', null);
    token = null; pending = {}; meta = {}; lastAt = null; firstPull = true; busy = null; lastError = '';
    hooks.changed();
  }

  function resetPassword(email) {
    return call(AUTH + 'sendOobCode?key=' + CFG.apiKey, { requestType: 'PASSWORD_RESET', email: email })
      .catch(function (e) { throw new Error(explain(e)); });
  }

  function getToken() {
    if (token && Date.now() < tokenUntil) return Promise.resolve(token);
    var g = gen;
    return call('https://securetoken.googleapis.com/v1/token?key=' + CFG.apiKey,
      'grant_type=refresh_token&refresh_token=' + encodeURIComponent(session.refresh), { 'Content-Type': 'application/x-www-form-urlencoded' })
      .then(function (j) {
        if (g !== gen) throw err('Odhlášeno');
        token = j.id_token; tokenUntil = Date.now() + (+j.expires_in - 60) * 1000;
        setSession({ email: session.email, refresh: j.refresh_token });
        return token;
      }).catch(function (e) {
        if (g === gen && /TOKEN_EXPIRED|USER_DISABLED|USER_NOT_FOUND|INVALID_REFRESH_TOKEN/.test(e.message)) logout();
        throw e;
      });
  }
  function auth() { return getToken().then(function (t) { return { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t }; }); }

  function str(v) { return { stringValue: v }; }
  function newId() { var s = ''; while (s.length < 20) s += Math.random().toString(36).slice(2); return s.slice(0, 20); }
  function writes(id, status) {
    var fields = { key: str(id), status: str(status), by: str(session.email) };
    function w(name) { return { update: { name: ROOT + '/' + name, fields: fields }, updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }] }; }
    return [w('statuses/' + encodeURIComponent(id)), w('history/' + newId())];
  }

  function push() {
    var ids = Object.keys(pending);
    if (!ids.length) return Promise.resolve();
    var id = ids[0], status = pending[id], g = gen;
    return auth().then(function (h) { return call(DB + ':commit', { writes: writes(id, status) }, h); }).then(function () {
      if (g !== gen) return;
      if (pending[id] === status) delete pending[id];
      meta[id] = { by: session.email, at: new Date().toISOString() };
      save('radar-cloud-pending', pending);
      return push();
    });
  }

  function pull() {
    var q = { from: [{ collectionId: 'statuses' }], orderBy: [{ field: { fieldPath: 'at' }, direction: 'ASCENDING' }] };
    if (lastAt) q.where = { fieldFilter: { field: { fieldPath: 'at' }, op: 'GREATER_THAN_OR_EQUAL', value: { timestampValue: lastAt } } };
    var g = gen;
    return auth().then(function (h) { return call(DB + ':runQuery', { structuredQuery: q }, h); }).then(function (rows) {
      if (g !== gen) return;
      var changes = {}, onServer = {};
      (rows || []).forEach(function (row) {
        var f = row.document && row.document.fields; if (!f || !f.key || !f.status || !VALID[f.status.stringValue]) return;
        var id = f.key.stringValue;
        onServer[id] = 1;
        meta[id] = { by: f.by && f.by.stringValue, at: f.at && f.at.timestampValue };
        if (f.at && f.at.timestampValue) lastAt = f.at.timestampValue;
        if (!(id in pending)) changes[id] = f.status.stringValue;
      });
      /* první načtení po přihlášení: co je rozpracované jen v tomto zařízení, pošle se týmu */
      if (firstPull) {
        var local = hooks.getStatuses();
        Object.keys(local).forEach(function (id) { if (!onServer[id] && local[id] !== 'novy' && VALID[local[id]]) pending[id] = local[id]; });
        save('radar-cloud-pending', pending);
        firstPull = false;
      }
      hooks.apply(changes);
    });
  }

  /* Nejdřív odeslat vlastní změny, pak stáhnout cizí. Současně běží jen jedna synchronizace. */
  function sync() {
    if (!session) return Promise.resolve();
    if (busy) return busy;
    var g = gen;
    var p = push().then(pull).then(push).then(function () { if (g === gen) lastError = ''; })
      .catch(function (e) { if (g === gen) lastError = explain(e); })
      .then(function () { if (g === gen) { busy = null; hooks.changed(); } });
    busy = p;
    return p;
  }

  function set(id, status) {
    if (!session || !VALID[status]) return Promise.resolve();
    pending[id] = status; save('radar-cloud-pending', pending);
    var run = busy;
    return run ? run.then(sync) : sync();
  }

  return {
    init: init, login: login, logout: logout, resetPassword: resetPassword, sync: sync, set: set,
    info: function () { return { email: session && session.email, waiting: Object.keys(pending).length, error: lastError }; },
    who: function (id) { return session ? meta[id] : null; }
  };
});
