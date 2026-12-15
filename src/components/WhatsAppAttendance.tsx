import { useCallback, useEffect, useState } from "react";
import { AlarmClock, CalendarClock, Check, Loader2, StickyNote, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  ATTENDANCE_STATUS, attendanceDbError, attendanceStatusOf, canScheduleFor, formatWhen, fromLocalInputValue,
  quickTimes, scheduleErrorText, toLocalInputValue,
  type AttendanceStatus, type ChatNote, type ChatReminder, type ScheduledMessage,
} from "@/lib/whatsappAttendance";

type Member = { user_id: string; full_name: string };
type AttendanceChat = {
  id: string;
  company_id: string;
  remote_jid: string;
  attendance_status?: string | null;
  assigned_user_id?: string | null;
};
const NOBODY = "__nobody__";

/** Status da conversa (aberta / aguardando aluno / resolvida) e responsável. */
export function AttendanceControls({ chat, members, onPatch }: {
  chat: AttendanceChat;
  members: Member[];
  onPatch: (chatId: string, patch: Partial<AttendanceChat>) => void;
}) {
  const [saving, setSaving] = useState(false);
  const status = attendanceStatusOf(chat.attendance_status);
  const save = async (patch: { attendance_status?: AttendanceStatus; assigned_user_id?: string | null }) => {
    if (saving) return;
    setSaving(true);
    const previous = { attendance_status: chat.attendance_status, assigned_user_id: chat.assigned_user_id };
    onPatch(chat.id, patch);
    const { error } = await supabase.from("whatsapp_chats").update(patch).eq("id", chat.id).eq("company_id", chat.company_id);
    setSaving(false);
    if (error) {
      onPatch(chat.id, previous);
      toast.error(attendanceDbError(error, "Não foi possível atualizar o atendimento."));
    }
  };
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      <Select value={status} onValueChange={(value) => void save({ attendance_status: value as AttendanceStatus })} disabled={saving}>
        <SelectTrigger aria-label="Status do atendimento" className={cn("h-7 w-auto gap-1 rounded-full border-0 px-2.5 text-xs font-medium", ATTENDANCE_STATUS[status].className)}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {(Object.keys(ATTENDANCE_STATUS) as AttendanceStatus[]).map((key) => (
            <SelectItem key={key} value={key}>{ATTENDANCE_STATUS[key].label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={chat.assigned_user_id || NOBODY}
        onValueChange={(value) => void save({ assigned_user_id: value === NOBODY ? null : value })}
        disabled={saving}
      >
        <SelectTrigger aria-label="Responsável pela conversa" className="h-7 w-auto max-w-[11rem] gap-1 rounded-full px-2.5 text-xs">
          <SelectValue placeholder="Responsável" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NOBODY}>Sem responsável</SelectItem>
          {members.map((member) => (
            <SelectItem key={member.user_id} value={member.user_id}>{member.full_name}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function WhenPicker({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const options = quickTimes(new Date());
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {options.map((option) => {
          const optionValue = toLocalInputValue(option.at);
          return (
            <Button key={option.label} type="button" size="sm" variant={value === optionValue ? "default" : "outline"} className="h-7 text-xs" onClick={() => onChange(optionValue)}>
              {option.label}
            </Button>
          );
        })}
      </div>
      <Input type="datetime-local" aria-label="Data e hora" value={value} min={toLocalInputValue(new Date())} onChange={(event) => onChange(event.target.value)} className="h-8 text-xs" />
    </div>
  );
}

/** Notas internas da conversa: só a equipe vê, nunca vão para o WhatsApp. */
export function ChatNotesButton({ chatId, userId, authorNames, canDeleteAny }: {
  chatId: string;
  userId?: string | null;
  authorNames: Record<string, string>;
  canDeleteAny: boolean;
}) {
  const [notes, setNotes] = useState<ChatNote[]>([]);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const load = useCallback(async () => {
    const { data } = await supabase.from("whatsapp_chat_notes")
      .select("id, chat_id, author_id, body, created_at")
      .eq("chat_id", chatId).order("created_at", { ascending: false }).limit(100);
    // Resposta atrasada de outra conversa não sobrescreve esta.
    setNotes(((data || []) as ChatNote[]).filter((note) => note.chat_id === chatId));
  }, [chatId]);
  useEffect(() => { setNotes([]); setDraft(""); void load(); }, [load]);

  const add = async () => {
    const body = draft.trim();
    if (!body || saving) return;
    setSaving(true);
    const { error } = await supabase.from("whatsapp_chat_notes").insert({ chat_id: chatId, body });
    setSaving(false);
    if (error) { toast.error("Não foi possível salvar a nota."); return; }
    setDraft("");
    void load();
  };
  const remove = async (note: ChatNote) => {
    const { error } = await supabase.from("whatsapp_chat_notes").delete().eq("id", note.id);
    if (error) { toast.error("Não foi possível apagar a nota."); return; }
    setNotes((current) => current.filter((item) => item.id !== note.id));
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="relative h-9 w-9 shrink-0 rounded-full p-0 text-xs sm:h-8 sm:w-auto sm:gap-1.5 sm:px-3" aria-label="Notas internas" title="Notas internas (só a equipe vê)">
          <StickyNote className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">Notas</span>
          {notes.length > 0 && <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-semibold text-white">{notes.length}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(92vw,22rem)] space-y-3 p-3">
        <div>
          <p className="text-sm font-semibold">Notas internas</p>
          <p className="text-xs text-muted-foreground">Só a equipe vê. Não são enviadas ao contato.</p>
        </div>
        <Textarea value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={2000} placeholder="Ex.: pagou no Pix, falta mandar o comprovante" className="min-h-16 text-sm" />
        <Button size="sm" className="w-full" onClick={() => void add()} disabled={saving || !draft.trim()}>
          {saving ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}Salvar nota
        </Button>
        <div className="max-h-64 space-y-2 overflow-y-auto">
          {notes.length === 0 ? <p className="text-center text-xs text-muted-foreground">Nenhuma nota ainda.</p> : notes.map((note) => (
            <div key={note.id} className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-2 text-xs">
              <p className="whitespace-pre-wrap break-words">{note.body}</p>
              <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
                <span>{(note.author_id && authorNames[note.author_id]) || "Equipe"} · {formatWhen(note.created_at)}</span>
                {(canDeleteAny || note.author_id === userId) && (
                  <button type="button" onClick={() => void remove(note)} className="hover:text-destructive" aria-label="Apagar nota"><Trash2 className="h-3 w-3" /></button>
                )}
              </div>
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Lembrete de retorno ("me lembra amanhã às 10h"). */
export function ChatReminderButton({ chatId, members, userId, reminders, onChanged }: {
  chatId: string;
  members: Member[];
  userId?: string | null;
  reminders: ChatReminder[];
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [when, setWhen] = useState("");
  const [note, setNote] = useState("");
  const [assignee, setAssignee] = useState<string>(userId || NOBODY);
  const [saving, setSaving] = useState(false);
  const pending = reminders.filter((reminder) => reminder.chat_id === chatId && !reminder.done_at);
  const due = pending.some((reminder) => new Date(reminder.remind_at).getTime() <= Date.now());

  const create = async () => {
    const at = fromLocalInputValue(when);
    if (!at || at.getTime() < Date.now() - 60_000) { toast.error("Escolha um horário a partir de agora."); return; }
    setSaving(true);
    const { error } = await supabase.from("whatsapp_chat_reminders").insert({
      chat_id: chatId,
      remind_at: at.toISOString(),
      note: note.trim() || null,
      assigned_user_id: assignee === NOBODY ? null : assignee,
    });
    setSaving(false);
    if (error) { toast.error(attendanceDbError(error, "Não foi possível criar o lembrete.")); return; }
    toast.success(`Lembrete criado para ${formatWhen(at.toISOString())}.`);
    setWhen(""); setNote(""); setOpen(false);
    onChanged();
  };
  const complete = async (reminder: ChatReminder) => {
    const { error } = await supabase.from("whatsapp_chat_reminders").update({ done_at: new Date().toISOString() }).eq("id", reminder.id);
    if (error) { toast.error("Não foi possível concluir o lembrete."); return; }
    onChanged();
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant={due ? "default" : "outline"} size="sm" className={cn("relative h-9 w-9 shrink-0 rounded-full p-0 text-xs sm:h-8 sm:w-auto sm:gap-1.5 sm:px-3", due && "bg-amber-500 hover:bg-amber-500/90")} aria-label="Lembrete de retorno" title="Lembrete de retorno">
          <AlarmClock className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">Lembrete</span>
          {pending.length > 0 && !due && <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground">{pending.length}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(92vw,22rem)] space-y-3 p-3">
        <p className="text-sm font-semibold">Lembrar de retornar</p>
        {pending.length > 0 && (
          <div className="space-y-1.5">
            {pending.map((reminder) => (
              <div key={reminder.id} className={cn("flex items-start gap-2 rounded-lg border p-2 text-xs", new Date(reminder.remind_at).getTime() <= Date.now() && "border-amber-500/50 bg-amber-500/10")}>
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{formatWhen(reminder.remind_at)}</p>
                  {reminder.note && <p className="break-words text-muted-foreground">{reminder.note}</p>}
                  {reminder.assigned_user_id && reminder.assigned_user_id !== userId && (
                    <p className="text-[10px] text-muted-foreground">Para {members.find((m) => m.user_id === reminder.assigned_user_id)?.full_name || "outra pessoa"}</p>
                  )}
                </div>
                <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => void complete(reminder)}><Check className="mr-1 h-3 w-3" />Feito</Button>
              </div>
            ))}
          </div>
        )}
        <WhenPicker value={when} onChange={setWhen} />
        <Input value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} placeholder="O que fazer? (opcional)" className="h-8 text-xs" />
        <Select value={assignee} onValueChange={setAssignee}>
          <SelectTrigger aria-label="Quem será lembrado" className="h-8 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            {userId && <SelectItem value={userId}>Eu</SelectItem>}
            {members.filter((member) => member.user_id !== userId).map((member) => (
              <SelectItem key={member.user_id} value={member.user_id}>{member.full_name}</SelectItem>
            ))}
            {!userId && <SelectItem value={NOBODY}>Equipe</SelectItem>}
          </SelectContent>
        </Select>
        <Button size="sm" className="w-full" onClick={() => void create()} disabled={saving || !when}>
          {saving ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}Criar lembrete
        </Button>
      </PopoverContent>
    </Popover>
  );
}

/** Botão ao lado do "Enviar": agenda o texto digitado para depois. */
export function ScheduleMessageButton({ chat, text, signMessages, disabled, onScheduled }: {
  chat: AttendanceChat;
  text: string;
  signMessages?: boolean;
  disabled?: boolean;
  onScheduled: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [when, setWhen] = useState("");
  const [saving, setSaving] = useState(false);
  const allowed = canScheduleFor(chat.remote_jid);
  const content = text.trim();

  const schedule = async () => {
    const at = fromLocalInputValue(when);
    if (!at || at.getTime() < Date.now()) { toast.error("Escolha um horário a partir de agora."); return; }
    setSaving(true);
    const { error } = await supabase.from("whatsapp_scheduled_messages").insert({ chat_id: chat.id, content, sign_messages: Boolean(signMessages), send_at: at.toISOString() });
    setSaving(false);
    if (error) { toast.error(attendanceDbError(error, "Não foi possível agendar a mensagem.")); return; }
    toast.success(`Mensagem agendada para ${formatWhen(at.toISOString())}.`);
    setWhen(""); setOpen(false);
    onScheduled();
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-10 w-10 shrink-0 self-end sm:h-9 sm:w-9"
          disabled={disabled || !content || !allowed}
          title={allowed ? "Agendar envio" : "Agendamento só em conversas individuais"}
          aria-label="Agendar envio"
        >
          <CalendarClock className="h-4 w-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(92vw,22rem)] space-y-3 p-3">
        <p className="text-sm font-semibold">Agendar envio</p>
        <p className="line-clamp-4 whitespace-pre-wrap break-words rounded-lg bg-muted p-2 text-xs">{content}</p>
        <WhenPicker value={when} onChange={setWhen} />
        <p className="text-[11px] text-muted-foreground">
          A mensagem sai sozinha no horário, mesmo com o app fechado, com o seu nome como remetente{signMessages ? " e assinada" : ""}.
        </p>
        <Button size="sm" className="w-full" onClick={() => void schedule()} disabled={saving || !when || !content}>
          {saving ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}Agendar
        </Button>
      </PopoverContent>
    </Popover>
  );
}

/** Faixa acima do campo de texto com as mensagens agendadas da conversa. */
export function ScheduledMessagesStrip({ chatId, refreshKey }: { chatId: string; refreshKey: number }) {
  const [items, setItems] = useState<ScheduledMessage[]>([]);
  const load = useCallback(async () => {
    const since = new Date(Date.now() - 2 * 86_400_000).toISOString();
    const { data } = await supabase.from("whatsapp_scheduled_messages")
      .select("id, chat_id, created_by, content, send_at, status, error_code, sent_at")
      .eq("chat_id", chatId)
      .or(`status.in.(pending,sending),and(status.eq.failed,send_at.gte.${since})`)
      .order("send_at", { ascending: true })
      .limit(20);
    setItems(((data || []) as ScheduledMessage[]).filter((item) => item.chat_id === chatId));
  }, [chatId]);
  useEffect(() => {
    setItems([]);
    void load();
    const timer = window.setInterval(() => void load(), 20_000);
    return () => window.clearInterval(timer);
  }, [load, refreshKey]);

  const cancel = async (item: ScheduledMessage) => {
    const { data, error } = await supabase.from("whatsapp_scheduled_messages").update({ status: "cancelled" })
      .eq("id", item.id).eq("status", "pending").select("id");
    if (error || !data || data.length === 0) {
      // Já foi reservada pelo envio (ou enviada): não dá mais para cancelar.
      toast.error(error ? attendanceDbError(error, "Não foi possível cancelar.") : "Essa mensagem já está sendo enviada e não pode mais ser cancelada.");
      void load();
      return;
    }
    setItems((current) => current.filter((row) => row.id !== item.id));
    toast.success("Agendamento cancelado.");
  };

  if (items.length === 0) return null;
  return (
    <div className="mb-2 space-y-1">
      {items.map((item) => (
        <div key={item.id} className={cn("flex items-center gap-2 rounded-lg border px-2 py-1 text-xs", item.status === "failed" ? "border-destructive/40 bg-destructive/5" : "border-primary/30 bg-primary/5")}>
          <CalendarClock className="h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 flex-1 truncate">
            <span className="font-medium">
              {item.status === "failed" ? `Não enviada (${scheduleErrorText(item.error_code)})` : item.status === "sending" ? "Enviando…" : `Agendada ${formatWhen(item.send_at)}`}
            </span>
            {": "}{item.content}
          </span>
          {item.status === "pending" && (
            <button type="button" className="shrink-0 rounded p-0.5 hover:bg-black/5 dark:hover:bg-white/10" onClick={() => void cancel(item)} aria-label="Cancelar agendamento" title="Cancelar agendamento">
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
