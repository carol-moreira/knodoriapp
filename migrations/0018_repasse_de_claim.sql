-- =====================================================================
-- KNODORI — repasse também de item de CEG e avulso
--
-- Aplicar:  npx wrangler d1 migrations apply knodori-db --local   (ou --remote)
--
-- * repasses.pedido_id: pedido mercari; repasses.ceg_item_id: item de CEG ou avulso.
--   Cada repasse tem um dos dois.
-- =====================================================================

ALTER TABLE repasses ADD COLUMN ceg_item_id TEXT REFERENCES ceg_items(id) ON DELETE SET NULL;

-- um item só pode ter uma solicitação pendente
CREATE UNIQUE INDEX repasses_item_pendente ON repasses(ceg_item_id)
  WHERE status = 'PENDENTE' AND ceg_item_id IS NOT NULL;
