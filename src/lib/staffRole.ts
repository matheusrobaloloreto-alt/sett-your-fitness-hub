export type AppRole = "admin" | "coordinator" | "trainer" | "master" | "student" | null;
/** Papel gravado no banco. "secretary" (Secretária) ainda opera como treinador. */
export type StaffRole = Exclude<AppRole, null> | "secretary";

/** Por enquanto a secretária tem as mesmas telas e acessos do treinador. */
export function operationalRole(role: StaffRole | null): AppRole {
  return role === "secretary" ? "trainer" : role;
}
