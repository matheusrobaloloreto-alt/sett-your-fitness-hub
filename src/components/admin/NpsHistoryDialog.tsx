import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type Feedback = {
  id: string; student_id: string; nps: number | null; created_at: string;
  applied: boolean; wants_adjustment: boolean | null; adjustment_notes: string | null;
  goals_aligned: boolean | null;
};
type Entry = Feedback & { studentName: string };
const PAGE_SIZE = 20;
const dateLabel = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Data indisponível" : date.toLocaleString("pt-BR");
};

export function NpsHistoryDialog({ companyId, open, onOpenChange }: {
  companyId: string | null | undefined; open: boolean; onOpenChange: (open: boolean) => void;
}) {
  const [rows, setRows] = useState<Entry[]>([]);
  const [dataCompany, setDataCompany] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [hasMore, setHasMore] = useState(false);
  const [reload, setReload] = useState(0);
  const cursor = useRef<Feedback | null>(null);
  const scope = useRef({ companyId, open, busy: false });
  if (scope.current.companyId !== companyId || scope.current.open !== open) scope.current = { companyId, open, busy: false };

  const loadPage = async (reset: boolean) => {
    const requestScope = scope.current;
    if (!requestScope.open || !requestScope.companyId || requestScope.busy) return;
    requestScope.busy = true;
    setLoading(true); setError("");
    const anchor = reset ? null : cursor.current;
    try {
      // No applied filter: reviewed responses belong to the history too.
      let query = supabase.from("cycle_feedback")
        .select("id,student_id,nps,created_at,applied,wants_adjustment,adjustment_notes,goals_aligned")
        .eq("company_id", requestScope.companyId)
        .order("created_at", { ascending: false }).order("id", { ascending: false })
        .limit(PAGE_SIZE + 1);
      if (anchor) query = query.or(`created_at.lt.${anchor.created_at},and(created_at.eq.${anchor.created_at},id.lt.${anchor.id})`);
      const result = await query;
      if (result.error || !Array.isArray(result.data)) throw new Error("history_read_failed");
      const page = (result.data as Feedback[]).slice(0, PAGE_SIZE);
      const ids = [...new Set(page.map(row => row.student_id))];
      let names: Record<string, string> = {};
      if (ids.length) {
        const students = await supabase.from("students").select("id,full_name")
          .eq("company_id", requestScope.companyId).in("id", ids);
        if (students.error || !Array.isArray(students.data)) throw new Error("history_names_failed");
        names = Object.fromEntries(students.data.map(student => [student.id, student.full_name]));
      }
      if (scope.current !== requestScope) return;
      const entries = page.map(row => ({ ...row, studentName: names[row.student_id] || "Aluno indisponível" }));
      setRows(previous => reset ? entries : [...previous, ...entries.filter(row => !previous.some(item => item.id === row.id))]);
      setDataCompany(requestScope.companyId);
      cursor.current = page.at(-1) || anchor;
      setHasMore(result.data.length > PAGE_SIZE);
    } catch {
      if (scope.current === requestScope) setError("Não foi possível carregar o histórico de NPS. Tente novamente.");
    } finally {
      requestScope.busy = false;
      if (scope.current === requestScope) setLoading(false);
    }
  };

  useEffect(() => {
    setRows([]); setDataCompany(null); setHasMore(false); cursor.current = null;
    void loadPage(true);
    // A new scope invalidates late responses, including on unmount.
    return () => { scope.current = { ...scope.current, busy: false }; };
  }, [companyId, open, reload]);

  const visible = dataCompany === companyId ? rows : [];
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-w-2xl">
      <DialogHeader>
        <DialogTitle>Histórico de NPS</DialogTitle>
        <DialogDescription>Respostas do feedback de ciclo, da mais recente à mais antiga, incluindo as já revisadas.</DialogDescription>
      </DialogHeader>
      <div className="max-h-[65vh] space-y-3 overflow-y-auto pr-1" aria-label="Respostas de NPS" aria-busy={loading}>
        {error && <div role="alert" className="text-sm text-destructive">{error}<Button variant="outline" size="sm" className="ml-2" onClick={() => visible.length ? void loadPage(false) : setReload(value => value + 1)}>Tentar novamente</Button></div>}
        {!loading && !error && !visible.length && <p className="text-sm text-muted-foreground">Nenhum feedback de ciclo registrado.</p>}
        {visible.map(row => <article key={row.id} className="space-y-2 rounded-lg border p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0"><p className="break-words font-medium">{row.studentName}</p><p className="text-xs text-muted-foreground">{dateLabel(row.created_at)}</p></div>
            <Badge variant="outline">{row.nps == null ? "NPS não informado" : `NPS ${row.nps}/10`}</Badge>
          </div>
          <p className="text-xs text-muted-foreground">{row.applied ? "Revisado" : "Pendente de revisão"}{row.goals_aligned == null ? "" : row.goals_aligned ? " · Objetivos mantidos" : " · Objetivos mudaram"}</p>
          {row.wants_adjustment && <p className="whitespace-pre-wrap break-words text-sm"><strong>Ajuste solicitado:</strong> {row.adjustment_notes || "Sem observações adicionais."}</p>}
        </article>)}
        {loading && <p role="status" className="text-sm text-muted-foreground">Carregando histórico…</p>}
        {hasMore && <Button variant="outline" className="w-full" disabled={loading} onClick={() => void loadPage(false)}>Carregar mais respostas</Button>}
      </div>
    </DialogContent>
  </Dialog>;
}
