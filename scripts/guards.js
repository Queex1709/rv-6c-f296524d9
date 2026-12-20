'use strict';
/* Pojistky proti falešným zánikům provozoven. Čisté funkce bez vedlejších účinků, aby šly testovat (tests/guards.test.js).

   Zásada: prázdná, chybějící nebo neúplná odpověď zdroje NENÍ důkaz zániku. Zánik se uzná jen když zdroj výslovně
   uvádí provozovny a všechny jsou ukončené, nebo když je odpověď prázdná opakovaně (EMPTY_STREAK dní po sobě). */

const EMPTY_STREAK = 3;

/* Co udělat s IČO po odpovědi ARES.
   known   – IČO mělo dříve provozovny ve sledované oblasti
   missing – ARES odpověděl 404
   found   – počet provozoven v odpovědi (včetně ukončených a mimo oblast)
   rows    – počet platných provozoven ve sledované oblasti
   outside – počet platných provozoven MIMO sledovanou oblast (firma žije jinde = přestěhování, ne zánik)
   streak  – kolikrát po sobě (v různých dnech) byla odpověď prázdná
   last    – datum posledního započítaného prázdného ověření (RRRR-MM-DD)
   today   – dnešní datum; stejný den se do počítadla nezapočítá podruhé
   Vrací { action: 'apply' | 'keep', streak, last, reason } – 'keep' = ponechat dosavadní provozovny beze změny. */
function decideIco(o) {
  if (o.rows > 0) return { action: 'apply', streak: 0, last: '', reason: 'platna' };               /* platná odpověď */
  if (!o.known) return { action: 'apply', streak: 0, last: '', reason: 'nezname' };                /* není co rušit */
  if ((o.outside || 0) > 0) return { action: 'keep', streak: 0, last: '', reason: 'mimo_oblast' };  /* firma žije jinde: nikdy automaticky nezavírat */
  if (!o.missing && o.found > 0) return { action: 'apply', streak: 0, last: '', reason: 'ukonceno' }; /* zdroj výslovně uvádí, že všechny provozovny skončily */
  /* prázdná odpověď nebo 404: zánik až po EMPTY_STREAK RŮZNÝCH dnech */
  const prev = o.streak || 0;
  if (o.today && o.last === o.today) return { action: 'keep', streak: prev, last: o.last, reason: 'stejny_den' };
  const streak = prev + 1;
  const last = o.today || '';
  return streak >= EMPTY_STREAK ? { action: 'apply', streak: streak, last: last, reason: 'nenalezeno' } : { action: 'keep', streak: streak, last: last, reason: 'nenalezeno' };
}

/* Limit hromadných změn jednoho běhu. Při překročení se výsledek neuloží a čeká na kontrolu člověkem. */
function massChange(prevCount, removed, added) {
  const maxRemoved = Math.max(25, Math.ceil(prevCount * 0.02));
  const maxAdded = Math.max(150, Math.ceil(prevCount * 0.1));
  const reasons = [];
  if (removed > maxRemoved) reasons.push('zrušeno ' + removed + ' provozoven (limit ' + maxRemoved + ')');
  if (prevCount > 0 && added > maxAdded) reasons.push('přibylo ' + added + ' provozoven (limit ' + maxAdded + ')');
  return { blocked: reasons.length > 0, reasons: reasons };
}

/* Je výsledek skenu věrohodný?
   Fronta má dvě části: POVINNOU (nové firmy a známá IČO, mandatory*) a pomalý průchod všech sídel (crawl), který se
   z principu nedokončí za jeden běh a navazuje kurzorem. Povinná část musí být dokončena (>= 95 %), jinak je běh neúplný.
   Starší volání bez mandatory* se posuzuje podle původního pravidla (scanned vs. queued). */
function scanHealth(s) {
  const problems = [];
  if (s.calls > 50 && s.errors > s.calls * 0.2) problems.push('ARES: chyb ' + s.errors + ' z ' + s.calls + ' dotazů');
  if (s.mandatoryQueued !== undefined) {
    if (s.mandatoryQueued > 20 && s.mandatoryDone < Math.ceil(s.mandatoryQueued * 0.95)) problems.push('povinná část fronty dokončena jen ' + s.mandatoryDone + ' z ' + s.mandatoryQueued);
  } else if (s.queued > 200 && s.scanned < Math.min(s.queued, 500)) problems.push('prohledáno jen ' + s.scanned + ' z ' + s.queued + ' IČO ve frontě');
  return { ok: problems.length === 0, problems: problems };
}

module.exports = { EMPTY_STREAK, decideIco, massChange, scanHealth };
