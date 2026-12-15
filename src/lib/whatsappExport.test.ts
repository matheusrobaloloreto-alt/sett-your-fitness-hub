import { describe, expect, it } from "vitest";
import { buildConversationText, conversationFileName, extensionFor, mediaFileName, slugForFile } from "./whatsappExport";

describe("exportação de conversas", () => {
  it("nomeia o áudio recebido com contato, data e extensão ogg", () => {
    const name = mediaFileName({ type: "audio", media_type: "audio/ogg; codecs=opus", timestamp: "2026-12-15T11:14:00Z", created_at: "2026-12-15T11:14:00Z" }, "Beatriz Dutra");
    expect(name).toBe("audio-beatriz-dutra-2026-12-15_0814.ogg");
  });

  it("usa a extensão do tipo quando o mime falta", () => {
    expect(extensionFor(null, "image")).toBe("jpg");
    expect(extensionFor("application/pdf", "document")).toBe("pdf");
    expect(slugForFile("  ")).toBe("contato");
  });

  it("gera o texto no formato do WhatsApp, com autor da equipe e marca de mídia", () => {
    const text = buildConversationText([
      { content: "Oi, segue o áudio", source: "incoming", type: "text", sender_id: null, timestamp: "2026-12-15T11:14:00Z", created_at: "2026-12-15T11:14:00Z" },
      { content: null, source: "incoming", type: "audio", sender_id: null, timestamp: "2026-12-15T11:15:00Z", created_at: "2026-12-15T11:15:00Z" },
      { content: "Recebido!", source: "outgoing", type: "text", sender_id: "u1", timestamp: "2026-12-15T11:16:00Z", created_at: "2026-12-15T11:16:00Z" },
    ], { contactName: "Beatriz", senderNames: { u1: "Ana" } });
    expect(text).toContain("15/12/2026 08:14 - Beatriz: Oi, segue o áudio");
    expect(text).toContain("15/12/2026 08:15 - Beatriz: <áudio>");
    expect(text).toContain("15/12/2026 08:16 - Ana: Recebido!");
  });

  it("nomeia o arquivo exportado", () => {
    expect(conversationFileName("Beatriz Dutra")).toMatch(/^conversa-beatriz-dutra-\d{4}-\d{2}-\d{2}\.txt$/);
  });
});

describe("compartilhar mídia", () => {
  it("pede um segundo toque quando o navegador recusa por falta de gesto", async () => {
    const { shareFile } = await import("./whatsappExport");
    const file = new File(["x"], "audio.ogg", { type: "audio/ogg" });
    const original = { share: navigator.share, canShare: navigator.canShare };
    Object.assign(navigator, {
      canShare: () => true,
      share: () => Promise.reject(new DOMException("no gesture", "NotAllowedError")),
    });
    try {
      expect(await shareFile(file)).toBe("needs_tap");
      Object.assign(navigator, { share: () => Promise.reject(new DOMException("closed", "AbortError")) });
      expect(await shareFile(file)).toBe("cancelled");
      Object.assign(navigator, { share: () => Promise.resolve() });
      expect(await shareFile(file)).toBe("shared");
    } finally {
      Object.assign(navigator, original);
    }
  });
});
