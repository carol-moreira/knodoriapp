-- =====================================================================
-- KNODORI — schema inicial (Cloudflare D1 / SQLite)
--
-- Aplicar:  npx wrangler d1 migrations apply <DB> --local   (ou --remote)
--
-- Convenções
--   * id TEXT (gerado no Worker, ex.: crypto.randomUUID()).
--   * Datas: TEXT ISO 8601 UTC com ms ("2026-06-09T22:10:00.000Z").
--   * Dinheiro: INTEGER em centavos (*_cents). JPY: INTEGER em ienes.
--   * Booleanos: INTEGER 0/1.
--   * Autoria (quem fez + quando): par <acao>_por_id → users(id) e <acao>_em.
--     nome/@ vêm do JOIN com users; o texto do carimbo vai para `auditoria`.
--   * Enums: TEXT + CHECK, com os mesmos valores dos tipos em src/app/lib.
--   * Referências circulares (ceg_items.claim_id ↔ claims.item_id): use
--     `PRAGMA defer_foreign_keys = true;` na transação que cria os dois.
-- =====================================================================

-- ---------------------------------------------------------------------
-- USUÁRIAS  (AuthUser / GlobalUser — lib/auth.ts, lib/admin-types.ts)
-- ---------------------------------------------------------------------
CREATE TABLE users (
  id                TEXT PRIMARY KEY,
  email             TEXT NOT NULL UNIQUE COLLATE NOCASE,
  username          TEXT NOT NULL UNIQUE COLLATE NOCASE,   -- "@miniheart"
  nome              TEXT NOT NULL,
  role              TEXT NOT NULL DEFAULT 'JOINER'
                    CHECK (role IN ('ADMIN','GOM','JOINER')),
  status            TEXT NOT NULL DEFAULT 'ATIVO'
                    CHECK (status IN ('ATIVO','SUSPENSO')),  -- login recusa SUSPENSO
  -- código de cadastro informado no repasse (JoinerCadastro.codigo)
  codigo_cadastro   TEXT UNIQUE,
  avatar_url        TEXT,
  telefone          TEXT,                                  -- WhatsApp com DDD
  faves             TEXT,
  wishlist_url      TEXT,
  onboarding_ok     INTEGER NOT NULL DEFAULT 0 CHECK (onboarding_ok IN (0,1)),
  -- provedor de identidade (lib/auth-providers.ts)
  auth_provider     TEXT NOT NULL DEFAULT 'email'
                    CHECK (auth_provider IN ('email','google','firebase','cognito','oauth2')),
  auth_uid          TEXT,
  password_hash     TEXT,                                  -- só com auth_provider = 'email'
  criado_em         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ultima_atividade  TEXT,
  atualizado_em     TEXT,
  UNIQUE (auth_provider, auth_uid)
);

-- ---------------------------------------------------------------------
-- COMUNIDADES  (lib/comunidade-types.ts)
-- ---------------------------------------------------------------------
CREATE TABLE comunidades (
  id                 TEXT PRIMARY KEY,
  nome               TEXT NOT NULL,
  instagram          TEXT,
  gom_id             TEXT NOT NULL UNIQUE REFERENCES users(id), -- conta da dona
  criada_em          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  atualizado_por_id  TEXT REFERENCES users(id),
  atualizado_em      TEXT
);

-- Equipe: dona + admins. Admin CONVIDADO ainda não tem conta (user_id nulo).
CREATE TABLE comunidade_membros (
  id                 TEXT PRIMARY KEY,
  comunidade_id      TEXT NOT NULL REFERENCES comunidades(id) ON DELETE CASCADE,
  user_id            TEXT REFERENCES users(id),
  email              TEXT NOT NULL COLLATE NOCASE,
  nome               TEXT NOT NULL,
  username           TEXT NOT NULL,
  papel              TEXT NOT NULL CHECK (papel IN ('DONA','ADMIN')),
  status             TEXT NOT NULL DEFAULT 'CONVIDADO'
                     CHECK (status IN ('CONVIDADO','ATIVO')),
  adicionado_em      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  adicionado_por_id  TEXT REFERENCES users(id),
  ultimo_acesso      TEXT,
  CHECK (status = 'CONVIDADO' OR user_id IS NOT NULL)
);
-- o login resolve a comunidade pelo e-mail: um e-mail = uma equipe
CREATE UNIQUE INDEX comunidade_membros_email ON comunidade_membros(email);
CREATE UNIQUE INDEX comunidade_membros_user ON comunidade_membros(user_id)
  WHERE user_id IS NOT NULL;
-- exatamente uma dona por comunidade
CREATE UNIQUE INDEX comunidade_membros_dona ON comunidade_membros(comunidade_id)
  WHERE papel = 'DONA';

-- Joiner ↔ comunidade (ParticipacaoJoiner)
CREATE TABLE comunidade_joiners (
  comunidade_id  TEXT NOT NULL REFERENCES comunidades(id) ON DELETE CASCADE,
  joiner_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  desde          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (comunidade_id, joiner_id)
);
CREATE INDEX comunidade_joiners_joiner ON comunidade_joiners(joiner_id);

-- ---------------------------------------------------------------------
-- TAXAS / PRECIFICAÇÃO  (ConfigTaxasGOM — server-only, nunca vai ao browser)
-- ---------------------------------------------------------------------
CREATE TABLE config_taxas (
  comunidade_id       TEXT PRIMARY KEY REFERENCES comunidades(id) ON DELETE CASCADE,
  spread_wise         REAL NOT NULL DEFAULT 2.5,       -- %
  taxa_idr_brl        REAL NOT NULL DEFAULT 0.000286,
  fator_idr_jpy       REAL NOT NULL DEFAULT 123,
  acrescimo_base_jpy  INTEGER NOT NULL DEFAULT 200,
  atualizado_por_id   TEXT REFERENCES users(id),
  atualizado_em       TEXT
);

-- markupItens: BRL por unidade, por tipo de item (ItemKey)
CREATE TABLE config_markup_itens (
  comunidade_id  TEXT NOT NULL REFERENCES config_taxas(comunidade_id) ON DELETE CASCADE,
  item_key       TEXT NOT NULL CHECK (item_key IN
                 ('photocard','postcard','adesivo','pequeno','pelucia_pequena','album','grande')),
  markup_cents   INTEGER NOT NULL CHECK (markup_cents >= 0),
  PRIMARY KEY (comunidade_id, item_key)
);

-- Tabela global de taxas de cartão (TAXAS_CARTAO em server/pricing-engine.ts)
CREATE TABLE taxas_cartao (
  parcelas  INTEGER PRIMARY KEY CHECK (parcelas BETWEEN 1 AND 12),
  taxa      REAL NOT NULL CHECK (taxa >= 0 AND taxa < 1)   -- 0.0498 = 4,98%
);
INSERT INTO taxas_cartao (parcelas, taxa) VALUES
  (1, 0.0498), (2, 0.0964), (3, 0.1123), (4, 0.1136),
  (5, 0.1431), (6, 0.1432), (7, 0.1672);

-- ---------------------------------------------------------------------
-- CEGs E CAIXAS MERCARI  (CegGOM — gerenciamento-cegs/cegs.model.ts)
-- qtd_itens / qtd_joiners são derivados (ver view vw_cegs).
-- ---------------------------------------------------------------------
CREATE TABLE cegs (
  id                 TEXT PRIMARY KEY,
  codigo             TEXT NOT NULL,                    -- "CEG-001"
  comunidade_id      TEXT NOT NULL REFERENCES comunidades(id),
  tipo               TEXT NOT NULL DEFAULT 'CEG'
                     CHECK (tipo IN ('CEG','CAIXA_MERCARI')),
  nome               TEXT NOT NULL,
  loja               TEXT NOT NULL DEFAULT '',
  prazo              TEXT,                             -- data ISO
  status             TEXT NOT NULL DEFAULT 'ABERTA'
                     CHECK (status IN ('ABERTA','EM_COMPRA','TRANSITO','CHEGOU_BR','FINALIZADA')),
  moeda              TEXT NOT NULL DEFAULT 'KRW'
                     CHECK (moeda IN ('KRW','JPY','USD','IDR')),
  criado_em          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  atualizado_por_id  TEXT REFERENCES users(id),
  atualizado_em      TEXT,
  UNIQUE (comunidade_id, codigo)
);
CREATE INDEX cegs_comunidade_status ON cegs(comunidade_id, status);

-- Cobrança de frete internacional + taxas da caixa (CobrancaCaixa)
CREATE TABLE caixa_cobrancas (
  ceg_id                 TEXT PRIMARY KEY REFERENCES cegs(id) ON DELETE CASCADE,
  frete_total_cents      INTEGER NOT NULL CHECK (frete_total_cents >= 0),
  taxa_por_joiner_cents  INTEGER NOT NULL CHECK (taxa_por_joiner_cents >= 0),
  data                   TEXT NOT NULL,
  por_id                 TEXT REFERENCES users(id)
);

-- porJoiner + pagoPor (comprovantes: contexto 'COBRANCA_CAIXA')
CREATE TABLE caixa_cobranca_joiners (
  ceg_id             TEXT NOT NULL REFERENCES caixa_cobrancas(ceg_id) ON DELETE CASCADE,
  joiner_id          TEXT NOT NULL REFERENCES users(id),
  valor_cents        INTEGER NOT NULL CHECK (valor_cents >= 0),
  pago_em            TEXT,                             -- GOM conferiu
  confirmado_por_id  TEXT REFERENCES users(id),
  PRIMARY KEY (ceg_id, joiner_id)
);
CREATE INDEX caixa_cobranca_joiners_joiner ON caixa_cobranca_joiners(joiner_id);

-- Modal "pagamentos" por CEG (Repasse em cegs.model.ts — cobrança, não repasse de claim)
CREATE TABLE ceg_pagamentos (
  id                 TEXT PRIMARY KEY,
  ceg_id             TEXT NOT NULL REFERENCES cegs(id) ON DELETE CASCADE,
  joiner_id          TEXT NOT NULL REFERENCES users(id),
  valor_total_cents  INTEGER NOT NULL CHECK (valor_total_cents >= 0),
  valor_pago_cents   INTEGER NOT NULL DEFAULT 0 CHECK (valor_pago_cents >= 0),
  status             TEXT NOT NULL DEFAULT 'PENDENTE'
                     CHECK (status IN ('PENDENTE','PARCIAL','PAGO')),
  data_vencimento    TEXT NOT NULL,
  atualizado_por_id  TEXT REFERENCES users(id),
  atualizado_em      TEXT,
  UNIQUE (ceg_id, joiner_id)
);

-- Feed da CEG (CegPost — ceg-posts.service.ts)
CREATE TABLE ceg_posts (
  id      TEXT PRIMARY KEY,
  ceg_id  TEXT NOT NULL REFERENCES cegs(id) ON DELETE CASCADE,
  tipo    TEXT NOT NULL CHECK (tipo IN ('COMUNICADO','AVISO','TAXACAO','ALFANDEGA')),
  texto   TEXT NOT NULL,
  autor   TEXT NOT NULL,                               -- nome exibido (conta da GOM)
  data    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  por_id  TEXT REFERENCES users(id)                    -- quem publicou de fato
);
CREATE INDEX ceg_posts_ceg ON ceg_posts(ceg_id, data);

-- ---------------------------------------------------------------------
-- BANCO DE ITENS  (lib/banco-itens-types.ts)
-- O vínculo com a CEG é derivado de ceg_items.banco_id (nunca guardado aqui).
-- ---------------------------------------------------------------------
CREATE TABLE itens_banco (
  id                 TEXT PRIMARY KEY,
  codigo             TEXT NOT NULL,                    -- "ITM-0001"
  comunidade_id      TEXT NOT NULL REFERENCES comunidades(id),
  nome               TEXT NOT NULL,
  valor_cents        INTEGER NOT NULL CHECK (valor_cents >= 0),
  categoria          TEXT CHECK (categoria IN
                     ('photocard','postcard','adesivo','pequeno','pelucia_pequena','album','grande')),
  notas              TEXT,
  criado_em          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  atualizado_por_id  TEXT REFERENCES users(id),
  atualizado_em      TEXT,
  UNIQUE (comunidade_id, codigo)
);

-- ---------------------------------------------------------------------
-- CLAIMS DE CEG  (lib/claims-types.ts — contrato em docs/claims.md)
-- ---------------------------------------------------------------------
CREATE TABLE ceg_items (
  id                 TEXT PRIMARY KEY,
  ceg_id             TEXT NOT NULL REFERENCES cegs(id) ON DELETE CASCADE,
  codigo             TEXT NOT NULL,                    -- digitado no chat
  banco_id           TEXT REFERENCES itens_banco(id),  -- veio do banco de itens
  nome               TEXT NOT NULL,
  valor_cents        INTEGER NOT NULL CHECK (valor_cents > 0),
  status             TEXT NOT NULL DEFAULT 'DISPONIVEL'
                     CHECK (status IN ('DISPONIVEL','RESERVADO','CONFIRMADO')),
  claim_id           TEXT REFERENCES claims(id),       -- claim confirmado (dono)
  pagamento          TEXT CHECK (pagamento IN ('PENDENTE','PAGO')),
  avaria             INTEGER NOT NULL DEFAULT 0 CHECK (avaria IN (0,1)),
  avaria_nota        TEXT,
  abandonado         INTEGER NOT NULL DEFAULT 0 CHECK (abandonado IN (0,1)),
  atualizado_por_id  TEXT REFERENCES users(id),
  atualizado_em      TEXT,
  UNIQUE (ceg_id, codigo COLLATE NOCASE),
  CHECK (pagamento IS NULL OR status = 'CONFIRMADO'),
  CHECK (abandonado = 0 OR status = 'CONFIRMADO')
);
-- cada item do banco é uma unidade: no máximo uma CEG
CREATE UNIQUE INDEX ceg_items_banco ON ceg_items(banco_id) WHERE banco_id IS NOT NULL;

CREATE TABLE ceg_schedules (
  ceg_id            TEXT PRIMARY KEY REFERENCES cegs(id) ON DELETE CASCADE,
  abre_em           TEXT NOT NULL,
  fecha_em          TEXT,
  aviso_minutos     INTEGER NOT NULL DEFAULT 15 CHECK (aviso_minutos >= 0),
  aviso_enviado     INTEGER NOT NULL DEFAULT 0 CHECK (aviso_enviado IN (0,1)),
  abertura_enviada  INTEGER NOT NULL DEFAULT 0 CHECK (abertura_enviada IN (0,1)),
  por_id            TEXT REFERENCES users(id),
  atualizado_em     TEXT,
  CHECK (fecha_em IS NULL OR fecha_em > abre_em)
);

CREATE TABLE claim_mensagens (
  id              TEXT PRIMARY KEY,
  ceg_id          TEXT NOT NULL REFERENCES cegs(id) ON DELETE CASCADE,
  autor_id        TEXT NOT NULL,                       -- 'sistema' nas automáticas
  autor_username  TEXT NOT NULL,
  texto           TEXT NOT NULL,
  data            TEXT NOT NULL,
  tipo            TEXT NOT NULL CHECK (tipo IN ('TEXTO','CLAIM','SISTEMA'))
);
CREATE INDEX claim_mensagens_ceg ON claim_mensagens(ceg_id, data);

CREATE TABLE claims (
  id               TEXT PRIMARY KEY,
  ceg_id           TEXT NOT NULL REFERENCES cegs(id) ON DELETE CASCADE,
  item_id          TEXT NOT NULL REFERENCES ceg_items(id) ON DELETE CASCADE,
  mensagem_id      TEXT NOT NULL REFERENCES claim_mensagens(id),
  joiner_id        TEXT NOT NULL REFERENCES users(id),
  -- snapshot do perfil no momento do claim
  joiner_nome      TEXT NOT NULL,
  joiner_username  TEXT NOT NULL,
  joiner_telefone  TEXT,
  criado_em        TEXT NOT NULL,                      -- carimbado pelo servidor, com ms
  seq              INTEGER NOT NULL,                   -- ordem de chegada na sala
  status           TEXT NOT NULL DEFAULT 'PENDENTE'
                   CHECK (status IN ('PENDENTE','CONFIRMADO','REJEITADO')),
  decidido_em      TEXT,
  decidido_por_id  TEXT REFERENCES users(id),
  motivo           TEXT,
  UNIQUE (ceg_id, seq)
);
-- no máximo um claim ativo por joiner e item
CREATE UNIQUE INDEX claims_ativo ON claims(item_id, joiner_id) WHERE status <> 'REJEITADO';
-- no máximo um claim confirmado por item
CREATE UNIQUE INDEX claims_confirmado ON claims(item_id) WHERE status = 'CONFIRMADO';
CREATE INDEX claims_fila ON claims(item_id, status, criado_em, seq);
CREATE INDEX claims_joiner ON claims(joiner_id, status);

-- ---------------------------------------------------------------------
-- FILA MERCARI  (SolicitacaoGOM — lib/gom-types.ts)
-- ---------------------------------------------------------------------
CREATE TABLE pedidos_mercari (
  id                 TEXT PRIMARY KEY,
  comunidade_id      TEXT NOT NULL REFERENCES comunidades(id),
  joiner_id          TEXT NOT NULL REFERENCES users(id),   -- muda no repasse (transferir)
  link_mercari       TEXT NOT NULL,
  valor_jpy          INTEGER NOT NULL CHECK (valor_jpy > 0),
  valor_brl_cents    INTEGER NOT NULL CHECK (valor_brl_cents >= 0),
  forma_pagamento    TEXT NOT NULL CHECK (forma_pagamento IN ('pix','cartao')),
  parcelas           INTEGER NOT NULL DEFAULT 1 CHECK (parcelas BETWEEN 1 AND 12),
  status             TEXT NOT NULL DEFAULT 'PENDENTE' CHECK (status IN (
                     'PENDENTE','AGUARDANDO_PAGAMENTO','PAGO','PEDIDO_FEITO','COMPRADO',
                     'NA_WAREHOUSE','CAIXA_FECHADA','CHEGOU_GOM','ENVIO_LIBERADO')),
  data_solicitacao   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  rastreio           TEXT,
  ceg_id             TEXT REFERENCES cegs(id),             -- caixa mercari (após COMPRADO)
  atualizado_por_id  TEXT REFERENCES users(id),
  atualizado_em      TEXT,
  CHECK (forma_pagamento = 'cartao' OR parcelas = 1)
);
CREATE INDEX pedidos_mercari_comunidade ON pedidos_mercari(comunidade_id, status);
CREATE INDEX pedidos_mercari_joiner ON pedidos_mercari(joiner_id, status);
CREATE INDEX pedidos_mercari_ceg ON pedidos_mercari(ceg_id);

-- itens: Record<ItemKey, number>
CREATE TABLE pedido_mercari_itens (
  pedido_id   TEXT NOT NULL REFERENCES pedidos_mercari(id) ON DELETE CASCADE,
  item_key    TEXT NOT NULL CHECK (item_key IN
              ('photocard','postcard','adesivo','pequeno','pelucia_pequena','album','grande')),
  quantidade  INTEGER NOT NULL CHECK (quantidade BETWEEN 1 AND 99),
  PRIMARY KEY (pedido_id, item_key)
);

-- proofs da compra anexados pela GOM (ConfirmarCompraModal)
CREATE TABLE pedido_mercari_proofs (
  id         TEXT PRIMARY KEY,
  pedido_id  TEXT NOT NULL REFERENCES pedidos_mercari(id) ON DELETE CASCADE,
  r2_key     TEXT NOT NULL,
  ordem      INTEGER NOT NULL DEFAULT 0,
  por_id     TEXT REFERENCES users(id),
  em         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX pedido_mercari_proofs_pedido ON pedido_mercari_proofs(pedido_id, ordem);

-- ---------------------------------------------------------------------
-- REPASSES DE CLAIM joiner → joiner  (lib/repasse-types.ts)
-- ---------------------------------------------------------------------
CREATE TABLE repasses (
  id                 TEXT PRIMARY KEY,
  ceg_id             TEXT NOT NULL REFERENCES cegs(id),
  pedido_id          TEXT,                             -- pedido/item da remetente
  item_descricao     TEXT NOT NULL,
  valor_cents        INTEGER NOT NULL CHECK (valor_cents >= 0),
  remetente_id       TEXT NOT NULL REFERENCES users(id),
  destinatario_id    TEXT NOT NULL REFERENCES users(id),
  observacao         TEXT,
  status             TEXT NOT NULL DEFAULT 'PENDENTE' CHECK (status IN ('PENDENTE','CONFIRMADO')),
  data_solicitacao   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  data_confirmacao   TEXT,
  confirmado_por_id  TEXT REFERENCES users(id),
  CHECK (remetente_id <> destinatario_id)
);
-- um pedido só pode ter uma solicitação pendente
CREATE UNIQUE INDEX repasses_pendente ON repasses(pedido_id)
  WHERE status = 'PENDENTE' AND pedido_id IS NOT NULL;
CREATE INDEX repasses_ceg ON repasses(ceg_id, status);

-- ---------------------------------------------------------------------
-- ENVIOS NACIONAIS  (lib/envios-types.ts)
-- ---------------------------------------------------------------------
CREATE TABLE envios (
  id                        TEXT PRIMARY KEY,
  comunidade_id             TEXT NOT NULL REFERENCES comunidades(id),
  joiner_id                 TEXT NOT NULL REFERENCES users(id),
  -- snapshot do contato no pedido de envio
  joiner_nome               TEXT NOT NULL,
  joiner_username           TEXT NOT NULL,
  joiner_telefone           TEXT,
  modalidade                TEXT NOT NULL CHECK (modalidade IN ('PAC','SEDEX','RETIRADA')),
  -- endereço (vazio na retirada)
  cep                       TEXT,
  rua                       TEXT,
  numero                    TEXT,
  complemento               TEXT,
  bairro                    TEXT,
  cidade                    TEXT,
  estado                    TEXT CHECK (estado IS NULL OR length(estado) = 2),
  observacao                TEXT,
  frete_cents               INTEGER CHECK (frete_cents >= 0),
  prazo_pagamento           TEXT,
  rastreio                  TEXT,
  status                    TEXT NOT NULL DEFAULT 'PENDENTE' CHECK (status IN (
                            'PENDENTE','EMBALADO','AGUARDANDO','COTACAO_ENVIADA','FRETE_PAGO',
                            'A_CAMINHO','ENTREGUE','FEEDBACK_FEITO')),
  -- para onde retomar() volta ao sair de AGUARDANDO
  etapa_antes_de_aguardar   TEXT CHECK (etapa_antes_de_aguardar IN (
                            'PENDENTE','EMBALADO','COTACAO_ENVIADA','FRETE_PAGO','A_CAMINHO')),
  criado_em                 TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (modalidade = 'RETIRADA' OR cep IS NOT NULL),
  CHECK (status <> 'AGUARDANDO' OR etapa_antes_de_aguardar IS NOT NULL)
);
CREATE INDEX envios_comunidade_status ON envios(comunidade_id, status);
CREATE INDEX envios_joiner ON envios(joiner_id, criado_em);

-- itens do pacote: pedido Mercari ou item de claim
CREATE TABLE envio_itens (
  envio_id   TEXT NOT NULL REFERENCES envios(id) ON DELETE CASCADE,
  origem     TEXT NOT NULL CHECK (origem IN ('MERCARI','CLAIM')),
  ref_id     TEXT NOT NULL,                            -- pedidos_mercari.id ou ceg_items.id
  descricao  TEXT NOT NULL,
  ceg_nome   TEXT NOT NULL,
  PRIMARY KEY (envio_id, origem, ref_id)
);
-- um item só pode estar em um envio (cancelar apaga o envio e devolve os itens)
CREATE UNIQUE INDEX envio_itens_unico ON envio_itens(origem, ref_id);

CREATE TABLE envio_eventos (
  id        TEXT PRIMARY KEY,
  envio_id  TEXT NOT NULL REFERENCES envios(id) ON DELETE CASCADE,
  status    TEXT NOT NULL CHECK (status IN (
            'PENDENTE','EMBALADO','AGUARDANDO','COTACAO_ENVIADA','FRETE_PAGO',
            'A_CAMINHO','ENTREGUE','FEEDBACK_FEITO')),
  nota      TEXT,                                      -- frete, rastreio, motivo…
  por_id    TEXT NOT NULL REFERENCES users(id),
  em        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX envio_eventos_envio ON envio_eventos(envio_id, em);

CREATE TABLE envio_feedbacks (
  envio_id  TEXT PRIMARY KEY REFERENCES envios(id) ON DELETE CASCADE,
  nota      INTEGER NOT NULL CHECK (nota BETWEEN 1 AND 5),
  texto     TEXT,
  por_id    TEXT NOT NULL REFERENCES users(id),
  em        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ---------------------------------------------------------------------
-- COMPROVANTES DE PAGAMENTO  (lib/comprovante.ts) — arquivo no R2
-- Uma tabela para todos os pagamentos; o dono é (contexto, ref_id).
--   CEG_ITEM        → ceg_items.id
--   PEDIDO_MERCARI  → pedidos_mercari.id
--   COBRANCA_CAIXA  → cegs.id  (+ joiner_id)
--   ENVIO           → envios.id
--   REPASSE         → repasses.id
--   CEG_PAGAMENTO   → ceg_pagamentos.id
-- ---------------------------------------------------------------------
CREATE TABLE comprovantes (
  id         TEXT PRIMARY KEY,
  contexto   TEXT NOT NULL CHECK (contexto IN
             ('CEG_ITEM','PEDIDO_MERCARI','COBRANCA_CAIXA','ENVIO','REPASSE','CEG_PAGAMENTO')),
  ref_id     TEXT NOT NULL,
  joiner_id  TEXT REFERENCES users(id),                -- de quem é o pagamento
  nome       TEXT NOT NULL,
  tipo       TEXT NOT NULL CHECK (tipo IN
             ('image/png','image/jpeg','image/webp','application/pdf')),
  tamanho    INTEGER NOT NULL CHECK (tamanho > 0 AND tamanho <= 524288000), -- 500 MB
  r2_key     TEXT NOT NULL UNIQUE,                     -- URL assinada gerada na leitura
  por_id     TEXT NOT NULL REFERENCES users(id),
  em         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (contexto <> 'COBRANCA_CAIXA' OR joiner_id IS NOT NULL)
);
CREATE INDEX comprovantes_ref ON comprovantes(contexto, ref_id);
CREATE INDEX comprovantes_joiner ON comprovantes(joiner_id);

-- ---------------------------------------------------------------------
-- COBRANÇAS a devedoras  (Cobranca — cobrancas.service.ts)
-- Os débitos são derivados (item:<pedidoId>, frete:<cegId>, taxa:<cegId>).
-- ---------------------------------------------------------------------
CREATE TABLE cobrancas (
  id             TEXT PRIMARY KEY,
  comunidade_id  TEXT NOT NULL REFERENCES comunidades(id),
  joiner_id      TEXT NOT NULL REFERENCES users(id),
  valor_cents    INTEGER NOT NULL CHECK (valor_cents >= 0),
  mensagem       TEXT NOT NULL,
  data           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  por_id         TEXT REFERENCES users(id)
);
CREATE INDEX cobrancas_joiner ON cobrancas(joiner_id, data);

CREATE TABLE cobranca_debitos (
  cobranca_id  TEXT NOT NULL REFERENCES cobrancas(id) ON DELETE CASCADE,
  debito_id    TEXT NOT NULL,
  PRIMARY KEY (cobranca_id, debito_id)
);

-- ---------------------------------------------------------------------
-- MENSAGENS joiner ↔ GOM  (lib/mensagens-types.ts)
-- ---------------------------------------------------------------------
CREATE TABLE conversas (
  id         TEXT PRIMARY KEY,
  joiner_id  TEXT NOT NULL REFERENCES users(id),
  gom_id     TEXT NOT NULL REFERENCES users(id),       -- conta da dona (a equipe fala como ela)
  criada_em  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (joiner_id, gom_id)
);
CREATE INDEX conversas_gom ON conversas(gom_id);

CREATE TABLE mensagens (
  id               TEXT PRIMARY KEY,
  conversa_id      TEXT NOT NULL REFERENCES conversas(id) ON DELETE CASCADE,
  autor_id         TEXT NOT NULL REFERENCES users(id),
  texto            TEXT NOT NULL,
  data             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  pedido_id        TEXT REFERENCES pedidos_mercari(id) ON DELETE SET NULL,
  lida_em          TEXT,
  enviado_por_id   TEXT REFERENCES users(id)           -- dona ou admin que escreveu de fato
);
CREATE INDEX mensagens_conversa ON mensagens(conversa_id, data);
CREATE INDEX mensagens_nao_lidas ON mensagens(conversa_id) WHERE lida_em IS NULL;

CREATE TABLE mensagem_imagens (
  id           TEXT PRIMARY KEY,
  mensagem_id  TEXT NOT NULL REFERENCES mensagens(id) ON DELETE CASCADE,
  r2_key       TEXT NOT NULL,
  ordem        INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX mensagem_imagens_mensagem ON mensagem_imagens(mensagem_id, ordem);

-- ---------------------------------------------------------------------
-- MODERAÇÃO DE JOINERS  (lib/moderacao-types.ts)
-- ---------------------------------------------------------------------
CREATE TABLE moderacao_solicitacoes (
  id                TEXT PRIMARY KEY,
  tipo              TEXT NOT NULL CHECK (tipo IN ('REMOCAO','BANIMENTO')),
  joiner_id         TEXT NOT NULL REFERENCES users(id),
  comunidade_id     TEXT NOT NULL REFERENCES comunidades(id),
  motivo            TEXT NOT NULL CHECK (length(trim(motivo)) >= 15),  -- MOTIVO_MIN
  status            TEXT NOT NULL DEFAULT 'PENDENTE'
                    CHECK (status IN ('PENDENTE','APROVADA','RECUSADA')),
  solicitado_por_id TEXT NOT NULL REFERENCES users(id),
  solicitado_em     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  decidido_por_id   TEXT REFERENCES users(id),
  decidido_em       TEXT,
  resposta          TEXT
);
-- uma solicitação pendente por joiner e comunidade
CREATE UNIQUE INDEX moderacao_pendente ON moderacao_solicitacoes(joiner_id, comunidade_id)
  WHERE status = 'PENDENTE';

-- ---------------------------------------------------------------------
-- NOTIFICAÇÕES  (lib/notificacoes-types.ts — NotificacaoRow)
-- user_id NULL = todas as usuárias do role; a leitura dessas fica em notification_reads.
-- ---------------------------------------------------------------------
CREATE TABLE notifications (
  id          TEXT PRIMARY KEY,
  user_id     TEXT REFERENCES users(id) ON DELETE CASCADE,
  role        TEXT NOT NULL CHECK (role IN ('ADMIN','GOM','JOINER')),
  type        TEXT NOT NULL CHECK (type IN (
              'CLAIM_ABRE_EM_BREVE','CLAIM_ABERTO','CLAIM_NOVO','CLAIM_DECIDIDO','CLAIM_ITEM',
              'REPASSE','PACOTE_NOVO','PACOTE_STATUS','PACOTE_AGUARDANDO','CEG_STATUS',
              'CEG_NOVIDADE','CONSOLIDACAO_PRAZO','PEDIDO_NOVO','PEDIDO_STATUS','COTACAO_FRETE',
              'PRAZO_PAGAMENTO','COMPROVANTE_ENVIADO','PAGAMENTO_CONFIRMADO','COBRANCA',
              'MENSAGEM','MODERACAO')),
  title       TEXT NOT NULL,
  message     TEXT NOT NULL,
  link_url    TEXT,
  read_at     TEXT,                                    -- só para user_id não nulo
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX notifications_user ON notifications(user_id, created_at DESC);
CREATE INDEX notifications_user_unread ON notifications(user_id) WHERE read_at IS NULL;
CREATE INDEX notifications_role ON notifications(role, created_at DESC) WHERE user_id IS NULL;

-- leitura / "limpar lidas" das notificações por role, por usuária
CREATE TABLE notification_reads (
  notification_id  TEXT NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  read_at          TEXT NOT NULL,
  cleared_at       TEXT,
  PRIMARY KEY (notification_id, user_id)
);

-- Web Push (POST /api/push/subscriptions)
CREATE TABLE push_subscriptions (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint    TEXT NOT NULL UNIQUE,
  p256dh      TEXT NOT NULL,
  auth        TEXT NOT NULL,
  user_agent  TEXT,
  criado_em   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX push_subscriptions_user ON push_subscriptions(user_id);

-- Lembretes por tempo já disparados pelo Cron (AlertasService), para não repetir.
-- chave ex.: "consolidacao:<cegId>:<data>", "aguardando24h:<envioId>", "frete:<envioId>"
CREATE TABLE alertas_enviados (
  chave       TEXT PRIMARY KEY,
  enviado_em  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ---------------------------------------------------------------------
-- AUDITORIA  (AssinaturaService.assinar(area, texto))
-- ---------------------------------------------------------------------
CREATE TABLE auditoria (
  id             TEXT PRIMARY KEY,
  area           TEXT NOT NULL CHECK (area IN (
                 'CEG','ITEM','CLAIM','PEDIDO','CAIXA','COBRANCA','PAGAMENTO','REPASSE',
                 'NOVIDADE','COMUNIDADE','MODERACAO','ENVIO','TAXAS')),
  texto          TEXT NOT NULL,
  autor_id       TEXT NOT NULL REFERENCES users(id),
  comunidade_id  TEXT REFERENCES comunidades(id),
  entidade_id    TEXT,                                 -- id do registro alterado
  em             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX auditoria_comunidade ON auditoria(comunidade_id, em DESC);
CREATE INDEX auditoria_entidade ON auditoria(entidade_id);

-- ---------------------------------------------------------------------
-- SUPER ADMIN  (ApiKey — lib/admin-types.ts)
-- ---------------------------------------------------------------------
CREATE TABLE api_keys (
  id          TEXT PRIMARY KEY,
  label       TEXT NOT NULL,
  key_hash    TEXT NOT NULL UNIQUE,                    -- nunca guardar a chave em claro
  key_prefix  TEXT NOT NULL,                           -- exibido mascarado na UI
  criado_em   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ultimo_uso  TEXT
);

-- ---------------------------------------------------------------------
-- VIEWS
-- ---------------------------------------------------------------------
-- CegGOM com qtdItens / qtdJoiners derivados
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

-- Joiners de uma CEG (CegPostsService.joinersDaCeg): pedidos Mercari + claims confirmados
CREATE VIEW vw_joiners_da_ceg AS
SELECT ceg_id, joiner_id FROM pedidos_mercari WHERE ceg_id IS NOT NULL
UNION
SELECT ceg_id, joiner_id FROM claims WHERE status = 'CONFIRMADO';
