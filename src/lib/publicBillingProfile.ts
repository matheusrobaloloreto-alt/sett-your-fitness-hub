// Espelha resolveBrazilianBillingProfile (supabase/functions/asaas-integration): a cobrança usa os
// campos billing_* do cadastro e, só para contato brasileiro, os campos antigos (cpf, cep, address...).
type StoredBillingStudent = Record<string, unknown>;

function storedField(student: StoredBillingStudent, billingKey: string, legacyKey: string) {
  const billing = String(student[billingKey] ?? "").trim();
  if (billing) return billing;
  const contactIsBrazilian = String(student.country_code ?? "").trim().toUpperCase() === "BR";
  return contactIsBrazilian ? String(student[legacyKey] ?? "").trim() : "";
}

/** true quando o servidor já tem tudo o que precisa para gerar Pix ou cartão. */
export function isStoredBrazilianBillingProfileComplete(student: StoredBillingStudent): boolean {
  const cpfCnpj = storedField(student, "billing_cpf_cnpj", "cpf").replace(/\D/g, "");
  const postalCode = storedField(student, "billing_postal_code", "cep").replace(/\D/g, "");
  return Boolean(storedField(student, "billing_name", "full_name"))
    && [11, 14].includes(cpfCnpj.length)
    && postalCode.length === 8
    && Boolean(storedField(student, "billing_address", "address"))
    && Boolean(storedField(student, "billing_address_number", "address_number"))
    && Boolean(storedField(student, "billing_neighborhood", "neighborhood"));
}
