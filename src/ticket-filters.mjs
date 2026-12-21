export const IN_PROGRESS_STATUSES = ['Attribué', 'En cours', 'En attente du client'];
export const RESOLVED_STATUSES = ['Résolu', 'Fermé'];

export function matchesStatus(status, filter) {
  if (filter === 'Tous les statuts') return true;
  if (filter === 'En cours de traitement') return IN_PROGRESS_STATUSES.includes(status);
  if (filter === 'Résolus ou fermés') return RESOLVED_STATUSES.includes(status);
  return status === filter;
}

export function isAssigned(ticket) {
  return Object.hasOwn(ticket, 'assigneeId') ? Boolean(ticket.assigneeId) : ticket.owner !== 'Non attribué';
}

export function ticketCounts(tickets) {
  return {
    total: tickets.length,
    unassigned: tickets.filter(t => !isAssigned(t)).length,
    assigned: tickets.filter(isAssigned).length,
    inProgress: tickets.filter(t => IN_PROGRESS_STATUSES.includes(t.status)).length,
    resolved: tickets.filter(t => RESOLVED_STATUSES.includes(t.status)).length,
  };
}
