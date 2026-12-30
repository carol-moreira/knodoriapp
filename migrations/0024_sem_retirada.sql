-- Fim da retirada em mãos: todo envio passa pelas opções de frete e pelos Correios.
--
-- Os pedidos marcados como retirada que ainda não saíram e têm endereço seguem o caminho normal.
-- Os antigos sem endereço continuam marcados: a equipe cancela, e a pessoa pede de novo com o
-- endereço. Os já concluídos ficam como estão, para o histórico.
UPDATE envios SET modalidade = NULL
 WHERE modalidade = 'RETIRADA' AND COALESCE(cep, '') <> ''
   AND CASE status WHEN 'AGUARDANDO' THEN etapa_antes_de_aguardar ELSE status END
       IN ('PENDENTE', 'EMBALADO');
