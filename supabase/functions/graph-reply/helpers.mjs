const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function validateReplyRequest(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const {request_id, ticket_id, body} = input;
  if (typeof request_id !== 'string' || !uuidPattern.test(request_id) || typeof ticket_id !== 'string' || !uuidPattern.test(ticket_id)) return null;
  if (typeof body !== 'string' || !body.trim() || body.trim().length > 20000) return null;
  return {request_id, ticket_id, body: body.trim()};
}

export function matchesExpectedSender(message, recipient) {
  const normalize = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
  const expected = normalize(recipient);
  if (!expected || normalize(message?.from?.emailAddress?.address) !== expected) return false;
  const replyTo = message?.replyTo;
  if (replyTo === null) return true;
  if (replyTo === undefined) return false;
  if (!Array.isArray(replyTo)) return false;
  return replyTo.length === 0 || (replyTo.length === 1 && normalize(replyTo[0]?.emailAddress?.address) === expected);
}
