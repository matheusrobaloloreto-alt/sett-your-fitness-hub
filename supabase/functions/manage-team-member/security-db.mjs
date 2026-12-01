// Optional local PostgreSQL adapter. Only the explicitly dedicated loopback QA DB
// is permitted; never imports .env or contacts a hosted/project database.
import { spawn } from 'node:child_process';
const literal = value => value === null ? 'NULL' : `'${String(value).replaceAll("'","''")}'`;
export const bind = (sql, params=[]) => sql.replace(/\$(\d+)\b/g,(_,n)=>literal(params[Number(n)-1]));
export function nativeConfig() {
 const env={...process.env};
 if(env.PGHOST!=='127.0.0.1'||env.PGPORT!=='57679'||env.PGUSER!=='sett_qa'||env.PGDATABASE!=='sett_master_round8')throw Error('Native tests require the explicitly dedicated local sett_master_round8 DB on 127.0.0.1:57679');
 delete env.PGPASSWORD;delete env.PGSERVICE;delete env.PGSERVICEFILE;
 return { env, binary:env.PSQL||'/usr/local/opt/libpq/bin/psql' };
}
export function session(sql,application='sett-team-qa'){
 const {env,binary}=nativeConfig();
 const child=spawn(binary,['-X','-w','-qAt','-v','ON_ERROR_STOP=1'],{env:{...env,PGAPPNAME:application},stdio:['pipe','pipe','pipe']});
 let stdout='',stderr='';
 const done=new Promise((resolve,reject)=>{
  child.on('error',reject);child.stdout.on('data',b=>stdout+=b);child.stderr.on('data',b=>stderr+=b);
  child.on('close',code=>code?reject(Error(stderr)):resolve(stdout.trim()));
 });
 // Leave stdin open when no initial SQL supplied, for deterministic barriers.
 if(sql!==undefined)child.stdin.end(sql);
 return {child,done,get stdout(){return stdout;}};
}
export class NativeDb {
 async exec(sql){await session(sql).done;}
 async query(sql,params=[]){
  const statement=bind(sql,params).trim().replace(/;$/,'');
  const select=/^select\s/i.test(statement);
  const result=await session(select?`select coalesce(json_agg(row_to_json(qa_result)), '[]'::json) from (${statement}) qa_result;`:statement+';').done;
  return {rows:select?JSON.parse(result):[]};
 }
 async transaction(fn){
  const statements=[];
  const result=await fn({query:async(sql,params=[])=>{statements.push(bind(sql,params));return{rows:[]};}});
  await this.exec('begin;\n'+statements.join(';\n')+';\ncommit;');return result;
 }
 async close(){}
}
export const schemaFixture=`do $$ begin create role anon; exception when duplicate_object then null; end $$;
 do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
 do $$ begin create role service_role; exception when duplicate_object then null; end $$;
 create schema auth;
 create table auth.users(id uuid primary key,email text unique,encrypted_password text,raw_app_meta_data jsonb,updated_at timestamptz default now());
 create table public.user_roles(user_id uuid,role text,unique(user_id,role));
 create table public.company_members(user_id uuid unique,company_id uuid);
 create table public.features(company_id uuid primary key,enabled boolean);
 create function public.service_company_feature_allowed(_company_id uuid,_feature text) returns boolean language sql as $$ select enabled from public.features where company_id=_company_id $$;`;
