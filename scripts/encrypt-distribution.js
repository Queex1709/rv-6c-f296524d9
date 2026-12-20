'use strict';
/* Zašifruje seznam distribuce (AES-256-GCM, klíč z hesla přes PBKDF2-SHA256) do site/data/distribution.enc.json.
   Prostý text NIKDY nepatří do repozitáře (repo i web jsou veřejné). Použití:
     DIST_PASS="heslo" node scripts/encrypt-distribution.js cesta/k/distribution.json
   Aplikace soubor dešifruje v prohlížeči po zadání hesla (WebCrypto), heslo se nikam neodesílá. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto').webcrypto;
const ITER = 600000;
const b64 = (u) => Buffer.from(u).toString('base64');
(async () => {
  const src = process.argv[2], pass = (process.env.DIST_PASS || '').toLowerCase().replace(/\s+/g, '');
  if (!src || pass.length < 12) { console.error('Použití: DIST_PASS="heslo (min. 12 znaků)" node scripts/encrypt-distribution.js soubor.json'); process.exit(1); }
  const plain = fs.readFileSync(src);
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salt, iterations: ITER, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, plain));
  const out = { v: 1, id: b64(salt).slice(0, 12), kdf: 'PBKDF2-SHA256', iter: ITER, salt: b64(salt), iv: b64(iv), data: b64(data) };
  const dst = path.join(__dirname, '..', 'site', 'data', 'distribution.enc.json');
  fs.writeFileSync(dst, JSON.stringify(out));
  console.log('Zapsáno ' + dst + ' (' + data.length + ' B).');
})();
