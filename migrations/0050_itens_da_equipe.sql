-- Item que alguém da equipe pôs no próprio nome ("atrelar a mim"): só a equipe vê de quem é. A mensagem
-- fica marcada para sempre; o claim perde a marca se o item for repassado a outra pessoa.
ALTER TABLE claim_mensagens ADD COLUMN da_equipe INTEGER NOT NULL DEFAULT 0 CHECK (da_equipe IN (0,1));
ALTER TABLE claims ADD COLUMN da_equipe INTEGER NOT NULL DEFAULT 0 CHECK (da_equipe IN (0,1));

-- Os que já existem, pelo texto que o app escreve
UPDATE claim_mensagens SET da_equipe = 1
 WHERE tipo = 'CLAIM' AND texto LIKE '#%(%) fica comigo'
   AND EXISTS (SELECT 1 FROM claims k WHERE k.mensagem_id = claim_mensagens.id
                  AND k.criado_em = claim_mensagens.data)
   AND EXISTS (SELECT 1 FROM comunidade_membros m JOIN cegs c ON c.comunidade_id = m.comunidade_id
                WHERE c.id = claim_mensagens.ceg_id AND m.user_id = claim_mensagens.autor_id);
UPDATE claims SET da_equipe = 1
 WHERE mensagem_id IN (SELECT id FROM claim_mensagens WHERE da_equipe = 1)
   AND joiner_id = (SELECT autor_id FROM claim_mensagens m WHERE m.id = claims.mensagem_id);
-- "@fulana devolveu o #A1 (nome). ele está disponível."
UPDATE claim_mensagens SET texto = 'o ' || substr(texto, instr(texto, ' devolveu o ') + 12,
         length(texto) - instr(texto, ' devolveu o ') - 11 - length('. ele está disponível.')) || ' está disponível.'
 WHERE tipo = 'SISTEMA' AND texto LIKE '@% devolveu o %. ele está disponível.';

-- Quem é responsável pela comunidade entra na cobrança de frete e taxas, para controlar a própria
-- parte. É um pagamento para si: não é dívida, não atrasa e não soma no que há a receber.
DROP VIEW vw_vencimentos;
CREATE VIEW vw_vencimentos AS
SELECT c.comunidade_id, cl.joiner_id, 'CLAIM' AS origem, 'CEG_ITEM' AS contexto, i.id AS ref_id,
       CASE c.avulsos WHEN 1 THEN 'avulso:' || i.id ELSE 'itens:' || c.id END AS grupo, 1 AS qtd,
       '#' || i.codigo || ' ' || i.nome || ' · ' || c.nome AS descricao,
       COALESCE(cl.decidido_em, cl.criado_em) AS desde,
       date(max(date(COALESCE(cl.decidido_em, cl.criado_em), '-3 hours'), k.desde),
            '+' || k.prazo_dias || ' days') AS vence
  FROM ceg_items i JOIN claims cl ON cl.id = i.claim_id JOIN cegs c ON c.id = i.ceg_id
  LEFT JOIN config_atraso k ON k.comunidade_id = c.comunidade_id
 WHERE i.status = 'CONFIRMADO' AND i.abandonado = 0 AND COALESCE(i.pagamento,'PENDENTE') <> 'PAGO'
UNION ALL
SELECT c.comunidade_id, j.joiner_id, 'CAIXA', 'COBRANCA_CAIXA', b.id, 'cobranca:' || b.id, j.qtd_itens,
       'frete e taxas · ' || c.nome, b.data,
       CASE WHEN b.vence_em IS NOT NULL THEN max(b.vence_em, COALESCE(k.desde, b.vence_em))
            ELSE date(max(date(b.data, '-3 hours'), k.desde), '+' || k.prazo_dias || ' days') END
  FROM ceg_cobranca_joiners j JOIN ceg_cobrancas b ON b.id = j.cobranca_id
  JOIN cegs c ON c.id = b.ceg_id LEFT JOIN config_atraso k ON k.comunidade_id = c.comunidade_id
 WHERE j.pago_em IS NULL
   AND j.joiner_id <> (SELECT gom_id FROM comunidades WHERE id = c.comunidade_id);

DROP VIEW vw_debitos;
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
SELECT c.comunidade_id, j.joiner_id, t.prefixo || b.id, t.tipo, 'CAIXA', b.id, t.nome || c.nome,
       CASE t.tipo WHEN 'FRETE' THEN j.frete_cents ELSE j.taxa_cents END, b.data
  FROM ceg_cobranca_joiners j JOIN ceg_cobrancas b ON b.id = j.cobranca_id
  JOIN cegs c ON c.id = b.ceg_id
  JOIN (SELECT 'FRETE' AS tipo, 'frete:' AS prefixo, 'frete · ' AS nome
        UNION ALL SELECT 'TAXA', 'taxa:', 'taxas · ') t
 WHERE j.pago_em IS NULL AND CASE t.tipo WHEN 'FRETE' THEN j.frete_cents ELSE j.taxa_cents END > 0
   AND j.joiner_id <> (SELECT gom_id FROM comunidades WHERE id = c.comunidade_id)
UNION ALL
-- valor nulo = combinado com a equipe. Conta desde o envio das opções de frete
SELECT e.comunidade_id, e.joiner_id, 'envio:' || e.id, 'FRETE', 'ENVIO', e.id,
       'frete nacional' || COALESCE(' · ' || e.modalidade, ''), e.frete_cents,
       COALESCE((SELECT MAX(v.em) FROM envio_eventos v
                  WHERE v.envio_id = e.id AND v.status = 'COTACAO_ENVIADA'), e.criado_em)
  FROM envios e WHERE e.status = 'COTACAO_ENVIADA'
UNION ALL
SELECT comunidade_id, joiner_id, 'atraso:' || contexto || ':' || ref_id, 'ATRASO', origem, ref_id,
       'taxa de atraso · ' || descricao, valor_cents, desde
  FROM vw_atrasos_abertos;
