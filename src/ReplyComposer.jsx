import React, {useState} from 'react';
import {Mail, Send} from 'lucide-react';

// The editor is intentionally local-only until a secure sending service exists.
export default function ReplyComposer({ticket}) {
  const [body, setBody] = useState('');
  return <section className="reply-composer" aria-labelledby="reply-heading">
    <h3 id="reply-heading"><Mail size={16}/> Répondre par e-mail</h3>
    <div className="reply-addresses">
      <p><span>Depuis</span><b>{ticket.recipient || 'Adresse de réception indisponible'}</b></p>
      <p><span>Client</span><b>{ticket.email || 'Adresse du client indisponible'}</b></p>
    </div>
    <label htmlFor="reply-body">Votre réponse</label>
    <textarea id="reply-body" value={body} onChange={event => setBody(event.target.value)} placeholder="Rédigez votre réponse…" maxLength={20000}/>
    <p className="reply-warning" role="status">L’envoi d’e-mails n’est pas encore disponible. Ce brouillon reste dans cette fenêtre et sera perdu à sa fermeture.</p>
    <button type="button" disabled title="L’envoi sécurisé n’est pas encore configuré"><Send size={14}/> Envoyer la réponse</button>
  </section>;
}
