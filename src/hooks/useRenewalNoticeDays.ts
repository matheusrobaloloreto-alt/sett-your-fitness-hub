import { useEffect, useState } from "react";
import { DEFAULT_COMPANY_PRODUCT_SETTINGS, fetchCompanyProductSettings } from "@/lib/companyProductSettings";

/** Antecedência de renovação da empresa (Produto → "Antecedência da renovação"); padrão se não der para ler. */
export function useRenewalNoticeDays(companyId: string | null | undefined) {
  const fallback = DEFAULT_COMPANY_PRODUCT_SETTINGS.experience.renewal_notice_days;
  const [days, setDays] = useState(fallback);
  useEffect(() => {
    let active = true;
    setDays(fallback);
    if (!companyId) return () => { active = false; };
    Promise.resolve()
      .then(() => fetchCompanyProductSettings(companyId))
      .then((record) => {
        const value = record?.settings?.experience?.renewal_notice_days;
        if (active && Number.isFinite(value)) setDays(value);
      })
      .catch(() => { /* mantém o padrão */ });
    return () => { active = false; };
  }, [companyId, fallback]);
  return days;
}
