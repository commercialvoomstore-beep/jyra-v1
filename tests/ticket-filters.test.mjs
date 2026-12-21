import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesStatus } from '../src/ticket-filters.mjs';

test('le filtre groupé inclut uniquement les tickets résolus et fermés', () => {
  assert.equal(matchesStatus('Résolu', 'Résolus ou fermés'), true);
  assert.equal(matchesStatus('Fermé', 'Résolus ou fermés'), true);
  for (const status of ['Nouveau', 'Attribué', 'En cours', 'En attente du client']) assert.equal(matchesStatus(status, 'Résolus ou fermés'), false);
});
test('les filtres individuels et tous les statuts restent disponibles', () => {
  assert.equal(matchesStatus('En cours', 'Tous les statuts'), true);
  assert.equal(matchesStatus('Résolu', 'Résolu'), true);
  assert.equal(matchesStatus('Fermé', 'Résolu'), false);
});

test('les compteurs du tableau de bord correspondent aux filtres de la liste', async () => {
  const { ticketCounts } = await import('../src/ticket-filters.mjs');
  const tickets = [
    {status:'Nouveau',owner:'Non attribué'},
    {status:'Attribué',owner:'Marie'},
    {status:'En cours',owner:'Marie'},
    {status:'En attente du client',owner:'David'},
    {status:'Résolu',owner:'Marie'},
    {status:'Fermé',owner:'David'},
  ];
  const counts = ticketCounts(tickets);
  assert.deepEqual(counts, {total:6,unassigned:1,inProgress:3,resolved:2});
  assert.equal(tickets.filter(t=>matchesStatus(t.status,'En cours de traitement')).length, counts.inProgress);
  assert.equal(tickets.filter(t=>matchesStatus(t.status,'Résolus ou fermés')).length, counts.resolved);
});
