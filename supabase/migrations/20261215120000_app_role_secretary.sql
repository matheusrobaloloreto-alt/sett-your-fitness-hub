-- Novo papel de equipe "secretary" (Secretária). Precisa de uma transação própria:
-- um valor novo de enum não pode ser usado na mesma transação em que é criado.
alter type public.app_role add value if not exists 'secretary' after 'trainer';
