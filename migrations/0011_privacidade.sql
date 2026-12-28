-- Privacidade: aceite dos documentos legais e exclusão de conta.

-- Um registro por conta, documento e versão. A versão atual fica em src/app/lib/legal.ts;
-- quando ela muda, o app pede o aceite de novo.
CREATE TABLE aceites (
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  documento     TEXT NOT NULL CHECK (documento IN ('TERMOS','GOM')),  -- TERMOS inclui a política
  versao        TEXT NOT NULL,
  maior_idade   INTEGER NOT NULL DEFAULT 0 CHECK (maior_idade IN (0,1)),  -- declarou ter 18 anos
  em            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, documento, versao)
);

-- Conta excluída pela própria pessoa: a linha continua, sem dados pessoais, porque compras e
-- assinaturas apontam para ela.
ALTER TABLE users ADD COLUMN excluida_em TEXT;
