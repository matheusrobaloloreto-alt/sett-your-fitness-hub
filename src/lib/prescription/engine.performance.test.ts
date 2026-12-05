import { describe, expect, it } from "vitest";
import { generateTrainingProgram } from "./engine";
import type { ExerciseCatalogEntry, PrescriptionInput } from "./types";

const GROUPS = ["quadriceps", "posterior_de_coxa", "gluteos", "dorsal", "peitoral", "deltoide_posterior", "abdomen"];
const EQUIPMENT = ["maquina", "cabo", "halteres", "barra", "livre"];
const NAMES = [
  "Agachamento controle motor",
  "Leg press unilateral",
  "Mesa flexora posterior",
  "Hip thrust gluteos",
  "Remada baixa costas",
  "Supino maquina peitoral",
  "Face pull ombros",
  "Prancha core",
  "Mobilidade tornozelo quadril",
  "Puxada frente",
];
const PRIMARY_CPU_BUDGET_MS = 500;
const DIAGNOSTIC_WALL_CEILING_MS = 3_000;

function buildCatalog(size = 1_200): ExerciseCatalogEntry[] {
  return Array.from({ length: size }, (_, index) => {
    const group = GROUPS[index % GROUPS.length];
    const equipment = EQUIPMENT[index % EQUIPMENT.length];
    return {
      id: `exercise-${index}`,
      name: `${NAMES[index % NAMES.length]} ${index}`,
      description: "Exercicio tecnico da biblioteca completa com amplitude controlada e progressao conservadora.",
      muscle_group: group,
      difficulty: index % 3 === 0 ? "iniciante" : index % 3 === 1 ? "intermediario" : "avancado",
      equipment,
      contraindications: index % 11 === 0 ? ["joelho", "lombar"] : [],
      regressions: ["Reduzir amplitude e carga"],
      progressions: ["Progredir repeticoes antes da carga"],
      equivalent_substitutes: [`exercise-${(index + 10) % size}`],
      pain_limitation_tags: index % 13 === 0 ? ["joelho"] : [],
      movement_pattern: index % 2 === 0 ? "multiarticular" : "isolado_acessorio",
      targets: [{ muscle_group: group, role: "primary", volume_percentage: 100 }],
    };
  });
}

function benchmarkInput(): PrescriptionInput {
  return {
    objective: "hipertrofia",
    fitnessLevel: "avancado",
    daysPerWeek: 6,
    durationWeeks: 6,
    equipment: "academia completa",
    restrictions: "dor moderada no joelho EVA 3 e cautela lombar",
    painEva: 3,
    painReports: [{ region: "joelho", eva: 3 }],
    assessmentContext: {
      ohs_compensations: [{ key: "dynamic_valgus", presente: true, severidade: "moderada" }],
    },
    catalog: buildCatalog(),
  };
}

describe("BN Prescription Engine compute budget", () => {
  it("gera a carga máxima do Studio sem reprocessar o catálogo até esgotar o compute da Edge", () => {
    generateTrainingProgram(benchmarkInput()); // aquece o runtime/imports antes da medição
    const samples = Array.from({ length: 3 }, () => {
      // Catálogo novo a cada amostra (montado fora da medição): cada requisição
      // da Edge chega com um catálogo próprio, então caches por catálogo do motor
      // não podem mascarar o custo real de uma geração a frio.
      const input = benchmarkInput();
      const cpuStartedAt = process.cpuUsage();
      const startedAt = performance.now();
      const program = generateTrainingProgram(input);
      const wallMs = performance.now() - startedAt;
      const cpuUsage = process.cpuUsage(cpuStartedAt);
      const cpuMs = (cpuUsage.user + cpuUsage.system) / 1_000;

      expect(program.library_policy.catalog_count).toBe(1_200);
      expect(program.workouts.length).toBeGreaterThanOrEqual(4);
      expect(program.library_policy.only_library_exercises).toBe(true);
      return { cpuMs, wallMs };
    }).sort((left, right) => left.cpuMs - right.cpuMs);

    const medianCpuMs = samples[1].cpuMs;
    const medianWallMs = [...samples].sort((left, right) => left.wallMs - right.wallMs)[1].wallMs;
    console.info(
      `prescription_engine_benchmark median_cpu_ms=${medianCpuMs.toFixed(2)} median_wall_ms=${medianWallMs.toFixed(2)} cpu_samples_ms=${samples.map((sample) => sample.cpuMs.toFixed(2)).join(",")} wall_samples_ms=${samples.map((sample) => sample.wallMs.toFixed(2)).join(",")}`,
    );
    // CPU é o gate primário de regressão do motor. Wall-clock tem apenas um
    // teto diagnóstico folgado para detectar travamento, sem confundir contenção
    // normal do runner compartilhado com compute consumido pelo worker.
    expect(medianCpuMs).toBeLessThan(PRIMARY_CPU_BUDGET_MS);
    expect(medianWallMs).toBeLessThan(DIAGNOSTIC_WALL_CEILING_MS);
  }, 15_000);
});
