-- Itens confirmados e ainda não pagos: vw_debitos e vw_vencimentos liam os itens de todas as
-- comunidades para achar esses. A condição é a mesma das visões, senão o índice não é usado.
CREATE INDEX ceg_items_em_aberto ON ceg_items(claim_id)
 WHERE status = 'CONFIRMADO' AND abandonado = 0 AND COALESCE(pagamento,'PENDENTE') <> 'PAGO';
