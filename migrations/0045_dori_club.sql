-- =====================================================================
-- KNODORI — dori.club: joiner shop e social são da plataforma inteira
--
-- Aplicar:  npx wrangler d1 migrations apply knodori-db --local   (ou --remote)
--
-- * anuncios: sai `comunidade_id`. O anúncio é da pessoa, não de uma comunidade, e excluir uma
--   comunidade não o apaga mais. SQLite não remove coluna com chave estrangeira: as tabelas são refeitas.
-- * users.telefone_visivel volta a 0: quem ligou aceitou mostrar para a comunidade, não para todo mundo.
-- =====================================================================

UPDATE users SET telefone_visivel = 0 WHERE telefone_visivel = 1;

CREATE TABLE anuncios_novo (
  id             TEXT PRIMARY KEY,
  autor_id       TEXT NOT NULL REFERENCES users(id),
  tipo           TEXT NOT NULL CHECK (tipo IN ('SET','UNITARIO')),
  titulo         TEXT NOT NULL,
  descricao      TEXT,
  valor_cents    INTEGER CHECK (valor_cents > 0),
  contato        TEXT,
  criado_em      TEXT NOT NULL,
  editado_em     TEXT,
  oculto_em      TEXT,                                 -- a administração tirou da página
  oculto_por_id  TEXT REFERENCES users(id),
  CHECK ((tipo = 'SET') = (valor_cents IS NOT NULL))
);
INSERT INTO anuncios_novo
SELECT id, autor_id, tipo, titulo, descricao, valor_cents, contato, criado_em, editado_em, oculto_em,
       oculto_por_id FROM anuncios;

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

CREATE TABLE anuncio_interesses_novo (
  id              TEXT PRIMARY KEY,
  anuncio_id      TEXT NOT NULL REFERENCES anuncios_novo(id) ON DELETE CASCADE,
  interessado_id  TEXT NOT NULL REFERENCES users(id),
  itens           TEXT NOT NULL DEFAULT '[]',          -- ids de anuncio_itens; [] = o set
  telefone        INTEGER NOT NULL CHECK (telefone IN (0,1)),  -- mostra o da conta para quem vende
  contato         TEXT,
  em              TEXT NOT NULL,
  UNIQUE (anuncio_id, interessado_id),
  CHECK (telefone = 1 OR contato IS NOT NULL)
);
INSERT INTO anuncio_interesses_novo
SELECT id, anuncio_id, interessado_id, itens, telefone, contato, em FROM anuncio_interesses;

DROP TABLE anuncio_interesses;
DROP TABLE anuncio_fotos;
DROP TABLE anuncio_itens;
DROP TABLE anuncios;
-- Renomear a tabela atualiza também quem aponta para ela
ALTER TABLE anuncios_novo RENAME TO anuncios;
ALTER TABLE anuncio_itens_novo RENAME TO anuncio_itens;
ALTER TABLE anuncio_fotos_novo RENAME TO anuncio_fotos;
ALTER TABLE anuncio_interesses_novo RENAME TO anuncio_interesses;
CREATE INDEX anuncios_data ON anuncios(criado_em);
CREATE INDEX anuncios_autor ON anuncios(autor_id);
CREATE INDEX anuncio_itens_anuncio ON anuncio_itens(anuncio_id, ordem);
CREATE INDEX anuncio_fotos_anuncio ON anuncio_fotos(anuncio_id, em);
CREATE INDEX anuncio_interesses_pessoa ON anuncio_interesses(interessado_id);
