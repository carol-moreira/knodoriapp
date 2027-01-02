-- =====================================================================
-- KNODORI — grupo de k-pop do item e confirmação dos pagamentos da CEG
--
-- Aplicar:  npx wrangler d1 migrations apply knodori-db --local   (ou --remote)
--
-- * itens_banco.grupo_kpop: nome do grupo ("stray kids", "bts" ou o que a equipe escrever), em
--   minúsculas; NULL = sem grupo. A coluna `grupo`, de cores, é a dos itens que só saem juntos.
-- * cegs.pagamentos_ok_*: quem da equipe confirmou que todos os itens (ou pedidos da caixa) estão
--   pagos, e quando. Sem isso o frete e as taxas não podem ser cobrados. As CEGs de antes começam sem
--   a confirmação; as cobranças que já saíram não mudam.
-- =====================================================================

ALTER TABLE itens_banco ADD COLUMN grupo_kpop TEXT;
ALTER TABLE cegs ADD COLUMN pagamentos_ok_em TEXT;
ALTER TABLE cegs ADD COLUMN pagamentos_ok_por_id TEXT REFERENCES users(id);
