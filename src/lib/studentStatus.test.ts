import { describe, it, expect } from "vitest";
import { deriveStudentStatus, riskReasons } from "./studentStatus";

describe("deriveStudentStatus", () => {
  it("mantém interessado como lead antes do onboarding", () => {
    expect(deriveStudentStatus({ baseStatus: "interested", hasAnamnesis: false })).toBe("lead");
  });

  it("inativo quando baseStatus é inactive (precede tudo)", () => {
    expect(deriveStudentStatus({ baseStatus: "inactive", hasAnamnesis: true, hasAssessment: true, hasActiveWorkout: true })).toBe("inativo");
  });

  it("anamnese_pendente quando falta anamnese", () => {
    expect(deriveStudentStatus({ hasAnamnesis: false })).toBe("anamnese_pendente");
  });

  it("avaliacao_pendente quando tem anamnese mas não avaliação", () => {
    expect(deriveStudentStatus({ hasAnamnesis: true, hasAssessment: false })).toBe("avaliacao_pendente");
  });

  it("aguardando_prescricao quando tem anamnese+avaliação mas não treino ativo", () => {
    expect(deriveStudentStatus({ hasAnamnesis: true, hasAssessment: true, hasActiveWorkout: false })).toBe("aguardando_prescricao");
  });

  it("ativo no caminho feliz", () => {
    expect(deriveStudentStatus({
      hasAnamnesis: true, hasAssessment: true, hasActiveWorkout: true,
      daysSinceLastTraining: 2, paymentOverdue: false, cycleEndsInDays: 20,
    })).toBe("ativo");
  });

  it("renovacao quando ciclo vencido", () => {
    expect(deriveStudentStatus({
      hasAnamnesis: true, hasAssessment: true, hasActiveWorkout: true, cycleEndsInDays: -1,
    })).toBe("renovacao");
  });

  it("renovacao quando baseStatus é awaiting_renewal", () => {
    expect(deriveStudentStatus({
      baseStatus: "awaiting_renewal", hasAnamnesis: true, hasAssessment: true, hasActiveWorkout: true, cycleEndsInDays: 10,
    })).toBe("renovacao");
  });

  it("risco quando pagamento atrasado (aluno ativo)", () => {
    expect(deriveStudentStatus({
      hasAnamnesis: true, hasAssessment: true, hasActiveWorkout: true, paymentOverdue: true, cycleEndsInDays: 20,
    })).toBe("risco");
  });

  it("risco quando sem treinar há >= 10 dias", () => {
    expect(deriveStudentStatus({
      hasAnamnesis: true, hasAssessment: true, hasActiveWorkout: true, daysSinceLastTraining: 12, cycleEndsInDays: 20,
    })).toBe("risco");
  });
});

describe("riskReasons", () => {
  it("lista os motivos acumulados", () => {
    const reasons = riskReasons({
      paymentOverdue: true, daysSinceLastTraining: 14, cycleEndsInDays: 0, hasActiveWorkout: false,
    });
    expect(reasons).toContain("Pagamento em atraso");
    expect(reasons.some((r) => r.includes("14 dias"))).toBe(true);
    expect(reasons).toContain("Ciclo vencido");
    expect(reasons).toContain("Sem treino ativo");
  });

  it("sem motivos quando tudo ok", () => {
    expect(riskReasons({ paymentOverdue: false, daysSinceLastTraining: 1, cycleEndsInDays: 30, hasActiveWorkout: true })).toHaveLength(0);
  });
});

describe("renovação = fim do contrato, não do ciclo", () => {
  const base = { baseStatus: "active", hasAnamnesis: true, hasAssessment: true, hasActiveWorkout: true, daysSinceLastTraining: 1 };

  it("ciclo vencendo com contrato longe do fim não vira renovação", async () => {
    expect(deriveStudentStatus({ ...base, cycleEndsInDays: 0, contractEndsInDays: 29 })).toBe("ativo");
    expect(deriveStudentStatus({ ...base, cycleEndsInDays: 4, contractEndsInDays: 88 })).toBe("ativo");
  });

  it("contrato dentro do aviso ou vencido vira renovação, com motivo do contrato", () => {
    expect(deriveStudentStatus({ ...base, cycleEndsInDays: 20, contractEndsInDays: 5 })).toBe("renovacao");
    expect(deriveStudentStatus({ ...base, contractEndsInDays: -3 })).toBe("renovacao");
    expect(riskReasons({ ...base, contractEndsInDays: 5 })).toContain("Contrato vence em 5 dias");
    expect(riskReasons({ ...base, contractEndsInDays: 0 })).toContain("Contrato vence hoje");
    expect(riskReasons({ ...base, contractEndsInDays: -2 })).toContain("Contrato vencido há 2 dias");
  });

  it("contrato vencido sem treino ativo é renovação, não prescrição pendente", () => {
    const expired = { ...base, hasActiveWorkout: false, contractEndsInDays: -243 };
    expect(deriveStudentStatus(expired)).toBe("renovacao");
    expect(riskReasons(expired)).toEqual(["Contrato vencido há 243 dias"]);
    expect(riskReasons({ ...base, contractEndsInDays: -1 })).toContain("Contrato vencido há 1 dia");
    expect(deriveStudentStatus({ ...base, hasActiveWorkout: false, contractEndsInDays: 0 })).toBe("aguardando_prescricao");
    expect(deriveStudentStatus({ ...base, hasActiveWorkout: false, contractEndsInDays: null })).toBe("aguardando_prescricao");
  });

  it("sem contrato informado mantém o comportamento antigo pelo ciclo", () => {
    expect(deriveStudentStatus({ ...base, cycleEndsInDays: 0 })).toBe("renovacao");
  });
});

describe("studentsWithOverduePayments", () => {
  it("só ignora a cobrança vencida quando a mesma obrigação foi paga depois", async () => {
    const { studentsWithOverduePayments } = await import("./studentStatus");
    const overdue = studentsWithOverduePayments([
      // Checkout abandonado do plano A e pago em seguida no mesmo plano: não é atraso.
      { student_id: "pagou-mesmo-plano", status: "OVERDUE", due_date: "2026-11-17", created_at: "2026-11-17T10:00:00Z", plan_id: "plano-a" },
      { student_id: "pagou-mesmo-plano", status: "RECEIVED", created_at: "2026-11-17T10:05:00Z", plan_id: "plano-a", enrollment_id: "mat-1" },
      // Parcela de outra matrícula paga depois não esconde a dívida antiga.
      { student_id: "pagou-outra", status: "OVERDUE", due_date: "2026-11-01", created_at: "2026-11-01T10:00:00Z", enrollment_id: "mat-velha" },
      { student_id: "pagou-outra", status: "RECEIVED", created_at: "2026-11-20T10:00:00Z", enrollment_id: "mat-nova" },
      // Cobrança sem plano nem matrícula não tem como provar substituição.
      { student_id: "sem-vinculo", status: "OVERDUE", due_date: "2026-08-27", created_at: "2026-08-27T10:00:00Z" },
      { student_id: "sem-vinculo", status: "RECEIVED", created_at: "2026-09-01T10:00:00Z", plan_id: "plano-b", enrollment_id: "mat-2" },
      { student_id: "mesma-matricula", status: "OVERDUE", due_date: "2026-11-01", created_at: "2026-11-01T10:00:00Z", enrollment_id: "mat-3" },
      { student_id: "mesma-matricula", status: "CONFIRMED", created_at: "2026-11-03T10:00:00Z", enrollment_id: "mat-3" },
      { student_id: "estornado", status: "REFUNDED", due_date: "2026-11-01", created_at: "2026-11-01T10:00:00Z" },
      { student_id: "no-prazo", status: "PENDING", due_date: "2026-12-20", created_at: "2026-12-10T10:00:00Z" },
      { student_id: "pendente-vencido", status: "PENDING", due_date: "2026-12-05", created_at: "2026-12-01T10:00:00Z" },
    ], "2026-12-10");
    expect([...overdue].sort()).toEqual(["pagou-outra", "pendente-vencido", "sem-vinculo"]);
  });
});
