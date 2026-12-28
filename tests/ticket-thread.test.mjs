import test from 'node:test';
import assert from 'node:assert/strict';
import {splitTicketMessages, demoTicketView} from '../src/ticket-thread.mjs';

test('sépare les réponses internes de l’historique sans perdre le contenu',()=>{
  const messages=[
    {id:'m1',kind:'incoming',body:'Premier',created_at:'2026-01-01T00:00:00Z'},
    {id:'n1',kind:'internal_note',body:'Réponse privée\nDeuxième ligne',author_id:'a',created_at:'2026-01-01T01:00:00Z'},
    {id:'m2',kind:'incoming',body:'Suite',created_at:'2026-01-01T02:00:00Z'},
    {id:'n2',kind:'internal_note',body:'Autre réponse',author_id:'unknown',created_at:'2026-01-01T03:00:00Z'},
  ];
  const {responses,events}=splitTicketMessages(messages,'m1',new Map([['a','Alice']]));
  assert.deepEqual(responses.map(r=>r.body),['Réponse privée\nDeuxième ligne','Autre réponse']);
  assert.deepEqual(responses.map(r=>r.author),['Alice','Utilisateur inconnu']);
  assert.deepEqual(events.map(e=>e.messageId),['m2']);
  assert.equal(events.some(e=>JSON.stringify(e).includes('Réponse privée')),false);
  assert.equal(messages.length,4);
});

test('les anciennes notes de démonstration restent lisibles hors historique',()=>{
  const ticket={events:[{text:'Note interne : Ancienne réponse',date:'2026-01-01T00:00:00Z'},{text:'Ticket créé',date:'2026-01-01T01:00:00Z'}],responses:[{id:'n',body:'Nouvelle',date:'2026-01-01T02:00:00Z'}]};
  const before=JSON.stringify(ticket), view=demoTicketView(ticket);
  assert.deepEqual(view.responses.map(r=>r.body),['Ancienne réponse','Nouvelle']);
  assert.deepEqual(view.events.map(e=>e.text),['Ticket créé']);
  assert.equal(JSON.stringify(ticket),before);
});
