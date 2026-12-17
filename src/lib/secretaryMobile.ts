/**
 * Celular da secretária (escolha do Matheus em 17/12/2026, galeria H1 · N1 · Q2 · D1):
 * abre nas Conversas, barra com Atendimento primeiro, botão + flutuante e tamanho confortável.
 */
export const SECRETARY_CHAT_AUTO_OPEN_KEY = "sett:secretary-chat-opened";

/** Abre as Conversas sozinho só uma vez por sessão, ao cair no painel inicial. */
export function shouldAutoOpenSecretaryChat(opts: {
  isSecretary: boolean;
  isMobile: boolean;
  isAvailable: boolean;
  pathname: string;
  alreadyOpened: boolean;
}): boolean {
  return opts.isSecretary && opts.isMobile && opts.isAvailable && !opts.alreadyOpened
    && opts.pathname.replace(/\/+$/, "") === "/trainer";
}

const keyFor = (userId?: string | null) => `${SECRETARY_CHAT_AUTO_OPEN_KEY}:${userId ?? "anon"}`;

/** Marcador por usuário: outra pessoa que entrar na mesma aba tem a própria abertura. */
export function readSecretaryChatOpened(storage: Pick<Storage, "getItem"> | null | undefined, userId?: string | null): boolean {
  try { return storage?.getItem(keyFor(userId)) === "1"; } catch { return false; }
}

export function markSecretaryChatOpened(storage: Pick<Storage, "setItem"> | null | undefined, userId?: string | null): void {
  try { storage?.setItem(keyFor(userId), "1"); } catch { /* sem armazenamento: abre de novo na próxima vez */ }
}

const firstName = (full?: string | null) => (full ?? "").trim().split(/\s+/)[0] || "";

/** Rascunho do WhatsApp com o link; a secretária revisa antes de enviar. */
export function paymentLinkMessage(fullName: string | null | undefined, link: string): string {
  const nome = firstName(fullName);
  return `${nome ? `Oi, ${nome}! ` : "Oi! "}Segue o link para o pagamento do seu plano: ${link}`;
}
