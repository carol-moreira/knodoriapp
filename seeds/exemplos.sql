-- =====================================================================
-- Dados de exemplo das telas — SÓ NO BANCO LOCAL. Nunca rode com --remote.
--
--   npx wrangler d1 execute knodori-db --local --file seeds/exemplos.sql
--
-- Rode depois de seeds/dados-de-teste.sql e seeds/contas-de-teste.sql. Pode ser rodado mais de
-- uma vez: o que já existe não é alterado.
-- =====================================================================

-- ── CEGs, itens, banco, agenda e novidades ────────────────────────────
INSERT OR IGNORE INTO cegs (id, codigo, comunidade_id, nome, loja, prazo, status, moeda, atualizado_por_id, atualizado_em) VALUES
 ('ceg_e2', 'CEG-002', 'com_01', 'spring box ktown4u',  'Ktown4u', date('now','+20 days'), 'ABERTA',    'USD', 'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 ('ceg_e3', 'CEG-003', 'com_01', 'wts álbuns dopamine', 'Mercari', date('now','+5 days'),  'EM_COMPRA', 'JPY', 'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 ('ceg_e4', 'CEG-004', 'com_01', 'haul golden hour',    'Mercari', date('now','-20 days'), 'CHEGOU_BR', 'JPY', 'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now'));

INSERT OR IGNORE INTO itens_banco (id, codigo, comunidade_id, nome, valor_cents, categoria, notas, atualizado_por_id, atualizado_em) VALUES
 ('bi_e1', 'ITM-0001', 'com_01', 'pc sunghoon',       2990, 'photocard', NULL, 'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 ('bi_e2', 'ITM-0002', 'com_01', 'keyring moon',      2500, 'pequeno',   NULL, 'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 ('bi_e3', 'ITM-0003', 'com_01', 'álbum orange blood', 8990, 'album',    'versão ksana, sem pc', 'usr_gom_01', strftime('%Y-%m-%dT%H:%M:%fZ','now'));

INSERT OR IGNORE INTO ceg_items (id, ceg_id, codigo, banco_id, nome, valor_cents, avaria, avaria_nota) VALUES
 ('it_e21', 'ceg_e2', '01', NULL,    'pc sunoo weverse', 3400, 0, NULL),
 ('it_e22', 'ceg_e2', '02', 'bi_e1', 'pc sunghoon',      2990, 0, NULL),
 ('it_e23', 'ceg_e2', '03', NULL,    'postcard set',     1800, 1, 'canto amassado'),
 ('it_e41', 'ceg_e4', 'A1', NULL,    'pc jake lucky draw', 4200, 0, NULL);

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
 ('post_e1', 'ceg_e4', 'COMUNICADO', 'chegou tudo! 📦 podem pedir o envio nacional.', '@knodori_gom', strftime('%Y-%m-%dT%H:%M:%fZ','now','-3 days'), 'usr_gom_01'),
 ('post_e2', 'ceg_01', 'AVISO', 'o prazo de pagamento dos claims confirmados é sexta!', '@knodori_gom', strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 day'), 'usr_gom_01');

INSERT OR IGNORE INTO ceg_pagamentos (id, ceg_id, joiner_id, valor_total_cents, valor_pago_cents, status, data_vencimento) VALUES
 ('pag_e1', 'ceg_e3', 'j1', 9000, 0, 'PENDENTE', date('now','+10 days')),
 ('pag_e2', 'ceg_e3', 'j3', 4500, 0, 'PENDENTE', date('now','+10 days'));
