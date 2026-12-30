-- =====================================================================
-- Contas de teste para o login real — SÓ NO BANCO LOCAL. Nunca rode com --remote.
--
--   npm run mocks
--
-- Rode depois de 01-base.sql. Senha de todas: knodori123
-- Pode ser rodado mais de uma vez.
--   admin@knodori.app   → ADMIN
--   gom@knodori.app     → GOM, dona da comunidade Knodori (com_01)
--   lia@knodori.app     → GOM, admin da comunidade Knodori e da Sakura CEGs
--   sakura@exemplo.com  → GOM, dona da comunidade Sakura CEGs (com_02) e JOINER da Knodori
--   bia@exemplo.com     → JOINER da Knodori
--   ana@exemplo.com     → JOINER da Knodori
--   anak@exemplo.com    → JOINER da Sakura CEGs (@ com ponto), pediu para ser admin da Knodori
-- =====================================================================

INSERT OR IGNORE INTO users (id, email, username, nome, role)
VALUES ('usr_admin_01', 'admin@knodori.app', '@knodori_admin', 'Admin KNODORI', 'ADMIN');

UPDATE users SET password_hash =
  'pbkdf2_sha256$100000$gqlb/qvkyWd8b69x1pLZBw==$7R7IEo/Qcz3Ggk+3jVfYFFKJ83UjJIu05w8nAeU4LZU=',
  onboarding_ok = 1, email_verificado = 1
WHERE id = 'usr_gom_01';

UPDATE users SET password_hash =
  'pbkdf2_sha256$100000$Z++CG66KgvRyywGPFdWlwA==$x9jo5fP50SQ7h8Y8GVWXcZxYfRd8AjvLCCT5ln3CQ2c=',
  onboarding_ok = 1, email_verificado = 1
WHERE id = 'j1';

UPDATE users SET password_hash =
  'pbkdf2_sha256$100000$T5xAU+ISOi7hbxcQx+QQ3Q==$MVKAhCp/zkkIgs3VhjTHfg6lkaQwdNlQW0Ih5BQWZQA=',
  onboarding_ok = 1, email_verificado = 1
WHERE id = 'usr_admin_01';

-- Demais contas: mesma senha (hash igual ao da admin, só para teste local)
INSERT OR IGNORE INTO users (id, email, username, nome, role, telefone) VALUES
 ('adm_lia',    'lia@knodori.app',    '@liapark',   'Lia Park',    'GOM',    NULL),
 ('usr_gom_02', 'sakura@exemplo.com', '@gomsakura', 'Sakura Lima', 'GOM',    NULL),
 ('j2',         'ana@exemplo.com',    '@bunbun',    'Ana Reis',    'JOINER', '(21) 99123-4567'),
 ('j5',         'anak@exemplo.com',   '@ana.k',     'Ana Kim',     'JOINER', '(41) 97777-0000');

UPDATE users SET password_hash = (SELECT password_hash FROM users WHERE id = 'usr_admin_01'),
  onboarding_ok = 1, email_verificado = 1
WHERE id IN ('adm_lia', 'usr_gom_02', 'j2', 'j5') AND password_hash IS NULL;

INSERT OR IGNORE INTO comunidades (id, nome, instagram, gom_id)
VALUES ('com_02', 'Sakura CEGs', '@gomsakura', 'usr_gom_02');

INSERT OR IGNORE INTO comunidade_membros
 (id, comunidade_id, user_id, email, nome, username, papel, status, adicionado_por_id) VALUES
 ('adm_lia',    'com_01', 'adm_lia',    'lia@knodori.app',    'Lia Park',    '@liapark',   'ADMIN', 'ATIVO', 'usr_gom_01'),
 ('usr_gom_02', 'com_02', 'usr_gom_02', 'sakura@exemplo.com', 'Sakura Lima', '@gomsakura', 'DONA',  'ATIVO', NULL),
 ('adm_lia_s',  'com_02', 'adm_lia',    'lia@knodori.app',    'Lia Park',    '@liapark',   'ADMIN', 'ATIVO', 'usr_gom_02');

INSERT OR IGNORE INTO comunidade_joiners (comunidade_id, joiner_id) VALUES
 ('com_01', 'j2'), ('com_02', 'j5'), ('com_01', 'usr_gom_02');

INSERT OR IGNORE INTO cegs (id, codigo, comunidade_id, nome, origem, pais, moeda)
VALUES ('ceg_s1', 'CEG-001', 'com_02', 'twice with you-th', 'INTER', 'KR', 'KRW');

-- Administração: uma chave de API (só o prefixo aparece na tela) e um pedido de moderação
INSERT OR IGNORE INTO api_keys (id, label, key_hash, key_prefix, ultimo_uso)
VALUES ('key_teste_01', 'webhook de rastreio', 'hash-de-teste-sem-chave-real', 'knd_test', NULL);
INSERT OR IGNORE INTO moderacao_solicitacoes
  (id, tipo, joiner_id, comunidade_id, motivo, solicitado_por_id)
VALUES
  ('mod_teste_01', 'REMOCAO', 'j5', 'com_02',
   'não responde às cobranças de frete há dois meses, mesmo depois de vários avisos.', 'usr_gom_02');

-- Mais duas joiners da Knodori, e a Ana Kim usou o código da equipe dela
INSERT OR IGNORE INTO users (id, email, username, nome, role, telefone) VALUES
 ('j3', 'marina@exemplo.com', '@marimoon', 'Marina Souza', 'JOINER', '(31) 98888-1122'),
 ('j4', 'lara@exemplo.com',   '@larakim',  'Lara Kim',     'JOINER', NULL);
UPDATE users SET password_hash = (SELECT password_hash FROM users WHERE id = 'usr_admin_01'),
  onboarding_ok = 1, email_verificado = 1
WHERE id IN ('j3', 'j4') AND password_hash IS NULL;
INSERT OR IGNORE INTO comunidade_joiners (comunidade_id, joiner_id) VALUES
 ('com_01', 'j3'), ('com_01', 'j4');
INSERT OR IGNORE INTO comunidade_pedidos (id, comunidade_id, joiner_id, papel) VALUES
 ('ped_equipe_01', 'com_01', 'j5', 'ADMIN');

-- Recebimento de exemplo da Knodori (chave que não existe: não pague de verdade)
UPDATE comunidades SET pix_tipo = 'EMAIL', pix_chave = 'teste@exemplo.invalid', pix_nome = 'Knodori Teste',
  pix_cidade = 'Sao Paulo', whatsapp = '(11) 90000-0000'
WHERE id = 'com_01' AND pix_chave IS NULL AND recebimento_em IS NULL;

-- Contas de teste entram sem o tutorial abrir sozinho (para ver a abertura, crie uma conta nova)
INSERT OR IGNORE INTO tutoriais (user_id, role) SELECT id, role FROM users WHERE onboarding_ok = 1;
