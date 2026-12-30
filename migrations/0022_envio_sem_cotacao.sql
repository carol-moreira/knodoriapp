-- =====================================================================
-- KNODORI — envio nacional sem cotação no app
--
-- Aplicar:  npx wrangler d1 migrations apply knodori-db --local   (ou --remote)
--
-- * envios.modalidade passa a aceitar nulo: o valor do frete é combinado fora do app, e só a
--   retirada em mãos é marcada (pela equipe). PAC, SEDEX e frete_cents ficam nos envios antigos.
-- * vw_debitos: o frete nacional entra sem valor (valor_cents nulo). As somas o ignoram.
--
-- O NOT NULL não pode ser retirado, então envios é recriada. envio_itens e envio_eventos têm
-- ON DELETE CASCADE: apagar a tabela antiga com elas ligadas apagaria tudo. Por isso as quatro
-- são renomeadas (as referências acompanham), copiadas e só então removidas, filhas primeiro.
-- =====================================================================

DROP VIEW vw_debitos;

DROP INDEX envios_comunidade_status;
DROP INDEX envios_joiner;
DROP INDEX envio_itens_unico;
DROP INDEX envio_eventos_envio;
DROP INDEX feedbacks_item;
DROP INDEX feedbacks_envio;
DROP INDEX feedbacks_comunidade;
DROP INDEX feedbacks_autor;

ALTER TABLE envios RENAME TO envios_antigo;
ALTER TABLE envio_itens RENAME TO envio_itens_antigo;
ALTER TABLE envio_eventos RENAME TO envio_eventos_antigo;
ALTER TABLE feedbacks RENAME TO feedbacks_antigo;

CREATE TABLE envios (
  id                        TEXT PRIMARY KEY,
  comunidade_id             TEXT NOT NULL REFERENCES comunidades(id),
  joiner_id                 TEXT NOT NULL REFERENCES users(id),
  -- snapshot do contato no pedido de envio
  joiner_nome               TEXT NOT NULL,
  joiner_username           TEXT NOT NULL,
  joiner_telefone           TEXT,
  -- nulo: vai para o endereço, com o frete combinado fora do app. PAC e SEDEX: só os antigos
  modalidade                TEXT CHECK (modalidade IN ('PAC','SEDEX','RETIRADA')),
  cep                       TEXT,
  rua                       TEXT,
  numero                    TEXT,
  complemento               TEXT,
  bairro                    TEXT,
  cidade                    TEXT,
  estado                    TEXT CHECK (estado IS NULL OR length(estado) = 2),
  observacao                TEXT,
  frete_cents               INTEGER CHECK (frete_cents >= 0),   -- só nos envios antigos
  prazo_pagamento           TEXT,
  rastreio                  TEXT,
  status                    TEXT NOT NULL DEFAULT 'PENDENTE' CHECK (status IN (
                            'PENDENTE','EMBALADO','AGUARDANDO','COTACAO_ENVIADA','FRETE_PAGO',
                            'A_CAMINHO','ENTREGUE','FEEDBACK_FEITO')),
  -- para onde retomar() volta ao sair de AGUARDANDO
  etapa_antes_de_aguardar   TEXT CHECK (etapa_antes_de_aguardar IN (
                            'PENDENTE','EMBALADO','COTACAO_ENVIADA','FRETE_PAGO','A_CAMINHO')),
  criado_em                 TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (COALESCE(modalidade, '') = 'RETIRADA' OR cep IS NOT NULL),
  CHECK (status <> 'AGUARDANDO' OR etapa_antes_de_aguardar IS NOT NULL)
);

CREATE TABLE envio_itens (
  envio_id   TEXT NOT NULL REFERENCES envios(id) ON DELETE CASCADE,
  origem     TEXT NOT NULL CHECK (origem IN ('MERCARI','CLAIM')),
  ref_id     TEXT NOT NULL,                            -- pedidos_mercari.id ou ceg_items.id
  descricao  TEXT NOT NULL,
  ceg_nome   TEXT NOT NULL,
  PRIMARY KEY (envio_id, origem, ref_id)
);

CREATE TABLE envio_eventos (
  id        TEXT PRIMARY KEY,
  envio_id  TEXT NOT NULL REFERENCES envios(id) ON DELETE CASCADE,
  status    TEXT NOT NULL CHECK (status IN (
            'PENDENTE','EMBALADO','AGUARDANDO','COTACAO_ENVIADA','FRETE_PAGO',
            'A_CAMINHO','ENTREGUE','FEEDBACK_FEITO')),
  nota      TEXT,                                      -- frete antigo, rastreio, motivo…
  por_id    TEXT NOT NULL REFERENCES users(id),
  em        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE feedbacks (
  id              TEXT PRIMARY KEY,
  comunidade_id   TEXT NOT NULL REFERENCES comunidades(id),
  tipo            TEXT NOT NULL CHECK (tipo IN ('ITEM','ENVIO','EQUIPE')),
  envio_id        TEXT REFERENCES envios(id),
  origem          TEXT CHECK (origem IN ('MERCARI','CLAIM')),
  ref_id          TEXT,                                -- pedidos_mercari.id ou ceg_items.id
  descricao       TEXT,                                -- item (e CEG) no momento do feedback
  nota            INTEGER CHECK (nota BETWEEN 1 AND 5),
  texto           TEXT,
  r2_key          TEXT UNIQUE,                         -- foto, sem metadados
  por_id          TEXT NOT NULL REFERENCES users(id),
  em              TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  editado_em      TEXT,
  oculto_em       TEXT,                                -- fora da galeria, por decisão da equipe
  oculto_por_id   TEXT REFERENCES users(id),
  CHECK (CASE tipo
    WHEN 'ITEM'  THEN nota IS NOT NULL AND envio_id IS NOT NULL AND origem IS NOT NULL AND ref_id IS NOT NULL
    WHEN 'ENVIO' THEN nota IS NOT NULL AND envio_id IS NOT NULL
    ELSE nota IS NULL AND texto IS NULL AND r2_key IS NOT NULL END)
);

INSERT INTO envios (id, comunidade_id, joiner_id, joiner_nome, joiner_username, joiner_telefone,
       modalidade, cep, rua, numero, complemento, bairro, cidade, estado, observacao, frete_cents,
       prazo_pagamento, rastreio, status, etapa_antes_de_aguardar, criado_em)
SELECT id, comunidade_id, joiner_id, joiner_nome, joiner_username, joiner_telefone,
       modalidade, cep, rua, numero, complemento, bairro, cidade, estado, observacao, frete_cents,
       prazo_pagamento, rastreio, status, etapa_antes_de_aguardar, criado_em
  FROM envios_antigo ORDER BY rowid;
-- A ordem dos itens e das etapas de mesmo horário é a do rowid
INSERT INTO envio_itens (envio_id, origem, ref_id, descricao, ceg_nome)
SELECT envio_id, origem, ref_id, descricao, ceg_nome FROM envio_itens_antigo ORDER BY rowid;
INSERT INTO envio_eventos (id, envio_id, status, nota, por_id, em)
SELECT id, envio_id, status, nota, por_id, em FROM envio_eventos_antigo ORDER BY rowid;
INSERT INTO feedbacks (id, comunidade_id, tipo, envio_id, origem, ref_id, descricao, nota, texto,
       r2_key, por_id, em, editado_em, oculto_em, oculto_por_id)
SELECT id, comunidade_id, tipo, envio_id, origem, ref_id, descricao, nota, texto,
       r2_key, por_id, em, editado_em, oculto_em, oculto_por_id FROM feedbacks_antigo ORDER BY rowid;

DROP TABLE feedbacks_antigo;
DROP TABLE envio_eventos_antigo;
DROP TABLE envio_itens_antigo;
DROP TABLE envios_antigo;

CREATE INDEX envios_comunidade_status ON envios(comunidade_id, status);
CREATE INDEX envios_joiner ON envios(joiner_id, criado_em);
-- um item só pode estar em um envio (cancelar apaga o envio e devolve os itens)
CREATE UNIQUE INDEX envio_itens_unico ON envio_itens(origem, ref_id);
CREATE INDEX envio_eventos_envio ON envio_eventos(envio_id, em);
CREATE UNIQUE INDEX feedbacks_item ON feedbacks(origem, ref_id) WHERE tipo = 'ITEM';
CREATE INDEX feedbacks_envio ON feedbacks(envio_id);
CREATE INDEX feedbacks_comunidade ON feedbacks(comunidade_id, em DESC, id DESC);
CREATE INDEX feedbacks_autor ON feedbacks(por_id);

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
-- valor nulo = combinado com a equipe. Conta desde o envio das opções de frete
SELECT e.comunidade_id, e.joiner_id, 'envio:' || e.id, 'FRETE', 'ENVIO', e.id,
       'frete nacional' || COALESCE(' · ' || e.modalidade, ''), e.frete_cents,
       COALESCE((SELECT MAX(v.em) FROM envio_eventos v
                  WHERE v.envio_id = e.id AND v.status = 'COTACAO_ENVIADA'), e.criado_em)
  FROM envios e WHERE e.status = 'COTACAO_ENVIADA';
