import { probeWhatsAppConnection } from "./whatsappConnectionProbe.ts";

type Fetcher = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

/**
 * True only when the provider itself reports this instance's session as open.
 *
 * The cached `whatsapp_instances.status` can lag behind the provider (for
 * example while it reconnects without emitting "close"), so automatic sends
 * check this right before dispatch. Provider errors, missing instances,
 * non-open states and incomplete configuration all fail closed.
 */
export async function isWhatsAppInstanceLiveConnected(args: {
  baseUrl: string | null | undefined;
  apiKey: string | null | undefined;
  instanceName: string | null | undefined;
  fetcher?: Fetcher;
}): Promise<boolean> {
  if (!args.baseUrl || !args.apiKey || !args.instanceName) return false;
  const probe = await probeWhatsAppConnection({
    baseUrl: args.baseUrl,
    instanceName: args.instanceName,
    headers: { apikey: args.apiKey },
    fetcher: args.fetcher,
  });
  return probe.kind === "existing" && probe.status === "connected";
}
