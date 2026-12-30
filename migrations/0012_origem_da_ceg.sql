-- =====================================================================
-- KNODORI — origem da CEG (inter ou nacional) no lugar da loja
--
-- Aplicar:  npx wrangler d1 migrations apply knodori-db --local   (ou --remote)
--
-- * A tabela cegs NÃO é recriada: um DROP TABLE apagaria em cascata os itens das CEGs. A moeda
--   troca de coluna para ganhar o CHECK novo.
-- * A moeda sai da origem e do país (src/app/lib/origem.ts). USD só existe em CEGs antigas, sem
--   país, até alguém editar.
-- * cegs.loja fica como histórico, sem uso nas telas.
-- =====================================================================

ALTER TABLE cegs ADD COLUMN moeda_nova TEXT NOT NULL DEFAULT 'KRW'
  CHECK (moeda_nova IN ('IDR','JPY','KRW','CNY','PHP','BRL','USD'));
UPDATE cegs SET moeda_nova = moeda;

-- A view usa c.*: precisa sair antes de mexer nas colunas
DROP VIEW vw_cegs;
ALTER TABLE cegs DROP COLUMN moeda;
ALTER TABLE cegs RENAME COLUMN moeda_nova TO moeda;

ALTER TABLE cegs ADD COLUMN origem TEXT NOT NULL DEFAULT 'INTER'
  CHECK (origem IN ('INTER','NACIONAL'));
ALTER TABLE cegs ADD COLUMN pais TEXT CHECK (pais IN ('INA','JP','KR','CH','PH'));
UPDATE cegs SET pais = CASE moeda WHEN 'JPY' THEN 'JP' WHEN 'KRW' THEN 'KR' WHEN 'IDR' THEN 'INA' END;

-- Igual à da migration 0001
CREATE VIEW vw_cegs AS
SELECT
  c.*,
  CASE WHEN c.tipo = 'CAIXA_MERCARI'
       THEN (SELECT COUNT(*) FROM pedidos_mercari p WHERE p.ceg_id = c.id)
       ELSE (SELECT COUNT(*) FROM ceg_items i WHERE i.ceg_id = c.id)
  END AS qtd_itens,
  CASE WHEN c.tipo = 'CAIXA_MERCARI'
       THEN (SELECT COUNT(DISTINCT p.joiner_id) FROM pedidos_mercari p WHERE p.ceg_id = c.id)
       ELSE (SELECT COUNT(DISTINCT cl.joiner_id) FROM claims cl
             WHERE cl.ceg_id = c.id AND cl.status = 'CONFIRMADO')
  END AS qtd_joiners
FROM cegs c;
