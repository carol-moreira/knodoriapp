# Como testar a KNODORI

Roteiro manual de todas as funcionalidades, no computador (dev) e no site publicado (prod). Não há
testes automáticos no projeto.

- **Parte 1:** preparar o ambiente de dev.
- **Parte 2:** o roteiro, funcionalidade por funcionalidade. Vale para dev e prod.
- **Parte 3:** o que muda em prod e o roteiro curto para depois de cada publicação.
- **Parte 4:** problemas comuns.

Nos testes, `texto assim` entre aspas é o que aparece na tela, e ✅ é o resultado esperado.

## Parte 1 · Preparar o dev

Use o Git Bash ou o cmd, na pasta do projeto. Quando os dois diferem, há uma versão de cada.

### 1.1 Primeira vez

```
npm install
```

Crie o arquivo de configuração local, que nunca vai para o Git:

- Git Bash: `cp .dev.vars.example .dev.vars`
- cmd: `copy .dev.vars.example .dev.vars`

Crie o banco local e carregue os dados de exemplo, nesta ordem:

```
npx wrangler d1 migrations apply knodori-db --local
npx wrangler d1 execute knodori-db --local --file seeds/dados-de-teste.sql
npx wrangler d1 execute knodori-db --local --file seeds/contas-de-teste.sql
npx wrangler d1 execute knodori-db --local --file seeds/exemplos.sql
```

> **Nunca rode os arquivos de `seeds/` com `--remote`.** Eles criam contas com uma senha conhecida.

### 1.2 Todo dia

```
npx wrangler d1 migrations apply knodori-db --local
npm run dev
```

Abra <http://localhost:4200>. O terminal mostra as linhas `[web]` (telas) e `[api]` (servidor).

### 1.3 Contas de teste

A senha de todas é `knodori123`.

| E-mail               | Quem é                                    | Comunidade  |
| -------------------- | ----------------------------------------- | ----------- |
| `admin@knodori.app`  | admin da plataforma                       | —           |
| `gom@knodori.app`    | GOM, dona                                 | Knodori     |
| `lia@knodori.app`    | GOM, admin da comunidade                  | Knodori     |
| `sakura@exemplo.com` | GOM, dona                                 | Sakura CEGs |
| `bia@exemplo.com`    | joiner com itens prontos para envio       | Knodori     |
| `ana@exemplo.com`    | joiner com pagamentos em aberto           | Knodori     |
| `marina@exemplo.com` | joiner com um repasse em análise          | Knodori     |
| `lara@exemplo.com`   | joiner sem compras                        | Knodori     |
| `anak@exemplo.com`   | joiner com um pedido de remoção em aberto | Sakura CEGs |

Para testar os dois lados ao mesmo tempo, use uma janela normal para a GOM e uma anônima para a
joiner. Duas abas da mesma janela dividem a mesma sessão.

Para ver como no celular: F12 e depois Ctrl+Shift+M, com 360 px de largura.

### 1.4 Recomeçar do zero

Pare o `npm run dev` e renomeie a pasta do banco local. Assim a antiga continua guardada:

- Git Bash: `mv .wrangler/state .wrangler/state-antigo`
- cmd: `ren .wrangler\state state-antigo`

Depois repita os quatro comandos do banco da seção 1.1.

### 1.5 Conferências rápidas do código

```
npm run lint
npm run build
```

✅ Os dois terminam sem erro. São as mesmas checagens que o GitHub faz em cada PR.

## Parte 2 · Roteiro

Os exemplos usam as contas do dev. Em prod, troque pelas contas de teste da seção 3.3. Os dados de
exemplo mudam conforme você testa; para voltar ao início, veja a seção 1.4.

Onde o teste pede um comprovante, serve qualquer imagem PNG, JPG ou WebP, ou um PDF, de até 25 MB.

### 2.1 Conta e acesso

**Cadastro**

1. Em `/login`, abra "criar conta" e use um e-mail novo. ✅ Uma senha com menos de 8 caracteres, ou
   sem letra e número, é recusada.
2. Complete o perfil com nome, @ e avatar. ✅ Um @ que já existe, como `@miniheart`, é recusado.
3. Conclua em "entrar na plataforma". ✅ Abre o início da joiner, com o convite para entrar em uma
   comunidade.

**Login e sessão**

1. Entre com a senha errada. ✅ A mensagem não diz se o e-mail existe.
2. Erre 5 vezes. ✅ O login desse e-mail fica bloqueado por 15 minutos.
3. Entre com a senha certa em outra conta e recarregue a página. ✅ Continua conectada.
4. Saia pelo menu do avatar. ✅ Abrir `/inicio` leva para `/login`.

**Google** (precisa de `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET`)

1. Clique em "continuar com google". ✅ Uma conta nova pede perfil e senha; uma já existente entra
   direto.

**Esqueci a senha**

1. Em `/login`, clique em "esqueceu a senha?" e informe `lara@exemplo.com`.
2. No dev, copie o link que aparece no terminal, na linha `[e-mail local]`. Em prod, ele chega por
   e-mail.
3. Crie a nova senha em "salvar nova senha". ✅ Entra com a nova; a antiga não funciona mais.
4. Abra o mesmo link de novo e tente salvar. ✅ Aviso de que o link venceu ou já foi usado.
5. Peça para um e-mail sem conta. ✅ A mensagem na tela é igual, e nenhum link é enviado.

**Acesso por perfil**

1. Como joiner, abra `/fila`. Como GOM, abra `/usuarios`. ✅ Nos dois casos, página não encontrada.
2. Sem entrar, abra `/compras`. ✅ Vai para `/login`.

### 2.2 Perfil e preferências

1. Como Bia, abra "meu perfil" no menu do avatar e clique em "editar perfil". Troque foto, capa,
   nome e faves e salve. ✅ Continua igual depois de recarregar.
2. Mude algo e feche sem salvar. ✅ Pede confirmação antes de descartar.
3. Troque o @ e tente trocar outra vez. ✅ A segunda troca só é liberada depois de 30 dias.
4. Como GOM, abra o perfil da Bia (`/perfil/` e o @ dela, sem o @). ✅ Não mostra e-mail nem
   telefone.
5. Em preferências, mude o tema e o modo claro ou escuro. ✅ Continua depois de recarregar.
6. Em preferências, use "alterar senha". ✅ Pede a senha atual.

### 2.3 Entrada na comunidade

1. Como dona (`gom@knodori.app`), abra ajustes. ✅ O "código de entrada" aparece com o botão
   "copiar".
2. Em outra janela, entre com uma joiner nova (cadastro da seção 2.1). No início ou na vitrine,
   digite um código inventado. ✅ "código não encontrado".
3. Digite o código certo e clique em "pedir entrada". ✅ Fica "esperando a aprovação da GOM", e a
   vitrine continua sem CEGs.
4. Como GOM, abra "joiners". ✅ O pedido está no topo e a GOM recebeu uma notificação. Aprove.
5. Como joiner, recarregue. ✅ Chegou a notificação e as CEGs aparecem na vitrine.
6. Repita com outra conta e recuse. ✅ A joiner é avisada e pode pedir de novo.
7. Como dona, use "gerar outro". ✅ O código antigo para de funcionar. Entrando como Lia, esse
   botão não aparece.

### 2.4 CEGs, itens e novidades (GOM)

1. Em "CEGs", crie uma em "nova CEG" com dois itens e a rodada de claims agendada para daqui a
   alguns minutos. ✅ Aparece na lista com um código `CEG-…`.
2. Use "gerenciar" para abrir o painel e adicionar um "novo item". ✅ Dois itens com o mesmo código
   de claim são recusados.
3. Em "banco de itens", cadastre um "novo item" e depois use "atrelar". ✅ O item entra na CEG e
   deixa de estar livre no banco.
4. Use "tirar da CEG" em um item sem claim. ✅ Volta para o banco.
5. Mude o status da CEG. ✅ As joiners que têm itens nela são avisadas.
6. Em "novidades", publique um aviso. ✅ Aparece para as joiners em "minhas CEGs".
7. Apague a novidade. ✅ Pede confirmação.

### 2.5 Claims e chat em grupo

Cada CEG tem o seu chat. No dev, a rodada da "spring box ktown4u" já está aberta.

1. Como Bia, abra "claims", entre na sala e escreva `02`. ✅ O servidor cria o claim do item 02.
2. Como Ana, escreva `02` na mesma sala. ✅ Ela entra na fila, depois da Bia.
3. Como GOM, deixe a sala aberta. ✅ As mensagens chegam sozinhas em até 4 segundos.
4. Confirme o claim da Bia. ✅ O da Ana é rejeitado e as duas são avisadas.
5. Rejeite o único claim de outro item, com um motivo. ✅ O item volta a ficar disponível.
6. Como joiner, use "dar claim" na vitrine. ✅ O pedido aparece também no chat.
7. Como Ana Kim (`anak@exemplo.com`), abra "claims". ✅ As salas da Knodori não aparecem.
8. Como Bia, pague o item confirmado e envie o comprovante. Como GOM, abra-o em "conferir
   comprovante". ✅ O item fica pago.
9. Como GOM, encerre a rodada. ✅ Mensagens com códigos não criam mais claims.

**Rodada agendada:** em prod, os avisos saem sozinhos, a cada minuto. No dev, veja a seção 2.12.

### 2.6 Calculadora e pedidos Mercari

1. Como Bia, abra a calculadora, informe um valor em iene e um tipo de item. ✅ O total sai em
   seguida, e mudar para cartão mostra as parcelas.
2. Informe um link do Mercari e clique em "solicitar esta compra". ✅ Aparece em "minhas compras" e
   na "fila mercari" da GOM.
3. Como GOM, na fila, mude o status para "aguard. pgto". ✅ A joiner é avisada.
4. Como Bia, em "minhas compras", use "enviar comprovante".
5. Como GOM, mude para "pago". ✅ Só aceita com um comprovante.
6. Mude para "pedido feito" e depois para "compra confirmada". ✅ Pede as imagens da compra e a
   caixa de destino.
7. Mude para "na warehouse".

**Caixa** (na própria fila, em "caixas mercari")

1. Tente fechar uma caixa com pedidos que ainda não estão na warehouse. ✅ Não deixa.
2. Com todos na warehouse, feche a caixa e use "cobrar fretes e taxas". ✅ O frete é dividido por
   igual entre as joiners, e a taxa é somada para cada uma.
3. Como joiner, use "pagar frete + taxas" em "minhas compras".
4. Como GOM, confira o pagamento, use "caixa chegou na GOM" e depois "liberar envio nacional".
   ✅ As joiners são avisadas em cada etapa, e os pedidos aparecem como prontos em "envios".

### 2.7 Repasses

1. Como Bia, em "minhas compras", use "solicitar repasse": escolha a CEG e um item pago, digite
   `@larakim` e anexe o comprovante. ✅ Item não pago não pode ser escolhido, e um @ de outra
   comunidade (`@ana.k`) não é aceito.
2. Como GOM, em "CEGs", confirme na "fila de repasses". ✅ O item sai da lista da Bia, aparece para a
   Lara, e ela é avisada.

### 2.8 Envios nacionais

No dev, a Bia já tem itens prontos.

1. Como Bia, em "envios", selecione os itens e use "solicitar envio". Escolha PAC e preencha o
   endereço. ✅ Os itens saem de "prontos para envio".
2. Como GOM, "marcar como embalado" e depois "enviar cotação" com o valor. ✅ A Bia vê o valor e o
   prazo de 3 dias.
3. Como Bia, "pagar e enviar comprovante". Como GOM, confira e confirme.
4. Como GOM, "postar" com um código de rastreio. ✅ A Bia é avisada e vê o link "rastrear".
5. Como Bia, "recebi o pacote" e dê uma nota. ✅ O envio vai para "concluídos".
6. Em outro envio, a GOM usa "marcar aguardando" com um motivo e depois "pendência resolvida".
   ✅ Volta para a etapa anterior.
7. Peça um envio com "retirada em mãos". ✅ Não tem cotação nem frete.
8. Cancele um envio antes da postagem. ✅ Pede confirmação, e os itens voltam a ficar prontos.

### 2.9 Pagamentos, cobranças e WhatsApp

**Preferência da joiner**

1. Como Bia, sem telefone no perfil, abra preferências. ✅ Pede para adicionar o WhatsApp.
2. Adicione o telefone no perfil e ligue "pagamentos no meu WhatsApp". ✅ Começa sempre desligado.

**Avisar várias de uma vez**

1. Como GOM, em "joiners", use "avisar várias". ✅ Quem ligou a opção aparece em "no privado do
   WhatsApp + app"; as outras, em "só pelo app".
2. Desmarque uma e envie. ✅ Só as marcadas recebem a notificação do app.
3. ✅ Sem a API da Meta, há um botão "abrir" para cada joiner que aceitou o privado, com a conversa
   pronta. Com a API, a mensagem sai sozinha.
4. ✅ O texto para os grupos não tem nomes nem valores. "escolher o grupo" abre o WhatsApp.
5. Envie de novo em menos de um minuto. ✅ As mesmas joiners são puladas.

> "abrir" e "escolher o grupo" abrem o WhatsApp de verdade. Os telefones dos dados de exemplo são
> fictícios, mas podem existir: não envie a mensagem.

**Cobrança individual:** em "joiners", use "cobrar" e escolha os débitos. ✅ O botão do WhatsApp só
aparece para quem aceitou.

**Financeiro (GOM):** confira os totais e use "liberar" em um pagamento. ✅ A joiner recebe o texto
que você escreveu, e o total recebido aumenta.

**Extrato (joiner):** como Ana, confira compras pagas, pendências e fretes. ✅ O total é igual ao do
início.

### 2.10 Mensagens diretas

1. Como Bia, abra as mensagens (ícone no topo), escreva e anexe uma imagem. ✅ Aceita até 4 imagens
   de 4 MB.
2. Como GOM, responda. ✅ Chega em até 4 segundos e o contador some depois de lida.
3. Entre como Lia. ✅ Ela vê a mesma conversa e responde pela comunidade.
4. Vincule um pedido Mercari à mensagem. ✅ Aparece junto do texto.

### 2.11 Notificações e push

**Central:** abra o sino. ✅ As abas filtram, tocar em uma notificação abre a tela certa, e "marcar
todas como lidas" e "limpar lidas" funcionam. Novas aparecem em até 30 segundos.

**Push no dev**

1. Rode `npm run vapid` e copie as duas linhas para o `.dev.vars`. Some
   `VAPID_SUBJECT=mailto:teste@example.com`.
2. Reinicie o `npm run dev`.
3. No Chrome, em janela normal (não anônima), entre como Bia e ligue "notificações push" em
   preferências. Aceite a permissão.
4. Feche a aba do app, mas deixe o Chrome aberto. Como GOM, em outro navegador, mande uma mensagem
   para a Bia. ✅ A notificação aparece no Windows, e o clique abre a conversa.
5. Saia da conta da Bia e repita. ✅ Não chega mais.

No iPhone e no iPad, o push só pode ser testado em prod (seção 3.4).

### 2.12 Lembretes automáticos

Em prod, rodam a cada minuto. No dev, dispare na mão com o `npm run dev` aberto:

```
curl http://localhost:8787/cdn-cgi/handler/scheduled
```

1. Agende uma rodada para daqui a 2 minutos, com aviso prévio, e rode o comando antes e depois do
   horário. ✅ As joiners recebem o aviso prévio e o de abertura, uma vez cada.
2. ✅ O mesmo comando cobre o prazo da caixa, o prazo do frete e os envios parados em "aguardando"
   há mais de 24 horas.

### 2.13 Equipe e taxas (GOM)

1. Como dona, em ajustes, cadastre uma admin pelo e-mail do Google dela. ✅ Fica como convidada até
   entrar com o Google nesse e-mail.
2. Entre como Lia. ✅ Ela edita as taxas, mas não os dados da comunidade nem a equipe.
3. Mude uma taxa e refaça uma conta na calculadora. ✅ O valor muda.
4. Remova uma admin. ✅ Pede confirmação, e ela perde o acesso na hora. No dev, isso transforma a
   Lia em joiner: deixe para o fim.

### 2.14 Moderação

1. Como GOM, em "joiners", abra uma joiner e use "solicitar remoção ou banimento". ✅ Exige um motivo
   com pelo menos 15 caracteres.
2. Como admin, em "usuários", responda no topo da página. ✅ A remoção tira da comunidade; o
   banimento suspende a conta, que não consegue mais entrar.

### 2.15 Admin

1. Em "usuários", busque por nome, @ ou e-mail e filtre por cargo.
2. Mude o cargo de uma joiner para GOM. ✅ Pede a senha da admin, e a pessoa ganha uma comunidade
   própria.
3. Suspenda e reative uma conta. ✅ Suspensa, ela sai na hora.
4. Abra métricas, configurações e `/sistema`. ✅ Os números vêm do banco. Logs, suporte e pedidos de
   acesso ficam vazios, porque ainda não têm origem.

### 2.16 Uma comunidade não vê a outra

Faça este teste sempre que mexer em telas ou rotas da GOM.

1. Entre como `sakura@exemplo.com`. ✅ Nenhuma CEG, joiner, pedido, envio ou conversa da Knodori
   aparece.
2. Como Bia, copie o endereço de um comprovante dela (abra-o em outra aba). Entre como Ana e cole o
   endereço. ✅ Não abre.

### 2.17 Celular

Repita as telas principais com 360 px de largura. ✅ Nada rola para o lado, a barra de baixo mostra
4 itens e "mais", e as janelas rolam por dentro.

## Parte 3 · Prod

Em prod os dados são reais. Teste só com contas suas e em uma comunidade separada.

### 3.1 Antes de publicar

1. `npm run lint` e `npm run build` sem erro.
2. Bucket de arquivos criado (uma vez): `npx wrangler r2 bucket create knodori-arquivos`
3. Chaves cadastradas: `npx wrangler secret list` mostra os nomes. O que cada uma liga:

| Chaves                                                   | Sem elas                                              |
| -------------------------------------------------------- | ----------------------------------------------------- |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`               | não dá para entrar com o Google                       |
| `RESEND_API_KEY`, `EMAIL_REMETENTE`                      | "esqueceu a senha?" responde que o envio não funciona |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | a opção de push não aparece                           |
| `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID`                    | a GOM envia o aviso privado pelo próprio WhatsApp     |

O passo a passo de e-mail, push e WhatsApp está em [configuracao.md](configuracao.md).

### 3.2 Publicar

```
npx wrangler d1 migrations list knodori-db --remote
npx wrangler d1 migrations apply knodori-db --remote
npm run deploy
```

O primeiro comando só mostra o que falta aplicar. O endereço do site aparece no fim do último.

### 3.3 Contas de teste em prod (uma vez)

1. Pelo site, cadastre três contas com e-mails seus: uma admin, uma GOM e uma joiner. No Gmail,
   `seunome+gom@gmail.com` chega na mesma caixa.
2. Transforme a primeira em admin. Não há tela para isso. Troque o e-mail pelo dela, em minúsculas:

   ```
   npx wrangler d1 execute knodori-db --remote --command "UPDATE users SET role = 'ADMIN' WHERE email = 'seu-email'"
   ```

3. Recarregue o site como admin e, em "usuários", mude a conta da GOM para GOM. Ela ganha uma
   comunidade própria, separada das reais.
4. Coloque a joiner nessa comunidade pela seção 2.3.

### 3.4 Roteiro curto, depois de cada publicação

| #   | Teste                                                    | ✅ Esperado                                    |
| --- | -------------------------------------------------------- | ---------------------------------------------- |
| 1   | Abrir o site no computador e no celular                  | Carrega com HTTPS                              |
| 2   | Entrar com senha e com o Google                          | Os dois funcionam                              |
| 3   | "esqueceu a senha?"                                      | O e-mail chega (olhe o spam) e o link funciona |
| 4   | Criar uma CEG com rodada para daqui a 3 minutos          | Os avisos chegam sozinhos                      |
| 5   | Dar claim, confirmar e pagar com comprovante             | O comprovante abre dos dois lados              |
| 6   | Pedir uma compra pela calculadora                        | Aparece na fila da GOM                         |
| 7   | Mandar uma imagem nas mensagens                          | Chega em até 4 segundos                        |
| 8   | Ligar o push no Android e no computador                  | Chega com o app fechado                        |
| 9   | iPhone: adicionar à tela de início, abrir por lá e ligar | Chega com o app fechado                        |
| 10  | "avisar várias" só com a joiner de teste                 | O WhatsApp chega no seu número                 |
| 11  | Abrir `/usuarios` com a conta GOM                        | Página não encontrada                          |

Na primeira publicação, e depois de mudanças grandes, siga a parte 2 inteira com essas contas.

### 3.5 Cuidados

- Antes de "avisar várias", confira que está na comunidade de teste: as mensagens são reais, e a Meta
  cobra por elas.
- Não teste limites de tentativas em prod: você bloqueia a sua própria conta por um tempo.
- Não teste o banimento com uma conta real.
- No fim, use "encerrar" nas rodadas de teste para não deixar claims abertos.

### 3.6 Ver erros em prod

```
npx wrangler tail knodori-app
```

Deixe rodando e repita o teste que falhou. O erro aparece no terminal. Ctrl+C encerra.

## Parte 4 · Problemas comuns

| Sintoma                                 | O que fazer                                                          |
| --------------------------------------- | -------------------------------------------------------------------- |
| Tudo falha com "erro interno" no dev    | Aplique as migrações locais (seção 1.2)                              |
| `/api` não responde no dev              | Rode `npm run dev`, não `npm run dev:web`                            |
| "muitas tentativas"                     | Espere o prazo ou, no dev, limpe com o comando abaixo                |
| O Google recusa o endereço de retorno   | Cadastre `/api/auth/google/callback` do seu endereço no Google Cloud |
| O link da senha não aparece no dev      | Confira `APP_URL=http://localhost:4200` no `.dev.vars` e reinicie    |
| O link do e-mail abre o endereço errado | Confira a `APP_URL` de prod                                          |
| A opção de push não aparece             | Faltam as três chaves `VAPID_…`, ou o navegador não é compatível     |
| Push ligado, mas nada aparece           | Veja se o Windows ou o celular bloqueou os avisos do navegador       |
| O deploy falha falando do bucket        | Crie o bucket (seção 3.1)                                            |

Limpar os bloqueios por tentativas, só no dev:

```
npx wrangler d1 execute knodori-db --local --command "DELETE FROM tentativas_login"
```

## Registro

Copie e preencha a cada rodada de testes.

```
data:            ambiente: dev / prod        versão (git log -1 --oneline):
quem testou:     navegador e aparelho:
seções testadas:
falhou (seção, passo, o que apareceu):
```
