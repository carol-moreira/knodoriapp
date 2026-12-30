-- =====================================================================
-- KNODORI — joiner shopping: anúncios de venda de itens pessoais
--
-- Aplicar:  npx wrangler d1 migrations apply knodori-db --local   (ou --remote)
--
-- A venda é combinada fora do app: aqui não há claim, pagamento nem envio.
-- * SET: um valor pelo conjunto (anuncios.valor_cents). UNITARIO: um valor por item.
-- * A situação fica no item. Em um set, todos os itens mudam juntos.
-- =====================================================================

CREATE TABLE anuncios (
  id             TEXT PRIMARY KEY,
  comunidade_id  TEXT NOT NULL REFERENCES comunidades(id) ON DELETE CASCADE,
  autor_id       TEXT NOT NULL REFERENCES users(id),
  tipo           TEXT NOT NULL CHECK (tipo IN ('SET','UNITARIO')),
  titulo         TEXT NOT NULL,
  descricao      TEXT,
  valor_cents    INTEGER CHECK (valor_cents > 0),
  whatsapp       INTEGER NOT NULL DEFAULT 0 CHECK (whatsapp IN (0,1)),  -- mostra o telefone da conta
  contato        TEXT,                                                   -- outro contato, em texto
  criado_em      TEXT NOT NULL,
  editado_em     TEXT,
  oculto_em      TEXT,                                                   -- a equipe tirou da página
  oculto_por_id  TEXT REFERENCES users(id),
  CHECK ((tipo = 'SET') = (valor_cents IS NOT NULL)),
  CHECK (whatsapp = 1 OR contato IS NOT NULL)
);
CREATE INDEX anuncios_comunidade ON anuncios(comunidade_id, criado_em);
CREATE INDEX anuncios_autor ON anuncios(autor_id);

CREATE TABLE anuncio_itens (
  id           TEXT PRIMARY KEY,
  anuncio_id   TEXT NOT NULL REFERENCES anuncios(id) ON DELETE CASCADE,
  ordem        INTEGER NOT NULL,
  nome         TEXT NOT NULL,
  valor_cents  INTEGER CHECK (valor_cents > 0),
  status       TEXT NOT NULL DEFAULT 'DISPONIVEL' CHECK (status IN ('DISPONIVEL','RESERVADO','VENDIDO'))
);
CREATE INDEX anuncio_itens_anuncio ON anuncio_itens(anuncio_id, ordem);

CREATE TABLE anuncio_fotos (
  id          TEXT PRIMARY KEY,
  anuncio_id  TEXT NOT NULL REFERENCES anuncios(id) ON DELETE CASCADE,
  r2_key      TEXT NOT NULL UNIQUE,
  em          TEXT NOT NULL
);
CREATE INDEX anuncio_fotos_anuncio ON anuncio_fotos(anuncio_id, em);
