-- =====================================================================
-- KNODORI — todo item de CEG também está no banco de itens
--
-- Aplicar:  npx wrangler d1 migrations apply knodori-db --local   (ou --remote)
--
-- Cadastra no banco os itens criados direto na CEG e os vincula. A numeração ITM- continua do
-- maior código de cada comunidade.
-- =====================================================================

INSERT INTO itens_banco (id, codigo, comunidade_id, nome, valor_cents, atualizado_por_id, atualizado_em)
SELECT 'bi_' || i.id,
       'ITM-' || printf('%04d',
         COALESCE((SELECT MAX(CAST(substr(b.codigo, 5) AS INTEGER)) FROM itens_banco b
                    WHERE b.comunidade_id = c.comunidade_id), 0)
         + ROW_NUMBER() OVER (PARTITION BY c.comunidade_id ORDER BY c.criado_em, i.rowid)),
       c.comunidade_id, i.nome, i.valor_cents, i.atualizado_por_id, i.atualizado_em
  FROM ceg_items i JOIN cegs c ON c.id = i.ceg_id
 WHERE i.banco_id IS NULL;

UPDATE ceg_items SET banco_id = 'bi_' || id WHERE banco_id IS NULL;
