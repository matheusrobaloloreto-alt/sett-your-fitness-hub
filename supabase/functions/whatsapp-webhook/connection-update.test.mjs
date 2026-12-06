// Regression: a transient provider "connecting" event must not downgrade a
// linked instance to "waiting_qr" (the panel then shows a connected number as
// disconnected and outbound sends are refused). Only "open" and "close" are
// authoritative; QR requirements come from the explicit connect flow.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";

const source = fs.readFileSync(new URL("./index.ts", import.meta.url), "utf8");
const start = source.indexOf("      const mappedStatus = ");
const end = source.indexOf("      const { error: updateError } = await adminClient", start);
assert.ok(start >= 0 && end > start, "CONNECTION_UPDATE patch block not found");
const segment = ts.transpileModule(source.slice(start, end), {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText;
const buildPatch = new Function("state", "instanceName", "body", `${segment}; return patch;`);

const NAME = "synthetic-instance";
const run = (state, data = {}) => buildPatch(state, NAME, { data: { state, ...data } });

test("open marks connected, clears QR and stores digits-only phone", () => {
  const patch = run("open", { wuid: "+55 (11) 90000-0000@s.whatsapp.net" });
  assert.equal(patch.status, "connected");
  assert.equal(patch.qr_code, null);
  assert.equal(patch.phone_number, "5511900000000");
  assert.equal(patch.instance_name, NAME);
});

test("close marks disconnected and clears QR and phone", () => {
  const patch = run("close");
  assert.equal(patch.status, "disconnected");
  assert.equal(patch.qr_code, null);
  assert.equal(patch.phone_number, null);
});

for (const state of ["connecting", undefined, "refused-unknown"]) {
  test(`non-authoritative state ${String(state)} keeps the stored status`, () => {
    const patch = run(state);
    assert.equal(Object.hasOwn(patch, "status"), false, `status overwritten with ${patch.status}`);
    assert.equal(Object.hasOwn(patch, "qr_code"), false);
    assert.equal(Object.hasOwn(patch, "phone_number"), false);
    assert.equal(patch.instance_name, NAME);
    assert.equal(typeof patch.updated_at, "string");
  });
}
