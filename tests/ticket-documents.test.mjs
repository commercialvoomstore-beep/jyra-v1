import test from 'node:test';
import assert from 'node:assert/strict';
import {documentName, documentProblem, safeDocumentName} from '../src/ticket-documents.mjs';
test('noms de fichiers sans chemin ni caractères spéciaux',()=>{
  assert.equal(safeDocumentName('../Facture été.pdf'),'_Facture_ete.pdf');
  assert.equal(safeDocumentName('...'),'document');
  assert.equal(safeDocumentName('x'.repeat(200)).length,120);
  assert.equal(documentName('12345678-1234-1234-1234-123456789abc--facture.pdf'),'facture.pdf');
});
test('fichier non vide sans plafond propre à l’application',()=>{
  assert.ok(documentProblem({size:0}));
  assert.equal(documentProblem({size:100 * 1024 * 1024}),'');
});
