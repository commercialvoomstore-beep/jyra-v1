// Les réponses internes restent enregistrées comme notes ; seule leur présentation change.
export function splitTicketMessages(messages, firstIncomingId, profileById) {
  const responses = messages.filter(message => message.kind === 'internal_note').map(message => ({
    id: message.id,
    body: message.body,
    author: profileById.get(message.author_id) || 'Utilisateur inconnu',
    date: message.created_at,
  }));
  const events = messages.filter(message => message.id !== firstIncomingId && message.kind !== 'internal_note')
    .map(message => message.kind === 'incoming'
      ? {text: 'Message client', body: message.body, messageId: message.id, date: message.created_at}
      : {text: `Réponse sortante : ${message.body}`, date: message.created_at});
  return {responses, events};
}

// Les anciennes notes de démonstration étaient sauvegardées dans le tableau des événements.
// On les réaffiche séparément sans réécrire ni supprimer les données locales.
export function demoTicketView(ticket) {
  const legacyResponses = [], events = [];
  for (const [index, event] of (ticket.events || []).entries()) {
    if (typeof event.text === 'string' && event.text.startsWith('Note interne : ')) {
      legacyResponses.push({id: `legacy-${index}`, body: event.text.slice('Note interne : '.length), author: 'Moi', date: event.date});
    } else events.push(event);
  }
  return {responses: [...legacyResponses, ...(ticket.responses || [])].sort((a,b)=>new Date(a.date)-new Date(b.date)), events};
}
