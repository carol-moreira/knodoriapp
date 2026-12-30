-- Logo da comunidade, definida por quem é responsável. A chave é a do arquivo no R2
-- ("logos/log_<uuid>"); a imagem é aberta por GET /api/logos/:id.
ALTER TABLE comunidades ADD COLUMN logo_key TEXT;
