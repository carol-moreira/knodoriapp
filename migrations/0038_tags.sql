-- Tags para busca e filtro: da CEG inteira (cegs) ou de cada item (itens_banco, como a categoria).
-- Lista JSON de textos já normalizados pelo servidor (src/app/lib/tags.ts).
ALTER TABLE cegs ADD COLUMN tags TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags));
ALTER TABLE itens_banco ADD COLUMN tags TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags));
