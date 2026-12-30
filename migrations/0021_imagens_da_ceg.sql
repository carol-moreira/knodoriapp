-- =====================================================================
-- KNODORI — imagens da CEG
--
-- Aplicar:  npx wrangler d1 migrations apply knodori-db --local   (ou --remote)
--
-- * Imagens da CEG inteira (nenhuma, uma ou várias), incluídas pela equipe e vistas pela
--   comunidade. Item de CEG continua sem foto própria: itens_banco.foto_key é só dos avulsos.
-- =====================================================================

CREATE TABLE ceg_imagens (
  id      TEXT PRIMARY KEY,
  ceg_id  TEXT NOT NULL REFERENCES cegs(id) ON DELETE CASCADE,
  r2_key  TEXT NOT NULL UNIQUE,                        -- sem metadados
  por_id  TEXT NOT NULL REFERENCES users(id),
  em      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX ceg_imagens_ceg ON ceg_imagens(ceg_id, em);
