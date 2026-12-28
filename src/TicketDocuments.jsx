import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Paperclip, Download} from 'lucide-react';
import {supabase} from './supabase';
import {safeDocumentName, documentName, documentProblem} from './ticket-documents.mjs';

export default function TicketDocuments({ticketId, demo, canUpload = true}) {
  const [files,setFiles]=useState([]), [loading,setLoading]=useState(false), [busy,setBusy]=useState(false), [error,setError]=useState('');
  const input=useRef(null);
  const load=useCallback(async()=>{
    setLoading(true);setError('');
    try {
      const items=[];
      for(let offset=0;;offset+=1000){
        const {data,error}=await supabase.storage.from('ticket-documents').list(ticketId,{limit:1000,offset,sortBy:{column:'name',order:'asc'}});
        if(error)throw error;
        items.push(...(data||[]).filter(f=>f.id && f.name));
        if(!data || data.length<1000)break;
      }
      setFiles(items);
    } catch {setError('Documents indisponibles. Vérifiez la configuration ou vos droits.');}
    finally {setLoading(false);}
  },[ticketId]);
  useEffect(()=>{if(!demo)load()},[demo,load]);
  const upload=async event=>{
    const file=event.target.files?.[0];event.target.value='';
    const problem=documentProblem(file);if(problem){setError(problem);return;}
    setError('');setBusy(true);
    try {
      const path=`${ticketId}/${crypto.randomUUID()}--${safeDocumentName(file.name)}`;
      const {error}=await supabase.storage.from('ticket-documents').upload(path,file,{contentType:'application/octet-stream',upsert:false});
      if(error) throw error;
      await load();
    } catch {setError('Ajout impossible. Vérifiez vos droits et réessayez.');}
    finally {setBusy(false);}
  };
  const download=async item=>{
    setBusy(true);setError('');
    try {
      const {data,error}=await supabase.storage.from('ticket-documents').download(`${ticketId}/${item.name}`);
      if(error)throw error;
      const url=URL.createObjectURL(data), a=document.createElement('a');
      a.href=url;a.download=documentName(item.name);document.body.appendChild(a);a.click();a.remove();
      setTimeout(()=>URL.revokeObjectURL(url),60000);
    } catch {setError('Téléchargement impossible. Vérifiez vos droits et réessayez.');}
    finally {setBusy(false);}
  };
  return <section className="ticket-documents" aria-label="Documents internes">
    <h3><Paperclip size={16}/> Documents internes</h3>
    <p>Visibles uniquement par les administrateurs et le responsable actuel. Aucun document n’est envoyé par e-mail. Les limites de stockage du service s’appliquent.</p>
    {demo ? <p>Ajout de documents indisponible en mode démonstration.</p> : <>
      {error&&<p role="alert" className="document-error">{error}</p>}
      {loading?<p>Chargement des documents…</p>:files.length?<ul>{files.map(f=><li key={f.name}><span>{documentName(f.name)}</span><button type="button" onClick={()=>download(f)} disabled={busy}><Download size={14}/> Télécharger</button></li>)}</ul>:<p>Aucun document ajouté.</p>}
      {canUpload ? <input ref={input} type="file" onChange={upload} disabled={busy} aria-label="Choisir un document interne"/> : <p>Ajout indisponible tant que le ticket est fermé.</p>}
      <small>Les noms de fichiers sont simplifiés. N’ouvrez que des documents de confiance.</small>
    </>}
  </section>;
}
