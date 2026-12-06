import { isWhatsAppInstanceLiveConnected } from "./whatsappLiveInstance.ts";

function equal(actual: unknown, expected: unknown, label: string) {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

const base = { baseUrl: "https://provider.invalid/", apiKey: "redacted", instanceName: "tenant a" };

function provider(respond: (url: string) => Response | Promise<Response>) {
  const calls: Array<{ url: string; method: string; apikey: string | null }> = [];
  const fetcher = ((input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method || "GET", apikey: new Headers(init?.headers).get("apikey") });
    return Promise.resolve(respond(url));
  }) as typeof fetch;
  return { calls, fetcher };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.test("live instance: only an open provider session counts as connected", async () => {
  for (const [state, expected] of [
    ["open", true],
    ["connecting", false],
    ["close", false],
    ["refused-unknown", false],
  ] as const) {
    const { calls, fetcher } = provider(() => json({ instance: { state } }));
    equal(await isWhatsAppInstanceLiveConnected({ ...base, fetcher }), expected, state);
    equal(calls.length, 1, `${state} calls`);
    equal(calls[0].method, "GET", `${state} method`);
    equal(calls[0].apikey, "redacted", `${state} apikey`);
    equal(calls[0].url, "https://provider.invalid/instance/connectionState/tenant%20a", `${state} url`);
  }
});

Deno.test("live instance: provider failures and missing instances fail closed", async () => {
  const failures: Array<[string, () => Response | Promise<Response>]> = [
    ["http-500", () => json({ error: "x" }, 500)],
    ["http-401", () => json({ error: "x" }, 401)],
    ["malformed", () => new Response("not json", { status: 200 })],
    ["network", () => Promise.reject(new TypeError("network"))],
    ["missing", () => json({}, 404)],
  ];
  for (const [label, respond] of failures) {
    const { fetcher } = provider((url) =>
      label === "missing" && url.endsWith("/instance/fetchInstances") ? json([]) : respond()
    );
    equal(await isWhatsAppInstanceLiveConnected({ ...base, fetcher }), false, label);
  }
});

Deno.test("live instance: incomplete configuration never reaches the provider", async () => {
  for (const patch of [{ baseUrl: "" }, { apiKey: "" }, { instanceName: "" }]) {
    const { calls, fetcher } = provider(() => json({ instance: { state: "open" } }));
    equal(await isWhatsAppInstanceLiveConnected({ ...base, ...patch, fetcher }), false, JSON.stringify(patch));
    equal(calls.length, 0, `${JSON.stringify(patch)} calls`);
  }
});
