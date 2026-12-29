-- =====================================================================
-- KNODORI — entrada na comunidade por código, recuperação de senha,
--           notificações push e aviso de pagamento pelo WhatsApp
-- =====================================================================

-- ── Entrada na comunidade ─────────────────────────────────────────────
-- A joiner pede o código à GOM e o digita no app; a equipe aprova o pedido.
ALTER TABLE comunidades ADD COLUMN codigo_entrada TEXT;
UPDATE comunidades SET codigo_entrada = upper(hex(randomblob(4)));
CREATE UNIQUE INDEX comunidades_codigo ON comunidades(codigo_entrada);

-- Toda comunidade nova já nasce com código
CREATE TRIGGER comunidades_gera_codigo AFTER INSERT ON comunidades
WHEN NEW.codigo_entrada IS NULL
BEGIN
  UPDATE comunidades SET codigo_entrada = upper(hex(randomblob(4))) WHERE id = NEW.id;
END;

CREATE TABLE comunidade_pedidos (
  id               TEXT PRIMARY KEY,
  comunidade_id    TEXT NOT NULL REFERENCES comunidades(id) ON DELETE CASCADE,
  joiner_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status           TEXT NOT NULL DEFAULT 'PENDENTE'
                   CHECK (status IN ('PENDENTE','APROVADO','RECUSADO')),
  criado_em        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  decidido_por_id  TEXT REFERENCES users(id),
  decidido_em      TEXT
);
CREATE UNIQUE INDEX comunidade_pedidos_pendente ON comunidade_pedidos(comunidade_id, joiner_id)
  WHERE status = 'PENDENTE';
CREATE INDEX comunidade_pedidos_joiner ON comunidade_pedidos(joiner_id, criado_em);

-- ── Recuperação de senha ──────────────────────────────────────────────
-- Só o SHA-256 do token do link fica aqui. Uso único, vale 1 hora.
CREATE TABLE senha_tokens (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expira_em  TEXT NOT NULL
);
CREATE INDEX senha_tokens_user ON senha_tokens(user_id);

-- ── Push ──────────────────────────────────────────────────────────────
-- A inscrição pertence à sessão: sair, trocar a senha ou ser suspensa também desliga o push.
DELETE FROM push_subscriptions;
ALTER TABLE push_subscriptions ADD COLUMN sessao_id TEXT REFERENCES sessoes(id) ON DELETE CASCADE;
CREATE INDEX push_subscriptions_sessao ON push_subscriptions(sessao_id);

-- Fila de envio: nulo = ainda não passou pelo push. As antigas não são enviadas.
ALTER TABLE notifications ADD COLUMN push_em TEXT;
UPDATE notifications SET push_em = created_at;
CREATE INDEX notifications_push ON notifications(created_at) WHERE push_em IS NULL;

-- ── WhatsApp ──────────────────────────────────────────────────────────
-- Quando a joiner aceitou receber avisos de pagamento no privado; nulo = não aceitou.
ALTER TABLE users ADD COLUMN whatsapp_pagamentos_em TEXT;

-- APP = só notificação; WHATSAPP = enviado pela API; WHATSAPP_MANUAL = a GOM abre o link
ALTER TABLE cobrancas ADD COLUMN canal TEXT NOT NULL DEFAULT 'APP'
  CHECK (canal IN ('APP','WHATSAPP','WHATSAPP_MANUAL'));
ALTER TABLE cobrancas ADD COLUMN whatsapp_id TEXT;
