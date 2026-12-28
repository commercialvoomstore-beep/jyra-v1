import React, {useEffect, useRef, useState} from 'react';
import {Mail, Send} from 'lucide-react';
import {supabase} from './supabase';
import {localRequestResolved, replyIsBlocked, replyStatusText} from './reply-safety.mjs';

// This build-time switch is not an authorization control: the Edge Function also fails closed.
const replyFeatureEnabled = import.meta.env.VITE_GRAPH_REPLY_ENABLED === 'true';

export default function ReplyComposer({ticket, userId, demo, onRefresh}) {
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(replyFeatureEnabled && !demo);
  const [serverState, setServerState] = useState(null);
  const [localRequestId, setLocalRequestId] = useState(null);
  const [error, setError] = useState('');
  const [reviewNote, setReviewNote] = useState('');
  const submitting = useRef(false);
  const enabled = replyFeatureEnabled && !demo && Boolean(supabase) && Boolean(userId);
  const storageKey = `monjyra-reply-pending:${userId}:${ticket.id}`;

  const refreshState = async (localId) => {
    const {data, error: stateError} = await supabase.rpc('graph_reply_ticket_state', {p_ticket_id:ticket.id,p_request_id:localId || null});
    if (stateError) throw stateError;
    setServerState(data);
    if (localId && localRequestResolved(data, localId)) {
      localStorage.removeItem(storageKey);
      setLocalRequestId(null);
    }
    return data;
  };

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const check = async () => {
      try {
        const localId = localStorage.getItem(storageKey);
        const {data, error: stateError} = await supabase.rpc('graph_reply_ticket_state', {p_ticket_id:ticket.id,p_request_id:localId || null});
        if (stateError) throw stateError;
        if (!live) return;
        setServerState(data);
        if (localId && localRequestResolved(data, localId)) localStorage.removeItem(storageKey);
        else setLocalRequestId(localId);
      } catch {
        if (live) setError('Impossible de vérifier les envois précédents. L’envoi reste bloqué.');
      } finally { if (live) setChecking(false); }
    };
    check();
    return () => { live = false; };
  }, [enabled, storageKey, ticket.id]);

  const blocked = replyIsBlocked(serverState, localRequestId);
  const send = async () => {
    if (!enabled || checking || busy || submitting.current || blocked || error || !body.trim()) return;
    if (!ticket.recipient || !ticket.email) {setError('Adresse de réception ou du client indisponible.');return;}
    if (!window.confirm(`Envoyer cette réponse depuis ${ticket.recipient} au client ${ticket.email} ?`)) return;
    submitting.current = true;
    setBusy(true); setError('');
    let requestId;
    try {
      requestId = crypto.randomUUID();
      // Save only the id, not the message body, before making any request.
      localStorage.setItem(storageKey, requestId);
      setLocalRequestId(requestId);
    } catch {
      setError('Impossible de conserver le suivi de la demande. Aucun envoi n’a été lancé.');
      submitting.current = false; setBusy(false); return;
    }
    try {
      const {data, error: invokeError} = await supabase.functions.invoke('graph-reply', {
        body:{request_id:requestId,ticket_id:ticket.id,body:body.trim()},
      });
      if (invokeError || !data || !['accepted','failed','unknown','sending','pending','reviewed_sent','reviewed_not_sent'].includes(data.status)) throw new Error('Outcome unavailable');
      const state = await refreshState(requestId);
      if (data.status === 'accepted' && state?.request_id === requestId && state.status === 'accepted') {
        setBody('');
        try { await onRefresh?.(); } catch { /* Sending succeeded; a refresh failure must not trigger another send. */ }
      }
    } catch {
      // A network error may arrive after Graph accepted the message. Never resend automatically.
      try { await refreshState(requestId); } catch { /* The local id keeps the editor locked. */ }
      setError('Résultat de l’envoi non confirmé. Ne renvoyez pas la réponse ; contactez un administrateur pour vérification.');
    } finally { submitting.current = false; setBusy(false); }
  };

  // These controls never send an email. The database rechecks current permissions and state.
  const updateTracking = async () => {
    if (!enabled || busy || submitting.current) return;
    submitting.current = true; setBusy(true);
    try {
      const localId = localStorage.getItem(storageKey);
      setLocalRequestId(localId);
      await refreshState(localId);
      setError('');
      try { await onRefresh?.(); } catch { /* The status remains available even if the list did not refresh. */ }
    } catch { setError('Impossible de vérifier les envois précédents. L’envoi reste bloqué.'); }
    finally { submitting.current = false; setBusy(false); }
  };
  const cancelPending = async () => {
    if (!enabled || busy || submitting.current || serverState?.status !== 'pending' || !serverState.can_cancel) return;
    if (!window.confirm('Annuler cette demande uniquement si elle n’a pas encore commencé à être envoyée ?')) return;
    submitting.current = true; setBusy(true);
    try {
      const {data, error: cancelError} = await supabase.rpc('graph_reply_cancel_pending', {p_request_id:serverState.request_id});
      if (cancelError || !data) throw new Error('Cancellation refused');
      await refreshState(localRequestId); setError('');
      try { await onRefresh?.(); } catch { /* Do not repeat the action on a refresh failure. */ }
    } catch { setError('Annulation non confirmée. Actualisez le suivi et ne renvoyez pas le message.'); }
    finally { submitting.current = false; setBusy(false); }
  };
  const abandonMissing = async () => {
    if (!enabled || busy || submitting.current || !localRequestId) return;
    if (!window.confirm('Bloquer cette demande si elle n’a jamais été enregistrée ? Une arrivée tardive de cette même demande sera refusée.')) return;
    submitting.current = true; setBusy(true);
    try {
      const {data, error: abandonError} = await supabase.rpc('graph_reply_abandon_missing', {p_ticket_id:ticket.id,p_request_id:localRequestId});
      if (abandonError || !data) throw new Error('Request already recorded');
      await refreshState(localRequestId); setError('');
      try { await onRefresh?.(); } catch { /* The tracking operation is already recorded. */ }
    } catch { setError('Demande non clôturée. Actualisez le suivi : elle peut déjà être enregistrée ou en cours.'); }
    finally { submitting.current = false; setBusy(false); }
  };
  const reviewUnknown = async (outcome) => {
    if (!enabled || busy || submitting.current || serverState?.status !== 'unknown' || !serverState.can_review || reviewNote.trim().length < 10) return;
    const description = outcome === 'confirmed_sent' ? 'a bien été envoyée' : 'n’a pas été envoyée';
    if (!window.confirm(`Confirmez-vous avoir vérifié que cette réponse ${description} ? Cette décision sera inscrite dans l’historique.`)) return;
    submitting.current = true; setBusy(true);
    try {
      const {data, error: reviewError} = await supabase.rpc('graph_reply_review_unknown', {p_request_id:serverState.request_id,p_outcome:outcome,p_note:reviewNote.trim()});
      if (reviewError || !data) throw new Error('Review refused');
      await refreshState(localRequestId); setReviewNote(''); setError('');
      try { await onRefresh?.(); } catch { /* Do not repeat the decision on a refresh failure. */ }
    } catch { setError('Vérification non enregistrée. Attendez au moins cinq minutes après la tentative, puis actualisez le suivi.'); }
    finally { submitting.current = false; setBusy(false); }
  };

  return <section className="reply-composer" aria-labelledby="reply-heading">
    <h3 id="reply-heading"><Mail size={16}/> Répondre par e-mail</h3>
    <div className="reply-addresses">
      <p><span>Depuis</span><b>{ticket.recipient || 'Adresse de réception indisponible'}</b></p>
      <p><span>Client</span><b>{ticket.email || 'Adresse du client indisponible'}</b></p>
    </div>
    <label htmlFor="reply-body">Votre réponse</label>
    <textarea id="reply-body" value={body} onChange={event => setBody(event.target.value)} placeholder="Rédigez votre réponse…" maxLength={20000}/>
    <p className="reply-warning" role="status">{!enabled ? 'L’envoi d’e-mails n’est pas encore disponible. Ce brouillon reste dans cette fenêtre et sera perdu à sa fermeture.' : checking ? 'Vérification des réponses précédentes…' : error || replyStatusText(serverState, localRequestId) || 'Vérifiez le message avant l’envoi. Ce brouillon sera perdu à la fermeture.'}</p>
    <button type="button" onClick={send} disabled={!enabled || checking || busy || blocked || Boolean(error) || !body.trim()} title={!enabled ? 'L’envoi sécurisé n’est pas encore activé' : undefined}><Send size={14}/> {busy ? 'Envoi en cours…' : 'Envoyer la réponse'}</button>
    {enabled && <button className="reply-secondary" type="button" onClick={updateTracking} disabled={busy || checking}>Actualiser le suivi</button>}
    {enabled && localRequestId && !localRequestResolved(serverState, localRequestId) && serverState?.request_id !== localRequestId && serverState?.tracked_request_id !== localRequestId && <div className="reply-review"><p>Une demande locale n’a pas été retrouvée sur le serveur. Vous pouvez la bloquer si elle n’a jamais été enregistrée. Si elle existe déjà, cette opération sera refusée.</p><button className="reply-secondary" type="button" onClick={abandonMissing} disabled={busy || checking}>Bloquer la demande non enregistrée</button></div>}
    {enabled && serverState?.status === 'pending' && serverState.can_cancel && <div className="reply-review"><p>La demande n’a pas encore été prise en charge. L’annulation ne sera possible que si l’envoi n’a pas commencé.</p><button className="reply-secondary" type="button" onClick={cancelPending} disabled={busy}>Annuler la demande en attente</button></div>}
    {enabled && serverState?.status === 'unknown' && serverState.can_review && <div className="reply-review">
      <p>Résultat incertain : un administrateur doit vérifier si le message a été envoyé. Ne marquez pas « non envoyé » sans vérification ; un nouvel envoi pourrait créer un doublon. Attendez au moins cinq minutes après la tentative.</p>
      {serverState.review_body && <details><summary>Voir le texte de la demande à vérifier</summary><p className="reply-review-body">{serverState.review_body}</p></details>}
      <label htmlFor="reply-review-note">Comment avez-vous vérifié ? (10 caractères minimum)</label>
      <textarea id="reply-review-note" value={reviewNote} onChange={event=>setReviewNote(event.target.value)} maxLength={500} placeholder="Décrivez votre vérification…"/>
      <div className="reply-review-actions"><button className="reply-secondary" type="button" disabled={busy || reviewNote.trim().length < 10} onClick={()=>reviewUnknown('confirmed_sent')}>Confirmer : envoyé</button><button className="reply-secondary" type="button" disabled={busy || reviewNote.trim().length < 10} onClick={()=>reviewUnknown('confirmed_not_sent')}>Confirmer : non envoyé</button></div>
    </div>}
  </section>;
}
