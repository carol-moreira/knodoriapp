-- =====================================================================
-- KNODORI — comunidades abertas no dori.club e anúncio de repasse
--
-- Aplicar:  npx wrangler d1 migrations apply knodori-db --local   (ou --remote)
--
-- * comunidades.trancada: 0 = qualquer conta entra na hora, pela tela de comunidades. 1 = precisa do
--   código e da aprovação da equipe, como era antes. Todas começam abertas.
-- * anuncios.ceg_item_id / pedido_id: o anúncio é o repasse deste item de uma comunidade (um dos dois,
--   ou nenhum quando o item é pessoal).
-- =====================================================================

ALTER TABLE comunidades ADD COLUMN trancada INTEGER NOT NULL DEFAULT 0 CHECK (trancada IN (0,1));

ALTER TABLE anuncios ADD COLUMN ceg_item_id TEXT REFERENCES ceg_items(id) ON DELETE CASCADE;
ALTER TABLE anuncios ADD COLUMN pedido_id TEXT REFERENCES pedidos_mercari(id) ON DELETE CASCADE;
CREATE INDEX anuncios_ceg_item ON anuncios(ceg_item_id) WHERE ceg_item_id IS NOT NULL;
CREATE INDEX anuncios_pedido ON anuncios(pedido_id) WHERE pedido_id IS NOT NULL;
