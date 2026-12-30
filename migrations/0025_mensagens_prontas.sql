-- Textos das mensagens prontas que a equipe personalizou. Sem linha, vale o texto padrão do app
-- (src/app/lib/mensagens-prontas.ts).
CREATE TABLE mensagens_prontas (
  comunidade_id      TEXT NOT NULL REFERENCES comunidades(id) ON DELETE CASCADE,
  chave              TEXT NOT NULL,
  texto              TEXT NOT NULL,
  atualizado_por_id  TEXT REFERENCES users(id),
  atualizado_em      TEXT NOT NULL,
  PRIMARY KEY (comunidade_id, chave)
);
