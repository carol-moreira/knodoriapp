-- =====================================================================
-- KNODORI — mais de uma comunidade por conta GOM e várias contas no aparelho
--
-- `comunidades.gom_id` e `conversas (joiner_id, gom_id)` eram UNIQUE dentro da própria tabela, e
-- o SQLite só tira isso recriando a tabela. As duas têm filhas com ON DELETE CASCADE: apagar a
-- antiga levaria os dados junto. Por isso, com as chaves estrangeiras adiadas até o fim da
-- transação, os ids antigos são trocados antes do DROP (nenhuma filha aponta mais para eles) e
-- voltam iguais na tabela nova.
-- =====================================================================
PRAGMA defer_foreign_keys = ON;

-- ── Conversas: joiner + comunidade ────────────────────────────────────
CREATE TABLE conversas_copia AS
  SELECT v.id, v.joiner_id, m.id AS comunidade_id, v.criada_em
    FROM conversas v JOIN comunidades m ON m.gom_id = v.gom_id;

-- O link do aviso de mensagem de joiner passa a ter a comunidade, não mais a conta da dona
UPDATE notifications
   SET link_url = '/mensagens?com=' ||
       (SELECT m.id FROM comunidades m WHERE '/mensagens?com=' || m.gom_id = link_url)
 WHERE type = 'MENSAGEM' AND role = 'JOINER'
   AND EXISTS (SELECT 1 FROM comunidades m WHERE '/mensagens?com=' || m.gom_id = link_url);

UPDATE conversas SET id = 'x_' || id WHERE id IN (SELECT id FROM conversas_copia);
DROP TABLE conversas;
CREATE TABLE conversas (
  id             TEXT PRIMARY KEY,
  joiner_id      TEXT NOT NULL REFERENCES users(id),
  comunidade_id  TEXT NOT NULL REFERENCES comunidades(id),
  criada_em      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (joiner_id, comunidade_id)
);
INSERT INTO conversas (id, joiner_id, comunidade_id, criada_em)
  SELECT id, joiner_id, comunidade_id, criada_em FROM conversas_copia;
DROP TABLE conversas_copia;
CREATE INDEX conversas_comunidade ON conversas(comunidade_id);

-- ── Comunidades: a mesma conta pode ser responsável por várias ────────
CREATE TABLE comunidades_copia AS SELECT * FROM comunidades;
UPDATE comunidades SET id = 'x_' || id;
DROP TABLE comunidades;
CREATE TABLE comunidades (
  id                 TEXT PRIMARY KEY,
  nome               TEXT NOT NULL,
  instagram          TEXT,
  gom_id             TEXT NOT NULL REFERENCES users(id),     -- conta de quem é responsável
  criada_em          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  atualizado_por_id  TEXT REFERENCES users(id),
  atualizado_em      TEXT,
  codigo_entrada     TEXT
);
INSERT INTO comunidades
  (id, nome, instagram, gom_id, criada_em, atualizado_por_id, atualizado_em, codigo_entrada)
  SELECT id, nome, instagram, gom_id, criada_em, atualizado_por_id, atualizado_em, codigo_entrada
    FROM comunidades_copia;
DROP TABLE comunidades_copia;
CREATE INDEX comunidades_gom ON comunidades(gom_id);
CREATE UNIQUE INDEX comunidades_codigo ON comunidades(codigo_entrada);
CREATE TRIGGER comunidades_gera_codigo AFTER INSERT ON comunidades
WHEN NEW.codigo_entrada IS NULL
BEGIN
  UPDATE comunidades SET codigo_entrada = upper(hex(randomblob(4))) WHERE id = NEW.id;
END;

-- ── Equipe: um lugar por pessoa em cada comunidade ────────────────────
DROP INDEX comunidade_membros_email;
DROP INDEX comunidade_membros_user;
CREATE UNIQUE INDEX comunidade_membros_email ON comunidade_membros(comunidade_id, email);
CREATE UNIQUE INDEX comunidade_membros_user ON comunidade_membros(comunidade_id, user_id)
  WHERE user_id IS NOT NULL;
CREATE INDEX comunidade_membros_conta ON comunidade_membros(user_id);
CREATE INDEX comunidade_membros_convite ON comunidade_membros(email) WHERE user_id IS NULL;

-- Comunidade ativa da sessão. Nula ou de uma equipe que a pessoa deixou: vale a última usada.
ALTER TABLE sessoes ADD COLUMN comunidade_id TEXT REFERENCES comunidades(id) ON DELETE SET NULL;

-- ── Notificações da equipe sabem de qual comunidade são ───────────────
ALTER TABLE notifications ADD COLUMN comunidade_id TEXT REFERENCES comunidades(id) ON DELETE CASCADE;
UPDATE notifications SET comunidade_id =
  (SELECT m.comunidade_id FROM comunidade_membros m WHERE m.user_id = notifications.user_id)
 WHERE role = 'GOM' AND user_id IS NOT NULL;

-- ── Push: o mesmo aparelho pode receber de mais de uma conta ──────────
CREATE TABLE push_subscriptions_nova (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint    TEXT NOT NULL,
  p256dh      TEXT NOT NULL,
  auth        TEXT NOT NULL,
  user_agent  TEXT,
  criado_em   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  sessao_id   TEXT REFERENCES sessoes(id) ON DELETE CASCADE,
  UNIQUE (endpoint, user_id)
);
INSERT INTO push_subscriptions_nova
  (id, user_id, endpoint, p256dh, auth, user_agent, criado_em, sessao_id)
  SELECT id, user_id, endpoint, p256dh, auth, user_agent, criado_em, sessao_id
    FROM push_subscriptions;
DROP TABLE push_subscriptions;
ALTER TABLE push_subscriptions_nova RENAME TO push_subscriptions;
CREATE INDEX push_subscriptions_user ON push_subscriptions(user_id);
CREATE INDEX push_subscriptions_sessao ON push_subscriptions(sessao_id);
