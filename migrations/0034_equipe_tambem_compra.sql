-- Quem é da equipe também pode comprar na própria comunidade. A mesma comunidade passa a abrir de
-- dois jeitos, e a sessão guarda em qual a pessoa está: 1 = como joiner, 0 = como equipe (vale só
-- para quem é da equipe).
ALTER TABLE sessoes ADD COLUMN como_joiner INTEGER NOT NULL DEFAULT 0;

-- Quem está em uma comunidade como joiner continua assim, mesmo que entre na equipe depois.
UPDATE sessoes SET como_joiner = 1
 WHERE comunidade_id IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM comunidade_membros m
    WHERE m.user_id = sessoes.user_id AND m.comunidade_id = sessoes.comunidade_id);
