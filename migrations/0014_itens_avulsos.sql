-- =====================================================================
-- KNODORI — itens avulsos: o banco de itens na vitrine
--
-- Aplicar:  npx wrangler d1 migrations apply knodori-db --local   (ou --remote)
--
-- * cegs.avulsos: CEG interna de itens avulsos, no máximo uma por comunidade, criada no primeiro
--   claim. Não aparece nas listas de CEG. Fica em CHEGOU_BR: item pago já pode ser enviado.
-- * itens_banco.na_vitrine: item livre visível (e à venda) na vitrine das comunidades.
-- =====================================================================

ALTER TABLE cegs ADD COLUMN avulsos INTEGER NOT NULL DEFAULT 0 CHECK (avulsos IN (0,1));
CREATE UNIQUE INDEX cegs_avulsos ON cegs(comunidade_id) WHERE avulsos = 1;

ALTER TABLE itens_banco ADD COLUMN na_vitrine INTEGER NOT NULL DEFAULT 1 CHECK (na_vitrine IN (0,1));
