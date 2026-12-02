// Isolated, opt-in PostgreSQL contracts. No external database discovery or access.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { IsolatedNativePostgres, nativeSqlRequested } from "./isolatedNativePostgresTestHelper";

const migration = "supabase/migrations/20261202163700_workout_feedback_explicit_resolution.sql";
it.skipIf(!nativeSqlRequested())("B3: SQL auth, tenant, normal reply, replay, historical review, immutable audit and large-history pending plan", async () => {
  const db = new IsolatedNativePostgres();
  try {
    await db.start();
    const management = readFileSync("supabase/migrations/20261014194335_company_staff_student_management.sql", "utf8").split("-- A departed")[0];
    const readAccess = readFileSync("supabase/migrations/20260922110000_trainer_company_student_read_access.sql", "utf8").split("-- These read-only")[0];
    db.sql(`
      create role anon; create role authenticated; create role service_role;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
      grant usage on schema auth to authenticated,anon; grant execute on function auth.uid() to authenticated,anon;
      create table auth.users(id uuid primary key);
      create type public.app_role as enum ('master','admin','coordinator','trainer','student');
      create table public.user_roles(user_id uuid,role public.app_role);
      create table public.company_members(user_id uuid, company_id uuid);
      create table public.students(id uuid primary key,company_id uuid,full_name text);
      create table public.profiles(user_id uuid,full_name text);
      create function public.has_role(_user_id uuid,_role public.app_role) returns boolean language sql stable security definer as $$select exists(select 1 from public.user_roles where user_id=_user_id and role=_role)$$;
      create table public.workout_feedback(id uuid primary key,company_id uuid not null,student_id uuid not null references public.students(id) on delete cascade,pain_areas jsonb default '[]',read_at timestamptz,created_at timestamptz default now());
      create table public.whatsapp_messages(id uuid primary key,company_id uuid,chat_id uuid,origin text,source text,is_from_me boolean,status text,message_id_external text);
      create table public.whatsapp_chats(id uuid primary key,company_id uuid,student_id uuid,instance_id uuid,remote_jid text);
      create table public.whatsapp_instances(id uuid primary key,company_id uuid);
    `);
    db.sql(readFileSync("supabase/migrations/20260718120000_harden_student_tenant_isolation.sql", "utf8").split("create or replace function public.is_student_company_staff")[0]);
    db.sql(management + readAccess);
    db.sql(readFileSync("supabase/migrations/20260824114442_workout_feedback_trainer_replies.sql", "utf8"));
    db.sql(readFileSync("supabase/migrations/20261109064607_workout_feedback_whatsapp_origin.sql", "utf8"));
    db.sql(`
      insert into auth.users select ('00000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid from generate_series(1,6) i;
      insert into user_roles values
        ('00000000-0000-0000-0000-000000000001','trainer'),('00000000-0000-0000-0000-000000000002','trainer'),
        ('00000000-0000-0000-0000-000000000003','student'),('00000000-0000-0000-0000-000000000004','coordinator');
      insert into company_members values
        ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000010'),
        ('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000020'),
        ('00000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000010'),
        ('00000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000010');
      insert into students values('00000000-0000-0000-0000-000000000100','00000000-0000-0000-0000-000000000010','Synthetic'),
        ('00000000-0000-0000-0000-000000000200','00000000-0000-0000-0000-000000000020','Other');
      insert into workout_feedback(id,company_id,student_id,pain_areas) select
        ('10000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid,'00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000100',
        case when i in(1,2,3,4) then '["joelho"]'::jsonb else '[]'::jsonb end from generate_series(1,6) i;
      -- Historical review exactly as allowed by the existing origin schema.
      insert into workout_feedback_whatsapp_origins(feedback_id,company_id,student_id,chat_id,instance_id,remote_jid,provider_message_id,needs_adjustment,reaction_attempted_at,reviewed_at,reviewed_by,reaction_provider_id)
      values('10000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000100',gen_random_uuid(),gen_random_uuid(),'5511999999999@s.whatsapp.net','historic',false,now(),now(),'00000000-0000-0000-0000-000000000001','historic-reaction'),
      ('10000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000100',gen_random_uuid(),gen_random_uuid(),'5511999999999@s.whatsapp.net','adjustment',true,null,null,null,null);
      create table public.b3_before as select * from public.workout_feedback_whatsapp_origins;
      grant select on public.workout_feedback,public.students to authenticated;
      alter table public.workout_feedback enable row level security;
      create policy staff_read on workout_feedback for select to authenticated using(public.is_company_staff(auth.uid(),company_id));
      alter table students enable row level security;
      create policy staff_read on students for select to authenticated using(public.is_company_staff(auth.uid(),company_id));
    `);
    db.sql(readFileSync(migration,"utf8"));
    const company = "00000000-0000-0000-0000-000000000010";
    const f = (n: number) => `10000000-0000-0000-0000-${String(n).padStart(12,"0")}`;
    const actor = (n: number) => `set test.actor='00000000-0000-0000-0000-${String(n).padStart(12,"0")}';`;
    const resolve = (n: number, reviewed = "true", note = "Revisei o treino e ajustei a amplitude.", tenant = company) =>
      `select public.resolve_workout_feedback('${tenant}','${f(n)}','${note}',${reviewed});`;
    db.sql(`create function public.b3_expect_error(q text, code text) returns void language plpgsql as $$begin begin execute q; exception when others then if sqlstate=code then return; end if; raise; end; raise exception 'Expected error %', code; end;$$;`);
    const rejects = (q: string, code: string) => `select public.b3_expect_error($q$${q}$q$,'${code}');`;
    const output = db.sql(`set role authenticated; ${actor(1)}
      select public.reply_to_workout_feedback('${f(1)}','Vou revisar o seu treino.');
      select public.reply_to_workout_feedback('${f(5)}','👍');
      do $$ begin assert (select count(*)=0 from workout_feedback_resolutions); end $$;
      ${rejects(resolve(1,"false"),"22023")}
      ${rejects(resolve(1,"true","👍"),"22023")}
      ${actor(2)} ${rejects(resolve(1),"42501")}
      ${actor(3)} ${rejects(resolve(1),"42501")}
      set test.actor=''; ${rejects(resolve(1),"42501")}
      ${actor(1)} ${rejects(resolve(1,"true",undefined,"00000000-0000-0000-0000-000000000020"),"42501")}
      ${rejects(resolve(4),"22023")} ${rejects(resolve(6),"22023")}
      do $$ begin assert (select count(*)=5 from pending_workout_feedback('${company}')); end $$;
      ${resolve(1)}
      reset role; create table public.b3_receipt as select * from workout_feedback_resolutions;
      set role authenticated; ${actor(4)} ${resolve(1,"true","Outra revisão que não deve substituir o registro.")}
      ${rejects(`update workout_feedback_resolutions set resolution_note='forged';`,"42501")}
      ${rejects(`delete from workout_feedback_resolutions;`,"42501")}
      ${actor(2)} do $$ begin assert (select count(*)=0 from workout_feedback_resolutions); assert (select count(*)=0 from pending_workout_feedback('${company}')); end $$;
      reset role;
      do $$ begin
        assert not exists((select * from workout_feedback_resolutions except select * from b3_receipt) union all (select * from b3_receipt except select * from workout_feedback_resolutions));
        assert not exists((select * from workout_feedback_whatsapp_origins except select * from b3_before) union all (select * from b3_before except select * from workout_feedback_whatsapp_origins));
      end $$;
      -- 20k already replied records, no write to real users or external services.
      insert into workout_feedback(id,company_id,student_id) select gen_random_uuid(),'${company}','00000000-0000-0000-0000-000000000100' from generate_series(1,20000);
      select set_config('app.workout_feedback_reply_rpc','on',false);
      update workout_feedback set trainer_reply='Revisado',trainer_replied_at=now(),trainer_replied_by='00000000-0000-0000-0000-000000000001',trainer_reply_author_name='Synthetic' where trainer_replied_at is null and pain_areas='[]' and id<>'${f(6)}';
      select set_config('app.workout_feedback_reply_rpc','off',false);
      analyze workout_feedback; analyze workout_feedback_whatsapp_origins;
      set role authenticated; ${actor(1)}
      do $$ begin
        assert (select count(*)=4 from pending_workout_feedback('${company}'));
        assert (select count(*)=1 from pending_workout_feedback('${company}',null,0,1));
        assert (select count(*)=0 from pending_workout_feedback('${company}','{}'));
        assert (select count(*)=0 from pending_workout_feedback('${company}',null,99999,500));
        assert exists(select 1 from pending_workout_feedback('${company}') where id='${f(5)}');
      end $$;
      explain (analyze,buffers,format text) select * from pending_workout_feedback('${company}');
      select 'B3_SQL_PASS';
    `).stdout;
    const queueBody = readFileSync(migration, "utf8").split("create function public.pending_workout_feedback(")[1].split("as $$")[1].split("$$;")[0]
      .replaceAll("_company_id", `'${company}'::uuid`).replaceAll("_student_ids", "null::uuid[]").replaceAll("_offset", "0").replaceAll("_limit", "500");
    // The SQL function has a fixed search_path and is not inlined by EXPLAIN.
    // Explain its exact stored SELECT under the same authenticated role/RLS.
    const plan = db.sql(`set role authenticated; ${actor(1)} explain (analyze,buffers,format text) ${queueBody}`).stdout;
    console.info(output + plan);
    expect(output).toContain("B3_SQL_PASS");
    expect(plan).toContain("workout_feedback_unreplied_queue_idx");
    expect(plan).toContain("workout_feedback_replied_pain_queue_idx");

    // Reproduce the actual regression with the already-applied initial migration.
    // The native fixture retains the original student -> feedback CASCADE FK.
    db.sql(`reset role; set role authenticated; ${actor(1)}
      select public.reply_to_workout_feedback('${f(2)}','Outra resposta que deve ser preservada.');
      ${resolve(2)}
      reset role;
      insert into workout_feedback_whatsapp_origins(feedback_id,company_id,student_id,chat_id,instance_id,remote_jid,provider_message_id,needs_adjustment)
        values('${f(1)}','${company}','00000000-0000-0000-0000-000000000100',gen_random_uuid(),gen_random_uuid(),'5511999999999@s.whatsapp.net','synthetic-delete-parent',true);
      create table public.b3_delete_feedback_before as select * from workout_feedback;
      create table public.b3_delete_origins_before as select * from workout_feedback_whatsapp_origins;
      create table public.b3_delete_resolutions_before as select * from workout_feedback_resolutions;
      do $$ begin
        assert (select confdeltype='a' from pg_constraint where conname='workout_feedback_resolutions_feedback_id_fkey');
        assert (select confdeltype='c' from pg_constraint where conname='workout_feedback_student_id_fkey');
      end $$;
      ${rejects(`delete from public.workout_feedback where id='${f(1)}';`,"23503")}
      do $$ begin
        assert not exists((select * from workout_feedback except select * from b3_delete_feedback_before) union all (select * from b3_delete_feedback_before except select * from workout_feedback));
        assert not exists((select * from workout_feedback_resolutions except select * from b3_delete_resolutions_before) union all (select * from b3_delete_resolutions_before except select * from workout_feedback_resolutions));
      end $$;
      select 'B3_INITIAL_PARENT_DELETE_REPRODUCED_23503';
    `);
    const forward = readFileSync("supabase/migrations/20261202170057_workout_feedback_resolution_parent_delete_cascade.sql", "utf8");
    // Apply the forward migration exactly as it will be applied after staging's initial version.
    db.sql(forward);
    const cascade = db.sql(`
      do $$ begin
        assert (select confdeltype='c' from pg_constraint where conname='workout_feedback_resolutions_feedback_id_fkey');
        -- Schema correction itself performs no history updates or deletions.
        assert not exists((select * from workout_feedback_resolutions except select * from b3_delete_resolutions_before) union all (select * from b3_delete_resolutions_before except select * from workout_feedback_resolutions));
      end $$;
      set role authenticated; ${actor(1)}
      ${rejects(`delete from public.workout_feedback_resolutions where feedback_id='${f(2)}';`,"42501")}
      reset role;
      -- The only successful deletion issued by this test targets one synthetic feedback parent.
      delete from public.workout_feedback where id='${f(1)}';
      do $$ begin
        assert not exists(select 1 from workout_feedback where id='${f(1)}');
        assert not exists(select 1 from workout_feedback_resolutions where feedback_id='${f(1)}');
        assert not exists(select 1 from workout_feedback_whatsapp_origins where feedback_id='${f(1)}');
        assert (select count(*)=2 from students); -- no student was actually deleted
        assert (select count(*)=1 from workout_feedback_resolutions); -- another audit survives
        assert exists(select 1 from workout_feedback_resolutions where feedback_id='${f(2)}');
        assert not exists((select * from workout_feedback except select * from b3_delete_feedback_before where id<>'${f(1)}') union all (select * from b3_delete_feedback_before where id<>'${f(1)}' except select * from workout_feedback));
        assert not exists((select * from workout_feedback_resolutions except select * from b3_delete_resolutions_before where feedback_id<>'${f(1)}') union all (select * from b3_delete_resolutions_before where feedback_id<>'${f(1)}' except select * from workout_feedback_resolutions));
        assert not exists((select * from workout_feedback_whatsapp_origins except select * from b3_delete_origins_before where feedback_id<>'${f(1)}') union all (select * from b3_delete_origins_before where feedback_id<>'${f(1)}' except select * from workout_feedback_whatsapp_origins));
      end $$;
      select 'B3_FORWARD_CASCADE_PASS_OTHER_AUDIT_REPLIES_PRESERVED';
    `).stdout;
    console.info('B3_INITIAL_PARENT_DELETE_REPRODUCED_23503\n' + cascade);
    expect(cascade).toContain("B3_FORWARD_CASCADE_PASS_OTHER_AUDIT_REPLIES_PRESERVED");
  } finally { expect(db.cleanup().cleanup).toBe(true); }
},180000);
