// Plain-language reasons for a blocked student login access. Codes stay the
// contract; these texts only tell staff what to fix in the student's record.
const RETRY = "O cadastro ou a conversa mudou durante a verificação. Tente gerar o acesso de novo.";
const UNCONFIRMED =
  "Não foi possível confirmar a geração do acesso. Confira o acesso do aluno antes de tentar de novo.";

const STUDENT_LOGIN_ERROR_MESSAGES: Record<string, string> = {
  student_login_chat_ambiguous:
    "As conversas de WhatsApp ligadas a este aluno não apontam para um único número do cadastro. Confira o WhatsApp do cadastro e desvincule a conversa repetida.",
  student_login_contact_incomplete:
    "O cadastro do aluno está sem e-mail. Preencha o e-mail antes de gerar o acesso.",
  student_login_contact_ownership_conflict:
    "Outro aluno da empresa usa o mesmo WhatsApp. Corrija o cadastro repetido antes de gerar o acesso.",
  student_login_instance_mismatch:
    "A conversa deste aluno pertence a outro WhatsApp da empresa. Reabra o contato e tente de novo.",
  student_login_preflight_unavailable:
    "Não foi possível conferir o cadastro agora. Tente de novo em instantes.",
  student_login_generation_claim_unavailable:
    "Não foi possível registrar o pedido agora. Tente de novo em instantes.",
  student_login_scope_invalid:
    "Aluno ou empresa inválidos. Recarregue a página e tente de novo.",
  student_login_send_uncertain:
    "Não foi possível confirmar se a mensagem saiu. Confira a conversa antes de reenviar.",
  student_login_preflight_required: RETRY,
  student_login_preflight_stale: RETRY,
  student_login_preflight_used_or_stale: RETRY,
  student_login_state_changed_after_generation: UNCONFIRMED,
  student_login_claim_completion_uncertain: UNCONFIRMED,
};

export function studentLoginErrorMessage(code: unknown): string | undefined {
  return typeof code === "string" ? STUDENT_LOGIN_ERROR_MESSAGES[code] : undefined;
}
