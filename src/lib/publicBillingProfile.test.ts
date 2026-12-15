import { expect, it } from "vitest";
import { isStoredBrazilianBillingProfileComplete } from "./publicBillingProfile";

const legacy = { full_name: "Aluno", country_code: "BR", cpf: "529.982.247-25", cep: "01001-000", address: "Rua A", address_number: "1", neighborhood: "Centro" };

it("accepts a complete legacy profile for a Brazilian contact", () => {
  expect(isStoredBrazilianBillingProfileComplete(legacy)).toBe(true);
});

it("flags a missing street, number or neighborhood (the server would refuse the charge)", () => {
  expect(isStoredBrazilianBillingProfileComplete({ ...legacy, address: "" })).toBe(false);
  expect(isStoredBrazilianBillingProfileComplete({ ...legacy, address_number: null })).toBe(false);
  expect(isStoredBrazilianBillingProfileComplete({ ...legacy, neighborhood: " " })).toBe(false);
});

it("prefers billing fields and ignores legacy fields for an international contact", () => {
  const intl = { ...legacy, country_code: "PT" };
  expect(isStoredBrazilianBillingProfileComplete(intl)).toBe(false);
  expect(isStoredBrazilianBillingProfileComplete({
    ...intl, billing_name: "Pagador", billing_cpf_cnpj: "52998224725", billing_postal_code: "01001000",
    billing_address: "Rua B", billing_address_number: "2", billing_neighborhood: "Bairro",
  })).toBe(true);
});
