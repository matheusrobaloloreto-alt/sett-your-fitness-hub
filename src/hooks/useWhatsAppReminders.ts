import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { dueReminders, type ChatReminder } from "@/lib/whatsappAttendance";

/** Lembretes de retorno em aberto da empresa, com aviso na tela quando vencem. */
export function useWhatsAppReminders(companyId: string | null | undefined, userId: string | null | undefined, onOpenChat: (chatId: string) => void) {
  const [reminders, setReminders] = useState<ChatReminder[]>([]);
  const [now, setNow] = useState(() => new Date());
  const notifiedRef = useRef<Set<string>>(new Set());
  const openChatRef = useRef(onOpenChat);
  useEffect(() => { openChatRef.current = onOpenChat; }, [onOpenChat]);

  const companyRef = useRef(companyId);
  useEffect(() => { companyRef.current = companyId; }, [companyId]);

  const reload = useCallback(async () => {
    if (!companyId) {
      setReminders([]);
      return;
    }
    const { data, error } = await supabase
      .from("whatsapp_chat_reminders")
      .select("id, chat_id, assigned_user_id, created_by, remind_at, note, done_at")
      .eq("company_id", companyId)
      .is("done_at", null)
      .order("remind_at", { ascending: true })
      .limit(500);
    // Resposta atrasada da empresa anterior (troca de empresa do master) é descartada.
    if (!error && companyRef.current === companyId) setReminders((data || []) as ChatReminder[]);
  }, [companyId]);

  useEffect(() => {
    notifiedRef.current.clear();
    setReminders([]);
    void reload();
  }, [reload]);

  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = window.setInterval(tick, 30_000);
    // Lembretes criados por colegas para mim chegam com a tela aberta.
    const refresh = window.setInterval(() => void reload(), 60_000);
    const onFocus = () => { tick(); void reload(); };
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(timer);
      window.clearInterval(refresh);
      window.removeEventListener("focus", onFocus);
    };
  }, [reload]);

  const mine = useMemo(() => (userId ? dueReminders(reminders, now, userId) : []), [reminders, now, userId]);
  const dueChatIds = useMemo(() => new Set(mine.map((reminder) => reminder.chat_id)), [mine]);

  useEffect(() => {
    const fresh = mine.filter((reminder) => !notifiedRef.current.has(reminder.id));
    if (fresh.length === 0) return;
    fresh.forEach((reminder) => notifiedRef.current.add(reminder.id));
    if (fresh.length > 2) {
      // Vários de uma vez (ex.: ao abrir a tela): um aviso só.
      toast(`${fresh.length} conversas para retornar`, {
        description: "Use o filtro Atendimento → Retornos para agora.",
        duration: 15_000,
      });
      return;
    }
    for (const reminder of fresh) {
      toast("Hora de retornar uma conversa", {
        description: reminder.note || "Você marcou um lembrete de retorno.",
        duration: 15_000,
        action: { label: "Abrir conversa", onClick: () => openChatRef.current(reminder.chat_id) },
      });
    }
  }, [mine]);

  return { reminders, dueChatIds, dueCount: mine.length, reload };
}
