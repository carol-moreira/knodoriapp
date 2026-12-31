-- Correções da auditoria de segurança: dados gravados antes das regras novas.

-- Foto e capa só podem ser imagem enviada, avatar pronto ou (na foto) a da conta Google. Endereço de
-- outro site registraria quem abre o perfil: sai, e a pessoa volta às iniciais até escolher outra.
UPDATE users SET avatar_url = NULL
 WHERE avatar_url LIKE 'http%://%'
   AND NOT (
     avatar_url LIKE 'https://%.googleusercontent.com/%'
     -- O endereço do site vai até a primeira "/": o texto acima poderia estar no meio do caminho
     AND substr(avatar_url, 9, instr(substr(avatar_url, 9), '/') - 1) LIKE '%.googleusercontent.com'
     AND substr(avatar_url, 9, instr(substr(avatar_url, 9), '/') - 1) NOT GLOB '*[^a-z0-9.-]*'
   );

DELETE FROM perfil_capas WHERE imagem NOT LIKE 'data:%';

-- O registro guardava o nome da pessoa, que a exclusão da conta não encontra (agora guarda o @)
UPDATE auditoria SET texto = 'removeu uma pessoa da equipe de admins'
 WHERE area = 'COMUNIDADE' AND texto LIKE 'removeu % da equipe de admins';

-- Contas já excluídas: o texto da moderação ainda podia citar a pessoa
UPDATE moderacao_solicitacoes SET motivo = '[texto removido com a conta]', resposta = NULL
 WHERE joiner_id IN (SELECT id FROM users WHERE excluida_em IS NOT NULL);
