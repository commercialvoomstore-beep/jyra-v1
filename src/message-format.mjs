/** Display-only normalization: do not modify the saved message or its text. */
export function compactMessageSpacing(value) {
  const text = typeof value === 'string' ? value : '';
  const normalized = text.replace(/\r\n?/g, '\n');
  return normalized.replace(/\n(?:[\t ]*\n){2,}/g, '\n\n');
}
