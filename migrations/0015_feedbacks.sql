-- =====================================================================
-- KNODORI — feedbacks da comunidade (página /feedbacks)
--
-- Aplicar:  npx wrangler d1 migrations apply knodori-db --local   (ou --remote)
--
-- * ITEM:   avaliação de um item entregue, um por item (origem + ref_id, como em envio_itens)
-- * ENVIO:  avaliação antiga, do pacote inteiro; vem de envio_feedbacks, que deixa de existir
-- * EQUIPE: imagem incluída pela equipe, sem estrelas nem comentário
-- =====================================================================

CREATE TABLE feedbacks (
  id              TEXT PRIMARY KEY,
  comunidade_id   TEXT NOT NULL REFERENCES comunidades(id),
  tipo            TEXT NOT NULL CHECK (tipo IN ('ITEM','ENVIO','EQUIPE')),
  envio_id        TEXT REFERENCES envios(id),
  origem          TEXT CHECK (origem IN ('MERCARI','CLAIM')),
  ref_id          TEXT,                                -- pedidos_mercari.id ou ceg_items.id
  descricao       TEXT,                                -- item (e CEG) no momento do feedback
  nota            INTEGER CHECK (nota BETWEEN 1 AND 5),
  texto           TEXT,
  r2_key          TEXT UNIQUE,                         -- foto, sem metadados
  por_id          TEXT NOT NULL REFERENCES users(id),
  em              TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  editado_em      TEXT,
  oculto_em       TEXT,                                -- fora da galeria, por decisão da equipe
  oculto_por_id   TEXT REFERENCES users(id),
  CHECK (CASE tipo
    WHEN 'ITEM'  THEN nota IS NOT NULL AND envio_id IS NOT NULL AND origem IS NOT NULL AND ref_id IS NOT NULL
    WHEN 'ENVIO' THEN nota IS NOT NULL AND envio_id IS NOT NULL
    ELSE nota IS NULL AND texto IS NULL AND r2_key IS NOT NULL END)
);
CREATE UNIQUE INDEX feedbacks_item ON feedbacks(origem, ref_id) WHERE tipo = 'ITEM';
CREATE INDEX feedbacks_envio ON feedbacks(envio_id);
CREATE INDEX feedbacks_comunidade ON feedbacks(comunidade_id, em DESC, id DESC);
CREATE INDEX feedbacks_autor ON feedbacks(por_id);

INSERT INTO feedbacks (id, comunidade_id, tipo, envio_id, nota, texto, por_id, em)
SELECT 'fb_' || f.envio_id, e.comunidade_id, 'ENVIO', f.envio_id, f.nota, f.texto, f.por_id, f.em
  FROM envio_feedbacks f JOIN envios e ON e.id = f.envio_id;

DROP TABLE envio_feedbacks;

-- A etapa guardava uma cópia da nota e do comentário, que agora podem ser editados e excluídos
UPDATE envio_eventos SET nota = NULL WHERE status = 'FEEDBACK_FEITO';
