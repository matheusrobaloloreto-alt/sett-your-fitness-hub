import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Copy, Link2, Loader2, Plus, UserPlus, Zap } from "lucide-react";
import { motion, useReducedMotion } from "framer-motion";
import { toast } from "sonner";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { WhatsAppIcon } from "@/components/WhatsAppIcon";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useWhatsAppChatPanel } from "@/components/WhatsAppChatPanelContext";
import { createPlansLink, openStudentChat } from "@/lib/studentChat";
import { paymentLinkMessage } from "@/lib/secretaryMobile";

type StudentHit = { id: string; full_name: string; whatsapp: string | null; phone: string | null };

const escapeLike = (term: string) => term.replace(/[\\%_]/g, (c) => `\\${c}`);

async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    try {
      const area = document.createElement("textarea");
      area.value = text; area.style.position = "fixed"; area.style.left = "-9999px";
      document.body.appendChild(area); area.focus(); area.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(area);
      return ok;
    } catch { return false; }
  }
}

/** Botão + flutuante da secretária no celular (galeria Q2): três ações do dia a dia. */
export function SecretaryQuickActions({ hidden, canPaymentLink, canRegistration }: {
  hidden?: boolean;
  canPaymentLink: boolean;
  canRegistration: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"menu" | "link">("menu");
  const navigate = useNavigate();
  const { isAvailable, openChatPanel } = useWhatsAppChatPanel();
  const reducedMotion = useReducedMotion();

  useEffect(() => { if (!open) setView("menu"); }, [open]);
  const run = (action: () => void) => { setOpen(false); action(); };

  return (
    <>
      {!hidden && (
        <motion.button type="button" className="sett-secretary-fab" aria-label="Ações rápidas" aria-haspopup="dialog"
          aria-expanded={open} onClick={() => setOpen(true)} whileTap={reducedMotion ? undefined : { scale: 0.94 }}
          transition={{ type: "spring", mass: 1, stiffness: 310, damping: 31 }}>
          <Plus aria-hidden="true" />
        </motion.button>
      )}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="bottom" className="max-h-[88dvh] overflow-y-auto rounded-t-3xl border-t border-border bg-card px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-5">
          {view === "menu" ? (
            <>
              <SheetHeader className="text-left">
                <SheetTitle>Ações rápidas</SheetTitle>
                <SheetDescription>O que você quer fazer agora?</SheetDescription>
              </SheetHeader>
              <div className="mt-4 grid gap-2">
                {canPaymentLink && (
                  <QuickAction icon={<Link2 aria-hidden="true" />} title="Link de pagamento"
                    hint="Escolha o aluno e copie o link" onClick={() => setView("link")} />
                )}
                {canRegistration && (
                  <QuickAction icon={<UserPlus aria-hidden="true" />} title="Novo interessado"
                    hint="Enviar o link de pré-cadastro" onClick={() => run(() => navigate("/trainer/registration"))} />
                )}
                {isAvailable && (
                  <QuickAction icon={<Zap aria-hidden="true" />} title="Mensagem rápida"
                    hint="Abra a conversa e digite / para escolher"
                    onClick={() => run(() => {
                      if (openChatPanel({ listFilter: "all" })) toast("Abra a conversa e digite / para escolher uma mensagem rápida.");
                    })} />
                )}
              </div>
            </>
          ) : (
            <PaymentLinkPanel onBack={() => setView("menu")} onSent={() => setOpen(false)} />
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}

function QuickAction({ icon, title, hint, onClick }: { icon: React.ReactNode; title: string; hint: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick}
      className="flex min-h-16 w-full items-center gap-3 rounded-2xl border border-border bg-background px-4 py-3 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:h-5 [&_svg]:w-5 [&_svg]:shrink-0 [&_svg]:text-primary">
      {icon}
      <span className="min-w-0">
        <span className="block font-semibold">{title}</span>
        <span className="block text-sm text-muted-foreground">{hint}</span>
      </span>
    </button>
  );
}

function PaymentLinkPanel({ onBack, onSent }: { onBack: () => void; onSent: () => void }) {
  const { companyId } = useAuth();
  const navigate = useNavigate();
  const { isAvailable } = useWhatsAppChatPanel();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<StudentHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [picked, setPicked] = useState<StudentHit | null>(null);
  const [link, setLink] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    const term = query.trim();
    if (term.length < 2 || !companyId) { setHits([]); setSearching(false); return; }
    let alive = true;
    setSearching(true);
    const timer = setTimeout(async () => {
      const { data, error } = await supabase.from("students").select("id, full_name, whatsapp, phone")
        .eq("company_id", companyId).ilike("full_name", `%${escapeLike(term)}%`).order("full_name").limit(8);
      if (!alive) return;
      setSearching(false);
      if (error) { setHits([]); toast.error("Não foi possível buscar os alunos. Tente de novo."); return; }
      setHits((data ?? []) as StudentHit[]);
    }, 250);
    return () => { alive = false; clearTimeout(timer); };
  }, [query, companyId]);

  const create = async (student: StudentHit) => {
    setPicked(student); setLink(""); setCreating(true);
    try {
      const url = await createPlansLink(student.id);
      setLink(url);
      toast.success(await copyText(url) ? "Link copiado. Ele vale por 30 dias." : "Link criado. Toque em Copiar.");
    } catch (error) {
      setPicked(null);
      toast.error(error instanceof Error ? error.message : "Não foi possível criar o link de pagamento.");
    } finally { setCreating(false); }
  };

  const send = async () => {
    if (!picked || !link) return;
    try {
      await openStudentChat({
        navigate, routePrefix: "trainer", companyId: companyId ?? undefined, studentId: picked.id,
        phone: picked.whatsapp || picked.phone, contactName: picked.full_name,
        message: paymentLinkMessage(picked.full_name, link),
        onNoChat: () => { void copyText(link); toast("Esse aluno não tem WhatsApp cadastrado. O link está copiado."); },
      });
      onSent();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível abrir a conversa.");
    }
  };

  return (
    <>
      <SheetHeader className="text-left">
        <button type="button" onClick={onBack} className="-ml-1 mb-1 inline-flex min-h-11 w-fit items-center gap-1 text-sm text-primary">
          <ArrowLeft aria-hidden="true" className="h-4 w-4" /> Ações rápidas
        </button>
        <SheetTitle>Link de pagamento</SheetTitle>
        <SheetDescription>Busque o aluno pelo nome. O link mostra os planos e vale por 30 dias.</SheetDescription>
      </SheetHeader>
      {!link ? (
        <div className="mt-4 grid gap-2">
          <Input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Nome do aluno"
            aria-label="Nome do aluno" disabled={creating} />
          {creating && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Criando o link de {picked?.full_name}…</p>}
          {!creating && searching && <p role="status" className="text-sm text-muted-foreground">Buscando…</p>}
          {!creating && !searching && query.trim().length >= 2 && hits.length === 0 && (
            <p role="status" className="text-sm text-muted-foreground">Nenhum aluno com esse nome.</p>
          )}
          {!creating && hits.length > 0 && (
            <ul className="grid gap-1" aria-label="Alunos encontrados">
              {hits.map((hit) => (
                <li key={hit.id}>
                  <button type="button" onClick={() => void create(hit)}
                    className="flex min-h-12 w-full items-center rounded-xl border border-border bg-background px-3 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    {hit.full_name}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="mt-4 grid gap-3">
          <p className="text-sm">Link de <strong>{picked?.full_name}</strong>:</p>
          <p className="break-all rounded-xl border border-border bg-background p-3 font-mono text-xs">{link}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {isAvailable && (
              <Button className="min-h-12" onClick={() => void send()}><WhatsAppIcon className="mr-2 h-4 w-4" />Enviar pelo WhatsApp</Button>
            )}
            <Button variant="outline" className="min-h-12" onClick={() => void copyText(link).then((ok) => ok ? toast.success("Link copiado.") : toast.error("Não deu para copiar. Segure o link para copiar."))}>
              <Copy className="mr-2 h-4 w-4" aria-hidden="true" />Copiar de novo
            </Button>
            <Button variant="ghost" className="min-h-12" onClick={() => { setLink(""); setPicked(null); setQuery(""); }}>Outro aluno</Button>
          </div>
          {isAvailable && <p className="text-xs text-muted-foreground">Abre a conversa com a mensagem pronta; você confere e envia.</p>}
        </div>
      )}
    </>
  );
}
