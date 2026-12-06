import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const source = readFileSync(new URL('../../supabase/functions/whatsapp-manager/index.ts', import.meta.url), 'utf8');
const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
function exercise(start, end, args, result) {
 const offset=source.indexOf(start); assert.ok(offset>=0);
 const segment=source.slice(offset,source.indexOf(end,offset)).replaceAll(' as const','').replaceAll(' as WhatsAppProviderIssue','');
 return new AsyncFunction(...Object.keys(args),segment+`; return ${result};`)(...Object.values(args));
}
for (const bound of [true,false]) test(`instance selection bound=${bound}`, async()=>{
 const calls=[];const chain={select(){return this},eq(...a){calls.push(a);return this},limit(){return this}};
 await exercise('    let instanceQuery = adminClient','    const { data: instanceRow',{
 adminClient:{from(){return chain}},resolvedCompanyId:'tenant-a',boundChat:bound?{instance_id:'exact-a'}:null,
 action:'send-message',outboundActions:new Set(['send-message'])},'instanceQuery');
 assert.deepEqual(calls,[['company_id','tenant-a'],bound?['id','exact-a']:['status','connected']]);
});
for(const [label,probe,ok,patch] of [
 ['connected',{kind:'state',status:'connected'},true,{status:'connected',qr_code:null}],
 ['disconnected',{kind:'state',status:'disconnected'},false,{status:'disconnected',phone_number:null,qr_code:null}],
 ['unavailable',{kind:'provider_error',issue:'provider_unavailable'},false,null],
 ['missing',{kind:'missing'},false,{status:'disconnected',phone_number:null,qr_code:null}],
]) test(`live provider ${label}`,async()=>{
 const writes=[];
 const result=await exercise('    const verifyLiveOutboundInstance = async () => {','    // Admin-only',{
 probeConnection:async()=>probe,persistInstance:async(p)=>writes.push(p),instanceRow:{status:'waiting_qr'}},'verifyLiveOutboundInstance()');
 assert.equal(result.ok,ok);assert.deepEqual(writes,patch?[patch]:[]);
});
test('self-heal write failure never blocks a send the provider accepted', async () => {
 const warn = console.warn; console.warn = () => {};
 try {
  const result = await exercise('    const verifyLiveOutboundInstance = async () => {', '    // Admin-only', {
   probeConnection: async () => ({ kind: 'state', status: 'connected' }),
   persistInstance: async () => { throw new Error('db unavailable'); }, instanceRow: { status: 'waiting_qr' } },
  'verifyLiveOutboundInstance()');
  assert.equal(result.ok, true);
 } finally { console.warn = warn; }
});
test('self-heal writes connected once per request, not once per sequence part', async () => {
 const writes = []; const row = { status: 'waiting_qr' };
 const result = await exercise('    const verifyLiveOutboundInstance = async () => {', '    // Admin-only', {
  probeConnection: async () => ({ kind: 'state', status: 'connected' }),
  persistInstance: async (p) => writes.push(p), instanceRow: row },
 'Promise.all([verifyLiveOutboundInstance()]).then(async () => (await verifyLiveOutboundInstance(), verifyLiveOutboundInstance()))');
 assert.equal(result.ok, true); assert.equal(writes.length, 1);
});
