-- Data de nascimento (AAAA-MM-DD), informada ao criar a conta ou no próximo aceite dos termos.
-- Só a idade sai do servidor, e só para a equipe da comunidade e a administração.
ALTER TABLE users ADD COLUMN nascimento TEXT;
