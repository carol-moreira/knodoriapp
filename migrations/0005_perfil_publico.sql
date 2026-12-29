-- =====================================================================
-- KNODORI — perfil público: capa opcional e wishlist só com link http(s).
-- A capa fica fora de `users`: junto com o avatar passaria do limite de 2 MB por linha do D1,
-- e a sessão lê `users` a cada requisição.
-- =====================================================================
CREATE TABLE perfil_capas (
  user_id        TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  imagem         TEXT NOT NULL,                        -- data URL (até ~700 KB) ou https
  atualizado_em  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- O antigo "envie um arquivo" salvava só o nome do arquivo, que não abre nada.
UPDATE users SET wishlist_url = NULL
 WHERE wishlist_url IS NOT NULL
   AND lower(wishlist_url) NOT LIKE 'http://%' AND lower(wishlist_url) NOT LIKE 'https://%';
