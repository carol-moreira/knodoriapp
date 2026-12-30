-- Item avulso: disponível e reservado no lugar de aberta e fechada.
--
-- Como na 0037, o CHECK não pode ser alterado: a coluna é trocada, e a view que a usa é refeita.
-- CHEGOU_GOM era o padrão de todo item novo e agora só vale depois do pagamento, quando o app já o
-- mostra sozinho: volta para DISPONIVEL sem perder nada.

DROP VIEW vw_compras;

ALTER TABLE itens_banco ADD COLUMN etapa_nova TEXT NOT NULL DEFAULT 'DISPONIVEL' CHECK (etapa_nova IN (
    'DISPONIVEL','RESERVADO','TRANSITO_WH','CHEGOU_WH','TRANSITO_BR','CHEGOU_BR','TRANSITO_GOM',
    'CHEGOU_GOM','ENVIOS','FINALIZADA'));
UPDATE itens_banco SET etapa_nova = CASE
  WHEN etapa IN ('ABERTA','CHEGOU_GOM') THEN 'DISPONIVEL'
  WHEN etapa = 'FECHADA' THEN 'RESERVADO'
  ELSE etapa END;
ALTER TABLE itens_banco DROP COLUMN etapa;
ALTER TABLE itens_banco RENAME COLUMN etapa_nova TO etapa;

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
