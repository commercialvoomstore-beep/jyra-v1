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
