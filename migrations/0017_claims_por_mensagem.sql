-- O chat da rodada lê os claims de cada mensagem: sem o índice, cada leitura varre a tabela toda.
CREATE INDEX claims_mensagem ON claims(mensagem_id);
