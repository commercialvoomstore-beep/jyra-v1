// Only the latest assignment of each currently owned ticket generates an alert.
export function assignmentNotifications(events, tickets, userId) {
  if (!userId) return [];
  const latest = new Map();
  for (const event of events) {
    if (event.event_type !== 'assignment') continue;
    const previous = latest.get(event.ticket_id);
    if (!previous || new Date(event.created_at) > new Date(previous.created_at) ||
       (event.created_at === previous.created_at && BigInt(event.id) > BigInt(previous.id))) latest.set(event.ticket_id, event);
  }
  const byId = new Map(tickets.map(ticket => [ticket.id, ticket]));
  return [...latest.values()].filter(event => {
    const ticket = byId.get(event.ticket_id);
    return ticket && ticket.assignee_id === userId && event.new_value === userId && event.actor_id !== userId;
  }).map(event => {
    const ticket = byId.get(event.ticket_id);
    return {id: String(event.id), ticketId: ticket.id, ticketNumber: `TK-${ticket.number}`, subject: ticket.subject, date: event.created_at};
  }).sort((a,b) => new Date(b.date) - new Date(a.date));
}
