// Real PostgreSQL SQL/PLpgSQL via isolated PGlite, not a hosted/Auth end-to-end test.
// PGlite has a single connection: concurrency must ALSO pass the native runner.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { NativeDb, schemaFixture } from './security-db.mjs';
const modulePath = process.env.SETT_QA_PGLITE_MODULE || process.env.SETT_TEST_PGLITE_MODULE;
if (!modulePath && process.env.SETT_TEST_NATIVE_POSTGRES !== '1') throw Error('Set isolated PGlite module or SETT_TEST_NATIVE_POSTGRES=1 with dedicated loopback PG env');
const db = process.env.SETT_TEST_NATIVE_POSTGRES === '1' ? new NativeDb() : new (await import(pathToFileURL(modulePath).href)).PGlite();
const migration = readFileSync(new URL('../../migrations/20261111010740_serialize_team_credential_updates_with_role_changes.sql',import.meta.url),'utf8');
const actor='10000000-0000-4000-8000-000000000001',target='10000000-0000-4000-8000-000000000002',master='10000000-0000-4000-8000-000000000003';
const company='20000000-0000-4000-8000-000000000001',other='20000000-0000-4000-8000-000000000002';
const q = async (sql,params=[]) => (await db.query(sql,params)).rows;
before(async()=>{
 // Only these fixtures in the allowlisted, dedicated test DB are reset.
 await db.exec(`drop schema if exists team_credentials_private cascade;
 drop schema if exists auth cascade;
 drop function if exists public.service_team_credential_guard_ready();
 drop function if exists public.service_company_feature_allowed(uuid,text);
 drop table if exists public.user_roles,public.company_members,public.features;`);
 await db.exec(schemaFixture);
 await db.exec(migration);
});
after(()=>db.close());
beforeEach(async()=>{
 await db.exec(`truncate auth.users,public.user_roles,public.company_members,public.features;
 insert into auth.users(id,email,encrypted_password,raw_app_meta_data) values
 ('${actor}','admin@example.invalid','initial','{}'),('${target}','target@example.invalid','initial','{"retained":true}'),('${master}','master@example.invalid','initial','{}');
 insert into public.user_roles values('${actor}','admin'),('${target}','trainer'),('${master}','master');
 insert into public.company_members values('${actor}','${company}'),('${target}','${company}');
 insert into public.features values('${company}',true);`);
});
async function change(field,who=actor,marker=true) {
 return db.transaction(async tx=>{
  // Same separate writes that the recovered GoTrue admin transaction performs.
  await tx.query(`update auth.users set ${field}=$1 where id=$2`,[field==='email'?'changed@example.invalid':'changed',target]);
  if(marker)await tx.query(`update auth.users set raw_app_meta_data=raw_app_meta_data || jsonb_build_object('sett_team_credential_actor',$1::text) where id=$2`,[who,target]);
 });
}
const account=async()=> (await q('select email,encrypted_password,raw_app_meta_data from auth.users where id=$1',[target]))[0];
test('guard readiness, service-only ACL and private functions',async()=>{
 assert.equal((await q('select public.service_team_credential_guard_ready() as ready'))[0].ready,true);
 for(const role of ['anon','authenticated']){
  assert.equal((await q(`select has_function_privilege('${role}','public.service_team_credential_guard_ready()','EXECUTE') as allowed`))[0].allowed,false);
  assert.equal((await q(`select has_schema_privilege('${role}','team_credentials_private','USAGE') as allowed`))[0].allowed,false);
 }
 assert.equal((await q(`select has_function_privilege('service_role','public.service_team_credential_guard_ready()','EXECUTE') as allowed`))[0].allowed,true);
 for(const fn of ['lock_master_promotion','validate_credential_update'])assert.equal((await q(`select has_function_privilege('service_role','team_credentials_private.${fn}()','EXECUTE') as allowed`))[0].allowed,false);
});
for(const field of ['email','encrypted_password']){
 test(`${field}: normal admin commits, marker removed, unrelated metadata preserved`,async()=>{
  await change(field);const a=await account();assert.deepEqual(a.raw_app_meta_data,{retained:true});
  assert.equal(a[field],field==='email'?'changed@example.invalid':'changed');
 });
 test(`${field}: promotion committed after Edge check causes full credential rollback`,async()=>{
  // Edge check happened before this insert. The actual DB guard sees current roles.
  await db.query('insert into public.user_roles values($1,\'master\')',[target]);
  const before=await account();await assert.rejects(change(field),/Master credentials require a master actor/);
  assert.deepEqual(await account(),before);
 });
 test(`${field}: authorized master can update another master`,async()=>{
  await db.query('insert into public.user_roles values($1,\'master\')',[target]);
  await change(field,master);assert.deepEqual((await account()).raw_app_meta_data,{retained:true});
 });
 test(`${field}: wrong tenant and revoked admin fail at commit`,async()=>{
  await db.query('update public.company_members set company_id=$1 where user_id=$2',[other,target]);
  const before=await account();await assert.rejects(change(field),/tenant is no longer authorized/);assert.deepEqual(await account(),before);
  await db.query('delete from public.user_roles where user_id=$1',[actor]);
  await assert.rejects(change(field),/actor is no longer authorized/);
 });
 test(`${field}: disabled team feature denies writes`,async()=>{
  await db.exec('update public.features set enabled=false');
  const before=await account();await assert.rejects(change(field),/tenant is no longer authorized/);assert.deepEqual(await account(),before);
 });
 test(`${field}: unmarked self-service retains existing contract`,async()=>{
  await db.query('insert into public.user_roles values($1,\'master\')',[target]);
  await change(field,actor,false);assert.equal((await account())[field],field==='email'?'changed@example.invalid':'changed');
 });
}
test('marker validation includes metadata-only writes and malformed/missing actor',async()=>{
 const before=await account();
 for(const value of [null,'not-a-uuid']){
  await assert.rejects(db.transaction(tx=>tx.query(`update auth.users set raw_app_meta_data=raw_app_meta_data || jsonb_build_object('sett_team_credential_actor',$1::text) where id=$2`,[value,target])),/Invalid team credential actor|invalid input syntax/);
  assert.deepEqual(await account(),before);
 }
 await db.query('insert into public.user_roles values($1,\'master\')',[target]);
 await assert.rejects(db.transaction(tx=>tx.query(`update auth.users set raw_app_meta_data=raw_app_meta_data || jsonb_build_object('sett_team_credential_actor',$1::text) where id=$2`,[actor,target])),/Master credentials/);
});
test('disabled validation or promotion trigger is not ready',async()=>{
 for(const [table,trigger]of [['auth.users','validate_team_credential_update'],['public.user_roles','serialize_master_promotion']]){
  await db.exec(`alter table ${table} disable trigger ${trigger}`);
  assert.equal((await q('select public.service_team_credential_guard_ready() as ready'))[0].ready,false);
  await db.exec(`alter table ${table} enable trigger ${trigger}`);
 }
});
