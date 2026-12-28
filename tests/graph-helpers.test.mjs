import test from 'node:test';
import assert from 'node:assert/strict';
import { graphUrl, normalizeMailbox, isAtOrAfter } from '../supabase/functions/graph-sync/helpers.mjs';

test('mailbox inputs are normalized and invalid inputs rejected', () => {
  assert.equal(normalizeMailbox(' Contact@Example.CI '), 'contact@example.ci');
  for (const value of ['', null, {}, 'x@example', 'a@b@c.com', 'a b@example.com']) assert.equal(normalizeMailbox(value), null);
});
test('continuation URLs are restricted to Graph HTTPS endpoints', () => {
  const url='https://graph.microsoft.com/v1.0/users/a/mailFolders/inbox/messages/delta?$skiptoken=abc';
  assert.equal(graphUrl(url), url);
  for (const value of ['http://graph.microsoft.com/v1.0/users', 'https://graph.microsoft.com.evil.example/v1.0/a', 'https://user@graph.microsoft.com/v1.0/a', 'https://graph.microsoft.com/beta/a', 'https://graph.microsoft.com:444/v1.0/a']) assert.throws(()=>graphUrl(value));
});

test('only messages received on or after the explicit cutoff are eligible', () => {
  const cutoff = '2026-12-20T12:00:00Z';
  assert.equal(isAtOrAfter('2026-12-20T11:59:59Z', cutoff), false);
  assert.equal(isAtOrAfter(cutoff, cutoff), true);
  assert.equal(isAtOrAfter('2026-12-20T12:00:01Z', cutoff), true);
  assert.throws(() => isAtOrAfter(undefined, cutoff));
  assert.throws(() => isAtOrAfter('invalid', cutoff));
  assert.throws(() => isAtOrAfter(cutoff, null));
});

test('historical backfill has a strict, bounded window and explicit mode', async () => {
  const {syncMode, withinHistoricalWindow, historicalStartUrl} = await import('../supabase/functions/graph-sync/helpers.mjs');
  const start = '2026-11-01T00:00:00Z', end = '2026-12-20T00:00:00Z';
  assert.equal(syncMode(undefined), 'normal');
  assert.equal(syncMode('historical-backfill'), 'historical-backfill');
  assert.equal(syncMode('other'), null);
  assert.equal(withinHistoricalWindow(start, start, end), true);
  assert.equal(withinHistoricalWindow(end, start, end), false);
  assert.equal(withinHistoricalWindow('2026-10-31T23:59:59Z', start, end), false);
  assert.throws(() => withinHistoricalWindow(start, end, start));
  assert.throws(() => withinHistoricalWindow(null, start, end));
  const url = new URL(historicalStartUrl('contact@example.ci', start, end));
  assert.match(url.searchParams.get('$filter'), /receivedDateTime ge 2026-11-01T00:00:00\.000Z and receivedDateTime lt 2026-12-20T00:00:00\.000Z/);
  assert.equal(url.searchParams.get('$orderby'), 'receivedDateTime asc');
});

test('corps HTML optionnel et borné en octets', async () => {
  const {boundedHtml} = await import('../supabase/functions/graph-sync/helpers.mjs');
  assert.equal(boundedHtml({contentType:'HTML',content:'<b>Bonjour</b>'}),'<b>Bonjour</b>');
  assert.equal(boundedHtml({contentType:'text',content:'bonjour'}),null);
  assert.equal(boundedHtml({contentType:'html',content:'é'.repeat(524289)}),null);
  assert.equal(boundedHtml(null),null);
});
