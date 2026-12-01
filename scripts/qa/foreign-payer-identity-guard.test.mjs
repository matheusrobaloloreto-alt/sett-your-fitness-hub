import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../../supabase/functions/asaas-integration/index.ts', import.meta.url), 'utf8');
const start = source.indexOf('class ForeignCustomerReconciliationError');
const end = source.indexOf('\nasync function updateCustomer(', start);
const helper = ts.transpileModule(source.slice(start, end), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
const fiscal = readFileSync(new URL('../../supabase/functions/_shared/fiscal-registration.ts', import.meta.url), 'utf8');
const snapshotSource = 'function text(value) { return String(value ?? \"\").trim(); }\n' + fiscal.slice(fiscal.indexOf('export function foreignPayerIdentitySnapshot')).replace('export ', '');
const snapshotCode = ts.transpileModule(snapshotSource, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;

function fixture({ phase = 'post', mutation, existingClaim = false, linked = false, noProviderMatch = false, ackError = false, readiness = true, explicit = false, missingRpc = false } = {}) {
  const row = { billing_identity_revision: 0, id: 'student', company_id: 'tenant', full_name: 'Payer A', email: 'a@example.invalid', country_code: 'GB', updated_at: '2026-12-01T00:00:00Z', asaas_customer_id: linked ? 'cus_A' : null };
  if (explicit) Object.assign(row, { billing_country_code: "GB", billing_name: "Payer A", billing_email: "a@example.invalid" });
  const original = structuredClone(row);
  let current = row, claim;
  let snapshot;
  let posts = 0;
  let edits = 0;
  const receipt = { id: 'cus_A', name: row.full_name, email: row.email, foreignCustomer: true, externalReference: 'sett-foreign:tenant:student' };
  class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
  const admin = { rpc: async () => ({ data: readiness, error: missingRpc ? { code: '42883' } : null }), from(table) {
    let action = 'GET', body, filters = [];
    const query = {
      insert(value) { action = 'POST'; body = value; return this; },
      update(value) { action = 'PATCH'; body = value; return this; },
      select() { return this; }, eq(k, v) { filters.push([k, v]); return this; }, is(k, v) { filters.push([k, v]); return this; },
      async maybeSingle() {
        if (table === 'student_funnel_events') {
          if (action === 'POST') {
            if (claim) return { data: null, error: { code: '23505' } };
            claim = { id: 'claim', ...body }; return { data: structuredClone(claim), error: null };
          }
          if (action === 'PATCH') { Object.assign(claim, body); return { data: { id: 'claim' }, error: null }; }
          return { data: structuredClone(claim), error: null };
        }
        assert.equal(table, 'students');
        assert.equal(action, 'PATCH');
        if (ackError) return { data: null, error: { code: 'write_failed' } };
        const matches = current && filters.every(([k, v]) => (current[k] ?? null) === v);
        if (!matches) return { data: null, error: null };
        Object.assign(current, body);
        return { data: structuredClone(current), error: null };
      },
    };
    return query;
  } };
  function mutate() {
    if (!mutation) return;
    edits++;
    if (mutation === 'delete') current = null;
    else if (mutation === 'tenant') current.company_id = 'other';
    else if (mutation === 'identity') current.full_name = 'Payer B';
    else if (mutation === 'revision') current.billing_identity_revision++;
    else if (mutation === 'contact') { current.full_name = 'Student new display'; current.email = 'login-new@example.invalid'; current.country_code = 'PT'; current.updated_at = '2026-12-02'; } 
    else throw Error('invalid fixture mutation');
  }
  const context = vm.createContext({ console, HttpError, supabaseAdmin: admin,
    completeFunnelEvent: async () => {},
    asaasFetch: async (path, options) => {
      assert.ok(claim, 'claim MUST predate provider GET/POST');
      if (options?.method === 'POST') { posts++; assert.equal(phase, 'post'); mutate(); return receipt; }
      if (linked) { assert.equal(path, '/customers/cus_A'); if (phase === 'get') mutate(); return receipt; }
      if (phase === 'lookup' || phase === 'recovery') { mutate(); return { data: [receipt] }; }
      return { data: noProviderMatch || phase === 'post' ? [] : [receipt] };
    },
  });
  vm.runInContext(snapshotCode + '\n' + helper + '\nthis.run=ensureForeignCustomer; this.snapshot=foreignPayerIdentitySnapshot;', context);
  snapshot = context.snapshot(original);
  if (existingClaim) claim = { id: 'claim', payload: { payer_snapshot: snapshot, student_version: original.updated_at } };
  return { async run() { return context.run('student', original, { name: 'Payer A', email: 'a@example.invalid' }); },
    state() { return { current, claim, posts, edits }; } };
}

for (const phase of ['get', 'lookup', 'post', 'recovery']) {
  for (const mutation of ['identity', 'tenant', 'delete', 'revision']) {
    test(`actual helper rejects ${mutation} drift during customer ${phase}, retains receipt, ACKs no binding`, async () => {
      const f = fixture({ phase, mutation, linked: phase === 'get', existingClaim: phase === 'recovery' });
      await assert.rejects(f.run(), e => e.status === 409);
      const s = f.state();
      assert.equal(s.edits, 1);
      assert.equal(s.claim.payload.observed_customer_id, 'cus_A');
      assert.equal(s.posts, phase === 'post' ? 1 : 0);
      if (s.current && phase !== 'get') assert.equal(s.current.asaas_customer_id, null);
    });
  }
}
test('recovery finds one scoped customer without recreating it', async () => {
  const f = fixture({ phase: 'recovery', existingClaim: true }); await f.run();
  assert.equal(f.state().posts, 0); assert.equal(f.state().current.asaas_customer_id, 'cus_A');
});
test('uncertain existing reservation with empty GET never POSTs another customer', async () => {
  const f = fixture({ phase: 'post', existingClaim: true, noProviderMatch: true });
  await assert.rejects(f.run(), e => e.status === 409); assert.equal(f.state().posts, 0);
});
test('local ACK error retains observed customer and fails closed', async () => {
  const f = fixture({ phase: 'post', ackError: true });
  await assert.rejects(f.run(), e => e.status === 409);
  assert.equal(f.state().claim.payload.observed_customer_id, 'cus_A');
  assert.equal(f.state().current.asaas_customer_id, null);
});

for (const readiness of [false, null, "true", {}, 1]) {
  test(`readiness ${JSON.stringify(readiness)} fails closed before any provider request`, async () => {
    const f = fixture({ readiness }); await assert.rejects(f.run(), e => e.status === 503);
    assert.equal(f.state().posts, 0); assert.equal(f.state().claim, undefined);
  });
}
test('explicit payer allows student contact/residence update without freezing login email or invalidating payer revision', async () => {
  const f = fixture({ explicit: true, mutation: 'contact' }); await f.run();
  assert.equal(f.state().current.email, 'login-new@example.invalid');
  assert.equal(f.state().current.asaas_customer_id, 'cus_A');
  assert.equal('email' in f.state().claim.payload.payer_snapshot, false);
  assert.equal('full_name' in f.state().claim.payload.payer_snapshot, false);
  assert.equal('country_code' in f.state().claim.payload.payer_snapshot, false);
});

test('missing readiness RPC fails closed with zero provider requests', async () => {
  const f = fixture({ missingRpc: true }); await assert.rejects(f.run(), e => e.status === 503);
  assert.equal(f.state().posts, 0); assert.equal(f.state().claim, undefined);
});

test('snapshot only carries the individual contact fallbacks actually consumed', () => {
  const c = vm.createContext({}); vm.runInContext(snapshotCode + '\nthis.snapshot=foreignPayerIdentitySnapshot;', c);
  const row = { full_name: 'Student', email: 'login@example.invalid', country_code: 'GB', billing_country_code: 'GB', billing_name: 'Independent payer', billing_email: null };
  const snapshot = c.snapshot(row);
  assert.equal('full_name' in snapshot, false);
  assert.equal(snapshot.email, row.email);
  assert.equal(snapshot.country_code, 'GB');
  row.billing_email = 'payer@example.invalid'; row.billing_name = '';
  const next = c.snapshot(row);
  assert.equal(next.full_name, 'Student');
  assert.equal('email' in next, false);
});
