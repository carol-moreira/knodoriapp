-- Perfil privado: outras pessoas veem só nome, @, foto e capa. A equipe da comunidade continua
-- vendo o perfil completo de quem é joiner nela.
ALTER TABLE users ADD COLUMN perfil_privado INTEGER NOT NULL DEFAULT 0 CHECK (perfil_privado IN (0,1));
