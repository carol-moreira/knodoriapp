-- Chat de cada conta com a administração da plataforma. Uma conversa por conta (`conta_id`); do
-- outro lado, qualquer admin responde pela KNODORI. Não tem relação com comunidade nenhuma.
CREATE TABLE suporte_mensagens (
  id         TEXT PRIMARY KEY,
  conta_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  autor_id   TEXT NOT NULL REFERENCES users(id),   -- a própria conta ou quem respondeu pela KNODORI
  texto      TEXT NOT NULL,
  data       TEXT NOT NULL,
  lida_em    TEXT
);
CREATE INDEX suporte_mensagens_conta ON suporte_mensagens(conta_id, data);
CREATE INDEX suporte_mensagens_nao_lidas ON suporte_mensagens(conta_id) WHERE lida_em IS NULL;

CREATE TABLE suporte_imagens (
  id           TEXT PRIMARY KEY,
  mensagem_id  TEXT NOT NULL REFERENCES suporte_mensagens(id) ON DELETE CASCADE,
  r2_key       TEXT NOT NULL,
  ordem        INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX suporte_imagens_mensagem ON suporte_imagens(mensagem_id, ordem);
