# Configuração de e-mail, push e WhatsApp

Os comandos são os mesmos no Git Bash e no cmd. Rode cada um na pasta do projeto; o
`wrangler secret put` pergunta o valor e o guarda na Cloudflare, sem passar pelo código.

Antes de publicar esta versão, aplique as migrações em produção:
`npx wrangler d1 migrations apply knodori-db --remote`

## E-mail (recuperação de senha)

Sem isso, em produção a tela "esqueceu a senha?" responde que o envio está indisponível.

1. Crie uma conta na [Resend](https://resend.com) e verifique um domínio seu (ela mostra os
   registros DNS para cadastrar).
2. Crie uma chave de API com permissão só de envio.
3. `npx wrangler secret put RESEND_API_KEY`
4. `npx wrangler secret put EMAIL_REMETENTE` (exemplo: `KNODORI <oi@seudominio.com.br>`)

Confira também `APP_URL`: se estiver definida, os links do e-mail usam esse endereço.

No ambiente local, sem chave, o link aparece no terminal do Worker.

## Push

Sem as três chaves, a opção não aparece em preferências.

1. `npm run vapid` gera o par. Gere uma vez só: trocar as chaves desliga o push de todo mundo.
2. `npx wrangler secret put VAPID_PUBLIC_KEY`
3. `npx wrangler secret put VAPID_PRIVATE_KEY`
4. `npx wrangler secret put VAPID_SUBJECT` (um contato: `mailto:oi@seudominio.com.br`)

Cada pessoa liga em preferências, em cada aparelho. No iPhone e no iPad só funciona com o app na
tela de início (compartilhar › adicionar à tela de início).

## WhatsApp

Opcional. Sem isso, quem aceitou o privado aparece no fim do disparo com um botão que abre a
conversa pronta no WhatsApp da GOM.

O envio automático usa a WhatsApp Cloud API, da Meta. Ela exige uma conta comercial e um número
próprio para a API, e cobra por mensagem.

1. Em [developers.facebook.com](https://developers.facebook.com), crie um app do tipo empresa e
   adicione o produto WhatsApp.
2. Cadastre o número e gere um token permanente (usuário do sistema, permissão
   `whatsapp_business_messaging`).
3. Crie o modelo `pagamento_liberado`, categoria **utilidade**, idioma **português (BR)**, com três
   variáveis no corpo, nesta ordem: nome, comunidade e valor. Sugestão:

   > oi, {{1}}! seu pagamento na {{2}} foi liberado: {{3}} em aberto. confira os itens e anexe o
   > comprovante no app KNODORI. obrigada!

4. Depois da aprovação do modelo:
   - `npx wrangler secret put WHATSAPP_TOKEN`
   - `npx wrangler secret put WHATSAPP_PHONE_ID` (o id do número, não o número)

`WHATSAPP_TEMPLATE` (outro nome de modelo) e `WHATSAPP_API_VERSAO` (padrão `v23.0`; confira a versão
em uso no painel da Meta) são opcionais.

Os grupos comuns do WhatsApp não aceitam envio automático: o app gera o texto, sem nomes nem
valores, e a GOM escolhe o grupo.
