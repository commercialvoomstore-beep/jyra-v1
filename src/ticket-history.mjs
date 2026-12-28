const labels = { assignment: 'Attribution modifiée', status: 'Statut modifié', priority: 'Priorité modifiée', category: 'Catégorie modifiée', incoming: 'Message client reçu', created: 'Ticket créé', attachments_pending: 'Pièces jointes non importées : consulter Outlook' };

export function formatTicketEvent(event, profileById) {
  if (event.event_type === 'reply_reviewed' || event.event_type === 'reply_cancelled') {
    const actor = event.actor_id ? (profileById.get(event.actor_id) || 'Utilisateur inconnu') : 'Utilisateur inconnu';
    return `${event.event_type === 'reply_reviewed' ? 'Vérification de réponse' : 'Annulation de réponse'} par ${actor} : ${event.new_value || ''}`;
  }
  if (event.event_type === 'outgoing') return event.new_value || 'Réponse sortante';
  if (event.event_type === 'assignment') {
    const name = id => id ? (profileById.get(id) || 'Utilisateur inconnu') : 'Non attribué';
    const actor = event.actor_id ? (profileById.get(event.actor_id) || 'Utilisateur inconnu') : 'Système ou auteur inconnu';
    return `Attribution par ${actor} : ${name(event.old_value)} → ${name(event.new_value)}`;
  }
  const detail = event.event_type === 'status' || event.event_type === 'priority' ? ` : ${event.new_value || ''}` : '';
  return `${labels[event.event_type] || event.event_type}${detail}`;
}
