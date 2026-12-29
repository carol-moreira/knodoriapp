-- =====================================================================
-- KNODORI — autenticação (login por e-mail/senha + Google)
--
-- Aplicar:  npx wrangler d1 migrations apply knodori-db --local   (ou --remote)
--
-- * Senha: PBKDF2-SHA256 (WebCrypto) em users.password_hash,
--   formato "pbkdf2_sha256$<iterações>$<sal base64>$<hash base64>".
-- * Sessão: cookie HttpOnly com um token aleatório; aqui só fica o SHA-256 dele,
--   então um vazamento do banco não permite entrar na conta de ninguém.
-- =====================================================================

-- Conta Google vinculada (o "sub" do ID token). Uma conta pode ter senha E Google.
ALTER TABLE users ADD COLUMN google_sub TEXT;
CREATE UNIQUE INDEX users_google_sub ON users(google_sub) WHERE google_sub IS NOT NULL;

-- 1 quando o dono do e-mail foi comprovado (hoje: entrou com Google com esse e-mail).
-- Convites de equipe (comunidade_membros) só são vinculados a e-mails verificados.
ALTER TABLE users ADD COLUMN email_verificado INTEGER NOT NULL DEFAULT 0
  CHECK (email_verificado IN (0,1));

CREATE TABLE sessoes (
  id          TEXT PRIMARY KEY,                        -- SHA-256 (hex) do token do cookie
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  criada_em   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expira_em   TEXT NOT NULL,
  ultimo_uso  TEXT,
  ip          TEXT,
  user_agent  TEXT
);
CREATE INDEX sessoes_user ON sessoes(user_id);
CREATE INDEX sessoes_expira ON sessoes(expira_em);

-- Login com Google em andamento (state + PKCE + nonce), uso único, expira em 10 min.
CREATE TABLE oauth_estados (
  estado         TEXT PRIMARY KEY,
  code_verifier  TEXT NOT NULL,
  nonce          TEXT NOT NULL,
  expira_em      TEXT NOT NULL
);

-- Limite de tentativas (login por e-mail e por IP, cadastro por IP).
CREATE TABLE tentativas_login (
  chave          TEXT PRIMARY KEY,                     -- "email:<e-mail>", "ip:<ip>", "registro:<ip>"
  falhas         INTEGER NOT NULL,
  janela_inicio  TEXT NOT NULL
);
