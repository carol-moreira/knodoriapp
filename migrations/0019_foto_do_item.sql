-- =====================================================================
-- KNODORI — foto (proof) do item do banco, opcional
--
-- Aplicar:  npx wrangler d1 migrations apply knodori-db --local   (ou --remote)
--
-- Chave do arquivo no R2. A joiner só vê a foto enquanto o item é avulso: item de CEG não tem
-- foto própria.
-- =====================================================================

ALTER TABLE itens_banco ADD COLUMN foto_key TEXT;
