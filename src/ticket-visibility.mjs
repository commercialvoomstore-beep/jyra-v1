// Défense supplémentaire dans l'interface ; les règles RLS restent indispensables.
export function visibleTickets(tickets, profile, userId, demo = false) {
  if (demo || (profile?.active && profile.role === 'admin')) return tickets;
  if (!profile?.active || !userId) return [];
  return tickets.filter(ticket => ticket.assigneeId === userId);
}

export function personalTicketCounts(tickets) {
  return {
    total: tickets.length,
    inProgress: tickets.filter(ticket => ticket.status === 'En cours').length,
    waiting: tickets.filter(ticket => ticket.status === 'En attente du client').length,
    resolved: tickets.filter(ticket => ['Résolu', 'Fermé'].includes(ticket.status)).length,
  };
}

export function canManageAssignments(profile, demo = false) {
  return demo || Boolean(profile?.active && profile.role === 'admin');
}
