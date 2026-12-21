export function matchesStatus(status, filter) {
  if (filter === 'Tous les statuts') return true;
  if (filter === 'Résolus ou fermés') return status === 'Résolu' || status === 'Fermé';
  return status === filter;
}
