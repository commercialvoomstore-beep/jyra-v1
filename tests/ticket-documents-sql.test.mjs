import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

test('politiques des documents : responsable actuel et admin actifs seulement', {timeout:30000}, async()=>{
  const db=new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth; create schema storage;
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      create table public.profiles (id uuid primary key, active boolean, role text);
      create table public.tickets (id uuid primary key, assignee_id uuid);
      create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
      create table storage.objects (bucket_id text, name text);
      alter table storage.objects enable row level security;
      grant usage on schema storage to authenticated;
      grant select,insert,update,delete on storage.objects to authenticated;
    `);
    await db.exec(await readFile(new URL('../supabase/migrations/20261228000000_internal_ticket_documents.sql',import.meta.url),'utf8'));
    const admin='00000000-0000-4000-8000-000000000001', a='00000000-0000-4000-8000-000000000002', b='00000000-0000-4000-8000-000000000003', ticket='00000000-0000-4000-8000-000000000004';
    const path=`${ticket}/00000000-0000-4000-8000-000000000005--facture.pdf`;
    await db.query("insert into public.profiles values ($1,true,'admin'),($2,true,'collaborator'),($3,true,'collaborator')",[admin,a,b]);
    await db.query('insert into public.tickets values($1,$2)',[ticket,a]);
    await db.exec('set role authenticated');
    const actor=async id=>db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);
    await actor(a);
    await db.query("insert into storage.objects values ('ticket-documents',$1)",[path]);
    assert.equal((await db.query('select * from storage.objects')).rows.length,1);
    await assert.rejects(()=>db.query("insert into storage.objects values ('ticket-documents',$1)",[`${ticket}/../secret`]),/row-level security/);
    assert.equal((await db.query('delete from storage.objects')).affectedRows,0);
    await actor(b);
    assert.equal((await db.query('select * from storage.objects')).rows.length,0);
    await assert.rejects(()=>db.query("insert into storage.objects values ('ticket-documents',$1)",[path]),/row-level security/);
    await actor(admin);
    assert.equal((await db.query('select * from storage.objects')).rows.length,1);
    await db.exec('reset role');
    await db.query('update public.tickets set assignee_id=$1 where id=$2',[b,ticket]);
    await db.exec('set role authenticated');
    await actor(a);assert.equal((await db.query('select * from storage.objects')).rows.length,0);
    await actor(b);assert.equal((await db.query('select * from storage.objects')).rows.length,1);
    await db.exec('reset role');
    await db.query('update public.profiles set active=false where id=$1',[admin]);
    await db.exec('set role authenticated');await actor(admin);
    assert.equal((await db.query('select * from storage.objects')).rows.length,0);
    await db.exec('reset role');
    const bucket=(await db.query('select public,file_size_limit from storage.buckets')).rows[0];
    assert.equal(bucket.public,false);assert.equal(bucket.file_size_limit,null);
  } finally {await db.close();}
});
