import React, {useMemo, useState} from 'react';
import {compactMessageSpacing} from './message-format.mjs';
import {sanitizeEmailHtml} from './sanitize-email.mjs';

export default function MessageDescription({body, bodyHtml}) {
  const [showOriginal, setShowOriginal] = useState(false);
  const [showPlain, setShowPlain] = useState(false);
  const original = typeof body === 'string' ? body : '';
  const normalized = original.replace(/\r\n?/g, '\n');
  const compact = compactMessageSpacing(original);
  const hasExtraSpacing = normalized !== compact;
  const safeHtml = useMemo(() => sanitizeEmailHtml(bodyHtml), [bodyHtml]);
  const showRich = Boolean(safeHtml.trim()) && !showPlain;
  return <div className="message-description">
    <div className="message-description-heading">
      <span>Description</span>
      <div className="message-description-actions">
        {safeHtml.trim() && <button type="button" onClick={()=>setShowPlain(value=>!value)}>{showPlain ? 'Voir la mise en page' : 'Voir en texte brut'}</button>}
        {!showRich && hasExtraSpacing && <button type="button" onClick={()=>setShowOriginal(value=>!value)}>
          {showOriginal ? 'Réduire les espaces' : 'Voir la mise en forme d’origine'}
        </button>}
      </div>
    </div>
    {showRich ? <><div className="email-rich" dangerouslySetInnerHTML={{__html:safeHtml}}/><small className="email-rich-notice">Images, liens et styles externes désactivés par sécurité. Le texte brut reste disponible.</small></>
      : <p>{showOriginal ? normalized : compact}</p>}
  </div>;
}
