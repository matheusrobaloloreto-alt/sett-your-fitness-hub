// Every charge the SETT checkout creates carries `sett-payment:<order id>` as
// its Asaas externalReference. A charge without that prefix was created
// outside SETT (Asaas panel, another integration, a manual API test) and can
// never get a local payment row, so retrying its webhook only blocks the queue.
const SETT_CHECKOUT_PREFIX = "sett-payment:";

export function isSettCheckoutReference(externalReference: unknown): boolean {
  return typeof externalReference === "string" &&
    externalReference.trim().toLowerCase().startsWith(SETT_CHECKOUT_PREFIX);
}

// A missing local row is retried only when the charge belongs to a SETT
// checkout: the webhook can arrive before the checkout stores the provider ID.
export function shouldIgnoreUnknownAsaasCharge(remote: { externalReference?: unknown }): boolean {
  return !isSettCheckoutReference(remote.externalReference);
}
