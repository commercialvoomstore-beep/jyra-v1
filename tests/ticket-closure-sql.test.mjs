import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';

test('fermeture, droits, documents et réception Graph simulés en SQL', {timeout:30000}, async()=>{
 const db=new PGlite();
 try {
  await db.exec(`create role anon; create role authenticated; create role service_role;
   create schema auth; create table auth.users(id uuid primary key,email text);
   create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
   create schema storage; create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint);
   create table storage.objects(bucket_id text,name text); alter table storage.objects enable row level security;
   grant usage on schema storage to authenticated; grant select,insert on storage.objects to authenticated;`);
  for(const name of ['20261217000000_ticket_foundations.sql','20261218000000_graph_inbound.sql','20261219000000_graph_multiple_mailboxes.sql','20261220000000_graph_new_messages_only.sql','20261222000000_restrict_collaborator_tickets.sql','20261224000000_admin_only_ticket_assignments.sql','20261228000000_internal_ticket_documents.sql','20261229000000_ticket_closure_lock.sql','20261230000000_graph_rich_messages.sql']){
   let sql=await readFile(new URL('../supabase/migrations/'+name,import.meta.url),'utf8');
   sql=sql.replace('create extension if not exists pgcrypto;','-- gen_random_uuid builtin in isolated test');
   await db.exec(sql);
  }
  const admin=randomUUID(),responsible=randomUUID(),other=randomUUID(),token=randomUUID();
  await db.query("insert into auth.users values($1,'admin@example.test'),($2,'a@example.test'),($3,'b@example.test')",[admin,responsible,other]);
  await db.query("insert into public.profiles(id,display_name,role,active) values($1,'Admin','admin',true),($2,'A','collaborator',true),($3,'B','collaborator',true)",[admin,responsible,other]);
  const t=(await db.query("insert into public.tickets(subject,sender_email,recipient_address,category_id,assignee_id) select 'Test','client@example.test',address,category_id,$1 from public.monitored_aliases where address='contact@voomstore.ci' returning id,category_id",[responsible])).rows[0];
  const path=`${t.id}/${randomUUID()}--document.pdf`;
  const actor=id=>db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);
  await db.exec('set role authenticated');await actor(responsible);
  await db.query('select public.add_internal_note($1,$2)',[t.id,'Note avant fermeture']);
  await db.query("insert into storage.objects values('ticket-documents',$1)",[path]);
  await db.query("select public.update_ticket_details($1,'Fermé','Normale',$2)",[t.id,t.category_id]);
  await assert.rejects(()=>db.query('select public.add_internal_note($1,$2)',[t.id,'Note interdite']),/Ticket fermé/);
  await assert.rejects(()=>db.query("select public.update_ticket_details($1,'En cours','Normale',$2)",[t.id,t.category_id]),/Ticket fermé/);
  await assert.rejects(()=>db.query("insert into storage.objects values('ticket-documents',$1)",[`${t.id}/${randomUUID()}--autre.pdf`]),/row-level security/);
  assert.equal((await db.query('select * from storage.objects')).rows.length,1);
  await actor(other);await assert.rejects(()=>db.query('select public.reopen_ticket($1)',[t.id]),/Réouverture non autorisée/);
  await db.exec('reset role');await db.query('update public.profiles set active=false where id=$1',[responsible]);
  await db.exec('set role authenticated');await actor(responsible);
  await assert.rejects(()=>db.query('select public.reopen_ticket($1)',[t.id]),/Accès refusé/);
  await db.exec('reset role');await db.query('update public.profiles set active=true where id=$1',[responsible]);await db.exec('set role authenticated');
  await actor(admin);await assert.rejects(()=>db.query('select public.assign_ticket($1,$2)',[t.id,other]),/Ticket fermé/);
  await db.query('select public.reopen_ticket($1)',[t.id]);
  await db.query("select public.update_ticket_details($1,'Fermé','Normale',$2)",[t.id,t.category_id]);
  await db.exec('reset role');
  await db.query("update public.graph_mailbox_state set lease_token=$1,lease_until=now()+interval '5 minutes',import_after=now()-interval '1 day' where mailbox='contact@voomstore.ci'",[token]);
  await db.query("insert into public.graph_mailbox_conversations values('contact@voomstore.ci','test-conversation',$1)",[t.id]);
  const result=await db.query("select public.graph_mailbox_import('contact@voomstore.ci',$1,'fake-graph','test-conversation','client@example.test','Client','Sujet','Nouveau message',now(),false) as result",[token]);
  assert.equal(result.rows[0].result,'imported');
  assert.equal((await db.query('select status from public.tickets where id=$1',[t.id])).rows[0].status,'Fermé');
  assert.equal((await db.query("select count(*)::int as n from public.ticket_messages where ticket_id=$1 and kind='incoming'",[t.id])).rows[0].n,1);
  const html='<table><tr><td>Test</td></tr></table>';
  const rich=await db.query("select public.graph_mailbox_import_rich('contact@voomstore.ci',$1,'fake-rich','test-conversation','client@example.test','Client','Sujet','Texte',now(),false,$2) as result",[token,html]);
  assert.equal(rich.rows[0].result,'imported');
  const richMessage=await db.query("select body,body_html from public.ticket_messages where ticket_id=$1 and body='Texte'",[t.id]);
  assert.deepEqual(richMessage.rows[0],{body:'Texte',body_html:html});
  assert.equal((await db.query('select status from public.tickets where id=$1',[t.id])).rows[0].status,'Fermé');
  const duplicate=await db.query("select public.graph_mailbox_import_rich('contact@voomstore.ci',$1,'fake-rich','test-conversation','client@example.test','Client','Sujet','Texte',now(),false,$2) as result",[token,html]);
  assert.equal(duplicate.rows[0].result,'duplicate');
  assert.equal((await db.query("select count(*)::int as n from public.ticket_messages where ticket_id=$1 and body='Texte'",[t.id])).rows[0].n,1);
  await assert.rejects(()=>db.query("select public.graph_mailbox_import_rich('contact@voomstore.ci',$1,'fake-oversize','test-conversation','client@example.test','Client','Sujet','Texte',now(),false,$2)",[token,'é'.repeat(524289)]),/Message HTML too large/);
  assert.equal((await db.query("select has_function_privilege('authenticated','public.graph_mailbox_import_rich(text,uuid,text,text,text,text,text,text,timestamptz,boolean,text)','EXECUTE') as allowed")).rows[0].allowed,false);
  await db.exec('set role authenticated');await actor(responsible);
  await db.query('select public.reopen_ticket($1)',[t.id]);
  await db.query('select public.add_internal_note($1,$2)',[t.id,'Note après réouverture']);
  await db.query("insert into storage.objects values('ticket-documents',$1)",[`${t.id}/${randomUUID()}--apres.pdf`]);
  await db.exec('reset role');
  assert.equal((await db.query("select count(*)::int as n from public.ticket_events where ticket_id=$1 and event_type='status' and old_value='Fermé' and new_value='En cours'",[t.id])).rows[0].n,2);
 } finally {await db.close()}
});
