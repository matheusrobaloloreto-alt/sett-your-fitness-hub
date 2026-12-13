import { parseISO } from "date-fns";

// Postgres JSON timestamps carry up to six decimal places. Parse the zone and
// whole second separately so Date never truncates the fractional tie-break.
export function renewalTimestamp(value: unknown): bigint | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}(?::?\d{2})?)$/.exec(value);
  if (!match) return null;
  const second = parseISO(match[1] + match[3]).getTime();
  return Number.isFinite(second) ? BigInt(second) * 1000n + BigInt((match[2] ?? "").padEnd(6, "0")) : null;
}

export function compareIds(left: string, right: string) {
  // UUIDs emitted by Postgres are lowercase. Code unit order matches byte order.
  return left < right ? -1 : left > right ? 1 : 0;
}
