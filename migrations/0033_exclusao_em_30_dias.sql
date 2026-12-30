-- Exclusão da conta: o pedido fica marcado aqui e o cron só apaga os dados DIAS_EXCLUSAO (30) dias
-- depois. Até lá a conta funciona normalmente, e cancelar o pedido volta a coluna para NULL.
ALTER TABLE users ADD COLUMN exclusao_pedida_em TEXT;
CREATE INDEX users_exclusao_pedida ON users(exclusao_pedida_em) WHERE exclusao_pedida_em IS NOT NULL;
