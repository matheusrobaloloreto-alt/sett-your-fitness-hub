// Dependency-free regression of the actual handler; run with node --test.
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const source = readFileSync(new URL('./WhatsAppChat.tsx', import.meta.url), 'utf8');
const start = source.indexOf('  const handleSend = async () => {');
assert.ok(start >= 0);
const handler = source.slice(start, source.indexOf('  const cancelMessageEdit', start))
  .replace('let protectedPayload: ReturnType<typeof studentLoginSendPayload> | null', 'let protectedPayload')
  .replaceAll(' as Message', '').replace('catch (error: unknown)', 'catch (error)');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
function setup({ protectedDraft = false } = {}) {
  const original = { id: 'chat-a', company_id: 'tenant-a', lastMessage: 'previous', last_message_at: '2026-11-24T10:00:00Z' };
  const state = { chats: [original], messages: [], draft: 'outgoing', errors: [], invalidated: false };
  let resolve;
  const pending = new Promise(done => { resolve = done; });
  const refs = { current: protectedDraft ? {} : null };
  const noop = () => {};
  const args = {
    feedbackQuoteLoading: false, hasSendAccess: () => true, activeEventDraft: null,
    sequenceSendingRef: { current: false }, loginSendBusyRef: { current: false }, sending: false,
    sendingAttachment: false, templateSendingRef: { current: false }, templateAttachments: [],
    newMessage: 'outgoing', chats: [original], selectedChatId: 'chat-a', draftRecipient: null,
    loginDraftRef: refs, loginDraftGenerationRef: { current: 1 }, studentLoginSendPayload: () => ({}),
    loginTargetRef: { current: {} }, invalidateLoginDraft: () => { refs.current = null; state.invalidated = true; },
    loginOwnerRef: { current: 'staff' }, user: { id: 'staff' }, replyingTo: null,
    forceOwnMessageAutoScrollRef: {}, setMessages: fn => { state.messages = fn(state.messages); },
    setChats: fn => { state.chats = fn(state.chats); }, setNewMessage: value => { state.draft = value; },
    setReplyingTo: noop, setSending: noop, supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'fake' } } }) } },
    assertSendAccess: async () => {}, fetch: () => pending, signMessages: false, effectiveCompanyId: 'tenant-a',
    getContactName: () => 'Synthetic', shouldOfferWhatsAppRecipientReview: () => false,
    reconcileWhatsAppMessages: value => value, appendSignatureResponse: noop,
    sendMountedRef: { current: true }, sendScopeRef: { current: 'a' }, sendScope: 'a',
    recipientOperationRef: { current: { generation: 1 } }, recipientGeneration: 1,
    toast: { error: value => state.errors.push(value), warning: noop }, getErrorMessage: error => error.message,
  };
  // Replace only build-time environment references; all handler control flow stays intact.
  const code = handler.replaceAll('import.meta.env.VITE_SUPABASE_URL', '"https://synthetic.invalid"')
    .replaceAll('import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY', '"fake"');
  const run = () => new AsyncFunction(...Object.keys(args), `${code}; return handleSend();`)(...Object.values(args));
  return { state, original, args, run, ack: (payload, ok = true) => resolve({ ok, json: async () => payload }) };
}
for (const [label, payload, ok] of [
  ['HTTP failure', { error: 'blocked' }, false],
  ['missing ACK', { success: true }, true],
  ['negative ACK', { success: false, messageId: 'id' }, true],
]) test(`${label} leaves preview unchanged`, async () => {
  const h = setup(); const done = h.run();
  assert.equal(h.state.chats[0], h.original);
  h.ack(payload, ok); await done;
  assert.equal(h.state.chats[0], h.original);
  if (!ok) { assert.equal(h.state.draft, 'outgoing'); assert.equal(h.state.messages.length, 0); }
});
test('confirmed ACK updates preview only after response', async () => {
  const h = setup(); const done = h.run();
  assert.equal(h.state.chats[0], h.original);
  h.ack({ success: true, messageId: 'id', message: { timestamp: '2026-11-24T10:01:00Z' } }); await done;
  assert.equal(h.state.chats[0].lastMessage, 'outgoing');
  assert.equal(h.state.chats[0].last_message_at, '2026-11-24T10:01:00Z');
});
test('late ACK preserves a newer realtime preview', async () => {
  const h = setup(); const done = h.run();
  const newer = { ...h.original, lastMessage: 'newer realtime', last_message_at: '2026-11-24T10:02:00Z' };
  h.state.chats = [newer]; h.ack({ success: true, messageId: 'id' }); await done;
  assert.equal(h.state.chats[0], newer);
});
for (const ok of [false, true]) test(`protected failed/uncertain delivery clears proof and draft, HTTP ok=${ok}`, async () => {
  const h = setup({ protectedDraft: true }); const done = h.run();
  h.ack({ success: true }, ok); await done;
  assert.equal(h.state.chats[0], h.original); assert.equal(h.state.invalidated, true);
  assert.equal(h.state.draft, ''); assert.equal(h.state.messages.length, 0);
});
