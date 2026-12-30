-- O mesmo login pode ser joiner em uma comunidade, admin em outra e responsável por uma terceira: o
-- papel vem da comunidade em que a pessoa está. Entrar na equipe também passa a ser por código: a
-- pessoa digita o código da equipe e quem é responsável pela comunidade aprova.

ALTER TABLE comunidades ADD COLUMN codigo_equipe TEXT;
UPDATE comunidades SET codigo_equipe = 'EQ' || upper(hex(randomblob(4)));
CREATE UNIQUE INDEX comunidades_codigo_equipe ON comunidades(codigo_equipe);
CREATE TRIGGER comunidades_gera_codigo_equipe AFTER INSERT ON comunidades
WHEN NEW.codigo_equipe IS NULL
BEGIN
  UPDATE comunidades SET codigo_equipe = 'EQ' || upper(hex(randomblob(4))) WHERE id = NEW.id;
END;

-- O que a pessoa pediu para ser: depende do código que ela digitou.
ALTER TABLE comunidade_pedidos ADD COLUMN papel TEXT NOT NULL DEFAULT 'JOINER'
  CHECK (papel IN ('JOINER','ADMIN'));

-- Convites por e-mail deixam de existir.
DELETE FROM comunidade_membros WHERE user_id IS NULL;
DROP INDEX comunidade_membros_convite;
