-- =====================================================================
-- KNODORI — repasse recusado pela equipe ou cancelado por quem pediu
--
-- Aplicar:  npx wrangler d1 migrations apply knodori-db --local   (ou --remote)
--
-- * O status ganha RECUSADO (com motivo) e CANCELADO. O CHECK não pode ser alterado, então a
--   tabela é recriada. Nenhuma outra tabela aponta para ela.
-- * data_confirmacao e confirmado_por_id viram decidido_em e decidido_por_id: valem para
--   qualquer decisão.
-- =====================================================================

CREATE TABLE repasses_novo (
  id                TEXT PRIMARY KEY,
  ceg_id            TEXT NOT NULL REFERENCES cegs(id),
  -- pedido mercari, ou item de CEG e avulso
  pedido_id         TEXT,
  ceg_item_id       TEXT REFERENCES ceg_items(id) ON DELETE SET NULL,
  item_descricao    TEXT NOT NULL,
  valor_cents       INTEGER NOT NULL CHECK (valor_cents >= 0),
  remetente_id      TEXT NOT NULL REFERENCES users(id),
  destinatario_id   TEXT NOT NULL REFERENCES users(id),
  observacao        TEXT,
  status            TEXT NOT NULL DEFAULT 'PENDENTE'
                    CHECK (status IN ('PENDENTE','CONFIRMADO','RECUSADO','CANCELADO')),
  motivo            TEXT,                              -- da recusa
  data_solicitacao  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  decidido_em       TEXT,
  decidido_por_id   TEXT REFERENCES users(id),
  CHECK (remetente_id <> destinatario_id),
  CHECK (status <> 'RECUSADO' OR motivo IS NOT NULL)
);

INSERT INTO repasses_novo (id, ceg_id, pedido_id, ceg_item_id, item_descricao, valor_cents,
       remetente_id, destinatario_id, observacao, status, data_solicitacao, decidido_em, decidido_por_id)
SELECT id, ceg_id, pedido_id, ceg_item_id, item_descricao, valor_cents,
       remetente_id, destinatario_id, observacao, status, data_solicitacao, data_confirmacao, confirmado_por_id
  FROM repasses;

DROP TABLE repasses;
ALTER TABLE repasses_novo RENAME TO repasses;

-- um item só pode ter uma solicitação pendente
CREATE UNIQUE INDEX repasses_pendente ON repasses(pedido_id)
  WHERE status = 'PENDENTE' AND pedido_id IS NOT NULL;
CREATE UNIQUE INDEX repasses_item_pendente ON repasses(ceg_item_id)
  WHERE status = 'PENDENTE' AND ceg_item_id IS NOT NULL;
CREATE INDEX repasses_ceg ON repasses(ceg_id, status);
