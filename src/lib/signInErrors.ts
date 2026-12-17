// Traduz os erros de login do Supabase para mensagens que o aluno entende.
export function friendlySignInError(message: string) {
  const normalized = message.toLowerCase();
  if (normalized.includes("invalid login credentials")) {
    return "E-mail ou senha não conferem. Use exatamente o e-mail cadastrado na academia (o mesmo que recebeu o acesso) ou toque em \"Esqueci minha senha\".";
  }
  if (normalized.includes("email not confirmed")) return "Seu e-mail ainda não foi confirmado. Peça um novo acesso à equipe.";
  if (normalized.includes("failed to fetch") || normalized.includes("load failed") || normalized.includes("network")) {
    return "Sem conexão com a internet. Confira o Wi-Fi ou os dados móveis e tente de novo.";
  }
  return message;
}
