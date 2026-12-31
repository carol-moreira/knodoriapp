-- =====================================================================
-- KNODORI — preferências de push por grupo e avisos da vitrine
--
-- Aplicar:  npx wrangler d1 migrations apply knodori-db --local   (ou --remote)
--
-- * users.push_desligados: grupos que a conta não quer receber como push (lista JSON; os grupos e o
--   tipo de cada um estão em src/app/lib/notificacoes-types.ts). Vazia = recebe tudo.
-- * notifications.type ganha VITRINE_NOVO, VITRINE_SALE e ANUNCIO_INTERESSE. O CHECK só muda
--   recriando a tabela: apagar a antiga leva junto as linhas de notification_reads (ON DELETE
--   CASCADE), por isso elas são guardadas antes e devolvidas no fim.
-- =====================================================================

ALTER TABLE users ADD COLUMN push_desligados TEXT NOT NULL DEFAULT '[]'
  CHECK (json_valid(push_desligados));

CREATE TABLE notification_reads_copia AS SELECT * FROM notification_reads;

CREATE TABLE notifications_nova (
  id             TEXT PRIMARY KEY,
  user_id        TEXT REFERENCES users(id) ON DELETE CASCADE,
  role           TEXT NOT NULL CHECK (role IN ('ADMIN','GOM','JOINER')),
  type           TEXT NOT NULL CHECK (type IN (
                 'CLAIM_ABRE_EM_BREVE','CLAIM_ABERTO','CLAIM_NOVO','CLAIM_DECIDIDO','CLAIM_ITEM',
                 'VITRINE_NOVO','VITRINE_SALE','REPASSE','ANUNCIO_INTERESSE',
                 'PACOTE_NOVO','PACOTE_STATUS','PACOTE_AGUARDANDO','CEG_STATUS',
                 'CEG_NOVIDADE','CONSOLIDACAO_PRAZO','PEDIDO_NOVO','PEDIDO_STATUS','COTACAO_FRETE',
                 'PRAZO_PAGAMENTO','COMPROVANTE_ENVIADO','PAGAMENTO_CONFIRMADO','COBRANCA',
                 'MENSAGEM','MODERACAO')),
  title          TEXT NOT NULL,
  message        TEXT NOT NULL,
  link_url       TEXT,
  read_at        TEXT,                                 -- só para user_id não nulo
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  push_em        TEXT,                                 -- nulo = ainda na fila do push
  comunidade_id  TEXT REFERENCES comunidades(id) ON DELETE CASCADE
);

-- Na ordem do rowid, que desempata avisos do mesmo instante na central
INSERT INTO notifications_nova (id, user_id, role, type, title, message, link_url, read_at,
                                created_at, push_em, comunidade_id)
SELECT id, user_id, role,
       -- O interesse em um anúncio usava o tipo do pedido mercari
       CASE WHEN type = 'PEDIDO_NOVO' AND link_url LIKE '/club/shop%' THEN 'ANUNCIO_INTERESSE'
            ELSE type END,
       title, message, link_url, read_at, created_at, push_em, comunidade_id
  FROM notifications ORDER BY rowid;

DROP TABLE notifications;
ALTER TABLE notifications_nova RENAME TO notifications;

CREATE INDEX notifications_user ON notifications(user_id, created_at DESC);
CREATE INDEX notifications_user_unread ON notifications(user_id) WHERE read_at IS NULL;
CREATE INDEX notifications_role ON notifications(role, created_at DESC) WHERE user_id IS NULL;
CREATE INDEX notifications_push ON notifications(created_at) WHERE push_em IS NULL;

DELETE FROM notification_reads;
INSERT INTO notification_reads (notification_id, user_id, read_at, cleared_at)
SELECT notification_id, user_id, read_at, cleared_at FROM notification_reads_copia;
DROP TABLE notification_reads_copia;
