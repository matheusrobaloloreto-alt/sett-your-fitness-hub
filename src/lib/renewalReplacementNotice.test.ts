import { expect, it } from "vitest";
import { renewalReplacementNotice } from "./renewalReplacementNotice";

it("tells the student the new plan replaces the current one and how many days are left", () => {
  const text = renewalReplacementNotice("2027-01-12", "2026-12-15");
  expect(text).toContain("vai até 12/01/2027 (faltam 28 dias)");
  expect(text).toContain("substitui o atual");
  expect(text).toContain("não são somados");
  expect(text).not.toContain("estendido");
});

it("handles the last day, one day left and a missing end date", () => {
  expect(renewalReplacementNotice("2026-12-15", "2026-12-15")).toContain("termina hoje (15/12/2026)");
  expect(renewalReplacementNotice("2026-12-16", "2026-12-15")).toContain("falta 1 dia");
  expect(renewalReplacementNotice(null, "2026-12-15")).toMatch(/^Você já tem um plano ativo\. Ao confirmar/);
});
