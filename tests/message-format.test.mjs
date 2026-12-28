import test from 'node:test';
import assert from 'node:assert/strict';
import {compactMessageSpacing} from '../src/message-format.mjs';

test('réduit uniquement les séries de lignes vides excessives',()=>{
  assert.equal(compactMessageSpacing('Bonjour\n\n\n\nCordialement'), 'Bonjour\n\nCordialement');
  assert.equal(compactMessageSpacing('Texte\n \n\t\nSuite'), 'Texte\n\nSuite');
  assert.equal(compactMessageSpacing('DÉSIGNATION\nQUANTITÉ\nFiltre\n2'), 'DÉSIGNATION\nQUANTITÉ\nFiltre\n2');
});
test('préserve paragraphes, indentation et contenu tout en normalisant les fins de lignes',()=>{
  assert.equal(compactMessageSpacing('A\r\n\r\n  B\rC'), 'A\n\n  B\nC');
  assert.equal(compactMessageSpacing('Lien https://example.test/a?b=1&c=2'), 'Lien https://example.test/a?b=1&c=2');
  assert.equal(compactMessageSpacing(null),'');
});
