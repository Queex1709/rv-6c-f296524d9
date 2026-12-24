/* Hlídač: do repozitáře se nesmí dostat čitelný seznam distribuce ani klíče.
   Kontroluje všechny sledované soubory (git ls-files). Spuštění: node tests/no-secrets.test.js */
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
let fail = 0;
const ok = (c, m) => { if (!c) { fail++; console.error('CHYBA: ' + m); } else console.log('ok: ' + m); };

const files = execSync('git ls-files', { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);

/* 1) zakázané cesty */
const badPath = files.filter(f => /(^|\/)data-src\//.test(f) || /distribution\.json$/.test(f) || /\.plain\.json$/.test(f) || /heslo/i.test(path.basename(f)));
ok(badPath.length === 0, 'žádný čitelný seznam distribuce mezi sledovanými soubory' + (badPath.length ? ' → ' + badPath.join(', ') : ''));

/* 2) vzory tajných údajů v obsahu */
const patterns = [
  [/AIza[0-9A-Za-z_-]{30,}/, 'Google API klíč (AIza…)'],
  [/\bAQ\.[0-9A-Za-z_-]{20,}/, 'Gemini klíč (AQ.…)'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'soukromý klíč'],
  [/ghp_[0-9A-Za-z]{30,}|github_pat_[0-9A-Za-z_]{30,}/, 'GitHub token'],
  [/NTFY_TOPIC\s*[:=]\s*['"]?[A-Za-z0-9_-]{8,}/, 'pevně zapsaný NTFY_TOPIC']
];
const textFiles = files.filter(f => !/\.(png|jpg|jpeg|gif|ico|woff2?|zip)$/i.test(f) && f !== 'tests/no-secrets.test.js');
const hits = [];
textFiles.forEach(f => {
  let s; try { s = fs.readFileSync(path.join(root, f), 'utf8'); } catch (e) { return; }
  /* jediná výjimka: veřejný klíč webové aplikace Firebase, přístup hlídají firestore.rules */
  if (f === 'site/cloud.js') s = s.replace(/apiKey: 'AIzaSyAc4[0-9A-Za-z_-]+'/, '');
  patterns.forEach(p => { if (p[0].test(s)) hits.push(f + ': ' + p[1]); });
});
ok(hits.length === 0, 'v obsahu souborů nejsou klíče ani tokeny' + (hits.length ? ' → ' + hits.join('; ') : ''));

/* 3) veřejná data nesmí obsahovat řádky ve tvaru sdíleného seznamu */
const pub = files.filter(f => /^site\/data\/.*\.json$/.test(f) && !/\.enc\.json$/.test(f));
const leaked = pub.filter(f => { try { return /"(poznamka|distribuce|karta|sim)"\s*:/i.test(fs.readFileSync(path.join(root, f), 'utf8').slice(0, 2e6)); } catch (e) { return false; } });
ok(leaked.length === 0, 'veřejné JSON soubory neobsahují pole sdíleného seznamu' + (leaked.length ? ' → ' + leaked.join(', ') : ''));

/* 4) šifrovaný soubor má platnou obálku */
const enc = JSON.parse(fs.readFileSync(path.join(root, 'site/data/distribution.enc.json'), 'utf8'));
ok(enc.v === 1 && enc.kdf === 'PBKDF2-SHA256' && enc.iter >= 600000 && enc.salt && enc.iv && enc.data, 'distribution.enc.json má platnou obálku (v1, PBKDF2, ≥600000 iterací)');

/* 5) .gitignore chrání čitelné soubory */
const gi = fs.readFileSync(path.join(root, '.gitignore'), 'utf8');
ok(/data-src\//.test(gi) && /distribution\.json/.test(gi), '.gitignore blokuje data-src/ a distribution.json');

process.exit(fail ? 1 : 0);
