-- =====================================================================
-- KNODORI — débitos e compras de cada joiner, derivados dos registros
--
-- Aplicar:  npx wrangler d1 migrations apply knodori-db --local   (ou --remote)
--
-- * vw_debitos: o que falta pagar. O id é o mesmo gravado em cobranca_debitos:
--   item:<pedido>, claim:<item>, frete:<ceg>, taxa:<ceg>, envio:<envio>
-- * vw_compras: pedidos mercari + itens de claim confirmados
-- =====================================================================

CREATE VIEW vw_debitos AS
SELECT p.comunidade_id, p.joiner_id, 'item:' || p.id AS id, 'ITEM' AS tipo,
       'MERCARI' AS origem, p.id AS ref_id, NULL AS descricao,
       p.valor_brl_cents AS valor_cents, p.data_solicitacao AS desde
  FROM pedidos_mercari p WHERE p.status = 'AGUARDANDO_PAGAMENTO'
UNION ALL
SELECT c.comunidade_id, cl.joiner_id, 'claim:' || i.id, 'ITEM', 'CLAIM', i.id,
       '#' || i.codigo || ' ' || i.nome || ' · ' || c.nome, i.valor_cents,
       COALESCE(cl.decidido_em, cl.criado_em)
  FROM ceg_items i JOIN claims cl ON cl.id = i.claim_id JOIN cegs c ON c.id = i.ceg_id
 WHERE i.status = 'CONFIRMADO' AND i.abandonado = 0 AND COALESCE(i.pagamento,'PENDENTE') <> 'PAGO'
UNION ALL
SELECT c.comunidade_id, j.joiner_id, 'frete:' || c.id, 'FRETE', 'CAIXA', c.id,
       'frete internacional · ' || c.nome, j.valor_cents - b.taxa_por_joiner_cents, b.data
  FROM caixa_cobranca_joiners j JOIN caixa_cobrancas b ON b.ceg_id = j.ceg_id
  JOIN cegs c ON c.id = j.ceg_id
 WHERE j.pago_em IS NULL AND j.valor_cents > b.taxa_por_joiner_cents
UNION ALL
SELECT c.comunidade_id, j.joiner_id, 'taxa:' || c.id, 'TAXA', 'CAIXA', c.id,
       'taxas · ' || c.nome, b.taxa_por_joiner_cents, b.data
  FROM caixa_cobranca_joiners j JOIN caixa_cobrancas b ON b.ceg_id = j.ceg_id
  JOIN cegs c ON c.id = j.ceg_id
 WHERE j.pago_em IS NULL AND b.taxa_por_joiner_cents > 0
UNION ALL
SELECT e.comunidade_id, e.joiner_id, 'envio:' || e.id, 'FRETE', 'ENVIO', e.id,
       'frete nacional · ' || e.modalidade, e.frete_cents, e.criado_em
  FROM envios e WHERE e.status = 'COTACAO_ENVIADA' AND e.frete_cents > 0;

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
       'pix', 1, COALESCE(i.pagamento,'PENDENTE') = 'PAGO', c.status <> 'FINALIZADA', c.id
  FROM ceg_items i JOIN claims cl ON cl.id = i.claim_id JOIN cegs c ON c.id = i.ceg_id
 WHERE i.status = 'CONFIRMADO' AND i.abandonado = 0;
