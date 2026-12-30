-- Como a comunidade recebe: chave Pix (para gerar o código com o valor) e WhatsApp (cartão).
-- Só quem é responsável preenche; joiners da comunidade veem na hora de pagar.
ALTER TABLE comunidades ADD COLUMN pix_tipo TEXT
  CHECK (pix_tipo IN ('CPF','CNPJ','CELULAR','EMAIL','ALEATORIA'));
ALTER TABLE comunidades ADD COLUMN pix_chave TEXT;
ALTER TABLE comunidades ADD COLUMN pix_nome TEXT;
ALTER TABLE comunidades ADD COLUMN pix_cidade TEXT;
ALTER TABLE comunidades ADD COLUMN whatsapp TEXT;
ALTER TABLE comunidades ADD COLUMN recebimento_por_id TEXT REFERENCES users(id);
ALTER TABLE comunidades ADD COLUMN recebimento_em TEXT;
