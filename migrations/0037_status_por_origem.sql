-- Status próprios para CEG inter e nacional, e um status por item avulso.
--
-- O CHECK de uma coluna não pode ser alterado, e recriar `cegs` apagaria as filhas (ON DELETE
-- CASCADE). Por isso a coluna é trocada: uma nova recebe os valores, a antiga sai e a nova assume
-- o nome. As views e o índice que usam a coluna são refeitos.
--
-- Quem estava em CHEGOU_BR já podia pedir envio: passa para ENVIOS, que é a etapa que libera isso.
-- A caixa mercari continua em CHEGOU_BR, porque o envio dela é liberado pela fila.

DROP VIEW vw_cegs;
DROP VIEW vw_compras;
DROP INDEX cegs_comunidade_status;

ALTER TABLE cegs ADD COLUMN status_novo TEXT NOT NULL DEFAULT 'ABERTA' CHECK (status_novo IN (
    'ABERTA','FECHADA','TRANSITO_WH','CHEGOU_WH','TRANSITO_BR','CHEGOU_BR','TRANSITO_GOM',
    'CHEGOU_GOM','ENVIOS','FINALIZADA'));
UPDATE cegs SET status_novo = CASE
  WHEN status = 'EM_COMPRA' THEN 'FECHADA'
  WHEN status = 'TRANSITO' THEN CASE origem WHEN 'NACIONAL' THEN 'TRANSITO_GOM' ELSE 'TRANSITO_BR' END
  WHEN status = 'CHEGOU_BR' AND tipo = 'CEG' THEN 'ENVIOS'
  ELSE status END;
ALTER TABLE cegs DROP COLUMN status;
ALTER TABLE cegs RENAME COLUMN status_novo TO status;
CREATE INDEX cegs_comunidade_status ON cegs(comunidade_id, status);

-- Vale enquanto o item está fora de uma CEG. Os que já existem estão com a equipe.
ALTER TABLE itens_banco ADD COLUMN etapa TEXT NOT NULL DEFAULT 'CHEGOU_GOM' CHECK (etapa IN (
    'ABERTA','FECHADA','TRANSITO_WH','CHEGOU_WH','TRANSITO_BR','CHEGOU_BR','TRANSITO_GOM',
    'CHEGOU_GOM','ENVIOS','FINALIZADA'));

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

CREATE VIEW vw_compras AS
SELECT p.comunidade_id, p.joiner_id, p.id, 'MERCARI' AS origem, NULL AS descricao,
       p.valor_brl_cents AS valor_cents, p.data_solicitacao AS data, p.status,
       p.forma_pagamento, p.parcelas,
       p.status NOT IN ('PENDENTE','AGUARDANDO_PAGAMENTO') AS pago,
       p.status <> 'ENVIO_LIBERADO' AS ativo, p.ceg_id
  FROM pedidos_mercari p
UNION ALL
SELECT c.comunidade_id, cl.joiner_id, i.id, 'CLAIM', '#' || i.codigo || ' ' || i.nome || ' · ' || c.nome,
       i.valor_cents, COALESCE(cl.decidido_em, cl.criado_em), COALESCE(i.pagamento, 'PENDENTE'),
       'pix', 1, COALESCE(i.pagamento,'PENDENTE') = 'PAGO',
       CASE WHEN c.avulsos = 1 THEN COALESCE(b.etapa, '') ELSE c.status END <> 'FINALIZADA', c.id
  FROM ceg_items i JOIN claims cl ON cl.id = i.claim_id JOIN cegs c ON c.id = i.ceg_id
  LEFT JOIN itens_banco b ON b.id = i.banco_id
 WHERE i.status = 'CONFIRMADO' AND i.abandonado = 0;
