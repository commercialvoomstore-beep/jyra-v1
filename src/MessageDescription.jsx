import React, {useState} from 'react';
import {compactMessageSpacing} from './message-format.mjs';

export default function MessageDescription({body}) {
  const [showOriginal, setShowOriginal] = useState(false);
  const original = typeof body === 'string' ? body : '';
  const normalized = original.replace(/\r\n?/g, '\n');
  const compact = compactMessageSpacing(original);
  const hasExtraSpacing = normalized !== compact;
  return <div className="message-description">
    <div className="message-description-heading">
      <span>Description</span>
      {hasExtraSpacing && <button type="button" onClick={()=>setShowOriginal(value=>!value)}>
        {showOriginal ? 'Réduire les espaces' : 'Voir la mise en forme d’origine'}
      </button>}
    </div>
    <p>{showOriginal ? normalized : compact}</p>
  </div>;
}
