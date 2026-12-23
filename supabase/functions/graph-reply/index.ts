import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { validateReplyRequest, matchesExpectedSender } from './helpers.mjs';

const cors = {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS'};
const respond = (body: unknown, status = 200) => Response.json(body, {status,headers:cors});
function required(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error('Missing configuration');
  return value;
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, {status: 204, headers:cors});
  if (req.method !== 'POST') return respond({error:'Method not allowed'}, 405);
  // Fail closed by default, independently of the state of the UI.
  if (Deno.env.get('GRAPH_REPLY_ENABLED') !== 'true') return respond({error:'Reply sending is not enabled'}, 503);
  const authorization = req.headers.get('authorization') || '';
  if (!/^Bearer\s+\S+$/i.test(authorization)) return respond({error:'Unauthorized'}, 401);
  let service: ReturnType<typeof createClient> | undefined;
  let requestId: string | undefined;
  let claimed = false;
  let postStarted = false;
  try {
    const raw = await req.text();
    if (raw.length > 45000) return respond({error:'Invalid request'}, 400);
    let input: unknown;
    try { input = JSON.parse(raw); } catch { return respond({error:'Invalid request'}, 400); }
    const parsed = validateReplyRequest(input);
    if (!parsed) return respond({error:'Invalid request'}, 400);
    requestId = parsed.request_id;
    const url = required('SUPABASE_URL');
    const userClient = createClient(url, required('SUPABASE_ANON_KEY'), {global:{headers:{Authorization:authorization}},auth:{persistSession:false}});
    const token = authorization.replace(/^Bearer\s+/i, '');
    const user = await userClient.auth.getUser(token);
    if (user.error || !user.data.user) return respond({error:'Unauthorized'}, 401);
    const prepared = await userClient.rpc('graph_reply_prepare', {p_request_id:parsed.request_id,p_ticket_id:parsed.ticket_id,p_body:parsed.body});
    if (prepared.error) return respond({error:'Reply unavailable or not authorized'}, 403);
    if (prepared.data !== 'pending') return respond({status:prepared.data});
    service = createClient(url, required('SUPABASE_SERVICE_ROLE_KEY'), {auth:{persistSession:false}});
    const claim = await service.rpc('graph_reply_claim', {p_request_id:requestId,p_actor:user.data.user.id});
    if (claim.error) throw new Error('Could not claim reply');
    if (!claim.data) return respond({status:'not_claimed',message:'Vérifiez la demande avant toute nouvelle tentative.'},409);
    claimed = true;
    const job = claim.data;
    const tenant = required('GRAPH_TENANT_ID');
    const tokenResult = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
      method:'POST', headers:{'Content-Type':'application/x-www-form-urlencoded'}, redirect:'error',
      body:new URLSearchParams({client_id:required('GRAPH_CLIENT_ID'),client_secret:required('GRAPH_CLIENT_SECRET'),grant_type:'client_credentials',scope:'https://graph.microsoft.com/.default'}),
      signal:AbortSignal.timeout(15000),
    });
    if (!tokenResult.ok) throw new Error('Unable to obtain Graph token');
    const accessToken = (await tokenResult.json()).access_token;
    if (!accessToken) throw new Error('Graph token missing');
    const messageUrl = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(job.mailbox)}/messages/${encodeURIComponent(job.graph_message_id)}`;
    const original = await fetch(`${messageUrl}?$select=from,replyTo`, {headers:{Authorization:`Bearer ${accessToken}`,Prefer:'IdType="ImmutableId"'},redirect:'error',signal:AbortSignal.timeout(15000)});
    if (!original.ok || !matchesExpectedSender(await original.json(), job.recipient_email)) throw new Error('Original sender unavailable or reply address differs');
    // Once the POST starts its outcome can be uncertain, even if the request times out.
    // Never automatically retry such an attempt.
    postStarted = true;
    const sent = await fetch(`${messageUrl}/reply`, {
      method:'POST', headers:{Authorization:`Bearer ${accessToken}`,'Content-Type':'application/json',Prefer:'IdType="ImmutableId"'},
      body:JSON.stringify({comment:job.body}), redirect:'error', signal:AbortSignal.timeout(20000),
    });
    const result = sent.status === 202 ? 'accepted' : 'unknown';
    const finished = await service.rpc('graph_reply_finish', {p_request_id:requestId,p_result:result});
    if (finished.error || !finished.data) throw new Error('Unable to record outcome');
    claimed = false;
    return respond({status:result}, result === 'accepted' ? 200 : 503);
  } catch {
    if (claimed && service && requestId) {
      try { await service.rpc('graph_reply_finish', {p_request_id:requestId,p_result:postStarted?'unknown':'failed'}); } catch { /* A sending state is deliberately never retried automatically. */ }
    }
    return respond({error:postStarted?'Envoi incertain : vérifier Outlook avant toute nouvelle tentative.':'Envoi non effectué ou indisponible.',status:postStarted?'unknown':'failed'}, 503);
  }
});
