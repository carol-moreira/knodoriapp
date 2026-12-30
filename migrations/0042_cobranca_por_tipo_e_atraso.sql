-- =====================================================================
-- KNODORI — frete e taxas cobrados na CEG, por tipo de item, e taxa de atraso
--
-- Aplicar:  npx wrangler d1 migrations apply knodori-db --local   (ou --remote)
--
-- * ceg_cobrancas / ceg_cobranca_joiners: no lugar das da caixa mercari. Valem para qualquer CEG, que
--   pode ter mais de uma (frete agora, imposto depois). As cobranças das caixas vêm junto, com o id da
--   caixa: os comprovantes delas (contexto 'COBRANCA_CAIXA', ref_id) continuam valendo.
-- * config_atraso: taxa de atraso da comunidade. Sem linha = não cobra.
-- * multas_atraso: a taxa que ficou valendo quando o comprovante foi enviado, ou zero quando a equipe
--   dispensou. Antes disso ela é calculada na hora (vw_atrasos).
-- =====================================================================

DROP VIEW vw_debitos;

CREATE TABLE ceg_cobrancas (
  id         TEXT PRIMARY KEY,
  ceg_id     TEXT NOT NULL REFERENCES cegs(id) ON DELETE CASCADE,
  -- {"photocard":{"frete":500,"taxa":200}}: centavos por unidade
  valores    TEXT NOT NULL,
  vence_em   TEXT,                                    -- AAAA-MM-DD
  data       TEXT NOT NULL,
  por_id     TEXT REFERENCES users(id)
);
CREATE INDEX ceg_cobrancas_ceg ON ceg_cobrancas(ceg_id, data);

CREATE TABLE ceg_cobranca_joiners (
  cobranca_id        TEXT NOT NULL REFERENCES ceg_cobrancas(id) ON DELETE CASCADE,
  joiner_id          TEXT NOT NULL REFERENCES users(id),
  itens              TEXT NOT NULL DEFAULT '{}',      -- {"photocard":2}
  qtd_itens          INTEGER NOT NULL DEFAULT 1 CHECK (qtd_itens > 0),
  frete_cents        INTEGER NOT NULL CHECK (frete_cents >= 0),
  taxa_cents         INTEGER NOT NULL CHECK (taxa_cents >= 0),
  pago_em            TEXT,                            -- a equipe conferiu
  confirmado_por_id  TEXT REFERENCES users(id),
  PRIMARY KEY (cobranca_id, joiner_id)
);
CREATE INDEX ceg_cobranca_joiners_joiner ON ceg_cobranca_joiners(joiner_id);

INSERT INTO ceg_cobrancas (id, ceg_id, valores, data, por_id)
SELECT ceg_id, ceg_id, '{}', data, por_id FROM caixa_cobrancas;
INSERT INTO ceg_cobranca_joiners (cobranca_id, joiner_id, frete_cents, taxa_cents, pago_em, confirmado_por_id)
SELECT j.ceg_id, j.joiner_id, j.valor_cents - min(j.valor_cents, b.taxa_por_joiner_cents),
       min(j.valor_cents, b.taxa_por_joiner_cents), j.pago_em, j.confirmado_por_id
  FROM caixa_cobranca_joiners j JOIN caixa_cobrancas b ON b.ceg_id = j.ceg_id;
DROP TABLE caixa_cobranca_joiners;
DROP TABLE caixa_cobrancas;

CREATE TABLE config_atraso (
  comunidade_id      TEXT PRIMARY KEY REFERENCES comunidades(id) ON DELETE CASCADE,
  valor_cents        INTEGER NOT NULL CHECK (valor_cents > 0),
  base               TEXT NOT NULL CHECK (base IN ('DIA','ITEM','CEG')),
  prazo_dias         INTEGER NOT NULL CHECK (prazo_dias BETWEEN 1 AND 90),
  desde              TEXT NOT NULL,                   -- AAAA-MM-DD: o que já estava aberto conta daqui
  atualizado_por_id  TEXT REFERENCES users(id),
  atualizado_em      TEXT NOT NULL
);

CREATE TABLE multas_atraso (
  id             TEXT PRIMARY KEY,
  comunidade_id  TEXT NOT NULL REFERENCES comunidades(id) ON DELETE CASCADE,
  joiner_id      TEXT NOT NULL REFERENCES users(id),
  contexto       TEXT NOT NULL CHECK (contexto IN ('CEG_ITEM','COBRANCA_CAIXA')),
  ref_id         TEXT NOT NULL,
  grupo          TEXT NOT NULL,
  ate            TEXT NOT NULL,                       -- AAAA-MM-DD: último dia já contado no grupo
  valor_cents    INTEGER NOT NULL CHECK (valor_cents >= 0),
  em             TEXT NOT NULL,
  por_id         TEXT REFERENCES users(id)
);
CREATE INDEX multas_atraso_grupo ON multas_atraso(joiner_id, grupo);
CREATE INDEX multas_atraso_ref ON multas_atraso(contexto, ref_id);

-- Itens de claim e cobranças de CEG em aberto. `vence`: último dia para pagar, no horário de Brasília
-- (vazio sem taxa de atraso e sem data na cobrança). `grupo`: o que conta como "uma CEG".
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
 WHERE j.pago_em IS NULL;

-- Taxa de atraso de hoje, no que venceu e ainda não tem comprovante. DIA e CEG contam uma vez por
-- grupo, no pagamento vencido há mais tempo; ITEM, uma vez em cada item.
CREATE VIEW vw_atrasos AS
WITH vencidos AS (
  SELECT v.*, k.base, k.valor_cents AS cada, date('now', '-3 hours') AS hoje,
         (SELECT MAX(m.ate) FROM multas_atraso m
           WHERE m.joiner_id = v.joiner_id AND m.grupo = v.grupo) AS contado,
         EXISTS (SELECT 1 FROM multas_atraso m WHERE m.joiner_id = v.joiner_id
                    AND m.contexto = v.contexto AND m.ref_id = v.ref_id) AS ja
    FROM vw_vencimentos v JOIN config_atraso k ON k.comunidade_id = v.comunidade_id
   WHERE v.vence < date('now', '-3 hours')
     AND NOT EXISTS (SELECT 1 FROM comprovantes p WHERE p.contexto = v.contexto
                        AND p.ref_id = v.ref_id AND p.joiner_id = v.joiner_id)
), ordem AS (
  SELECT *, row_number() OVER (PARTITION BY joiner_id, grupo ORDER BY vence, ref_id) AS n,
         CAST(julianday(hoje) - julianday(max(vence, COALESCE(contado, vence))) AS INTEGER) AS dias
    FROM vencidos
)
SELECT comunidade_id, joiner_id, origem, contexto, ref_id, grupo, descricao, desde, hoje,
       CASE base WHEN 'DIA' THEN cada * dias WHEN 'ITEM' THEN cada * qtd ELSE cada END AS valor_cents
  FROM ordem
 WHERE CASE base WHEN 'DIA' THEN n = 1 AND dias > 0
                 WHEN 'ITEM' THEN NOT ja
                 ELSE n = 1 AND contado IS NULL END;

-- A taxa de atraso em aberto: a que ainda corre e a que ficou valendo com o comprovante, até a equipe
-- conferir. Fica à parte porque o D1 só aceita 5 consultas unidas em cada visão.
CREATE VIEW vw_atrasos_abertos AS
SELECT comunidade_id, joiner_id, origem, contexto, ref_id, descricao, valor_cents, desde FROM vw_atrasos
UNION ALL
SELECT v.comunidade_id, v.joiner_id, v.origem, v.contexto, v.ref_id, v.descricao, SUM(m.valor_cents), v.desde
  FROM vw_vencimentos v JOIN multas_atraso m ON m.contexto = v.contexto AND m.ref_id = v.ref_id
   AND m.joiner_id = v.joiner_id
 WHERE EXISTS (SELECT 1 FROM comprovantes p WHERE p.contexto = v.contexto AND p.ref_id = v.ref_id
                  AND p.joiner_id = v.joiner_id)
 GROUP BY v.contexto, v.ref_id, v.joiner_id HAVING SUM(m.valor_cents) > 0;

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
