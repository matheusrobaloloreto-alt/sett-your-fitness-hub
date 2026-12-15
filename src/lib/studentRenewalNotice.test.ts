import { expect, it } from "vitest";
import { contractRenewalNotice } from "./studentRoster";
import { matchesWhatsAppStatusFilter } from "./whatsappAudience";

const contract = (endDate: string | null) => ({ planId: "p", planName: "Plano", endDate });

it("warns inside the company's notice window, before the status flips to awaiting renewal", () => {
  expect(contractRenewalNotice(contract("2026-12-29"), "2026-12-15", 14)).toBe("Renovar: plano vence em 14 dias");
  expect(contractRenewalNotice(contract("2026-12-16"), "2026-12-15", 14)).toBe("Renovar: plano vence amanhã");
  expect(contractRenewalNotice(contract("2026-12-15"), "2026-12-15", 14)).toBe("Renovar: plano vence hoje");
});

it("stays quiet outside the window or without a known end date", () => {
  expect(contractRenewalNotice(contract("2026-12-30"), "2026-12-15", 14)).toBeNull();
  expect(contractRenewalNotice(contract("2026-12-14"), "2026-12-15", 14)).toBeNull();
  expect(contractRenewalNotice(contract(null), "2026-12-15", 14)).toBeNull();
  expect(contractRenewalNotice(null, "2026-12-15", 14)).toBeNull();
});

it("WhatsApp renewal filter follows the configured notice days", () => {
  const student = { status: "active", sales_stage: "active" };
  const now = new Date("2026-12-15T12:00:00Z");
  expect(matchesWhatsAppStatusFilter(student, "renewal", { enrollmentEndDate: "2026-12-27", now })).toBe(false);
  expect(matchesWhatsAppStatusFilter(student, "renewal", { enrollmentEndDate: "2026-12-27", now, noticeDays: 14 })).toBe(true);
});

it("counts days from the business date (São Paulo), not UTC", () => {
  const student = { status: "active", sales_stage: "active" };
  // 23:30 em São Paulo no dia 15 já é dia 16 em UTC.
  const lateEvening = new Date("2026-12-16T02:30:00Z");
  expect(matchesWhatsAppStatusFilter(student, "renewal", { enrollmentEndDate: "2026-12-30", now: lateEvening, noticeDays: 14 })).toBe(false);
  expect(matchesWhatsAppStatusFilter(student, "renewal", { enrollmentEndDate: "2026-12-29", now: lateEvening, noticeDays: 14 })).toBe(true);
});
