export function canRoleUseModule(role: string, module: string): boolean {
  return !((role === "trainer" || role === "secretary") && module === "financial");
}
