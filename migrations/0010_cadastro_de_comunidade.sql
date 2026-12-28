-- =====================================================================
-- KNODORI — pedido de cadastro de comunidade
-- Quem é GOM cria a conta (Google ou e-mail), informa a comunidade e espera a admin da
-- plataforma. A comunidade só é criada, e a conta só vira GOM, na aprovação.
-- =====================================================================
CREATE TABLE comunidade_cadastros (
  id               TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  nome             TEXT NOT NULL,
  instagram        TEXT,
  mensagem         TEXT,
  status           TEXT NOT NULL DEFAULT 'PENDENTE'
                   CHECK (status IN ('PENDENTE','APROVADO','RECUSADO')),
  resposta         TEXT,
  criado_em        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  decidido_por_id  TEXT REFERENCES users(id),
  decidido_em      TEXT
);
CREATE UNIQUE INDEX comunidade_cadastros_pendente ON comunidade_cadastros(user_id)
  WHERE status = 'PENDENTE';
CREATE INDEX comunidade_cadastros_status ON comunidade_cadastros(status, criado_em);
