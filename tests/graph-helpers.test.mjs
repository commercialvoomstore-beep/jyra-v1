import test from 'node:test';
import assert from 'node:assert/strict';
import { graphUrl, normalizeMailbox } from '../supabase/functions/graph-sync/helpers.mjs';

test('mailbox inputs are normalized and invalid inputs rejected', () => {
  assert.equal(normalizeMailbox(' Contact@Example.CI '), 'contact@example.ci');
  for (const value of ['', null, {}, 'x@example', 'a@b@c.com', 'a b@example.com']) assert.equal(normalizeMailbox(value), null);
});
test('continuation URLs are restricted to Graph HTTPS endpoints', () => {
  const url='https://graph.microsoft.com/v1.0/users/a/mailFolders/inbox/messages/delta?$skiptoken=abc';
  assert.equal(graphUrl(url), url);
  for (const value of ['http://graph.microsoft.com/v1.0/users', 'https://graph.microsoft.com.evil.example/v1.0/a', 'https://user@graph.microsoft.com/v1.0/a', 'https://graph.microsoft.com/beta/a', 'https://graph.microsoft.com:444/v1.0/a']) assert.throws(()=>graphUrl(value));
});
