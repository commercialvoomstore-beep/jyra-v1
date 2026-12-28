export function safeDocumentName(name) {
  const safe = String(name).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '').slice(0, 120);
  return safe || 'document';
}
export function documentName(objectName) {
  return objectName.slice(38) || 'document';
}
export function documentProblem(file) {
  if (!file || !file.size) return 'Choisissez un fichier non vide.';
  return '';
}
