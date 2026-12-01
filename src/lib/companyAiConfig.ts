// White-label: configuração da "IA-coração" por empresa.
// Fonte de verdade da persona/metodologia/nome do assistente que a IA (e as edge functions) devem usar.
// PADRÃO do app (SettApp) = assistente "Setty". Cada empresa pode trocar na Central de IA.
// (A BN Performance Training tem sua própria config semeada com "BNITO".)
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export interface CompanyAiConfig {
  assistant_name: string;
  consultancy_name: string | null;
  methodology: string | null;
  plans_payment: string | null;
  tone: string | null;
  // Campos completos para moldar a IA ao dono da unidade:
  owner_credentials: string | null;
  niche_audience: string | null;
  exercise_preferences: string | null;
  progression_model: string | null;
  periodization_doctrine: string | null;
  strength_endurance_integration: string | null;
  assessment_protocol: string | null;
  red_lines: string | null;
  communication_style: string | null;
  nutrition_scope: string | null;
  ethical_limits: string | null;
  onboarding_completed: boolean;
}

// Fallback PADRÃO do app — usado quando a empresa ainda não preencheu a Central de IA.
// O nome padrão do assistente é "Setty" (app = SettApp). O dono troca depois no onboarding.
export const DEFAULT_AI_CONFIG: CompanyAiConfig = {
  assistant_name: "Setty",
  consultancy_name: null,
  methodology: null,
  plans_payment: null,
  tone: null,
  owner_credentials: null,
  niche_audience: null,
  exercise_preferences: null,
  progression_model: null,
  periodization_doctrine: null,
  strength_endurance_integration: null,
  assessment_protocol: null,
  red_lines: null,
  communication_style: null,
  nutrition_scope: null,
  ethical_limits: null,
  onboarding_completed: false,
};

export async function fetchCompanyAiConfig(companyId: string | null | undefined): Promise<CompanyAiConfig> {
  if (!companyId) return DEFAULT_AI_CONFIG;
  const { data } = await (supabase as any)
    .from("company_ai_config")
    .select("assistant_name, consultancy_name, methodology, plans_payment, tone, owner_credentials, niche_audience, exercise_preferences, progression_model, periodization_doctrine, strength_endurance_integration, assessment_protocol, red_lines, communication_style, nutrition_scope, ethical_limits, onboarding_completed")
    .eq("company_id", companyId)
    .maybeSingle();
  if (data) return { ...DEFAULT_AI_CONFIG, ...data };

  // Alunos não podem ler a configuração metodológica completa da empresa. A RPC retorna
  // somente a identidade pública do assistente da própria empresa do aluno.
  const { data: publicIdentity } = await (supabase as any)
    .rpc("get_company_ai_identity", { _company_id: companyId })
    .maybeSingle();

  if (!publicIdentity) return DEFAULT_AI_CONFIG;
  return { ...DEFAULT_AI_CONFIG, ...publicIdentity };
}

// Keep the public identity fallback separate from the editable administrative snapshot.
export type CompanyAiConfigSnapshot = {
  companyId: string;
  config: CompanyAiConfig & { bnito_whatsapp_enabled: boolean };
  row: { id: string; updated_at: string } | null;
};
const editableColumns = Object.keys(DEFAULT_AI_CONFIG).join(',') + ',bnito_whatsapp_enabled,id,updated_at';

export async function fetchCompanyAiConfigForEditing(companyId: string): Promise<CompanyAiConfigSnapshot> {
  if (!companyId) throw new Error('Empresa não identificada.');
  const { data, error } = await supabase.from('company_ai_config').select(editableColumns)
    .eq('company_id', companyId).maybeSingle();
  if (error) throw new Error('Não foi possível carregar a configuração. Recarregue antes de editar.');
  const row = data as unknown as (CompanyAiConfigSnapshot['config'] & { id: string; updated_at: string }) | null;
  if (row && (!row.id || !row.updated_at)) throw new Error('Não foi possível confirmar a versão da configuração.');
  return {
    companyId,
    config: { ...DEFAULT_AI_CONFIG, ...row, bnito_whatsapp_enabled: row?.bnito_whatsapp_enabled === true },
    row: row ? { id: row.id, updated_at: row.updated_at } : null,
  };
}

export async function saveCompanyAiConfig(
  companyId: string,
  patch: Partial<CompanyAiConfig> & { bnito_whatsapp_enabled?: boolean },
  snapshot?: CompanyAiConfigSnapshot,
): Promise<{ error: string | null; snapshot?: CompanyAiConfigSnapshot }> {
  if (!snapshot || snapshot.companyId !== companyId) return { error: 'Recarregue a configuração antes de salvar.' };
  // Updating an existing row is atomic: the database's existing updated_at trigger
  // changes the revision. An absent row uses INSERT, never UPSERT over a concurrent creator.
  try {
    let query;
    if (snapshot.row) {
      query = supabase.from('company_ai_config').update(patch).eq('company_id', companyId)
        .eq('id', snapshot.row.id).eq('updated_at', snapshot.row.updated_at);
    } else {
      query = supabase.from('company_ai_config').insert({ company_id: companyId, ...patch });
    }
    const { data, error } = await query.select(editableColumns).maybeSingle();
    if (error || !data) return { error: error?.code === '23505' || !error
      ? 'Outra pessoa alterou esta configuração. Seu rascunho foi mantido. Recarregue antes de reaplicar.'
      : 'Não foi possível confirmar o salvamento. Seu rascunho foi mantido; recarregue antes de tentar novamente.' };
    const confirmed = data as unknown as CompanyAiConfigSnapshot['config'] & { id: string; updated_at: string };
    if (!confirmed.id || !confirmed.updated_at || Object.entries(patch).some(([key, value]) => confirmed[key as keyof typeof confirmed] !== value)) {
      return { error: 'Não foi possível confirmar o salvamento. Recarregue antes de tentar novamente.' };
    }
    return { error: null, snapshot: { companyId, config: confirmed, row: { id: confirmed.id, updated_at: confirmed.updated_at } } };
  } catch {
    return { error: 'Não foi possível confirmar o salvamento. Seu rascunho foi mantido; recarregue antes de tentar novamente.' };
  }
}

/** Hook React: carrega a config da empresa (com fallback BN). */
export function useCompanyAiConfig(companyId: string | null | undefined) {
  const [config, setConfig] = useState<CompanyAiConfig>(DEFAULT_AI_CONFIG);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchCompanyAiConfig(companyId).then((c) => {
      if (active) {
        setConfig(c);
        setLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, [companyId]);
  return { config, loading };
}
