import { describe, expect, it } from "vitest";
import {
  attendanceDbError, attendanceStatusOf, canScheduleFor, dueReminders, formatWhen,
  fromLocalInputValue, matchesAttendanceFilter, quickTimes, scheduleErrorText, toLocalInputValue,
} from "./whatsappAttendance";

describe("fila de atendimento", () => {
  const chat = (over: Record<string, unknown> = {}) => ({ id: "c1", attendance_status: "open", assigned_user_id: "u1", ...over });

  it("filtra por responsável, status e retornos", () => {
    const due = new Set(["c2"]);
    expect(matchesAttendanceFilter(chat(), "mine", { userId: "u1", dueReminderChatIds: due })).toBe(true);
    expect(matchesAttendanceFilter(chat(), "mine", { userId: "u2", dueReminderChatIds: due })).toBe(false);
    expect(matchesAttendanceFilter(chat({ attendance_status: "waiting" }), "waiting", { dueReminderChatIds: due })).toBe(true);
    expect(matchesAttendanceFilter(chat({ attendance_status: null }), "open", { dueReminderChatIds: due })).toBe(true);
    expect(matchesAttendanceFilter(chat(), "reminders", { dueReminderChatIds: due })).toBe(false);
    expect(matchesAttendanceFilter(chat({ id: "c2" }), "reminders", { dueReminderChatIds: due })).toBe(true);
    expect(attendanceStatusOf("qualquer")).toBe("open");
  });

  it("lembretes vencidos ignoram os concluídos e os de outra pessoa", () => {
    const now = new Date("2026-12-15T12:00:00Z");
    const list = [
      { id: "a", chat_id: "c1", assigned_user_id: "u1", created_by: "u1", remind_at: "2026-12-15T11:00:00Z", note: null, done_at: null },
      { id: "b", chat_id: "c2", assigned_user_id: "u2", created_by: "u2", remind_at: "2026-12-15T11:00:00Z", note: null, done_at: null },
      { id: "c", chat_id: "c3", assigned_user_id: "u1", created_by: "u1", remind_at: "2026-12-15T13:00:00Z", note: null, done_at: null },
      { id: "d", chat_id: "c4", assigned_user_id: "u1", created_by: "u1", remind_at: "2026-12-15T10:00:00Z", note: null, done_at: "2026-12-15T10:30:00Z" },
    ];
    expect(dueReminders(list, now, "u1").map((r) => r.id)).toEqual(["a"]);
    expect(dueReminders(list, now).map((r) => r.id)).toEqual(["a", "b"]);
  });

  it("atalhos de horário são sempre no futuro", () => {
    const now = new Date(2026, 11, 15, 10, 30); // terça
    const options = quickTimes(now);
    expect(options.map((o) => o.label)).toEqual(["Em 1 hora", "Hoje às 18h", "Amanhã às 9h", "Amanhã às 14h", "Segunda às 9h"]);
    expect(options.every((o) => o.at.getTime() > now.getTime())).toBe(true);
    const evening = quickTimes(new Date(2026, 11, 15, 19, 0));
    expect(evening.some((o) => o.label === "Hoje às 18h")).toBe(false);
  });

  it("converte o campo de data e hora local", () => {
    const date = new Date(2026, 11, 16, 9, 5);
    expect(toLocalInputValue(date)).toBe("2026-12-16T09:05");
    expect(fromLocalInputValue("2026-12-16T09:05")?.getTime()).toBe(date.getTime());
    expect(fromLocalInputValue("amanhã")).toBeNull();
    expect(formatWhen(new Date(2026, 11, 16, 9, 5).toISOString(), new Date(2026, 11, 15, 8, 0))).toBe("amanhã às 09:05");
  });

  it("só agenda para conversas individuais e traduz os erros", () => {
    expect(canScheduleFor("5511999998888@s.whatsapp.net")).toBe(true);
    expect(canScheduleFor("120363000@g.us")).toBe(false);
    expect(canScheduleFor("123@lid")).toBe(false);
    expect(scheduleErrorText("whatsapp_disconnected")).toBe("o WhatsApp estava desconectado");
    expect(scheduleErrorText("xyz")).toBe("não foi possível enviar");
    expect(attendanceDbError({ message: 'new row: whatsapp_schedule_time_invalid' }, "x")).toMatch(/horário/);
    expect(attendanceDbError(null, "padrão")).toBe("padrão");
  });
});
