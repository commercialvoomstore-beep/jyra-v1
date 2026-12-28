import test from 'node:test';
import assert from 'node:assert/strict';
import {replyIsBlocked, replyStatusText} from '../src/reply-safety.mjs';

test('an unresolved previous request blocks new replies', () => {
  for (const status of ['pending','sending','unknown']) assert.equal(replyIsBlocked({status,request_id:'one'},null),true);
  assert.equal(replyIsBlocked(null,'one'),true);
  assert.equal(replyIsBlocked({status:'accepted',request_id:'other'},'one'),true);
  assert.equal(replyIsBlocked({status:'failed',request_id:'other'},'one'),true);
});
test('only the matching terminal outcome can clear a locally tracked request', () => {
  assert.equal(replyIsBlocked({status:'accepted',request_id:'one'},'one'),false);
  assert.equal(replyIsBlocked({status:'failed',request_id:'one'},'one'),false);
  assert.equal(replyIsBlocked({status:'accepted',request_id:'one'},null),false);
  assert.match(replyStatusText({status:'accepted',request_id:'one'},null),/ne confirme pas/);
  assert.match(replyStatusText(null,'one'),/Ne la renvoyez pas/);
});

test('manual decisions are terminal only for the matching request', () => {
  for (const status of ['reviewed_sent', 'reviewed_not_sent']) {
    assert.equal(replyIsBlocked({status,request_id:'one'},'one'),false);
    assert.equal(replyIsBlocked({status,request_id:'other'},'one'),true);
    assert.match(replyStatusText({status,request_id:'one'},null),/manuellement/);
  }
});

test('a later resolved job cannot hide the tracked result or an active job', () => {
  const state = {request_id:'later',status:'accepted',tracked_request_id:'first',tracked_status:'reviewed_sent'};
  assert.equal(replyIsBlocked(state,'first'), false);
  assert.equal(replyIsBlocked({...state,status:'sending'},'first'), true);
  assert.equal(replyIsBlocked({...state,tracked_status:'unknown'},'first'), true);
});

test('a tracked resolved request can clear locally while another request remains blocked', async () => {
  const {localRequestResolved} = await import('../src/reply-safety.mjs');
  const state = {request_id:'later', status:'sending', tracked_request_id:'first', tracked_status:'reviewed_sent'};
  assert.equal(localRequestResolved(state,'first'),true);
  assert.equal(replyIsBlocked(state,'first'),true);
});
