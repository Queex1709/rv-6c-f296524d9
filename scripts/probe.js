'use strict';
/* Zkouška AI třídění ve skutečném běhu: jedna dávka, výpis výsledků u prvních položek. */
const { execFileSync } = require('child_process');
const fs = require('fs'), path = require('path');
const out = path.join(__dirname, '..', 'site', 'data', 'ai-types.json');
try { execFileSync('node', [path.join(__dirname, 'ai-classify.js')], { stdio: 'inherit', env: Object.assign({}, process.env, { AI_CLS_MAX: '2', AI_GAP_MS: '2000' }) }); } catch (e) { console.log('chyba ' + e.message); }
if (fs.existsSync(out)) {
  const o = JSON.parse(fs.readFileSync(out, 'utf8')); const d = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'site', 'data', 'data.json'), 'utf8'));
  const by = {}; d.premises.forEach((p) => by[p.id] = p);
  Object.keys(o).slice(0, 30).forEach((id) => console.log('V ' + (by[id] ? by[id].name : id) + ' | ' + (by[id] && by[id].obor ? by[id].obor.slice(0, 50) : '') + ' → ' + o[id].k + ' ' + o[id].j));
}
