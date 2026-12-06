// StuntCock — Sender identity normalization
// Rule sender filters must identify one person exactly, so phone numbers are
// compared as full E.164 strings and never by a trailing-digit suffix.

const WA_USER_JID = /^(\d+)(?::\d+)?@s\.whatsapp\.net$/i;
const PHONE_FORMATTING = /[\s().-]/g;

/**
 * Normalizes a sender or sender filter to a comparable identity.
 * Phone numbers and WhatsApp user JIDs become "+<country code><number>";
 * other identifiers (Signal UUIDs, unresolved @lid JIDs) are returned trimmed.
 */
function normalizeSender(value) {
  const s = String(value ?? '').trim();
  if (!s) return '';
  const jid = s.match(WA_USER_JID);
  if (jid) return `+${jid[1]}`;
  const compact = s.replace(PHONE_FORMATTING, '');
  if (/^\+?\d+$/.test(compact)) return `+${compact.replace(/^\+/, '')}`;
  return s;
}

function sameSender(a, b) {
  const na = normalizeSender(a);
  return na !== '' && na === normalizeSender(b);
}

module.exports = { normalizeSender, sameSender };
