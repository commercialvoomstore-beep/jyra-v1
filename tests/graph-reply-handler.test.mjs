import test from 'node:test';
import assert from 'node:assert/strict';
import {createReplyHandler} from '../supabase/functions/graph-reply/handler.mjs';

const payload = {request_id:'12345678-1234-4234-8234-123456789abc', ticket_id:'87654321-4321-4321-8321-cba987654321', body:'Réponse fictive'};
function fixture({enabled = true, authorized = true, sender = 'client@example.test', post = 'accepted'} = {}) {
  const state = {status:'pending', fetched:[], finished:[], prepared:0, claimed:0};
  const job = {mailbox:'box@example.test',recipient_email:'client@example.test',graph_message_id:'id-fictif',body:payload.body};
  const userClient = {
    auth:{getUser:async () => authorized ? {data:{user:{id:'user-1'}},error:null} : {data:{user:null},error:'denied'}},
    rpc:async (name) => {assert.equal(name,'graph_reply_prepare');state.prepared++;return {data:state.status,error:null}},
  };
  const serviceClient = {rpc:async (name,args) => {
    if (name === 'graph_reply_claim') {state.claimed++;if(state.status !== 'pending') return {data:null,error:null};state.status='sending';return {data:job,error:null};}
    if (name === 'graph_reply_finish') {state.finished.push(args.p_result);state.status=args.p_result;return {data:true,error:null};}
    throw new Error('Unexpected RPC');
  }};
  const settings = {GRAPH_REPLY_ENABLED:enabled?'true':'false',SUPABASE_URL:'https://example.test',SUPABASE_ANON_KEY:'fake-anon',SUPABASE_SERVICE_ROLE_KEY:'fake-service',GRAPH_TENANT_ID:'tenant',GRAPH_CLIENT_ID:'client',GRAPH_CLIENT_SECRET:'fake-secret'};
  const fetchImpl = async (url, options = {}) => {
    state.fetched.push({url,method:options.method || 'GET'});
    if (url.includes('login.microsoftonline.com')) return Response.json({access_token:'fake-token'});
    if (options.method === 'POST') {
      if (post === 'timeout') throw new Error('timeout');
      return new Response(null,{status:post === 'accepted' ? 202 : 500});
    }
    return Response.json({from:{emailAddress:{address:sender}},replyTo:[]});
  };
  const handler = createReplyHandler({createClient:(_url,key)=>key==='fake-anon'?userClient:serviceClient,getEnv:key=>settings[key],fetchImpl});
  const request = () => new Request('https://example.test/graph-reply',{method:'POST',headers:{Authorization:'Bearer test-token','Content-Type':'application/json'},body:JSON.stringify(payload)});
  return {state,handler,request};
}

test('disabled endpoint refuses before any authentication or external request', async () => {
  const f=fixture({enabled:false}); const response=await f.handler(f.request());
  assert.equal(response.status,503); assert.equal((await response.json()).error,'Reply sending is not enabled');
  assert.equal(f.state.prepared,0); assert.equal(f.state.fetched.length,0);
});
test('invalid user cannot prepare or contact Graph', async () => {
  const f=fixture({authorized:false});const response=await f.handler(f.request());
  assert.equal(response.status,401);assert.equal(f.state.prepared,0);assert.equal(f.state.fetched.length,0);
});
test('a different sender fails before sending and is marked failed', async () => {
  const f=fixture({sender:'other@example.test'});const response=await f.handler(f.request());
  assert.equal(response.status,503);assert.deepEqual(f.state.finished,['failed']);
  assert.equal(f.state.fetched.filter(x=>x.url.endsWith('/reply')).length,0);
});
test('accepted reply is recorded once and a replay does not resend', async () => {
  const f=fixture();const response=await f.handler(f.request());
  assert.equal(response.status,200);assert.equal((await response.json()).status,'accepted');assert.deepEqual(f.state.finished,['accepted']);
  const replay=await f.handler(f.request());assert.equal((await replay.json()).status,'accepted');
  assert.equal(f.state.fetched.filter(x=>x.url.endsWith('/reply')).length,1);assert.equal(f.state.claimed,1);
});
test('timeout after the send starts stays uncertain and a replay never resends', async () => {
  const f=fixture({post:'timeout'});const response=await f.handler(f.request());
  assert.equal(response.status,503);assert.equal((await response.json()).status,'unknown');assert.deepEqual(f.state.finished,['unknown']);
  const replay=await f.handler(f.request());assert.equal((await replay.json()).status,'unknown');
  assert.equal(f.state.fetched.filter(x=>x.url.endsWith('/reply')).length,1);
});
