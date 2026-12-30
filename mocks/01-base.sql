-- Mocks: SÓ NO BANCO LOCAL. Carregue com: npm run mocks
-- 1) usuárias: a conta da GOM e uma joiner
INSERT INTO users (id, email, username, nome, role) VALUES
 ('usr_gom_01', 'gom@knodori.app', '@knodori_gom', 'Knodori', 'GOM'),
 ('j1', 'bia@exemplo.com', '@miniheart', 'Bia Costa', 'JOINER');
-- 2) a comunidade, a dona na equipe e a joiner como participante
INSERT INTO comunidades (id, nome, instagram, gom_id)
VALUES ('com_01', 'Knodori', '@knodori_gom', 'usr_gom_01');
INSERT INTO comunidade_membros
 (id, comunidade_id, user_id, email, nome, username, papel, status)
VALUES ('usr_gom_01', 'com_01', 'usr_gom_01', 'gom@knodori.app',
 'Knodori', '@knodori_gom', 'DONA', 'ATIVO');
INSERT INTO comunidade_joiners (comunidade_id, joiner_id) VALUES ('com_01', 'j1');
-- 3) uma CEG com um item (R$ 34,50 = 3450 centavos)
INSERT INTO cegs (id, codigo, comunidade_id, nome, origem, pais, moeda)
VALUES ('ceg_01', 'CEG-001', 'com_01', 'enhypen dark blood', 'INTER', 'KR', 'KRW');
INSERT INTO itens_banco (id, codigo, comunidade_id, nome, valor_cents)
VALUES ('bi_it_01', 'ITM-0004', 'com_01', 'pc jungwon', 3450);
INSERT INTO ceg_items (id, ceg_id, codigo, banco_id, nome, valor_cents)
VALUES ('it_01', 'ceg_01', '01', 'bi_it_01', 'pc jungwon', 3450);
-- 4) a joiner manda "01" no chat: mensagem + claim, e o item fica reservado
INSERT INTO claim_mensagens (id, ceg_id, autor_id, autor_username, texto, data, tipo)
VALUES ('msg_01', 'ceg_01', 'j1', '@miniheart', '01', '2026-12-02T15:00:00.123Z', 'CLAIM');
INSERT INTO claims (id, ceg_id, item_id, mensagem_id, joiner_id,
 joiner_nome, joiner_username, criado_em, seq)
VALUES ('clm_01', 'ceg_01', 'it_01', 'msg_01', 'j1',
 'Bia Costa', '@miniheart', '2026-12-02T15:00:00.123Z', 1);
UPDATE ceg_items SET status = 'RESERVADO' WHERE id = 'it_01';
-- 5) a GOM confirma o claim
UPDATE claims
 SET status = 'CONFIRMADO', decidido_em = '2026-12-02T15:05:00.000Z',
 decidido_por_id = 'usr_gom_01'
 WHERE id = 'clm_01';
UPDATE ceg_items
 SET status = 'CONFIRMADO', claim_id = 'clm_01', pagamento = 'PENDENTE'
 WHERE id = 'it_01';