import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
test('isolated PostgreSQL-compatible reply authorization and uncertainty scenarios', {timeout:30000}, async () => {
const db=new PGlite();
try {
await db.exec(`create role anon; create role authenticated; create role service_role;
create schema auth; create table auth.users(id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;`);
for (const name of ['20261217000000_ticket_foundations.sql','20261218000000_graph_inbound.sql','20261219000000_graph_multiple_mailboxes.sql','20261220000000_graph_new_messages_only.sql','20261226000000_graph_reply_jobs.sql','20261227000000_graph_reply_safety.sql']) {
  let sql=await readFile(new URL('../supabase/migrations/'+name, import.meta.url),'utf8');
  sql=sql.replace('create extension if not exists pgcrypto;', '-- builtin gen_random_uuid used in this isolated test');
  await db.exec(sql);
}
const admin=randomUUID(), a=randomUUID(), b=randomUUID();
await db.query(`insert into auth.users(id,email) values($1,'admin@example.test'),($2,'a@example.test'),($3,'b@example.test')`,[admin,a,b]);
await db.query(`insert into public.profiles(id,display_name,role,active) values($1,'Admin','admin',true),($2,'A','collaborator',true),($3,'B','collaborator',true)`,[admin,a,b]);
const ticket=(await db.query(`insert into public.tickets(subject,sender_email,recipient_address,category_id,assignee_id) select 'test','client@example.test',address,category_id,$1 from public.monitored_aliases where address='contact@voomstore.ci' returning id`,[a])).rows[0].id;
await db.query(`insert into public.graph_mailbox_imports(mailbox,graph_id,ticket_id) values('contact@voomstore.ci','graph-test',$1)`,[ticket]);
const actor=async id=>db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[id]);
const call=async (q,p=[]) => (await db.query(q,p)).rows[0];
const prepare=async (rid,body='Salut')=>call('select public.graph_reply_prepare($1,$2,$3) as value',[rid,ticket,body]);
await actor(a);
const id1=randomUUID();assert.equal((await prepare(id1)).value,'pending');
await assert.rejects(()=>prepare(randomUUID()),/Previous reply requires review/);
assert.equal((await prepare(id1)).value,'pending');
await actor(b);await assert.rejects(()=>prepare(randomUUID()),/Not authorized/);
await assert.rejects(()=>call('select public.graph_reply_cancel_pending($1) as value',[id1]),/Not authorized/);
await actor(admin);assert.equal((await call('select public.graph_reply_cancel_pending($1) as value',[id1])).value,true);
await actor(a);
const abandoned=randomUUID();assert.equal((await call('select public.graph_reply_abandon_missing($1,$2) as value',[ticket,abandoned])).value,true);
assert.equal((await prepare(abandoned)).value,'failed');
assert.equal((await call('select public.graph_reply_ticket_state($1,$2) as value',[ticket,abandoned])).value.tracked_status,'failed');
const id2=randomUUID();assert.equal((await prepare(id2)).value,'pending');
assert.equal((await call('select public.graph_reply_claim($1,$2) as value',[id2,a])).value.mailbox,'contact@voomstore.ci');
assert.equal((await call('select public.graph_reply_claim($1,$2) as value',[id2,a])).value,null);
assert.equal((await call('select public.graph_reply_finish($1,$2) as value',[id2,'unknown'])).value,true);
await actor(a);
const collaboratorState=(await call('select public.graph_reply_ticket_state($1,$2) as value',[ticket,id2])).value;
assert.equal(collaboratorState.can_review,false);assert.equal(collaboratorState.review_body,null);
await actor(b);await assert.rejects(()=>call('select public.graph_reply_review_unknown($1,$2,$3) as value',[id2,'confirmed_sent','Vérification fictive']),/Not authorized/);
await actor(admin);
const adminState=(await call('select public.graph_reply_ticket_state($1,$2) as value',[ticket,id2])).value;
assert.equal(adminState.can_review,true);assert.equal(adminState.review_body,'Salut');
await assert.rejects(()=>call('select public.graph_reply_review_unknown($1,$2,$3) as value',[id2,'confirmed_sent','Vérification fictive']),/waiting period/);
await db.query("update public.graph_reply_jobs set finished_at=now()-interval '6 minutes' where request_id=$1",[id2]);
assert.equal((await call('select public.graph_reply_review_unknown($1,$2,$3) as value',[id2,'confirmed_sent','Vérification fictive'])).value,true);
assert.equal((await call('select count(*)::int as value from public.ticket_messages where ticket_id=$1 and kind=\'outgoing\'',[ticket])).value,1);
assert.equal((await call('select status::text as value from public.tickets where id=$1',[ticket])).value,'Nouveau');
assert.equal((await call('select public.graph_reply_review_unknown($1,$2,$3) as value',[id2,'confirmed_sent','Vérification fictive'])).value,false);
await actor(a);const id3=randomUUID();assert.equal((await prepare(id3)).value,'pending');
await db.query('update public.tickets set assignee_id=$1 where id=$2',[b,ticket]);
assert.equal((await call('select public.graph_reply_claim($1,$2) as value',[id3,a])).value,null);
assert.equal((await call('select status as value from public.graph_reply_jobs where request_id=$1',[id3])).value,'failed');
// Use the authenticated database role as well as simulated JWT subject.
await actor(b);
await db.exec('set role authenticated');
const id4=randomUUID();
assert.equal((await prepare(id4)).value,'pending');
await assert.rejects(()=>db.query('select * from public.graph_reply_jobs'),/permission denied/);
await assert.rejects(()=>call('select public.graph_reply_finish($1,$2) as value',[id4,'accepted']),/permission denied/);
await db.exec('reset role');
assert.equal((await call('select public.graph_reply_claim($1,$2) as value',[id4,b])).value.mailbox,'contact@voomstore.ci');
await actor(admin);
assert.equal((await call('select public.graph_reply_review_unknown($1,$2,$3) as value',[id4,'confirmed_not_sent','Vérification fictive'])).value,false);
assert.equal((await call('select public.graph_reply_finish($1,$2) as value',[id4,'unknown'])).value,true);
await db.query("update public.graph_reply_jobs set finished_at=now()-interval '6 minutes' where request_id=$1",[id4]);
assert.equal((await call('select public.graph_reply_review_unknown($1,$2,$3) as value',[id4,'confirmed_not_sent','Vérification fictive'])).value,true);
assert.equal((await call('select count(*)::int as value from public.ticket_messages where ticket_id=$1 and kind=\'outgoing\'',[ticket])).value,1);
await actor(b);
assert.equal((await prepare(randomUUID())).value,'pending');
const rights=await call(`select has_table_privilege('authenticated','public.graph_reply_jobs','SELECT') as table_read,
 has_function_privilege('authenticated','public.graph_reply_prepare(uuid,uuid,text)','EXECUTE') as prepare,
 has_function_privilege('authenticated','public.graph_reply_claim(uuid,uuid)','EXECUTE') as claim,
 has_function_privilege('authenticated','public.graph_reply_finish(uuid,text)','EXECUTE') as finish,
 has_function_privilege('anon','public.graph_reply_prepare(uuid,uuid,text)','EXECUTE') as anon_prepare`);
assert.deepEqual(rights,{table_read:false,prepare:true,claim:false,finish:false,anon_prepare:false});
} finally {await db.close();}
});
