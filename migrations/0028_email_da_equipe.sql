-- O e-mail de quem já tem conta na equipe é uma cópia do e-mail da conta. Trocar o e-mail na
-- administração não atualizava a cópia, que podia acabar igual ao e-mail de outra conta.
UPDATE OR IGNORE comunidade_membros
   SET email = (SELECT u.email FROM users u WHERE u.id = comunidade_membros.user_id)
 WHERE user_id IS NOT NULL
   AND email <> (SELECT u.email FROM users u WHERE u.id = comunidade_membros.user_id);
