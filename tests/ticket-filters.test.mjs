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
