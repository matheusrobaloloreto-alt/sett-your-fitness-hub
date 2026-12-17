// Regra de renovação (decisão do Matheus, 09/09 e reconfirmada em 17/12/2026): o plano novo
// começa no dia do pagamento e substitui o atual; os dias restantes não são somados.
const DAY_MS = 24 * 60 * 60 * 1000;

function formatYmd(ymd: string) {
  const [year, month, day] = ymd.split("-");
  return `${day}/${month}/${year}`;
}

export function renewalReplacementNotice(currentPlanEndDate: string | null, todayYmd: string) {
  const rule = "Ao confirmar o pagamento, o plano novo começa no mesmo dia e substitui o atual; os dias que faltam do plano atual não são somados.";
  if (!currentPlanEndDate || !/^\d{4}-\d{2}-\d{2}$/.test(currentPlanEndDate)) {
    return `Você já tem um plano ativo. ${rule}`;
  }
  const daysLeft = Math.round((Date.parse(`${currentPlanEndDate}T00:00:00Z`) - Date.parse(`${todayYmd}T00:00:00Z`)) / DAY_MS);
  if (daysLeft <= 0) {
    return `Seu plano atual termina hoje (${formatYmd(currentPlanEndDate)}). ${rule}`;
  }
  const remaining = daysLeft === 1 ? "falta 1 dia" : `faltam ${daysLeft} dias`;
  return `Seu plano atual vai até ${formatYmd(currentPlanEndDate)} (${remaining}). ${rule} Se preferir aproveitar o plano atual até o fim, renove mais perto do vencimento.`;
}
