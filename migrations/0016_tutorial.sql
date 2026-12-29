-- Tutorial guiado: o que cada conta já viu, por role (quem vira GOM vê o tutorial de GOM).

-- Sem linha = o tutorial daquele role ainda não abriu para a conta.
CREATE TABLE tutoriais (
  user_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role     TEXT NOT NULL CHECK (role IN ('ADMIN','GOM','JOINER')),
  vistos   TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(vistos)),  -- assuntos vistos até o fim
  passo    TEXT,                                                   -- onde parou; nulo = terminou
  em       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, role)
);

-- Ele abre sozinho só depois do cadastro: quem já usa o app encontra em preferências.
INSERT INTO tutoriais (user_id, role)
SELECT id, role FROM users WHERE onboarding_ok = 1 AND excluida_em IS NULL;
