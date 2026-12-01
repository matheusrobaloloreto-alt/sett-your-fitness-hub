// Requires the SQL regression suite to initialize the dedicated local database.
// Native multi-connection lock tests. No PGlite, external Auth or hosted backend.
import {test,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {NativeDb,session} from './security-db.mjs';
const db=new NativeDb();
const actor='10000000-0000-4000-8000-000000000001',target='10000000-0000-4000-8000-000000000002';
const company='20000000-0000-4000-8000-000000000001';
beforeEach(async()=>{
 assert.equal((await db.query('select public.service_team_credential_guard_ready() as ready')).rows[0].ready,true,'Run native SQL suite first');
 await db.exec(`truncate auth.users,public.user_roles,public.company_members,public.features;
 insert into auth.users(id,email,encrypted_password,raw_app_meta_data) values('${actor}','admin@example.invalid','initial','{}'),('${target}','target@example.invalid','initial','{"retained":true}');
 insert into public.user_roles values('${actor}','admin'),('${target}','trainer');
 insert into public.company_members values('${actor}','${company}'),('${target}','${company}');insert into public.features values('${company}',true);`);
});
const update=field=>`update auth.users set ${field}='${field==='email'?'changed@example.invalid':'changed'}' where id='${target}';
update auth.users set raw_app_meta_data=raw_app_meta_data || '{"sett_team_credential_actor":"${actor}"}'::jsonb where id='${target}';`;
const promote=`insert into public.user_roles values('${target}','master');`;
const account=async()=> (await db.query(`select email,encrypted_password,raw_app_meta_data from auth.users where id='${target}'`)).rows[0];
async function until(predicate,message){
 for(let i=0;i<120;i++){if(await predicate())return;await delay(25);}throw Error(message);
}
const marker=(s,m)=>until(()=>s.stdout.includes(m),`Session did not reach ${m}`);
const blocked=app=>until(async()=> (await db.query(`select exists(select from pg_stat_activity where application_name=$1 and wait_event_type='Lock') as blocked`,[app])).rows[0].blocked,`No observed native lock wait for ${app}`);
const result=p=>p.then(value=>({value}),error=>({error}));
function stop(s){if(s&&s.child.exitCode===null){s.child.stdin.end('rollback;');}}
for(const field of ['email','encrypted_password']){
 test(`${field}: promotion holds account; delayed Auth transaction blocks then rolls back`,{timeout:15000},async()=>{
  const original=await account();let promotion,auth;
  try{
   promotion=session(undefined,'sett-team-promotion-first');const promoted=result(promotion.done);
   promotion.child.stdin.write(`begin;set local statement_timeout='8s';${promote}select 'promotion-held';\n`);
   await marker(promotion,'promotion-held');
   auth=session(`begin;set local statement_timeout='8s';${update(field)}commit;`,'sett-team-auth-delayed');const written=result(auth.done);
   await blocked('sett-team-auth-delayed');
   promotion.child.stdin.end('commit;');assert.ifError((await promoted).error);
   assert.match((await written).error?.message||'',/Master credentials require a master actor/);
   assert.deepEqual(await account(),original);
   assert.equal((await db.query(`select exists(select from public.user_roles where user_id='${target}' and role='master') as present`)).rows[0].present,true);
  }finally{stop(promotion);stop(auth);}
 });
 test(`${field}: Auth holds account; promotion waits until authorized credential commit`,{timeout:15000},async()=>{
  let auth,promotion;
  try{
   auth=session(undefined,'sett-team-auth-first');const written=result(auth.done);
   auth.child.stdin.write(`begin;set local statement_timeout='8s';${update(field)}select 'auth-held';\n`);await marker(auth,'auth-held');
   promotion=session(`begin;set local statement_timeout='8s';${promote}commit;`,'sett-team-promotion-delayed');const promoted=result(promotion.done);
   await blocked('sett-team-promotion-delayed');
   auth.child.stdin.end('commit;');assert.ifError((await written).error);assert.ifError((await promoted).error);
   const a=await account();assert.equal(a[field],field==='email'?'changed@example.invalid':'changed');assert.deepEqual(a.raw_app_meta_data,{retained:true});
   assert.equal((await db.query(`select exists(select from public.user_roles where user_id='${target}' and role='master') as present`)).rows[0].present,true);
  }finally{stop(auth);stop(promotion);}
 });
 test(`${field}: stale RR Auth snapshot rejects after committed promotion`,{timeout:15000},async()=>{
  const original=await account();let auth;
  try{
   auth=session(undefined,'sett-team-rr-auth');const written=result(auth.done);
   auth.child.stdin.write(`begin isolation level repeatable read;select count(*) from public.user_roles;select 'snapshot-ready';\n`);await marker(auth,'snapshot-ready');
   await db.exec(promote);auth.child.stdin.end(`${update(field)}commit;`);
   assert.match((await written).error?.message||'',/could not serialize access due to concurrent update/);assert.deepEqual(await account(),original);
  }finally{stop(auth);}
 });
 test(`${field}: stale RR promotion snapshot rejects after credential commit`,{timeout:15000},async()=>{
  let promotion;
  try{
   promotion=session(undefined,'sett-team-rr-promotion');const promoted=result(promotion.done);
   promotion.child.stdin.write(`begin isolation level repeatable read;select count(*) from public.user_roles;select 'snapshot-ready';\n`);await marker(promotion,'snapshot-ready');
   await db.exec(`begin;${update(field)}commit;`);promotion.child.stdin.end(`${promote}commit;`);
   assert.match((await promoted).error?.message||'',/could not serialize access due to concurrent update/);
   assert.equal((await account())[field],field==='email'?'changed@example.invalid':'changed');
   assert.equal((await db.query(`select exists(select from public.user_roles where user_id='${target}' and role='master') as present`)).rows[0].present,false);
  }finally{stop(promotion);}
 });
}
test('baseline without validation reproduces post-promotion credential overwrite',async()=>{
 await db.exec('alter table auth.users disable trigger validate_team_credential_update;');
 try{
  await db.exec(promote);await db.exec(`begin;${update('email')}${update('encrypted_password')}commit;`);
  const a=await account();assert.equal(a.email,'changed@example.invalid');assert.equal(a.encrypted_password,'changed');
 }finally{await db.exec('alter table auth.users enable trigger validate_team_credential_update;');}
});
