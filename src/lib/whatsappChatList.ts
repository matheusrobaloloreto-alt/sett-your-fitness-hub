// Lista de conversas do WhatsApp interno: atualização em tempo real e ordem de exibição.

type ListChat = {
  id: string;
  last_message_at: string | null;
  last_message?: string | null;
  lastMessage?: string;
  student?: unknown;
};

function timeOf(value: string | null | undefined) {
  const time = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(time) ? time : -Infinity;
}

/** Mais recente primeiro; conversas sem mensagem por último. Mantém a ordem nos empates. */
export function sortChatsByLastMessage<T extends ListChat>(chats: T[]): T[] {
  return chats
    .map((chat, index) => ({ chat, index }))
    .sort((a, b) => (timeOf(b.chat.last_message_at) - timeOf(a.chat.last_message_at)) || (a.index - b.index))
    .map(({ chat }) => chat);
}

/**
 * Aplica a linha nova de whatsapp_chats vinda do tempo real sem recarregar a lista.
 * Campos ausentes no evento (o Postgres omite textos grandes que não mudaram) ficam como estavam;
 * o aluno vinculado (vem de outra tabela) é preservado.
 */
export function mergeRealtimeChat<T extends ListChat>(chats: T[], row: Partial<T> & { id: string }): T[] {
  let found = false;
  const next = chats.map((chat) => {
    if (chat.id !== row.id) return chat;
    found = true;
    const merged = { ...chat } as T;
    for (const [key, value] of Object.entries(row)) {
      if (value === undefined || key === "student" || key === "lastMessage") continue;
      (merged as Record<string, unknown>)[key] = value;
    }
    if (row.last_message !== undefined) merged.lastMessage = row.last_message || "";
    return merged;
  });
  return found ? sortChatsByLastMessage(next) : chats;
}

/** Conversas fixadas primeiro (mais recente fixada no topo), depois a ordem recebida. */
export function withPinnedFirst<T extends { id: string }>(chats: T[], pinnedAt: Record<string, string>): T[] {
  const pinned = chats.filter((chat) => pinnedAt[chat.id]);
  if (pinned.length === 0) return chats;
  pinned.sort((a, b) => timeOf(pinnedAt[b.id]) - timeOf(pinnedAt[a.id]));
  return [...pinned, ...chats.filter((chat) => !pinnedAt[chat.id])];
}
