-- Quem é responsável tem um acesso só na própria comunidade: atrela itens a si pelo lado da equipe,
-- sem ser joiner nela. Desfaz o que o acesso de joiner da 0034 criou; as compras ficam.
UPDATE ceg_items SET pagamento = 'PAGO' WHERE pagamento = 'PENDENTE' AND claim_id IN (
  SELECT k.id FROM claims k JOIN cegs g ON g.id = k.ceg_id JOIN comunidades c ON c.id = g.comunidade_id
   WHERE k.joiner_id = c.gom_id);
DELETE FROM comunidade_joiners WHERE EXISTS (
  SELECT 1 FROM comunidades c WHERE c.id = comunidade_id AND c.gom_id = joiner_id);
DELETE FROM notifications WHERE role = 'JOINER' AND EXISTS (
  SELECT 1 FROM comunidades c WHERE c.id = notifications.comunidade_id AND c.gom_id = notifications.user_id);
UPDATE sessoes SET como_joiner = 0 WHERE EXISTS (
  SELECT 1 FROM comunidades c WHERE c.id = sessoes.comunidade_id AND c.gom_id = sessoes.user_id);
