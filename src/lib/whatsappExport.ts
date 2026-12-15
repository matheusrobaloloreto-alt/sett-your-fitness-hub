// Baixar, compartilhar e exportar mensagens da aba de conversas.
// Sem dependências novas: usa fetch + Blob e, no celular, a Web Share API.

const EXTENSIONS: Record<string, string> = {
  "audio/ogg": "ogg", "audio/opus": "ogg", "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/aac": "aac",
  "audio/wav": "wav", "audio/webm": "webm", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
  "image/gif": "gif", "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov", "application/pdf": "pdf",
};
const TYPE_LABEL: Record<string, string> = { audio: "audio", image: "imagem", video: "video", document: "arquivo", sticker: "figurinha" };

export function slugForFile(value: string | null | undefined): string {
  const slug = String(value || "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug || "contato";
}

function baseMime(mime: string | null | undefined): string {
  return String(mime || "").split(";")[0].trim().toLowerCase();
}

export function extensionFor(mime: string | null | undefined, type?: string | null): string {
  const clean = baseMime(mime);
  if (EXTENSIONS[clean]) return EXTENSIONS[clean];
  if (type === "audio") return "ogg";
  if (type === "image" || type === "sticker") return "jpg";
  if (type === "video") return "mp4";
  return clean.split("/")[1]?.replace(/[^a-z0-9]/g, "") || "bin";
}

const stamp = (iso: string | null | undefined) => {
  const date = iso ? new Date(iso) : new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(Number.isNaN(date.getTime()) ? new Date() : date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value || "00";
  return `${get("year")}-${get("month")}-${get("day")}_${get("hour")}${get("minute")}`;
};

export function mediaFileName(msg: { type?: string | null; media_type?: string | null; timestamp?: string | null; created_at?: string | null }, contactName?: string | null): string {
  const kind = TYPE_LABEL[String(msg.type || "")] || "midia";
  return `${kind}-${slugForFile(contactName)}-${stamp(msg.timestamp || msg.created_at)}.${extensionFor(msg.media_type, msg.type)}`;
}

async function fetchBlob(src: string): Promise<Blob> {
  const response = await fetch(src);
  if (!response.ok) throw new Error("Não foi possível baixar a mídia agora. Tente de novo.");
  return response.blob();
}

export function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export async function downloadMedia(src: string, fileName: string) {
  saveBlob(await fetchBlob(src), fileName);
}

export function canShareFiles(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.share === "function" && typeof navigator.canShare === "function";
}

export async function prepareMediaFile(src: string, fileName: string, mime?: string | null): Promise<File> {
  const blob = await fetchBlob(src);
  return new File([blob], fileName, { type: baseMime(mime) || blob.type || "application/octet-stream" });
}

export type ShareResult = "shared" | "downloaded" | "cancelled" | "needs_tap";

/**
 * Compartilha o arquivo (WhatsApp, e-mail, Drive…) pelo menu do sistema; sem suporte, baixa.
 * O navegador só abre o menu logo após um toque: se o download demorou e o toque
 * expirou, devolve "needs_tap" para a tela pedir um segundo toque com o arquivo pronto.
 */
export async function shareFile(file: File): Promise<ShareResult> {
  if (!canShareFiles() || !navigator.canShare({ files: [file] })) {
    saveBlob(file, file.name);
    return "downloaded";
  }
  try {
    await navigator.share({ files: [file], title: file.name });
    return "shared";
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
    if (error instanceof DOMException && error.name === "NotAllowedError") return "needs_tap";
    throw error;
  }
}

export type ExportableMessage = {
  content: string | null;
  source: string | null;
  type: string | null;
  sender_id: string | null;
  timestamp: string | null;
  created_at: string;
  media_type?: string | null;
};

const MEDIA_TEXT: Record<string, string> = {
  audio: "<áudio>", image: "<imagem>", video: "<vídeo>", document: "<arquivo>", sticker: "<figurinha>",
};

function displayTime(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(date).replace(",", "");
}

/** Texto no formato da exportação do WhatsApp: "15/12/2026 08:14 - Nome: mensagem". */
export function buildConversationText(
  messages: ExportableMessage[],
  opts: { contactName: string; companyName?: string | null; senderNames: Record<string, string> },
): string {
  const lines = messages.map((msg) => {
    const outgoing = msg.source === "outgoing";
    const who = outgoing
      ? (msg.sender_id && opts.senderNames[msg.sender_id]) || opts.companyName || "Equipe"
      : opts.contactName;
    const media = msg.type && msg.type !== "text" ? MEDIA_TEXT[msg.type] || `<${msg.type}>` : "";
    const text = [media, (msg.content || "").trim()].filter(Boolean).join(" ");
    return `${displayTime(msg.timestamp || msg.created_at)} - ${who}: ${text || "<mensagem sem texto>"}`;
  });
  return [`Conversa com ${opts.contactName} — exportada pelo SETT em ${displayTime(new Date().toISOString())}`, "", ...lines, ""].join("\n");
}

export function conversationFileName(contactName: string): string {
  return `conversa-${slugForFile(contactName)}-${stamp(null).slice(0, 10)}.txt`;
}
