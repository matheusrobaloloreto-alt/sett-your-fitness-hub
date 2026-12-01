// Execute the production handler and shared authorization code, with in-memory
// service boundaries. No network/Auth server; SQL tests exercise the real migration.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const source = (path) => ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText.replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
const code = source('../_shared/tenant-auth.ts') + source('../_shared/company-feature-entitlements.ts') + source('./index.ts');
const ids = { admin: '10000000-0000-4000-8000-000000000001', master: '10000000-0000-4000-8000-000000000002', target: '10000000-0000-4000-8000-000000000003', other: '10000000-0000-4000-8000-000000000004' };
function fixture(options = {}) {
  let handler;
  const actor = options.actor || ids.admin;
  const accounts = new Map([[ids.target, { id: ids.target, email: 'existing@example.invalid', password: 'original', app_metadata: { retained: true } }]]);
  const roles = new Map([[ids.admin, ['admin']], [ids.master, ['master']], [ids.target, options.targetRoles || ['trainer']], [ids.other, ['trainer']]]);
  const memberships = new Map([[ids.admin, 'A'], [ids.target, options.targetCompany || 'A'], [ids.other, 'B']]);
  const calls = [];
  const ok = (data = null) => ({ data, error: null });
  const admin = {
    from(table) {
      let filters = {}, operation = 'select', payload;
      const q = {
        select() { return q; }, eq(k,v) { filters[k] = v; return q; }, limit() { return q; },
        insert(v) { operation = 'insert'; payload = v; return q; },
        upsert(v) { operation = 'upsert'; payload = v; return q; },
        maybeSingle() { return q; },
        then(resolve, reject) {
          return Promise.resolve().then(() => {
            if (operation !== 'select') {
              calls.push({ table, operation, payload });
              if (options.failWrite === table) return { error: { code: 'synthetic' } };
              if (table === 'company_members') memberships.set(payload.user_id, payload.company_id);
              if (table === 'user_roles') roles.set(payload.user_id, [payload.role]);
              return ok();
            }
            if (table === 'user_roles') return ok((roles.get(filters.user_id) || []).map(role => ({ role })));
            if (table === 'company_members') {
              if (options.membershipError && filters.user_id !== actor) return { data: null, error: { code: 'synthetic' } };
              const company_id = memberships.get(filters.user_id);
              return ok(company_id && (!filters.company_id || filters.company_id === company_id) ? { company_id } : null);
            }
            throw Error(`Unexpected query ${table}`);
          }).then(resolve,reject);
        },
      }; return q;
    },
    async rpc(name, args) {
      calls.push({ rpc: name, args });
      if (name === 'service_company_feature_allowed') return ok(options.feature ?? true);
      if (name === 'has_role') {
        if (options.roleError) return { data: null, error: { code: 'synthetic' } };
        const result = options.indeterminateRole ? null : roles.get(args._user_id)?.includes(args._role) || false;
        return ok(result);
      }
      if (name === 'service_team_credential_guard_ready') return ok(Object.hasOwn(options,'guard') ? options.guard : true);
      throw Error(`Unexpected RPC ${name}`);
    },
    auth: { admin: {
      async createUser(input) {
        calls.push({ auth: 'create', input });
        if (options.createFailure) return { data: null, error: options.createFailure };
        if ([...accounts.values()].some(a => a.email === input.email)) return { data: null, error: { code: options.legacyDuplicate ? '' : 'email_exists', message: 'User already been registered', status: 422 } };
        const user = { id: '20000000-0000-4000-8000-000000000001', ...input };
        accounts.set(user.id,user); return ok({ user });
      },
      async updateUserById(id, input) {
        calls.push({ auth: 'update', id, input });
        if (options.updateFailure) return { data: null, error: options.updateFailure };
        const user = accounts.get(id);
        if (!user) return { data: null, error: { status: 404, code: 'user_not_found' } };
        Object.assign(user,input); return ok({ user });
      },
      async listUsers() { calls.push({ auth: 'list' }); throw Error('Creation must not enumerate Auth'); },
      async deleteUser() { calls.push({ auth: 'delete' }); throw Error('Never compensate an uncertain write by deleting account'); },
    } },
  };
  const context = {
    Request, Response, console: { error() {} },
    Deno: { env: { get: k => ({ SUPABASE_URL: 'https://invalid.local', SUPABASE_ANON_KEY: 'synthetic-anon', SUPABASE_SERVICE_ROLE_KEY: 'synthetic-service' })[k] }, serve: fn => { handler = fn; } },
    createClient: (_url,key) => key === 'synthetic-anon' ? { auth: { getUser: async () => ok({ user: { id: actor } }) } } : admin,
  };
  vm.runInNewContext(code,context);
  return { calls, accounts, roles, memberships, async run(body, authenticated = true) {
    const response = await handler(new Request('http://localhost/team', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(authenticated ? { Authorization: 'Bearer synthetic' } : {}) }, body: JSON.stringify(body) }));
    return { status: response.status, body: await response.json() };
  } };
}
const create = (email = 'fresh@example.invalid') => ({ action: 'create', full_name: 'Synthetic', email, password: 'synthetic-password', role: 'trainer', company_id: 'B' });
const mutations = f => f.calls.filter(c => c.auth || c.operation);
for (const legacyDuplicate of [false,true]) test(`duplicate email preserves account, roles and company (legacy=${legacyDuplicate})`, async () => {
  const f = fixture({ legacyDuplicate, targetCompany: 'B', targetRoles: ['master','trainer'] });
  const before = JSON.stringify([...f.accounts]);
  const r = await f.run(create(' EXISTING@EXAMPLE.INVALID '));
  assert.equal(r.status,409); assert.match(r.body.error,/já está em uso/);
  assert.equal(JSON.stringify([...f.accounts]),before);
  assert.equal(f.memberships.get(ids.target),'B'); assert.deepEqual(f.roles.get(ids.target),['master','trainer']);
  assert.deepEqual(mutations(f).map(c=>c.auth),['create']);
});
test('normal create uses normalized email and caller tenant; no membership overwrite', async () => {
  const f=fixture(); const r=await f.run(create(' FRESH@EXAMPLE.INVALID '));
  assert.equal(r.status,200); assert.equal(f.accounts.get(r.body.user_id).email,'fresh@example.invalid');
  assert.equal(f.memberships.get(r.body.user_id),'A'); assert.deepEqual(f.roles.get(r.body.user_id),['trainer']);
  assert.deepEqual(f.calls.filter(c=>c.table==='company_members').map(c=>c.operation),['insert']);
});
test('concurrent creation forwards Auth uniqueness and only provisions the winner (boundary simulation)', async () => {
  const f=fixture(); const result=await Promise.all([f.run(create()),f.run(create())]);
  assert.deepEqual(result.map(r=>r.status).sort(),[200,409]);
  assert.equal(f.calls.filter(c=>c.table==='company_members').length,1);
});
for(const failWrite of ['company_members','user_roles']) test(`uncertain ${failWrite} write preserves fresh account for reconciliation`,async()=>{
 const f=fixture({failWrite}); const r=await f.run(create());assert.equal(r.status,503);assert.equal(f.accounts.size,2);
 assert.match(r.body.error,/revisão da conta/);assert(!f.calls.some(c=>c.auth==='delete'));
});
test('lost Auth response is an unknown result, never a takeover retry',async()=>{
 const f=fixture({createFailure:{status:504,message:'Synthetic timeout'}});assert.equal((await f.run(create())).status,503);
 assert.deepEqual(mutations(f).map(c=>c.auth),['create']);
});
for(const action of ['update-password','update-email']) {
 const request={action,user_id:ids.target.toUpperCase(),new_password:'new-synthetic',email:'new@example.invalid'};
 for(const options of [{targetRoles:['master','admin']},{targetCompany:'B'},{actor:ids.other}]) test(`${action} denies Master, cross-tenant or trainer ${JSON.stringify(options)}`,async()=>{
  const f=fixture(options);assert.equal((await f.run(request)).status,403);assert.equal(mutations(f).length,0);
 });
 for(const options of [{membershipError:true},{roleError:true},{indeterminateRole:true},{guard:false},{guard:null}]) test(`${action} fails closed on unavailable authorization ${JSON.stringify(options)}`,async()=>{
  const f=fixture(options);assert.equal((await f.run(request)).status,503);assert.equal(mutations(f).length,0);
 });
 for(const actor of [ids.admin,ids.master]) test(`${action} preserves authorized operator ${actor}`,async()=>{
  const f=fixture({actor,targetRoles:actor===ids.master?['master']:['trainer']});assert.equal((await f.run(request)).status,200);
  const write=f.calls.find(c=>c.auth==='update');assert.equal(write.id,ids.target);
  assert.deepEqual(JSON.parse(JSON.stringify(write.input.app_metadata)),{sett_team_credential_actor:actor});
 });
 test(`${action} distinguishes missing account from Auth outage`,async()=>{
  const missing=fixture({actor:ids.master,updateFailure:{status:404,code:'user_not_found'}});
  const r=await missing.run(request);assert.equal(r.status,409);assert.equal(r.body.code,'AUTH_ACCOUNT_MISSING');
  const down=fixture({updateFailure:{status:503,message:'Synthetic unavailable'}});assert.equal((await down.run(request)).status,503);
 });
}
test('invalid roles, disabled feature and unauthenticated create cannot reach Auth',async()=>{
 for(const [options,body,auth,status] of [[{}, {...create(),role:'master'},true,400],[{feature:false},create(),true,403],[{},create(),false,401]]){
  const f=fixture(options);assert.equal((await f.run(body,auth)).status,status);assert.equal(mutations(f).length,0);
 }
});
