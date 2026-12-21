import { assignmentNotifications } from './notifications.mjs';
import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const configurationError = Boolean(url) !== Boolean(key);
export const supabase = url && key ? createClient(url, key) : null;

async function fetchAll(table, order) {
  const rows = [];
  const size = 500;
  for (let from = 0; ; from += size) {
    const { data, error } = await supabase.from(table).select('*').order(order).range(from, from + size - 1);
    if (error) throw error;
    rows.push(...data);
    if (data.length < size) return rows;
  }
}

export async function loadTickets(userId) {
  const profileResult = await supabase.from('profiles').select('id, display_name, role, active').eq('id', userId).maybeSingle();
  if (profileResult.error) throw profileResult.error;
  if (!profileResult.data?.active) throw new Error('Profil absent ou désactivé. Contactez votre administrateur.');
  const [tickets, categories, profiles, messages, events] = await Promise.all([
    fetchAll('tickets', 'created_at'), fetchAll('categories', 'id'), fetchAll('profiles', 'id'),
    fetchAll('ticket_messages', 'created_at'), fetchAll('ticket_events', 'created_at'),
  ]);
  const categoryById = new Map(categories.map(c => [c.id, c.name]));
  const profileById = new Map(profiles.map(p => [p.id, p.display_name]));
  const labels = { assignment: 'Attribution modifiée', status: 'Statut modifié', priority: 'Priorité modifiée', category: 'Catégorie modifiée', incoming: 'Message client reçu', created: 'Ticket créé', attachments_pending: 'Pièces jointes non importées : consulter Outlook' };
  return {
    profile: profileResult.data,
    notifications: assignmentNotifications(events, tickets, userId),
    users: profiles.filter(p => p.active).map(p => ({id:p.id, display_name:p.display_name, role:p.role})).sort((a,b) => a.display_name.localeCompare(b.display_name, 'fr')),
    tickets: tickets.map(t => {
      const thread = messages.filter(m => m.ticket_id === t.id);
      const firstIncoming = thread.find(m => m.kind === 'incoming');
      return {
        id: t.id, number: `TK-${t.number}`, subject: t.subject, sender: t.sender_name || t.sender_email,
        email: t.sender_email, recipient: t.recipient_address, category: categoryById.get(t.category_id) || 'Sans catégorie',
        categoryId: t.category_id, status: t.status, priority: t.priority, assigneeId: t.assignee_id,
        owner: t.assignee_id ? (profileById.get(t.assignee_id) || 'Utilisateur inconnu') : 'Non attribué',
        date: t.created_at, body: firstIncoming?.body || 'Aucun message disponible.',
        events: [
          ...thread.filter(m => m.id !== firstIncoming?.id).map(m => ({text: `${m.kind === 'internal_note' ? 'Note interne' : m.kind === 'incoming' ? 'Message client' : 'Réponse envoyée'} : ${m.body}`, date: m.created_at})),
          ...events.filter(e => e.ticket_id === t.id && e.event_type !== 'internal_note').map(e => ({text: `${labels[e.event_type] || e.event_type}${e.event_type === 'status' || e.event_type === 'priority' ? ` : ${e.new_value || ''}` : ''}`, date: e.created_at})),
        ].sort((a,b) => new Date(a.date) - new Date(b.date)),
      };
    }).reverse(),
  };
}
