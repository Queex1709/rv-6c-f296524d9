'use strict';
/* Pojistky proti falešným zánikům provozoven. Čisté funkce bez vedlejších účinků, aby šly testovat (tests/guards.test.js).

   Zásada: prázdná, chybějící nebo neúplná odpověď zdroje NENÍ důkaz zániku. Zánik se uzná jen když zdroj výslovně
   uvádí provozovny a všechny jsou ukončené, nebo když je odpověď prázdná opakovaně (EMPTY_STREAK dní po sobě). */

const EMPTY_STREAK = 3;

/* Co udělat s IČO po odpovědi ARES.
   known   – IČO mělo dříve provozovny ve sledované oblasti
   missing – ARES odpověděl 404
   found   – počet provozoven v odpovědi (včetně ukončených)
   rows    – počet platných provozoven ve sledované oblasti
   streak  – kolik předchozích běhů po sobě byla odpověď prázdná
   Vrací { action: 'apply' | 'keep', streak } – 'keep' = ponechat dosavadní provozovny beze změny. */
function decideIco(o) {
  if (o.rows > 0) return { action: 'apply', streak: 0 };            /* platná odpověď */
  if (!o.known) return { action: 'apply', streak: 0 };              /* není co rušit */
  if (!o.missing && o.found > 0) return { action: 'apply', streak: 0 }; /* zdroj výslovně uvádí provozovny, všechny ukončené nebo jinde */
  const streak = (o.streak || 0) + 1;                               /* prázdná odpověď nebo 404 */
  return streak >= EMPTY_STREAK ? { action: 'apply', streak: streak } : { action: 'keep', streak: streak };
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

/* Je výsledek skenu věrohodný? Málo dotazů, hodně chyb nebo málo prohledaných IČO = neúplný běh. */
function scanHealth(s) {
  const problems = [];
  if (s.calls > 50 && s.errors > s.calls * 0.2) problems.push('ARES: chyb ' + s.errors + ' z ' + s.calls + ' dotazů');
  if (s.queued > 200 && s.scanned < Math.min(s.queued, 500)) problems.push('prohledáno jen ' + s.scanned + ' z ' + s.queued + ' IČO ve frontě');
  return { ok: problems.length === 0, problems: problems };
}

module.exports = { EMPTY_STREAK, decideIco, massChange, scanHealth };
