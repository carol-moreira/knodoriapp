-- =====================================================================
-- KNODORI — troca de @usuário: uma a cada 30 dias (DIAS_TROCA_USERNAME em src/app/lib/auth.ts).
-- O @ antigo fica reservado para a conta que o usava: `de` é a lista de @ reservados, e a
-- página de perfil usa a mesma tabela para levar um @ antigo à dona atual.
-- =====================================================================
ALTER TABLE users ADD COLUMN username_trocado_em TEXT;   -- null = nunca trocou

CREATE TABLE username_historico (
  id       TEXT PRIMARY KEY,
  user_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  de       TEXT NOT NULL COLLATE NOCASE,
  para     TEXT NOT NULL COLLATE NOCASE,
  em       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX username_historico_de ON username_historico(de);
CREATE INDEX username_historico_user ON username_historico(user_id, em);
