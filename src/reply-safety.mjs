export const BLOCKING_REPLY_STATUSES = new Set(['pending', 'sending', 'unknown']);
const TERMINAL_REPLY_STATUSES = new Set(['accepted', 'failed', 'reviewed_sent', 'reviewed_not_sent']);

// A local unanswered request must not be cleared by the result of a different request.
export function localRequestResolved(serverState, localRequestId) {
  if (!localRequestId) return false;
  const direct = serverState?.request_id === localRequestId && TERMINAL_REPLY_STATUSES.has(serverState.status);
  const tracked = serverState?.tracked_request_id === localRequestId && TERMINAL_REPLY_STATUSES.has(serverState.tracked_status);
  return Boolean(direct || tracked);
}

export function replyIsBlocked(serverState, localRequestId) {
  if (BLOCKING_REPLY_STATUSES.has(serverState?.status)) return true;
  return Boolean(localRequestId && !localRequestResolved(serverState, localRequestId));
}

export function replyStatusText(serverState, localRequestId) {
  if (replyIsBlocked(serverState, localRequestId)) return 'Une réponse est en cours ou son résultat est incertain. Ne la renvoyez pas ; contactez un administrateur pour vérification.';
  if (serverState?.status === 'accepted') return 'Dernière réponse acceptée par Microsoft Graph. Cela ne confirme pas sa réception par le client.';
  if (serverState?.status === 'reviewed_sent') return 'Un administrateur a confirmé manuellement que la réponse a été envoyée.';
  if (serverState?.status === 'reviewed_not_sent') return 'Un administrateur a confirmé manuellement que la réponse n’a pas été envoyée.';
  if (serverState?.status === 'failed') return 'La dernière tentative a échoué avant l’envoi. Vérifiez la configuration avant de réessayer.';
  return '';
}
