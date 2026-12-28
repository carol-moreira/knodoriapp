-- =====================================================================
-- Contas de teste para o login real — SÓ NO BANCO LOCAL. Nunca rode com --remote.
--
--   npx wrangler d1 execute knodori-db --local --file seeds/contas-de-teste.sql
--
-- Rode depois de seeds/dados-de-teste.sql. Senha das três contas: knodori123
--   gom@knodori.app   → GOM (dona da comunidade Knodori)
--   bia@exemplo.com   → JOINER
--   admin@knodori.app → ADMIN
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
