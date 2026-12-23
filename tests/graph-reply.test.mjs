import test from 'node:test';
import assert from 'node:assert/strict';
import {validateReplyRequest, matchesExpectedSender} from '../supabase/functions/graph-reply/helpers.mjs';
const valid = {request_id:'12345678-1234-4234-8234-123456789abc', ticket_id:'87654321-4321-4321-8321-cba987654321', body:' Bonjour '};
test('requires stable UUIDs and bounded nonempty body', () => {
  assert.deepEqual(validateReplyRequest(valid), {...valid, body:'Bonjour'});
  for (const invalid of [null, {}, {...valid, request_id:'bad'}, {...valid,ticket_id:''}, {...valid,body:'  '}, {...valid,body:'x'.repeat(20001)}]) assert.equal(validateReplyRequest(invalid), null);
});
test('only replies to the expected sender and a matching Reply-To', () => {
  const sender = {from:{emailAddress:{address:'CLIENT@example.test'}}, replyTo:[]};
  assert.equal(matchesExpectedSender(sender,'client@example.test'),true);
  assert.equal(matchesExpectedSender({...sender,replyTo:[{emailAddress:{address:'client@example.test'}}]},'client@example.test'),true);
  assert.equal(matchesExpectedSender({...sender,replyTo:[{emailAddress:{address:'other@example.test'}}]},'client@example.test'),false);
  assert.equal(matchesExpectedSender({...sender,replyTo:[{emailAddress:{address:'client@example.test'}},{emailAddress:{address:'other@example.test'}}]},'client@example.test'),false);
  assert.equal(matchesExpectedSender(sender,'other@example.test'),false);
  assert.equal(matchesExpectedSender({},'client@example.test'),false);
  assert.equal(matchesExpectedSender({from:sender.from},'client@example.test'),false);
  assert.equal(matchesExpectedSender({...sender,replyTo:null},'client@example.test'),true);
});
