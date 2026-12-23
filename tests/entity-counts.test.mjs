import test from 'node:test';
import assert from 'node:assert/strict';
import {entityCounts} from '../src/entity-counts.mjs';

test('affiche toutes les entités, y compris au-delà de cinq et celles sans ticket', () => {
  const names = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
  const tickets = names.slice(0, 6).map(category => ({category}));
  tickets.push({category:'A'}, {category:'Autre'});
  const result = entityCounts(tickets, names);
  assert.equal(result.length, 8);
  assert.deepEqual(result[0], ['A', 2]);
  assert.equal(new Map(result).get('F'), 1);
  assert.equal(new Map(result).get('G'), 0);
  assert.equal(new Map(result).get('Autre'), 1);
  assert.equal(result.reduce((total, [, count]) => total + count, 0), tickets.length);
});

test('les compteurs reposent uniquement sur les tickets fournis', () => {
  assert.deepEqual(entityCounts([{category:'A'}], ['A', 'B']), [['A', 1], ['B', 0]]);
  assert.deepEqual(entityCounts([], ['A']), [['A', 0]]);
});
