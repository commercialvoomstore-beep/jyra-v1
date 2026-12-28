// Les curseurs sont fournis par Graph, jamais par le navigateur.
export function graphUrl(value) {
  const parsed = new URL(value);
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'graph.microsoft.com' || parsed.port || parsed.username || parsed.password || !parsed.pathname.startsWith('/v1.0/')) throw new Error('Invalid Graph continuation URL');
  return parsed.toString();
}
export function normalizeMailbox(value) {
  if (typeof value !== 'string') return null;
  const address = value.trim().toLowerCase();
  return address.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) ? address : null;
}

// Fail closed: an absent or invalid date must never cause an old message to be imported.
export function isAtOrAfter(receivedAt, cutoff) {
  if (typeof receivedAt !== 'string' || typeof cutoff !== 'string') throw new Error('Receipt date or cutoff missing');
  const received = Date.parse(receivedAt), start = Date.parse(cutoff);
  if (!Number.isFinite(received) || !Number.isFinite(start)) throw new Error('Invalid receipt date or cutoff');
  return received >= start;
}

export function syncMode(value) {
  if (value === undefined || value === 'normal') return 'normal';
  if (value === 'historical-backfill') return value;
  return null;
}

// A historical interval includes its beginning and excludes its end.
export function withinHistoricalWindow(receivedAt, startsAt, endsAt) {
  if (typeof receivedAt !== 'string' || typeof startsAt !== 'string' || typeof endsAt !== 'string') throw new Error('Historical date missing');
  const received = Date.parse(receivedAt), start = Date.parse(startsAt), end = Date.parse(endsAt);
  if (![received, start, end].every(Number.isFinite) || start >= end) throw new Error('Invalid historical date');
  return received >= start && received < end;
}

export function historicalStartUrl(mailbox, startsAt, endsAt) {
  if (!withinHistoricalWindow(startsAt, startsAt, endsAt)) throw new Error('Invalid historical window');
  const start = new Date(startsAt).toISOString(), end = new Date(endsAt).toISOString();
  const url = new URL(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(mailbox)}/mailFolders/inbox/messages`);
  url.searchParams.set('$select', 'id,conversationId,subject,from,toRecipients,ccRecipients,body,receivedDateTime,hasAttachments');
  url.searchParams.set('$filter', `receivedDateTime ge ${start} and receivedDateTime lt ${end}`);
  url.searchParams.set('$orderby', 'receivedDateTime asc');
  url.searchParams.set('$top', '25');
  return graphUrl(url.toString());
}

// Un HTML absent, non reconnu ou trop volumineux ne doit pas bloquer l'import texte.
export function boundedHtml(body) {
  if (!body || typeof body.contentType !== 'string' || body.contentType.toLowerCase() !== 'html' || typeof body.content !== 'string' || !body.content) return null;
  return new TextEncoder().encode(body.content).length <= 1048576 ? body.content : null;
}
