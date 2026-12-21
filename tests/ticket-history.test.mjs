import test from 'node:test';
import assert from 'node:assert/strict';
import { formatTicketEvent } from '../src/ticket-history.mjs';

const profiles = new Map([['a','Alice'],['b','Benoît'],['admin','Administrateur']]);
test('historique : auteur et ancien/nouveau responsables sont affichés', () => {
  assert.equal(formatTicketEvent({event_type:'assignment',actor_id:'a',old_value:'a',new_value:'b'},profiles), 'Attribution par Alice : Alice → Benoît');
  assert.equal(formatTicketEvent({event_type:'assignment',actor_id:'admin',old_value:null,new_value:'a'},profiles), 'Attribution par Administrateur : Non attribué → Alice');
});
test('historique : libération et profils manquants restent lisibles', () => {
  assert.equal(formatTicketEvent({event_type:'assignment',actor_id:null,old_value:'missing',new_value:null},profiles), 'Attribution par Système ou auteur inconnu : Utilisateur inconnu → Non attribué');
  assert.equal(formatTicketEvent({event_type:'status',new_value:'En cours'},profiles), 'Statut modifié : En cours');
});
