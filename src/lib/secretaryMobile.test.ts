import { describe, expect, it } from "vitest";
import { markSecretaryChatOpened, paymentLinkMessage, readSecretaryChatOpened, shouldAutoOpenSecretaryChat } from "./secretaryMobile";

const base = { isSecretary: true, isMobile: true, isAvailable: true, pathname: "/trainer", alreadyOpened: false };

describe("shouldAutoOpenSecretaryChat", () => {
  it("opens the conversations once when the secretary lands on the dashboard on a phone", () => {
    expect(shouldAutoOpenSecretaryChat(base)).toBe(true);
    expect(shouldAutoOpenSecretaryChat({ ...base, pathname: "/trainer/" })).toBe(true);
  });
  it.each([
    ["another role", { isSecretary: false }],
    ["desktop", { isMobile: false }],
    ["WhatsApp unavailable", { isAvailable: false }],
    ["already opened this session", { alreadyOpened: true }],
    ["another page", { pathname: "/trainer/students" }],
  ])("stays closed for %s", (_label, patch) => {
    expect(shouldAutoOpenSecretaryChat({ ...base, ...patch })).toBe(false);
  });
});

describe("session flag", () => {
  it("round-trips and tolerates missing or failing storage", () => {
    const map = new Map<string, string>();
    const storage = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
    expect(readSecretaryChatOpened(storage, "u1")).toBe(false);
    markSecretaryChatOpened(storage, "u1");
    expect(readSecretaryChatOpened(storage, "u1")).toBe(true);
    expect(readSecretaryChatOpened(storage, "u2")).toBe(false);
    const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    expect(readSecretaryChatOpened(broken)).toBe(false);
    expect(() => markSecretaryChatOpened(broken)).not.toThrow();
    expect(readSecretaryChatOpened(null)).toBe(false);
  });
});

describe("paymentLinkMessage", () => {
  it("greets by first name and carries the link", () => {
    expect(paymentLinkMessage("Ana Paula Souza", "https://x/p/abc")).toBe("Oi, Ana! Segue o link para o pagamento do seu plano: https://x/p/abc");
    expect(paymentLinkMessage("  ", "https://x/p/abc")).toBe("Oi! Segue o link para o pagamento do seu plano: https://x/p/abc");
  });
});
