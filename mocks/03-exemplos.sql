-- =====================================================================
-- Dados de exemplo das telas — SÓ NO BANCO LOCAL. Nunca rode com --remote.
--
--   npm run mocks
--
-- Rode depois de 01-base.sql e 02-contas.sql. Pode ser rodado mais de
-- uma vez: o que já existe não é alterado.
-- =====================================================================

-- ── CEGs, itens, banco, agenda e novidades ────────────────────────────
INSERT OR IGNORE INTO cegs (id, codigo, comunidade_id, nome, origem, pais, moeda, prazo, status, atualizado_por_id, atualizado_em) VALUES
 ('ceg_e2', 'CEG-002', 'com_01', 'spring box ktown4u',  'INTER', 'KR', 'KRW', date('now','+20 days'), 'ABERTA', 'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 ('ceg_e3', 'CEG-003', 'com_01', 'wts álbuns dopamine', 'INTER', 'JP', 'JPY', date('now','+5 days'), 'FECHADA', 'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 ('ceg_e4', 'CEG-004', 'com_01', 'haul golden hour',    'INTER', 'JP', 'JPY', date('now','-20 days'), 'ENVIOS', 'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now'));

INSERT OR IGNORE INTO itens_banco (id, codigo, comunidade_id, nome, valor_cents, categoria, notas, atualizado_por_id, atualizado_em) VALUES
 ('bi_e1', 'ITM-0001', 'com_01', 'pc sunghoon',       2990, 'photocard', NULL, 'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 ('bi_e2', 'ITM-0002', 'com_01', 'keyring moon',      2500, 'pequeno',   NULL, 'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 ('bi_e3', 'ITM-0003', 'com_01', 'álbum orange blood', 8990, 'album',    'versão ksana, sem pc', 'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 ('bi_it_e21', 'ITM-0005', 'com_01', 'pc sunoo weverse',   3400, 'photocard', NULL, 'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 ('bi_it_e23', 'ITM-0006', 'com_01', 'postcard set',       1800, 'postcard',  NULL, 'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 ('bi_it_e41', 'ITM-0007', 'com_01', 'pc jake lucky draw', 4200, 'photocard', NULL, 'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now'));

INSERT OR IGNORE INTO ceg_items (id, ceg_id, codigo, banco_id, nome, valor_cents, avaria, avaria_nota) VALUES
 ('it_e21', 'ceg_e2', '01', 'bi_it_e21', 'pc sunoo weverse', 3400, 0, NULL),
 ('it_e22', 'ceg_e2', '02', 'bi_e1', 'pc sunghoon',      2990, 0, NULL),
 ('it_e23', 'ceg_e2', '03', 'bi_it_e23', 'postcard set',     1800, 1, 'canto amassado'),
 ('it_e41', 'ceg_e4', 'A1', 'bi_it_e41', 'pc jake lucky draw', 4200, 0, NULL);

-- Tags: a CEG 002 é mista (cada item tem a sua) e a 004 é de um grupo só
UPDATE cegs SET tags = '["ktown4u"]' WHERE id = 'ceg_e2' AND tags = '[]';
UPDATE cegs SET tags = '["enhypen"]' WHERE id = 'ceg_e4' AND tags = '[]';
UPDATE itens_banco SET tags = '["enhypen","sunoo"]' WHERE id = 'bi_it_e21' AND tags = '[]';
UPDATE itens_banco SET tags = '["enhypen","sunghoon"]' WHERE id = 'bi_e1' AND tags = '[]';
UPDATE itens_banco SET tags = '["enhypen"]' WHERE id = 'bi_e3' AND tags = '[]';
UPDATE itens_banco SET tags = '["stray kids"]' WHERE id = 'bi_it_e23' AND tags = '[]';

INSERT OR IGNORE INTO ceg_schedules (ceg_id, abre_em, aviso_minutos, aviso_enviado, abertura_enviada, por_id, atualizado_em) VALUES
 ('ceg_e2', strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 hour'), 15, 1, 1, 'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now'));

INSERT OR IGNORE INTO claim_mensagens (id, ceg_id, autor_id, autor_username, texto, data, tipo) VALUES
 ('msg_e1', 'ceg_e2', 'j2', '@bunbun', '01', strftime('%Y-%m-%dT%H:%M:%fZ','now','-50 minutes'), 'CLAIM'),
 ('msg_e4', 'ceg_e4', 'j1', '@miniheart', 'A1', strftime('%Y-%m-%dT%H:%M:%fZ','now','-40 days'), 'CLAIM');
INSERT OR IGNORE INTO claims (id, ceg_id, item_id, mensagem_id, joiner_id, joiner_nome, joiner_username, joiner_telefone, criado_em, seq, status, decidido_em, decidido_por_id) VALUES
 ('clm_e1', 'ceg_e2', 'it_e21', 'msg_e1', 'j2', 'Ana Reis', '@bunbun', '(21) 99123-4567', strftime('%Y-%m-%dT%H:%M:%fZ','now','-50 minutes'), 1, 'PENDENTE', NULL, NULL),
 ('clm_e4', 'ceg_e4', 'it_e41', 'msg_e4', 'j1', 'Bia Costa', '@miniheart', NULL, strftime('%Y-%m-%dT%H:%M:%fZ','now','-40 days'), 1, 'CONFIRMADO', strftime('%Y-%m-%dT%H:%M:%fZ','now','-39 days'), 'usr_gom_01');
UPDATE ceg_items SET status = 'RESERVADO' WHERE id = 'it_e21' AND status = 'DISPONIVEL'
  AND EXISTS (SELECT 1 FROM claims WHERE id = 'clm_e1' AND status = 'PENDENTE');
UPDATE ceg_items SET status = 'CONFIRMADO', claim_id = 'clm_e4', pagamento = 'PAGO'
 WHERE id = 'it_e41' AND status = 'DISPONIVEL';

INSERT OR IGNORE INTO ceg_posts (id, ceg_id, tipo, texto, autor, data, por_id) VALUES
 ('post_e1', 'ceg_e4', 'COMUNICADO', 'chegou tudo! podem pedir o envio nacional.', '@knodori_gom', strftime('%Y-%m-%dT%H:%M:%fZ','now','-3 days'), 'usr_gom_01'),
 ('post_e2', 'ceg_01', 'AVISO', 'o prazo de pagamento dos claims confirmados é sexta!', '@knodori_gom', strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 day'), 'usr_gom_01');

-- ── Pedidos mercari, caixas, cobrança e repasse ───────────────────────
INSERT OR IGNORE INTO cegs (id, codigo, comunidade_id, tipo, nome, origem, pais, moeda, prazo, status, atualizado_por_id, atualizado_em) VALUES
 ('ceg_x1', 'CEG-901', 'com_01', 'CAIXA_MERCARI', 'caixa mercari 1', 'INTER', 'JP', 'JPY', date('now','-15 days'), 'FINALIZADA', 'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now','-5 days')),
 ('ceg_x2', 'CEG-902', 'com_01', 'CAIXA_MERCARI', 'caixa mercari 2', 'INTER', 'JP', 'JPY', date('now','+2 days'), 'ABERTA', 'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now','-2 days'));

INSERT OR IGNORE INTO pedidos_mercari (id, comunidade_id, joiner_id, link_mercari, valor_jpy, valor_brl_cents, forma_pagamento, parcelas, status, data_solicitacao, ceg_id, atualizado_por_id, atualizado_em) VALUES
 ('req_e1', 'com_01', 'j1', 'https://jp.mercari.com/item/m10000000001', 2200, 9403,  'pix',    1, 'PENDENTE',             strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 day'),   NULL,     'j1', strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 day')),
 ('req_e2', 'com_01', 'j2', 'https://jp.mercari.com/item/m10000000002', 3800, 15923, 'pix',    1, 'AGUARDANDO_PAGAMENTO', strftime('%Y-%m-%dT%H:%M:%fZ','now','-4 days'),  NULL,     'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now','-3 days')),
 ('req_e3', 'com_01', 'j1', 'https://jp.mercari.com/item/m10000000003', 5000, 20250, 'pix',    1, 'COMPRADO',             strftime('%Y-%m-%dT%H:%M:%fZ','now','-9 days'),  'ceg_x2', 'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now','-2 days')),
 ('req_e4', 'com_01', 'j3', 'https://jp.mercari.com/item/m10000000004', 1500, 6380,  'pix',    1, 'NA_WAREHOUSE',         strftime('%Y-%m-%dT%H:%M:%fZ','now','-12 days'), 'ceg_x2', 'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now','-2 days')),
 ('req_e5', 'com_01', 'j1', 'https://jp.mercari.com/item/m10000000005', 7000, 28000, 'pix',    1, 'ENVIO_LIBERADO',       strftime('%Y-%m-%dT%H:%M:%fZ','now','-60 days'), 'ceg_x1', 'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now','-5 days')),
 ('req_e6', 'com_01', 'j2', 'https://jp.mercari.com/item/m10000000006', 2600, 10845, 'pix',    1, 'ENVIO_LIBERADO',       strftime('%Y-%m-%dT%H:%M:%fZ','now','-58 days'), 'ceg_x1', 'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now','-5 days'));
INSERT OR IGNORE INTO pedido_mercari_itens (pedido_id, item_key, quantidade) VALUES
 ('req_e1','photocard',2), ('req_e2','album',1), ('req_e3','photocard',3), ('req_e3','adesivo',1),
 ('req_e4','postcard',2), ('req_e5','pelucia_pequena',1), ('req_e6','photocard',1);

INSERT OR IGNORE INTO ceg_cobrancas (id, ceg_id, valores, data, por_id) VALUES
 ('ceg_x1', 'ceg_x1', '{}', strftime('%Y-%m-%dT%H:%M:%fZ','now','-18 days'), 'usr_gom_01');
INSERT OR IGNORE INTO ceg_cobranca_joiners (cobranca_id, joiner_id, frete_cents, taxa_cents, pago_em, confirmado_por_id) VALUES
 ('ceg_x1', 'j1', 4500, 1500, strftime('%Y-%m-%dT%H:%M:%fZ','now','-16 days'), 'usr_gom_01'),
 ('ceg_x1', 'j2', 4500, 1500, NULL, NULL);

INSERT OR IGNORE INTO repasses (id, ceg_id, pedido_id, item_descricao, valor_cents, remetente_id, destinatario_id, observacao, status, data_solicitacao) VALUES
 ('rep_e1', 'ceg_x2', 'req_e4', '2× postcard', 6380, 'j3', 'j1', 'já combinamos o pix entre a gente', 'PENDENTE', strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 day'));

-- ── Envios nacionais ──────────────────────────────────────────────────
INSERT OR IGNORE INTO envios (id, comunidade_id, joiner_id, joiner_nome, joiner_username, joiner_telefone, modalidade, cep, rua, numero, complemento, bairro, cidade, estado, frete_cents, prazo_pagamento, status, criado_em) VALUES
 ('env_e1', 'com_01', 'j2', 'Ana Reis', '@bunbun', '(21) 99123-4567', NULL, '20040002', 'rua de exemplo', '100', 'apto 1', 'centro', 'rio de janeiro', 'RJ', NULL, strftime('%Y-%m-%dT%H:%M:%fZ','now','+2 days'), 'COTACAO_ENVIADA', strftime('%Y-%m-%dT%H:%M:%fZ','now','-3 days'));
INSERT OR IGNORE INTO envio_itens (envio_id, origem, ref_id, descricao, ceg_nome) VALUES
 ('env_e1', 'MERCARI', 'req_e6', '1× photocard', 'caixa mercari 1');
INSERT OR IGNORE INTO envio_eventos (id, envio_id, status, nota, por_id, em) VALUES
 ('eve_e1', 'env_e1', 'PENDENTE', NULL, 'j2', strftime('%Y-%m-%dT%H:%M:%fZ','now','-3 days')),
 ('eve_e2', 'env_e1', 'EMBALADO', NULL, 'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now','-2 days')),
 ('eve_e3', 'env_e1', 'COTACAO_ENVIADA', NULL, 'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 day'));

-- ── Entregues: um pacote esperando feedback (Bia) e outro já avaliado (Ana) ──
INSERT OR IGNORE INTO itens_banco (id, codigo, comunidade_id, nome, valor_cents, categoria, atualizado_por_id, atualizado_em) VALUES
 ('bi_it_e42', 'ITM-0090', 'com_01', 'pc wonyoung lucky draw', 4600, 'photocard', 'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now','-40 days'));
INSERT OR IGNORE INTO ceg_items (id, ceg_id, codigo, banco_id, nome, valor_cents) VALUES
 ('it_e42', 'ceg_e4', 'A2', 'bi_it_e42', 'pc wonyoung lucky draw', 4600);
INSERT OR IGNORE INTO claim_mensagens (id, ceg_id, autor_id, autor_username, texto, data, tipo) VALUES
 ('msg_e42', 'ceg_e4', 'j1', '@miniheart', 'A2', strftime('%Y-%m-%dT%H:%M:%fZ','now','-40 days'), 'CLAIM');
INSERT OR IGNORE INTO claims (id, ceg_id, item_id, mensagem_id, joiner_id, joiner_nome, joiner_username, criado_em, seq, status, decidido_em, decidido_por_id) VALUES
 ('clm_e42', 'ceg_e4', 'it_e42', 'msg_e42', 'j1', 'Bia Costa', '@miniheart', strftime('%Y-%m-%dT%H:%M:%fZ','now','-40 days'), 2, 'CONFIRMADO', strftime('%Y-%m-%dT%H:%M:%fZ','now','-39 days'), 'usr_gom_01');
UPDATE ceg_items SET status = 'CONFIRMADO', claim_id = 'clm_e42', pagamento = 'PAGO'
 WHERE id = 'it_e42' AND status = 'DISPONIVEL';
INSERT OR IGNORE INTO pedidos_mercari (id, comunidade_id, joiner_id, link_mercari, valor_jpy, valor_brl_cents, forma_pagamento, parcelas, status, data_solicitacao, ceg_id, atualizado_por_id, atualizado_em) VALUES
 ('req_e7', 'com_01', 'j1', 'https://jp.mercari.com/item/m10000000007', 1800, 7650, 'pix', 1, 'ENVIO_LIBERADO', strftime('%Y-%m-%dT%H:%M:%fZ','now','-62 days'), 'ceg_x1', 'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now','-20 days')),
 ('req_e8', 'com_01', 'j2', 'https://jp.mercari.com/item/m10000000008', 3100, 12900, 'pix', 1, 'ENVIO_LIBERADO', strftime('%Y-%m-%dT%H:%M:%fZ','now','-61 days'), 'ceg_x1', 'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now','-20 days'));
INSERT OR IGNORE INTO pedido_mercari_itens (pedido_id, item_key, quantidade) VALUES
 ('req_e7','postcard',2), ('req_e8','album',1);
INSERT OR IGNORE INTO envios (id, comunidade_id, joiner_id, joiner_nome, joiner_username, cep, rua, numero, bairro, cidade, estado, rastreio, status, criado_em) VALUES
 ('env_e2', 'com_01', 'j1', 'Bia Costa', '@miniheart', '01001000', 'rua de exemplo', '10', 'centro', 'são paulo', 'SP', 'AA111111111BR', 'ENTREGUE', strftime('%Y-%m-%dT%H:%M:%fZ','now','-10 days')),
 ('env_e3', 'com_01', 'j2', 'Ana Reis', '@bunbun', '20040002', 'rua de exemplo', '100', 'centro', 'rio de janeiro', 'RJ', 'AA222222222BR', 'FEEDBACK_FEITO', strftime('%Y-%m-%dT%H:%M:%fZ','now','-12 days'));
INSERT OR IGNORE INTO envio_itens (envio_id, origem, ref_id, descricao, ceg_nome) VALUES
 ('env_e2', 'CLAIM', 'it_e42', '#A2 pc wonyoung lucky draw', 'haul golden hour'),
 ('env_e2', 'MERCARI', 'req_e7', '2× postcard', 'caixa mercari 1'),
 ('env_e3', 'MERCARI', 'req_e8', '1× álbum', 'caixa mercari 1');
INSERT OR IGNORE INTO envio_eventos (id, envio_id, status, por_id, em) VALUES
 ('eve_e21', 'env_e2', 'PENDENTE', 'j1', strftime('%Y-%m-%dT%H:%M:%fZ','now','-10 days')),
 ('eve_e22', 'env_e2', 'ENTREGUE', 'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now','-6 days')),
 ('eve_e31', 'env_e3', 'PENDENTE', 'j2', strftime('%Y-%m-%dT%H:%M:%fZ','now','-12 days')),
 ('eve_e32', 'env_e3', 'ENTREGUE', 'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now','-8 days')),
 ('eve_e33', 'env_e3', 'FEEDBACK_FEITO', 'j2', strftime('%Y-%m-%dT%H:%M:%fZ','now','-7 days'));
INSERT OR IGNORE INTO feedbacks (id, comunidade_id, tipo, envio_id, origem, ref_id, descricao, nota, texto, por_id, em) VALUES
 ('fb_e1', 'com_01', 'ITEM', 'env_e3', 'MERCARI', 'req_e8', '1× álbum · caixa mercari 1', 5, 'chegou super bem embalado, obrigada!', 'j2', strftime('%Y-%m-%dT%H:%M:%fZ','now','-7 days'));

-- ── Compras da Bia: item de CEG a pagar e avulso já pago ──────────────
INSERT OR IGNORE INTO cegs (id, codigo, comunidade_id, nome, origem, moeda, status, avulsos) VALUES
 ('ceg_avulsos_com_01', 'AVULSOS', 'com_01', 'itens avulsos', 'NACIONAL', 'BRL', 'ENVIOS', 1);
INSERT OR IGNORE INTO itens_banco (id, codigo, comunidade_id, nome, valor_cents, categoria, atualizado_por_id, atualizado_em) VALUES
 ('bi_it_e31', 'ITM-0091', 'com_01', 'álbum dopamine', 7800, 'album', 'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 ('bi_av1',    'ITM-0092', 'com_01', 'photocard avulsa winter', 3500, 'photocard', 'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now'));
INSERT OR IGNORE INTO ceg_items (id, ceg_id, codigo, banco_id, nome, valor_cents) VALUES
 ('it_e31', 'ceg_e3', '01', 'bi_it_e31', 'álbum dopamine', 7800),
 ('it_av1', 'ceg_avulsos_com_01', 'ITM-0092', 'bi_av1', 'photocard avulsa winter', 3500);
INSERT OR IGNORE INTO claim_mensagens (id, ceg_id, autor_id, autor_username, texto, data, tipo) VALUES
 ('msg_e31', 'ceg_e3', 'j1', '@miniheart', '01', strftime('%Y-%m-%dT%H:%M:%fZ','now','-6 days'), 'CLAIM'),
 ('msg_av1', 'ceg_avulsos_com_01', 'j1', '@miniheart', 'ITM-0092', strftime('%Y-%m-%dT%H:%M:%fZ','now','-8 days'), 'CLAIM');
INSERT OR IGNORE INTO claims (id, ceg_id, item_id, mensagem_id, joiner_id, joiner_nome, joiner_username, criado_em, seq, status, decidido_em, decidido_por_id) VALUES
 ('clm_e31', 'ceg_e3', 'it_e31', 'msg_e31', 'j1', 'Bia Costa', '@miniheart', strftime('%Y-%m-%dT%H:%M:%fZ','now','-6 days'), 1, 'CONFIRMADO', strftime('%Y-%m-%dT%H:%M:%fZ','now','-5 days'), 'usr_gom_01'),
 ('clm_av1', 'ceg_avulsos_com_01', 'it_av1', 'msg_av1', 'j1', 'Bia Costa', '@miniheart', strftime('%Y-%m-%dT%H:%M:%fZ','now','-8 days'), 1, 'CONFIRMADO', strftime('%Y-%m-%dT%H:%M:%fZ','now','-7 days'), 'usr_gom_01');
UPDATE ceg_items SET status = 'CONFIRMADO', claim_id = 'clm_e31', pagamento = 'PENDENTE'
 WHERE id = 'it_e31' AND status = 'DISPONIVEL' AND EXISTS (SELECT 1 FROM claims WHERE id = 'clm_e31');
UPDATE ceg_items SET status = 'CONFIRMADO', claim_id = 'clm_av1', pagamento = 'PAGO'
 WHERE id = 'it_av1' AND status = 'DISPONIVEL' AND EXISTS (SELECT 1 FROM claims WHERE id = 'clm_av1');

-- ── Suporte (chat com a administração da plataforma) ──────────────────
INSERT OR IGNORE INTO suporte_mensagens (id, conta_id, autor_id, texto, data, lida_em) VALUES
 ('sup_e1', 'j2', 'j2', 'oi! não consigo trocar a foto do meu perfil', strftime('%Y-%m-%dT%H:%M:%fZ','now','-2 days'), strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 day')),
 ('sup_e2', 'j2', 'usr_admin_01', 'oi, Ana! a foto tem mais de 4 MB?', strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 day'), strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 day')),
 ('sup_e3', 'usr_gom_01', 'usr_gom_01', 'o app fechou sozinho quando abri a fila mercari', strftime('%Y-%m-%dT%H:%M:%fZ','now','-2 hours'), NULL);

-- ── Mensagens ─────────────────────────────────────────────────────────
INSERT OR IGNORE INTO conversas (id, joiner_id, comunidade_id) VALUES
 ('conv_e1', 'j1', 'com_01'), ('conv_e2', 'j2', 'com_01');
INSERT OR IGNORE INTO mensagens (id, conversa_id, autor_id, texto, data, pedido_id, lida_em, enviado_por_id) VALUES
 ('msg_e1', 'conv_e1', 'j1', 'oi! consegue ver esse pedido pra mim?', strftime('%Y-%m-%dT%H:%M:%fZ','now','-2 days'), 'req_e1', strftime('%Y-%m-%dT%H:%M:%fZ','now','-2 days'), 'j1'),
 ('msg_e2', 'conv_e1', 'usr_gom_01', 'oi, Bia! já estou conferindo com a vendedora', strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 day'), NULL, strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 day'), 'adm_lia'),
 ('msg_e3', 'conv_e2', 'j2', 'posso pagar o frete amanhã?', strftime('%Y-%m-%dT%H:%M:%fZ','now','-3 hours'), NULL, NULL, 'j2');
