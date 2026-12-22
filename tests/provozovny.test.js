'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const f = path.join(os.tmpdir(), 'prov-test.csv');
fs.writeFileSync(f, '\uFEFFICP,ICO,DATZAH,DATUKON,PKODADM,PTEXTADR\n' +
  '1,123,2026-12-01,,1,"Karlova 5, Staré Město, 11000 Praha 1"\n' +
  '2,123,2020-01-01,,1,"Mánesova 2, 120 00 Praha"\n' +
  '3,456,2020-01-01,2021-01-01,1,"Karlova 6, 11000 Praha 1"\n' +
  '4,789,2025-01-01,,1,"Hlavní 1, 14000 Praha 4"\n' +
  '5,790,2025-01-01,,1,"Hlavní 1, 10000 Praha 10"\n' +
  '6,999,2025-05-05,,1,"Ječná 9, 12000 Praha 2"\n');
const a = path.join(os.tmpdir(), 'adr-test.csv');
fs.writeFileSync(a, 'Kod ADM;Kod obce;Nazev obce;Kod MOMC;Nazev MOMC\n77;554782;Praha;1;Praha 1\n88;554782;Praha;4;Praha 4\n');
fs.appendFileSync(f, '7,555,2024-01-01,,77,\n8,556,2024-01-01,,88,\n');
process.env.RUIAN_ADR_FILE = a;
process.env.ROS_PROV_FILE = f;
const S = require('../scripts/ares-scan.js');
S.readProvozovny('2026-12-22').then((r) => {
  assert.deepStrictEqual(r.list, [{ ico: '00000123', since: '2026-12-01' }, { ico: '00000999', since: '2025-05-05' }, { ico: '00000555', since: '2024-01-01' }]);
  assert.strictEqual(r.rows, 8);
  console.log('OK   seznam provozoven: jen aktivní v Praze 1 a 2, nejnovější první');
}).catch((e) => { console.error(e); process.exit(1); });
