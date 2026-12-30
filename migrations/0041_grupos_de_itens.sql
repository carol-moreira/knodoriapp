-- =====================================================================
-- KNODORI — grupos de itens que só saem juntos
--
-- Aplicar:  npx wrangler d1 migrations apply knodori-db --local   (ou --remote)
--
-- JSON {"cor":"AZUL","saiCom":["VERDE"]}: a cor do grupo e as cores com que ele sai (nenhuma = sai
-- sozinho). NULL = sem grupo. Fica no item do banco, como a categoria e as tags.
-- =====================================================================

ALTER TABLE itens_banco ADD COLUMN grupo TEXT;
