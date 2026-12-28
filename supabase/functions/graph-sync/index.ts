import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { graphUrl, normalizeMailbox, isAtOrAfter, syncMode, withinHistoricalWindow, historicalStartUrl, boundedHtml } from './helpers.mjs';

type Address = { emailAddress?: { address?: string; name?: string } };
type Message = {
  id?: string; conversationId?: string; subject?: string; receivedDateTime?: string;
  from?: Address; toRecipients?: Address[]; ccRecipients?: Address[];
  body?: { contentType?: string; content?: string }; hasAttachments?: boolean;
  '@removed'?: unknown;
};

function required(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing configuration: ${name}`);
  return value;
}
async function sameSecret(a: string, b: string): Promise<boolean> {
  const encode = new TextEncoder();
  const [left, right] = await Promise.all([crypto.subtle.digest('SHA-256', encode.encode(a)), crypto.subtle.digest('SHA-256', encode.encode(b))]);
  return new Uint8Array(left).every((v, i) => v === new Uint8Array(right)[i]);
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  let lease: string | undefined;
  let mailbox: string | undefined;
  let db: ReturnType<typeof createClient> | undefined;
  try {
    const secret = required('GRAPH_SYNC_SECRET');
    const supplied = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || '';
    if (!supplied || !(await sameSecret(supplied, secret))) return new Response('Unauthorized', { status: 401 });
    const tenant = required('GRAPH_TENANT_ID');
    const clientId = required('GRAPH_CLIENT_ID');
    const clientSecret = required('GRAPH_CLIENT_SECRET');
    let body: unknown;
    try { body = await req.json(); } catch { return new Response('Invalid request', { status: 400 }); }
    const requested = body && typeof body === 'object' && 'mailbox' in body ? normalizeMailbox((body as {mailbox: unknown}).mailbox) : null;
    if (!requested) return new Response('Invalid mailbox', { status: 400 });
    const mode = syncMode(body && typeof body === 'object' && 'mode' in body ? (body as {mode: unknown}).mode : undefined);
    if (!mode) return new Response('Invalid mode', { status: 400 });
    mailbox = requested;
    db = createClient(required('SUPABASE_URL'), required('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
    lease = crypto.randomUUID();
    const acquired = await db.rpc('graph_mailbox_acquire_since', { p_mailbox: mailbox, p_token: lease });
    if (acquired.error) throw acquired.error;
    if (acquired.data === null) { lease = undefined; return new Response('Synchronization already running', { status: 409 }); }

    const cutoff = acquired.data.import_after;
    if (typeof cutoff !== 'string' || !Number.isFinite(Date.parse(cutoff))) throw new Error('Mailbox activation date missing');

    let historical: {starts_at: string; ends_at: string; next_url: string | null; completed_at: string | null} | null = null;
    if (mode === 'historical-backfill') {
      const state = await db.from('graph_backfill_state').select('starts_at,ends_at,next_url,completed_at').eq('mailbox', mailbox).maybeSingle();
      if (state.error) throw state.error;
      if (!state.data) throw new Error('Historical backfill is not configured');
      historical = state.data;
      if (historical.completed_at) return Response.json({mode, complete: true, imported: 0, review: 0});
      if (!withinHistoricalWindow(historical.starts_at, historical.starts_at, historical.ends_at)) throw new Error('Invalid historical window');
      if (Date.parse(historical.ends_at) > Date.parse(cutoff)) throw new Error('Historical window exceeds normal cutoff');
    }

    const tokenResponse = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: 'client_credentials', scope: 'https://graph.microsoft.com/.default' }),
    });
    if (!tokenResponse.ok) throw new Error(`Microsoft token request failed (${tokenResponse.status})`);
    const token = (await tokenResponse.json()).access_token;
    if (!token) throw new Error('Microsoft token missing');
    const base = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(mailbox)}/mailFolders/inbox/messages/delta`;
    const start = `${base}?$select=id,conversationId,subject,from,toRecipients,ccRecipients,body,receivedDateTime,hasAttachments`;
    let next = historical ? graphUrl(historical.next_url || historicalStartUrl(mailbox, historical.starts_at, historical.ends_at)) : graphUrl(acquired.data.next_url || start);
    let pages = 0, imported = 0, review = 0, richImported = 0, richFallback = 0, richAttempts = 0;
    const richDeadline = Date.now() + 45000;
    // One page per request limits function duration. Checkpointing is done only after the whole page succeeds.
    const response = await fetch(next, { headers: { Authorization: `Bearer ${token}`, Prefer: 'IdType="ImmutableId", outlook.body-content-type="text"' } });
    if (!response.ok) throw new Error(`Microsoft Graph request failed (${response.status}); cursor preserved`);
    const data = await response.json();
    if (!Array.isArray(data.value)) throw new Error('Invalid Graph response');
    for (const message of data.value as Message[]) {
      if (message['@removed']) continue;
      if (historical ? !withinHistoricalWindow(message.receivedDateTime, historical.starts_at, historical.ends_at) : !isAtOrAfter(message.receivedDateTime, cutoff)) continue;
      const sender = message.from?.emailAddress?.address?.trim().toLowerCase();
      if (!message.id || !sender) throw new Error('Message is missing its id or sender; cursor preserved');
      // Ignore messages sent by the monitored mailbox itself.
      if (sender === mailbox.toLowerCase()) continue;
      if (message.body?.contentType && message.body.contentType.toLowerCase() !== 'text') throw new Error('Graph did not return a plain-text body; cursor preserved');
      // HTML est optionnel et ne concerne jamais la récupération historique.
      // L'échec de cette lecture supplémentaire conserve l'import texte et le curseur normal.
      const richEnabled = !historical && Deno.env.get('GRAPH_RICH_BODY_ENABLED') === 'true';
      let html: string | null = null;
      if (richEnabled && richAttempts < 20 && Date.now() < richDeadline) {
        richAttempts++;
        try {
          const messageUrl = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(mailbox)}/messages/${encodeURIComponent(message.id)}?$select=body`;
          const richResponse = await fetch(messageUrl, {
            headers: { Authorization: `Bearer ${token}`, Prefer: 'IdType="ImmutableId", outlook.body-content-type="html"' },
            redirect: 'error', signal: AbortSignal.timeout(2500),
          });
          if (richResponse.ok) html = boundedHtml((await richResponse.json())?.body);
        } catch {
          // Ne pas consigner le contenu, l'adresse ou l'identifiant du message.
        }
      }
      const args = {
        p_mailbox: mailbox, p_token: lease, p_graph_id: message.id, p_conversation_id: message.conversationId || null,
        p_sender_email: sender, p_sender_name: message.from?.emailAddress?.name || null,
        p_subject: message.subject || '',
        p_body: message.body?.content || '', p_received_at: message.receivedDateTime || null,
        p_has_attachments: Boolean(message.hasAttachments),
        ...(richEnabled ? {p_body_html: html} : {}),
      };
      const result = await db.rpc(historical ? 'graph_backfill_import' : richEnabled ? 'graph_mailbox_import_rich' : 'graph_mailbox_import', args);
      if (result.error) throw result.error;
      if (result.data === 'imported') { imported++; if (richEnabled) { if (html) richImported++; else richFallback++; } }
      if (result.data === 'review') review++;
    }
    if (historical) {
      const cursor = data['@odata.nextLink'] ? graphUrl(data['@odata.nextLink']) : null;
      const saved = await db.rpc('graph_backfill_save', {p_mailbox: mailbox, p_token: lease, p_url: cursor, p_complete: !cursor});
      if (saved.error || !saved.data) throw new Error('Unable to save historical checkpoint');
      return Response.json({mode, pages: 1, imported, review, has_more: Boolean(cursor), complete: !cursor});
    }
    const cursor = data['@odata.nextLink'] || data['@odata.deltaLink'];
    if (!cursor) throw new Error('Graph cursor missing; cursor preserved');
    const saved = await db.rpc('graph_mailbox_save', { p_mailbox: mailbox, p_token: lease, p_url: graphUrl(cursor) });
    if (saved.error || !saved.data) throw new Error('Unable to save Graph cursor');
    pages++;
    return Response.json({ pages, imported, review, html_imported: richImported, html_fallback: richFallback, has_more: Boolean(data['@odata.nextLink']) });
  } catch (error) {
    console.error('Graph synchronization failed:', error instanceof Error ? error.message : 'database error');
    return new Response('Synchronization failed. Check server logs and configuration.', { status: 500 });
  } finally {
    if (db && lease && mailbox) await db.rpc('graph_mailbox_release', { p_mailbox: mailbox, p_token: lease });
  }
});
