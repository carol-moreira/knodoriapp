-- =====================================================================
-- KNODORI — telefone visível por conta e interesse em anúncios do joiner shopping
--
-- Aplicar:  npx wrangler d1 migrations apply knodori-db --local   (ou --remote)
--
-- * users.telefone_visivel: a pessoa escolhe na conta, com ou sem anúncio. Começa escondido para todo
--   mundo: a permissão dada antes em um anúncio valia só para ele.
-- * anuncios: sai a coluna `whatsapp`, e o outro contato passa a ser opcional. O CHECK antigo obriga a
--   refazer a tabela, com as duas que apontam para ela.
-- * anuncio_interesses: quem quer comprar deixa um contato para quem vende.
-- =====================================================================

ALTER TABLE users ADD COLUMN telefone_visivel INTEGER NOT NULL DEFAULT 0
  CHECK (telefone_visivel IN (0,1));

CREATE TABLE anuncios_novo (
  id             TEXT PRIMARY KEY,
  comunidade_id  TEXT NOT NULL REFERENCES comunidades(id) ON DELETE CASCADE,
  autor_id       TEXT NOT NULL REFERENCES users(id),
  tipo           TEXT NOT NULL CHECK (tipo IN ('SET','UNITARIO')),
  titulo         TEXT NOT NULL,
  descricao      TEXT,
  valor_cents    INTEGER CHECK (valor_cents > 0),
  contato        TEXT,
  criado_em      TEXT NOT NULL,
  editado_em     TEXT,
  oculto_em      TEXT,                                 -- a equipe tirou da página
  oculto_por_id  TEXT REFERENCES users(id),
  CHECK ((tipo = 'SET') = (valor_cents IS NOT NULL))
);
INSERT INTO anuncios_novo
SELECT id, comunidade_id, autor_id, tipo, titulo, descricao, valor_cents, contato, criado_em,
       editado_em, oculto_em, oculto_por_id FROM anuncios;

CREATE TABLE anuncio_itens_novo (
  id           TEXT PRIMARY KEY,
  anuncio_id   TEXT NOT NULL REFERENCES anuncios_novo(id) ON DELETE CASCADE,
  ordem        INTEGER NOT NULL,
  nome         TEXT NOT NULL,
  valor_cents  INTEGER CHECK (valor_cents > 0),
  status       TEXT NOT NULL DEFAULT 'DISPONIVEL' CHECK (status IN ('DISPONIVEL','RESERVADO','VENDIDO'))
);
INSERT INTO anuncio_itens_novo SELECT id, anuncio_id, ordem, nome, valor_cents, status FROM anuncio_itens;

CREATE TABLE anuncio_fotos_novo (
  id          TEXT PRIMARY KEY,
  anuncio_id  TEXT NOT NULL REFERENCES anuncios_novo(id) ON DELETE CASCADE,
  r2_key      TEXT NOT NULL UNIQUE,
  em          TEXT NOT NULL
);
INSERT INTO anuncio_fotos_novo SELECT id, anuncio_id, r2_key, em FROM anuncio_fotos ORDER BY em, rowid;

DROP TABLE anuncio_fotos;
DROP TABLE anuncio_itens;
DROP TABLE anuncios;
-- Renomear a tabela atualiza também quem aponta para ela
ALTER TABLE anuncios_novo RENAME TO anuncios;
ALTER TABLE anuncio_itens_novo RENAME TO anuncio_itens;
ALTER TABLE anuncio_fotos_novo RENAME TO anuncio_fotos;
CREATE INDEX anuncios_comunidade ON anuncios(comunidade_id, criado_em);
CREATE INDEX anuncios_autor ON anuncios(autor_id);
CREATE INDEX anuncio_itens_anuncio ON anuncio_itens(anuncio_id, ordem);
CREATE INDEX anuncio_fotos_anuncio ON anuncio_fotos(anuncio_id, em);

CREATE TABLE anuncio_interesses (
  id              TEXT PRIMARY KEY,
  anuncio_id      TEXT NOT NULL REFERENCES anuncios(id) ON DELETE CASCADE,
  interessado_id  TEXT NOT NULL REFERENCES users(id),
  itens           TEXT NOT NULL DEFAULT '[]',          -- ids de anuncio_itens; [] = o set
  telefone        INTEGER NOT NULL CHECK (telefone IN (0,1)),  -- mostra o da conta para quem vende
  contato         TEXT,
  em              TEXT NOT NULL,
  UNIQUE (anuncio_id, interessado_id),
  CHECK (telefone = 1 OR contato IS NOT NULL)
);
CREATE INDEX anuncio_interesses_pessoa ON anuncio_interesses(interessado_id);
