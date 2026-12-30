-- A joiner também escolhe em qual comunidade está. A escolha vale para a sessão
-- (sessoes.comunidade_id); esta coluna diz em qual ela começa quando entra de novo.
ALTER TABLE comunidade_joiners ADD COLUMN ultimo_acesso TEXT;
