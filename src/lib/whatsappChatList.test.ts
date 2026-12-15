import { describe, expect, it } from "vitest";
import { mergeRealtimeChat, sortChatsByLastMessage, withPinnedFirst } from "./whatsappChatList";

type Row = { id: string; last_message_at: string | null; last_message?: string | null; lastMessage?: string; student?: unknown; unread_count?: number };

const chat = (id: string, at: string | null, extra: Partial<Row> = {}): Row => ({ id, last_message_at: at, ...extra });

describe("sortChatsByLastMessage", () => {
  it("puts the most recent first and chats without messages last, keeping ties in order", () => {
    const sorted = sortChatsByLastMessage([
      chat("a", null),
      chat("b", "2026-12-15T10:00:00Z"),
      chat("c", "2026-12-15T12:00:00Z"),
      chat("d", "2026-12-15T10:00:00Z"),
    ]);
    expect(sorted.map((c) => c.id)).toEqual(["c", "b", "d", "a"]);
  });
});

describe("mergeRealtimeChat", () => {
  const list = [
    chat("a", "2026-12-15T12:00:00Z", { lastMessage: "oi", student: { full_name: "Ana" } }),
    chat("b", "2026-12-15T11:00:00Z", { lastMessage: "tudo bem?", unread_count: 0 }),
  ];

  it("updates one chat in place, refreshes the preview and moves it to the top", () => {
    const next = mergeRealtimeChat(list, { id: "b", last_message_at: "2026-12-15T13:00:00Z", last_message: "chegou", unread_count: 2 });
    expect(next.map((c) => c.id)).toEqual(["b", "a"]);
    expect(next[0]).toMatchObject({ lastMessage: "chegou", unread_count: 2 });
    expect(next[1]).toBe(list[0]);
  });

  it("keeps the linked student and fields the event left out", () => {
    const next = mergeRealtimeChat(list, { id: "a", unread_count: 1, student: null } as Partial<Row> & { id: string });
    expect(next[0]).toMatchObject({ id: "a", lastMessage: "oi", unread_count: 1, student: { full_name: "Ana" } });
  });

  it("returns the same list when the chat is not loaded", () => {
    expect(mergeRealtimeChat(list, { id: "z", unread_count: 1 })).toBe(list);
  });
});

describe("withPinnedFirst", () => {
  it("shows pinned chats first, most recently pinned on top, and keeps the rest in order", () => {
    const list = [chat("a", null), chat("b", null), chat("c", null), chat("d", null)];
    const ordered = withPinnedFirst(list, { c: "2026-12-15T09:00:00Z", d: "2026-12-15T10:00:00Z" });
    expect(ordered.map((c) => c.id)).toEqual(["d", "c", "a", "b"]);
  });

  it("returns the list untouched when nothing is pinned", () => {
    const list = [chat("a", null)];
    expect(withPinnedFirst(list, {})).toBe(list);
  });
});
