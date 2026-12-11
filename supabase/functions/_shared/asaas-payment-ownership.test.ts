import { assert, assertFalse } from "jsr:@std/assert@1";
import { isSettCheckoutReference, shouldIgnoreUnknownAsaasCharge } from "./asaas-payment-ownership.ts";

const checkoutRef = "sett-payment:7b1306ef-dd14-433d-aa44-7b7f7c6cd232";

Deno.test("keeps retrying an unknown charge that came from a SETT checkout", () => {
  assert(isSettCheckoutReference(checkoutRef));
  assert(isSettCheckoutReference("SETT-PAYMENT:7b1306ef-dd14-433d-aa44-7b7f7c6cd232"));
  assert(isSettCheckoutReference(" sett-payment:malformed "));
  assertFalse(shouldIgnoreUnknownAsaasCharge({ externalReference: checkoutRef }));
});

Deno.test("ignores an unknown charge created outside SETT", () => {
  for (const externalReference of [
    undefined, null, "", "SETT-QA-FOREIGN-PAYMENT-20261125-01", "7b1306ef-dd14-433d-aa44-7b7f7c6cd232",
    "pedido-123", 42, { ref: checkoutRef },
  ]) {
    assertFalse(isSettCheckoutReference(externalReference));
    assert(shouldIgnoreUnknownAsaasCharge({ externalReference }));
  }
});
