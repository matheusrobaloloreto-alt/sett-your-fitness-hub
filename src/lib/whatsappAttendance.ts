// Regras da fila de atendimento da aba de conversas (secretária).

export type AttendanceStatus = "open" | "waiting" | "resolved";

export const ATTENDANCE_STATUS: Record<AttendanceStatus, { label: string; short: string; className: string }> = {
  open: { label: "Aberta", short: "Aberta", className: "bg-sky-500/15 text-sky-700 dark:text-sky-300" },
  waiting: { label: "Aguardando aluno", short: "Aguardando", className: "bg-amber-500/15 text-amber-700 dark:text-amber-300" },
  resolved: { label: "Resolvida", short: "Resolvida", className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" },
};

export function attendanceStatusOf(value: unknown): AttendanceStatus {
  return value === "waiting" || value === "resolved" ? value : "open";
}

export type AttendanceFilter = "all" | "mine" | "open" | "waiting" | "resolved" | "reminders";

export type ChatReminder = {
  id: string;
  chat_id: string;
  assigned_user_id: string | null;
  created_by: string | null;
  remind_at: string;
  note: string | null;
  done_at: string | null;
};

export type ScheduledMessage = {
  id: string;
  chat_id: string;
  created_by: string | null;
  content: string;
  send_at: string;
  status: "pending" | "sending" | "sent" | "failed" | "cancelled";
  error_code: string | null;
  sent_at: string | null;
};

export type ChatNote = {
  id: string;
  chat_id: string;
  author_id: string | null;
  body: string;
  created_at: string;
};

export function matchesAttendanceFilter(
  chat: { id: string; attendance_status?: string | null; assigned_user_id?: string | null },
  filter: AttendanceFilter,
  opts: { userId?: string | null; dueReminderChatIds: Set<string> },
): boolean {
  switch (filter) {
    case "mine": return Boolean(opts.userId) && chat.assigned_user_id === opts.userId;
    case "open":
    case "waiting":
    case "resolved": return attendanceStatusOf(chat.attendance_status) === filter;
    case "reminders": return opts.dueReminderChatIds.has(chat.id);
    default: return true;
  }
}

/** Lembretes vencidos (ou vencendo agora), por conversa. */
export function dueReminders(reminders: ChatReminder[], now: Date, userId?: string | null) {
  return reminders.filter((reminder) => !reminder.done_at
    && new Date(reminder.remind_at).getTime() <= now.getTime()
    && (!userId || !reminder.assigned_user_id || reminder.assigned_user_id === userId));
}

/** Atalhos de horário: "em 1 hora", "hoje às 18h", "amanhã às 9h", "segunda às 9h". */
export function quickTimes(now: Date): { label: string; at: Date }[] {
  const at = (days: number, hour: number) => {
    const date = new Date(now);
    date.setDate(date.getDate() + days);
    date.setHours(hour, 0, 0, 0);
    return date;
  };
  const options: { label: string; at: Date }[] = [
    { label: "Em 1 hora", at: new Date(now.getTime() + 60 * 60 * 1000) },
  ];
  if (now.getHours() < 17) options.push({ label: "Hoje às 18h", at: at(0, 18) });
  options.push({ label: "Amanhã às 9h", at: at(1, 9) });
  options.push({ label: "Amanhã às 14h", at: at(1, 14) });
  const daysToMonday = ((8 - now.getDay()) % 7) || 7;
  if (daysToMonday > 1) options.push({ label: "Segunda às 9h", at: at(daysToMonday, 9) });
  return options;
}

/** Valor para <input type="datetime-local"> no fuso do navegador. */
export function toLocalInputValue(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function fromLocalInputValue(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatWhen(iso: string, now = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const time = date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const dayDiff = Math.round((new Date(date).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000);
  if (dayDiff === 0) return `hoje às ${time}`;
  if (dayDiff === 1) return `amanhã às ${time}`;
  if (dayDiff === -1) return `ontem às ${time}`;
  return `${date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })} às ${time}`;
}

/** Só conversas individuais com número podem receber mensagem agendada. */
export function canScheduleFor(remoteJid: string | null | undefined): boolean {
  return /^[1-9]\d{7,14}@s\.whatsapp\.net$/.test(String(remoteJid || ""));
}

const SCHEDULE_ERRORS: Record<string, string> = {
  whatsapp_disconnected: "o WhatsApp estava desconectado",
  expired: "o horário passou há mais de 6 horas sem envio",
  recipient_unsupported: "este contato não aceita agendamento",
  recipient_changed: "o contato da conversa mudou",
  chat_unavailable: "a conversa não existe mais",
  dispatch_uncertain: "envio incerto; confira a conversa antes de reenviar",
  max_attempts: "várias tentativas falharam",
  whatsapp_provider_not_configured: "o WhatsApp não está configurado",
  signature_name_missing: "falta o seu nome no perfil para assinar a mensagem",
};

export function scheduleErrorText(code: string | null | undefined): string {
  return (code && SCHEDULE_ERRORS[code]) || "não foi possível enviar";
}

const DB_ERRORS: Record<string, string> = {
  whatsapp_schedule_recipient_unsupported: "Só dá para agendar em conversas individuais com número de telefone.",
  whatsapp_schedule_time_invalid: "Escolha um horário a partir de agora (até 90 dias).",
  whatsapp_schedule_not_pending: "Essa mensagem já foi processada e não pode mais ser alterada.",
  whatsapp_assignee_not_staff: "Essa pessoa não faz parte da equipe desta empresa.",
};

export function attendanceDbError(error: { message?: string } | null | undefined, fallback: string): string {
  const message = error?.message || "";
  const code = Object.keys(DB_ERRORS).find((key) => message.includes(key));
  return code ? DB_ERRORS[code] : fallback;
}
