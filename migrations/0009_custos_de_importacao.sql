-- =====================================================================
-- KNODORI — o que só existia no rascunho inicial do banco
--
-- Nenhuma tela usa estas tabelas e colunas ainda: elas guardam o desenho para quando a
-- funcionalidade for feita. Ficam à parte de cegs e ceg_items para não mudar o que já funciona.
--
-- O que ficou de fora porque já existe com outro nome: organizador (comunidades.gom_id), qtdItens
-- (contado em vw_cegs), moeda (cegs.moeda), CegUnidade (claims + ceg_items), cep, endereço e
-- rastreio nacional (envios).
--
-- Status do rascunho que o app não tem. Incluí-los exige recriar as tabelas e rever os fluxos:
--   CEG: FECHADA, RECEBIDA, CANCELADA · envio: EXTRAVIADO · moeda: BRL
-- =====================================================================

-- ── Importação de uma CEG ou caixa: compra, custos e datas ────────────
CREATE TABLE ceg_importacao (
  ceg_id                TEXT PRIMARY KEY REFERENCES cegs(id) ON DELETE CASCADE,
  status_logistico      TEXT NOT NULL DEFAULT 'AGUARDANDO'
                        CHECK (status_logistico IN ('AGUARDANDO','PROXY_RECEBEU','ENVIADO_INTER',
                        'CHEGOU_BR','EM_SEPARACAO','ENVIADO_JOINERS')),
  endereco_proxy        TEXT,                          -- addy
  -- na moeda da CEG (cegs.moeda), em centésimos
  valor_original_cents  INTEGER CHECK (valor_original_cents >= 0),
  taxa_proxy_cents      INTEGER NOT NULL DEFAULT 0 CHECK (taxa_proxy_cents >= 0),
  frete_inter_cents     INTEGER NOT NULL DEFAULT 0 CHECK (frete_inter_cents >= 0),
  cotacao_fechada       REAL CHECK (cotacao_fechada > 0),
  -- em centavos de real
  peso_caixa_g          INTEGER CHECK (peso_caixa_g > 0),
  frete_br_cents        INTEGER CHECK (frete_br_cents >= 0),      -- EMS/DHL
  imposto_rf_cents      INTEGER CHECK (imposto_rf_cents >= 0),
  embalagem_cents       INTEGER CHECK (embalagem_cents >= 0),
  data_compra           TEXT,
  data_envio_br         TEXT,
  data_chegada_br       TEXT,
  data_recebimento      TEXT,
  rastreio_addy         TEXT,
  rastreio_inter        TEXT,
  atualizado_por_id     TEXT REFERENCES users(id),
  atualizado_em         TEXT
);

-- ── Prazos, frete e imposto por item (centavos de real) ───────────────
CREATE TABLE ceg_item_custos (
  item_id               TEXT PRIMARY KEY REFERENCES ceg_items(id) ON DELETE CASCADE,
  prazo_pagamento       TEXT,
  taxa_atraso_cents     INTEGER NOT NULL DEFAULT 0 CHECK (taxa_atraso_cents >= 0),
  frete_inter_cents     INTEGER NOT NULL DEFAULT 0 CHECK (frete_inter_cents >= 0),
  frete_inter_status    TEXT NOT NULL DEFAULT 'PENDENTE' CHECK (frete_inter_status IN
                        ('PENDENTE','PAGO_PARCIAL','PAGO','ATRASADO','REEMBOLSADO')),
  prazo_frete           TEXT,
  taxa_rf_cents         INTEGER NOT NULL DEFAULT 0 CHECK (taxa_rf_cents >= 0),
  taxa_rf_status        TEXT NOT NULL DEFAULT 'PENDENTE' CHECK (taxa_rf_status IN
                        ('PENDENTE','PAGO_PARCIAL','PAGO','ATRASADO','REEMBOLSADO')),
  atualizado_por_id     TEXT REFERENCES users(id),
  atualizado_em         TEXT
);

-- ── Lista de desejos do Mercari ───────────────────────────────────────
CREATE TABLE mercari_wishlist (
  id          TEXT PRIMARY KEY,
  joiner_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  titulo      TEXT NOT NULL,
  url         TEXT,
  imagem_url  TEXT,
  preco_jpy   INTEGER CHECK (preco_jpy > 0),
  criado_em   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX mercari_wishlist_joiner ON mercari_wishlist(joiner_id, criado_em);

-- ── Campos avulsos ────────────────────────────────────────────────────
ALTER TABLE pedidos_mercari ADD COLUMN nome_item TEXT;
ALTER TABLE pedidos_mercari ADD COLUMN imagem_url TEXT;       -- foto do anúncio
ALTER TABLE comprovantes ADD COLUMN valor_cents INTEGER CHECK (valor_cents >= 0);
