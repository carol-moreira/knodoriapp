-- =====================================================================
-- KNODORI — várias fotos por item e desconto (SALE)
--
-- Aplicar:  npx wrangler d1 migrations apply knodori-db --local   (ou --remote)
--
-- * As fotos são do item do banco e vão com ele para a CEG. itens_banco.foto_key (0019) fica sem
--   uso: a foto que cada item já tinha é copiada para a tabela nova.
-- * valor_cents continua sendo o que a pessoa paga. Com desconto, valor_cheio_cents guarda o valor
--   de antes; NULL = sem desconto.
-- =====================================================================

CREATE TABLE item_fotos (
  id        TEXT PRIMARY KEY,
  banco_id  TEXT NOT NULL REFERENCES itens_banco(id) ON DELETE CASCADE,
  r2_key    TEXT NOT NULL UNIQUE,                      -- sem metadados
  por_id    TEXT REFERENCES users(id),
  em        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX item_fotos_item ON item_fotos(banco_id, em);

INSERT INTO item_fotos (id, banco_id, r2_key, por_id)
SELECT 'fti_' || lower(hex(randomblob(16))), id, foto_key, atualizado_por_id
  FROM itens_banco WHERE foto_key IS NOT NULL;

ALTER TABLE itens_banco ADD COLUMN valor_cheio_cents INTEGER;
ALTER TABLE ceg_items ADD COLUMN valor_cheio_cents INTEGER;
