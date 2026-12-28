-- =====================================================================
-- KNODORI — URLs sem role: atualiza os links já salvos nas notificações.
--   /gom/joiners → /membros · /gom/taxas → /ajustes · /gom, /joiner, /admin → /inicio
--   /gom/x, /joiner/x, /admin/x → /x   (query string preservada)
-- =====================================================================
UPDATE notifications SET link_url = '/membros' || substr(link_url, 13)
 WHERE link_url = '/gom/joiners' OR link_url LIKE '/gom/joiners?%';
UPDATE notifications SET link_url = '/ajustes' || substr(link_url, 11)
 WHERE link_url = '/gom/taxas' OR link_url LIKE '/gom/taxas?%';
UPDATE notifications SET link_url = '/inicio' || substr(link_url, 5)
 WHERE link_url = '/gom' OR link_url LIKE '/gom?%';
UPDATE notifications SET link_url = '/inicio' || substr(link_url, 7)
 WHERE link_url = '/admin' OR link_url LIKE '/admin?%';
UPDATE notifications SET link_url = '/inicio' || substr(link_url, 8)
 WHERE link_url = '/joiner' OR link_url LIKE '/joiner?%';
UPDATE notifications SET link_url = substr(link_url, 5) WHERE link_url LIKE '/gom/%';
UPDATE notifications SET link_url = substr(link_url, 7) WHERE link_url LIKE '/admin/%';
UPDATE notifications SET link_url = substr(link_url, 8) WHERE link_url LIKE '/joiner/%';
