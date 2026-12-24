/* Záložka AI: chat nad aktuálně vyfiltrovanými daty. Poskytovatel: Ollama (lokálně) nebo Google AI Studio (Gemini).
   Klíč a nastavení zůstávají jen v prohlížeči (IndexedDB), nikdy v repozitáři. */
(function () {
  'use strict';
  var A = window.RadarApp;
  function $(id) { return document.getElementById(id); }
  function esc(t) { return String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

  var GEMINI = 'https://generativelanguage.googleapis.com/v1beta';
  var cfg = { provider: 'ollama', ollamaUrl: 'http://localhost:11434', ollamaModel: '', geminiKey: '', geminiModel: 'gemini-flash-latest', remember: true };
  var history = [];       /* [{role:'user'|'assistant', content}] */
  var busy = false, ctrl = null, ready = false, loadedCfg = false;

  var SYSTEM = 'Jsi analytik a asistent pro obchodní tým (obchodní zástupce, OZ) telekomunikačního operátora. ' +
    'Pracuješ s daty o prodejních místech v Praze 1 a Praze 2: nové provozovny, změny nájemců na stejné adrese a zrušené provozovny. ' +
    'Cílem je najít příležitosti, kam poslat OZ (večerky, potraviny, tabák, směnárny, suvenýry a podobné obchody). ' +
    'Odpovídej česky, věcně a stručně, v krátkých odstavcích nebo odrážkách. Vycházej POUZE z dat níže. ' +
    'Nevymýšlej si firmy, adresy ani čísla, a když data něco neobsahují, řekni to. ' +
    'U doporučení uváděj název, adresu a IČO. Neuváděj osobní údaje fyzických osob nad rámec názvu firmy v datech.';

  var CHIPS = [
    ['Shrň, co je nové', 'Shrň stručně, co je nového. Zvýrazni nejdůležitější nálezy a místa bez naší distribuce.'],
    ['Top 10 leadů pro OZ', 'Vyber 10 nejlepších leadů pro obchodní zástupce. Preferuj nové provozovny bez naší distribuce a obory jako večerka, potraviny, tabák, směnárna, suvenýry. U každého uveď adresu, IČO a jednu větu, proč.'],
    ['Navrhni trasy', 'Seskup leady do 2 až 3 pěších tras podle ulic a městské části, zhruba po 6 místech, v pořadí návštěv.'],
    ['Co převažuje?', 'Jaké obory a oblasti mezi nálezy převažují a jaké trendy v datech vidíš?']
  ];

  /* ---------- pomocné ---------- */
  function md(text) {
    var t = esc(text);
    var lines = t.split(/\r?\n/), out = [], list = null, para = [];
    function flushPara() { if (para.length) { out.push('<p>' + para.join('<br>') + '</p>'); para = []; } }
    function flushList() { if (list) { out.push('</' + list + '>'); list = null; } }
    function inline(x) {
      return x.replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[\s(])\*([^*\s][^*]*)\*(?=[\s).,;:!?]|$)/g, '$1<i>$2</i>');
    }
    lines.forEach(function (ln) {
      var m;
      if ((m = ln.match(/^\s*#{1,4}\s+(.*)$/))) { flushPara(); flushList(); out.push('<h4>' + inline(m[1]) + '</h4>'); }
      else if ((m = ln.match(/^\s*[-*•]\s+(.*)$/))) { flushPara(); if (list !== 'ul') { flushList(); out.push('<ul>'); list = 'ul'; } out.push('<li>' + inline(m[1]) + '</li>'); }
      else if ((m = ln.match(/^\s*\d+[.)]\s+(.*)$/))) { flushPara(); if (list !== 'ol') { flushList(); out.push('<ol>'); list = 'ol'; } out.push('<li>' + inline(m[1]) + '</li>'); }
      else if (!ln.trim()) { flushPara(); flushList(); }
      else { flushList(); para.push(inline(ln)); }
    });
    flushPara(); flushList();
    return out.join('');
  }
  function setStatus(kind, text) { var el = $('aiStatus'); el.className = 'aistatus' + (kind ? ' ' + kind : ''); el.textContent = text; }
  function save() {
    var c = JSON.parse(JSON.stringify(cfg));
    if (!cfg.remember) c.geminiKey = '';
    A.kvSet('ai', c);
  }
  function opts(sel, list, cur) {
    sel.innerHTML = list.map(function (n) { return '<option value="' + esc(n) + '"' + (n === cur ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('');
    if (cur && list.indexOf(cur) === -1) sel.insertAdjacentHTML('afterbegin', '<option value="' + esc(cur) + '" selected>' + esc(cur) + '</option>');
  }
  function ollamaBase() { return (cfg.ollamaUrl || '').trim().replace(/\/+$/, ''); }
  function mixedBlocked() {
    var u = ollamaBase();
    return location.protocol === 'https:' && /^http:\/\//i.test(u) && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(u);
  }

  /* ---------- seznamy modelů ---------- */
  function listOllama() {
    if (mixedBlocked()) return Promise.reject(new Error('Prohlížeč zablokuje dotaz z HTTPS stránky na nezabezpečenou adresu ' + ollamaBase() + '. Použijte adresu s HTTPS (tunel) nebo Google AI Studio.'));
    return fetch(ollamaBase() + '/api/tags').then(function (r) {
      if (!r.ok) throw new Error('Ollama odpověděla chybou ' + r.status + '.');
      return r.json();
    }).then(function (j) { return (j.models || []).map(function (m) { return m.name; }); }, function (e) {
      if (e && e.name === 'TypeError') throw new Error('Nepodařilo se spojit s Ollamou na ' + ollamaBase() + '. Zkontrolujte, že Ollama běží a že je povolená tato stránka (OLLAMA_ORIGINS, viz „Jak Ollamu připojit“).');
      throw e;
    });
  }
  function geminiErr(r, body) {
    var msg = '';
    try { msg = JSON.parse(body).error.message || ''; } catch (e) { msg = body.slice(0, 200); }
    if (r.status === 400 && /API key/i.test(msg)) return new Error('Neplatný API klíč Google AI Studio.');
    if (r.status === 401 || r.status === 403) return new Error('Google odmítl klíč (' + r.status + '). Zkontrolujte klíč a jeho omezení. ' + msg);
    if (r.status === 404) return new Error('Model nebyl nalezen. Vyberte jiný model a zkuste to znovu.');
    if (r.status === 429) return new Error('Překročen limit dotazů Google AI Studio. Chvíli počkejte nebo zvolte jiný model.');
    return new Error('Google AI Studio vrátilo chybu ' + r.status + (msg ? ': ' + msg : '') + '.');
  }
  function listGemini() {
    if (!cfg.geminiKey) return Promise.reject(new Error('Zadejte API klíč z Google AI Studio.'));
    return fetch(GEMINI + '/models?pageSize=200', { headers: { 'x-goog-api-key': cfg.geminiKey } }).then(function (r) {
      return r.text().then(function (b) {
        if (!r.ok) throw geminiErr(r, b);
        var j = JSON.parse(b);
        return (j.models || []).filter(function (m) { return /generateContent/.test((m.supportedGenerationMethods || []).join(',')) && /^models\/gemini/.test(m.name); })
          .map(function (m) { return m.name.replace(/^models\//, ''); }).filter(function (n) { return !/embedding|aqa|tts|image|live|vision/.test(n); }).sort();
      });
    }, function () { throw new Error('Nepodařilo se spojit s Google AI Studio. Zkontrolujte připojení k internetu.'); });
  }

  function refreshModels(quiet) {
    var isO = cfg.provider === 'ollama';
    var p = isO ? listOllama() : listGemini();
    if (!quiet) setStatus('', 'Zkouším spojení…');
    return p.then(function (list) {
      if (isO) {
        if (!list.length) { setStatus('err', 'Ollama běží, ale nemá žádný model. Stáhněte např. „ollama pull qwen2.5:7b“.'); return; }
        if (!cfg.ollamaModel || list.indexOf(cfg.ollamaModel) === -1) cfg.ollamaModel = list[0];
        opts($('olModel'), list, cfg.ollamaModel);
      } else {
        if (!list.length) { setStatus('err', 'Klíč funguje, ale nenašel jsem použitelný Gemini model.'); return; }
        if (!cfg.geminiModel || list.indexOf(cfg.geminiModel) === -1) cfg.geminiModel = list.indexOf('gemini-flash-latest') !== -1 ? 'gemini-flash-latest' : list[0];
        opts($('gmModel'), list, cfg.geminiModel);
      }
      save();
      var w = document.querySelector('.aiwrap'); if (w) w.classList.add('configured');
      setStatus('ok', 'Připojeno · model ' + (isO ? cfg.ollamaModel : cfg.geminiModel) + ' (' + list.length + ' dostupných).');
      return true;
    }).catch(function (e) { setStatus('err', e.message || String(e)); return false; });
  }

  /* ---------- streamování odpovědí ---------- */
  function readLines(res, onLine, signal) {
    var reader = res.body.getReader(), dec = new TextDecoder('utf-8'), buf = '';
    function pump() {
      return reader.read().then(function (r) {
        if (r.done) { if (buf.trim()) onLine(buf); return; }
        buf += dec.decode(r.value, { stream: true });
        var parts = buf.split(/\r?\n/); buf = parts.pop();
        parts.forEach(function (l) { if (l.trim()) onLine(l); });
        if (signal && signal.aborted) { try { reader.cancel(); } catch (e) { /* nic */ } return; }
        return pump();
      });
    }
    return pump();
  }
  function streamOllama(sys, msgs, onDelta, signal) {
    if (mixedBlocked()) return Promise.reject(new Error('Prohlížeč zablokuje dotaz na ' + ollamaBase() + ' (HTTPS stránka → HTTP adresa).'));
    var body = { model: cfg.ollamaModel, stream: true, messages: [{ role: 'system', content: sys }].concat(msgs), options: { temperature: 0.4, num_ctx: 8192 } };
    return fetch(ollamaBase() + '/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: signal }).then(function (r) {
      if (!r.ok) return r.text().then(function (t) { throw new Error('Ollama: chyba ' + r.status + ' ' + t.slice(0, 200)); });
      return readLines(r, function (l) {
        var j; try { j = JSON.parse(l); } catch (e) { return; }
        if (j.error) throw new Error('Ollama: ' + j.error);
        if (j.message && j.message.content) onDelta(j.message.content);
      }, signal);
    }, function (e) {
      if (e && e.name === 'AbortError') throw e;
      throw new Error('Nepodařilo se spojit s Ollamou na ' + ollamaBase() + '. Běží Ollama a je povolený původ (OLLAMA_ORIGINS)?');
    });
  }
  function streamGemini(sys, msgs, onDelta, signal) {
    if (!cfg.geminiKey) return Promise.reject(new Error('Zadejte API klíč z Google AI Studio.'));
    var body = {
      systemInstruction: { parts: [{ text: sys }] },
      contents: msgs.map(function (m) { return { role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }; }),
      generationConfig: { temperature: 0.4 }
    };
    var url = GEMINI + '/models/' + encodeURIComponent(cfg.geminiModel) + ':streamGenerateContent?alt=sse';
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.geminiKey }, body: JSON.stringify(body), signal: signal }).then(function (r) {
      if (!r.ok) return r.text().then(function (t) { throw geminiErr(r, t); });
      return readLines(r, function (l) {
        if (l.indexOf('data:') !== 0) return;
        var j; try { j = JSON.parse(l.slice(5).trim()); } catch (e) { return; }
        var c = j.candidates && j.candidates[0];
        if (c && c.content && c.content.parts) c.content.parts.forEach(function (p) { if (p.text) onDelta(p.text); });
        else if (j.promptFeedback && j.promptFeedback.blockReason) throw new Error('Google zablokoval dotaz (' + j.promptFeedback.blockReason + ').');
      }, signal);
    }, function (e) {
      if (e && (e.name === 'AbortError' || /Google|klíč|limit|Model/.test(e.message || ''))) throw e;
      throw new Error('Nepodařilo se spojit s Google AI Studio. Zkontrolujte připojení k internetu.');
    });
  }

  /* ---------- chat ---------- */
  function scrollDown() { var m = $('aiMsgs'); m.scrollTop = m.scrollHeight; }
  function addMsg(role, html, cls) {
    var d = document.createElement('div');
    d.className = 'msg ' + (role === 'user' ? 'u' : 'a') + (cls ? ' ' + cls : '');
    d.innerHTML = html;
    var hello = $('aiMsgs').querySelector('.aihello'); if (hello) hello.remove();
    $('aiMsgs').appendChild(d); scrollDown(); return d;
  }
  function setBusy(b) {
    busy = b; $('aiSend').hidden = b; $('aiStop').hidden = !b; $('aiInput').disabled = false;
    Array.prototype.forEach.call(document.querySelectorAll('#aiChips button'), function (x) { x.disabled = b; });
  }
  function send(text) {
    text = (text || '').trim(); if (!text || busy) return;
    var isO = cfg.provider === 'ollama';
    if (isO && !cfg.ollamaModel) { setStatus('err', 'Nejdřív vyberte model (tlačítko Načíst).'); return; }
    if (!isO && !cfg.geminiKey) { setStatus('err', 'Zadejte API klíč z Google AI Studio.'); return; }
    var dg = A.digest(60);
    var sys = SYSTEM + '\n\n=== DATA (aktuální pohled v aplikaci) ===\n' + dg.text;
    history.push({ role: 'user', content: text });
    addMsg('user', esc(text));
    var bubble = addMsg('assistant', '', 'typing'), acc = '';
    ctrl = new AbortController(); setBusy(true);
    var msgs = history.slice(-12);
    (isO ? streamOllama : streamGemini)(sys, msgs, function (d) { acc += d; bubble.innerHTML = md(acc); scrollDown(); }, ctrl.signal)
      .then(function () {
        if (!acc) throw new Error('Model nevrátil žádnou odpověď. Zkuste jiný model nebo upravte dotaz.');
      })
      .catch(function (e) {
        if (e && e.name === 'AbortError') { if (!acc) bubble.innerHTML = '<i>Zastaveno.</i>'; return; }
        bubble.innerHTML = (acc ? md(acc) + '<br>' : '') + '<span style="color:var(--accent)"><b>Chyba:</b> ' + esc(e.message || e) + '</span>';
        setStatus('err', e.message || String(e));
      })
      .then(function () {
        bubble.classList.remove('typing');
        if (acc) {
          history.push({ role: 'assistant', content: acc });
          var tools = document.createElement('div'); tools.className = 'mtools';
          tools.innerHTML = '<button type="button">Kopírovat</button>';
          tools.firstChild.addEventListener('click', function () {
            try { navigator.clipboard.writeText(acc); tools.firstChild.textContent = 'Zkopírováno'; } catch (x) { tools.firstChild.textContent = 'Nelze kopírovat'; }
          });
          bubble.appendChild(tools);
        } else history.pop();
        setBusy(false); ctrl = null; scrollDown();
      });
  }

  function hello() {
    $('aiMsgs').innerHTML = '<div class="aihello"><b>Zeptejte se na svá data</b>AI vidí aktuální pohled (podle filtrů nahoře) a pomůže vybrat leady, naplánovat trasy nebo napsat oslovení. Odpovědi vždy zkontrolujte.</div>';
  }
  function buildChips() {
    var box = $('aiChips');
    box.innerHTML = CHIPS.map(function (c, i) { return '<button type="button" class="btn chip" data-chip="' + i + '">' + esc(c[0]) + '</button>'; }).join('') +
      '<select id="aiLead" aria-label="Vybraný lead pro oslovení" style="min-width:0;max-width:260px;min-height:34px;font-size:12.5px"></select>' +
      '<button type="button" class="btn chip" data-chip="mail">Napsat oslovení</button>';
    box.onclick = function (e) {
      var b = e.target.closest ? e.target.closest('button[data-chip]') : null; if (!b || busy) return;
      var k = b.getAttribute('data-chip');
      if (k === 'mail') {
        var id = $('aiLead').value, line = id ? A.leadLine(id) : '';
        if (!line) { setStatus('err', 'Ve filtru není žádný lead, pro který by šlo oslovení napsat.'); return; }
        send('Napiš krátké věcné oslovení (e-mail nebo zpráva, max. 120 slov) pro tohoto majitele provozovny a nabídni spolupráci operátora. Lead: ' + line + '. Přidej předmět e-mailu. Použij zdvořilou češtinu a nic nevymýšlej.');
      } else send(CHIPS[+k][1]);
    };
  }
  function refreshLeads() {
    var sel = $('aiLead'); if (!sel) return;
    var cur = sel.value, ls = A.leads();
    sel.innerHTML = ls.length ? ls.map(function (l) { return '<option value="' + esc(l.id) + '">' + esc(l.label.length > 70 ? l.label.slice(0, 68) + '…' : l.label) + '</option>'; }).join('') : '<option value="">(žádný lead ve filtru)</option>';
    if (cur) sel.value = cur;
  }
  function ctxInfo() {
    var d = A.digest(60);
    $('aiCtxInfo').textContent = 'Souhrn čísel a ' + d.shown + ' nejnovějších z ' + d.total + ' událostí (' + d.places + ' míst ve filtru). Změníte ho filtry nahoře.';
  }

  function showProv() {
    var isO = cfg.provider === 'ollama';
    $('aiOllama').hidden = !isO; $('aiGemini').hidden = isO;
    Array.prototype.forEach.call(document.querySelectorAll('#aiProv button'), function (b) { b.classList.toggle('on', b.getAttribute('data-prov') === cfg.provider); });
    $('olUrl').value = cfg.ollamaUrl; $('gmKey').value = cfg.geminiKey; $('gmRemember').checked = cfg.remember;
    opts($('olModel'), cfg.ollamaModel ? [cfg.ollamaModel] : [], cfg.ollamaModel);
    opts($('gmModel'), [cfg.geminiModel], cfg.geminiModel);
    $('olCmd').textContent = 'setx OLLAMA_ORIGINS "' + location.origin + '"';
  }

  function bind() {
    $('aiProv').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button[data-prov]') : null; if (!b) return;
      cfg.provider = b.getAttribute('data-prov'); save(); showProv(); setStatus('', 'Zatím nepřipojeno. Zkuste „Vyzkoušet spojení“.');
    });
    $('olUrl').addEventListener('change', function () { cfg.ollamaUrl = this.value.trim() || 'http://localhost:11434'; save(); });
    $('olModel').addEventListener('change', function () { cfg.ollamaModel = this.value; save(); });
    $('gmModel').addEventListener('change', function () { cfg.geminiModel = this.value; save(); });
    $('gmKey').addEventListener('change', function () { cfg.geminiKey = this.value.trim(); save(); });
    $('gmRemember').addEventListener('change', function () { cfg.remember = this.checked; save(); });
    $('olRefresh').addEventListener('click', function () { cfg.ollamaUrl = $('olUrl').value.trim() || cfg.ollamaUrl; refreshModels(); });
    $('gmRefresh').addEventListener('click', function () { cfg.geminiKey = $('gmKey').value.trim(); refreshModels(); });
    $('aiTest').addEventListener('click', function () {
      if (cfg.provider === 'ollama') cfg.ollamaUrl = $('olUrl').value.trim() || cfg.ollamaUrl; else cfg.geminiKey = $('gmKey').value.trim();
      refreshModels();
    });
    $('aiForm').addEventListener('submit', function (e) { e.preventDefault(); var t = $('aiInput').value; $('aiInput').value = ''; $('aiInput').style.height = ''; send(t); });
    $('aiInput').addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('aiForm').requestSubmit(); } });
    $('aiInput').addEventListener('input', function () { this.style.height = 'auto'; this.style.height = Math.min(160, this.scrollHeight) + 'px'; });
    $('aiStop').addEventListener('click', function () { if (ctrl) ctrl.abort(); });
    buildChips(); hello();
  }

  window.RadarAI = {
    refresh: function (active) {
      if (!active) return;
      if (!loadedCfg) {
        loadedCfg = true;
        A.kvGet('ai').then(function (c) {
          if (c) { for (var k in c) if (Object.prototype.hasOwnProperty.call(cfg, k)) cfg[k] = c[k]; }
          cfg.provider = 'ollama'; cfg.geminiKey = ''; /* Gemini vypnuto: podmínky pro EHP chtějí placenou službu */
          showProv(); bind(); ready = true; refreshLeads(); ctxInfo();
          if ((cfg.provider === 'ollama' && cfg.ollamaModel) || (cfg.provider === 'gemini' && cfg.geminiKey)) refreshModels(true);
        });
      } else if (ready) { refreshLeads(); ctxInfo(); }
    }
  };
})();
