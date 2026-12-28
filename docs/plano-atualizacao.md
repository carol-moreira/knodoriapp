# Plano de atualização da KNODORI

Prompt de execução para o Claude Code: perfil, senha para contas Google, URLs sem role e dados
servidos pela API com checagem de acesso.

## Como trabalhar

Execute as etapas na ordem, sozinho, sem pedir aprovação entre elas. Só avance quando a etapa
atual passar em todas as suas verificações. Siga o CLAUDE.md; onde ele divergir deste plano
(rotas, modal de perfil, mocks), vale este plano, e o CLAUDE.md é atualizado na mesma etapa.

**Ao começar ou retomar:** leia a tabela "Progresso" no fim deste arquivo, o `git status` e o
`git log`. Continue da primeira etapa não concluída.

**Ciclo de cada etapa**

1. Leia o código envolvido antes de editar. Os caminhos citados aqui podem ter mudado.
2. Implemente só o escopo da etapa.
3. Rode `npm run lint` e `npm run build`, aplique as migrações com `--local` e faça as
   verificações da etapa no app ou direto na API.
4. Revise o próprio diff, principalmente a checagem de sessão, role e dono do registro.
5. Atualize o CLAUDE.md e a tabela "Progresso", com o que foi e o que não foi testado.
6. Faça um commit local só com os arquivos da etapa.

**Permitido:** editar o projeto, criar migrações, usar o banco local e fazer commits locais na
branch deste plano.

**Proibido**

- `git push`, PR, merge, deploy, qualquer comando `--remote` ou alteração na conta Cloudflare.
- Comandos que descartem trabalho (`git reset --hard`, `git checkout --`, `git clean`,
  `git stash drop`) e apagar o banco local sem antes copiá-lo.
- Commitar `.dev.vars`, segredos ou `tutorial-login-google.pdf`.
- Desligar regra de lint, validação ou checagem de acesso para uma verificação passar.
- Editar uma migração já commitada: crie outra, com o próximo número.

**Quando algo falhar**

- Investigue a causa. Se três abordagens diferentes não resolverem, registre a etapa como
  "bloqueada" com o erro, sem commitar código quebrado como concluído. Siga apenas para etapas que
  não dependam dela.
- Decisão de produto não coberta aqui: escolha a opção mais restritiva e reversível e registre-a
  em "Decisões tomadas".
- Pare e avise somente se continuar exigir algo proibido, puder causar perda de dados ou se todas
  as etapas restantes dependerem de uma bloqueada.

## Regras de segurança (todas as etapas)

- A proteção real é o Worker. Guards do Angular e URLs neutras são só experiência de uso.
- Role, comunidade, papel e autoria vêm de `lerSessao()`, nunca de URL, body, header ou
  localStorage.
- Sem sessão → 401. Role errado → 403. Registro de outra pessoa ou comunidade → 404.
- Toda consulta filtra pelo dono ou pela comunidade. Trocar um id na requisição não pode dar
  acesso a dado alheio.
- Valide entradas com Zod, com lista explícita de campos, e use sempre SQL com `bind`.
- Selecione e devolva só as colunas que a tela usa. Nunca exponha hashes, `google_sub`, chaves de
  API completas ou a tabela de taxas do cartão.
- Preços, totais e transições de status são definidos no servidor.
- Nenhum endpoint permite que a pessoa altere o próprio role.

---

## Etapa 0 · Preparação

- A árvore tem trabalho não commitado de autenticação. Confira o diff, crie a branch
  `feature/perfil-e-api` a partir do estado atual e preserve esse trabalho em um commit próprio,
  antes de qualquer mudança sua.
- Confirme que lint e build passam. Falhas que já existiam: registre e corrija só se impedirem
  as próximas etapas.
- Aplique as migrações locais e carregue `seeds/contas-de-teste.sql`. Verifique se há duas
  joiners e GOMs de duas comunidades diferentes; se não, complete o seed (somente local).

**Verificação:** login por e-mail e senha funciona para ADMIN, GOM e JOINER.

## Etapa 1 · URLs sem role e acesso validado

- Troque `/gom/...`, `/joiner/...` e `/admin/...` por caminhos neutros: `/inicio`, `/cegs`,
  `/claims`, `/envios`, `/mensagens`, `/fila`, `/itens`, `/financeiro`, `/membros` (antiga
  `/gom/joiners`), `/ajustes`, `/vitrine`, `/compras`, `/extrato`, `/metricas`, `/usuarios`,
  `/configuracoes`.
- Caminho usado por mais de um role: declare uma rota por role, com `canMatch` escolhendo o
  componente.
- O `canMatch` espera o `AuthService` sair de `loading`. Sem sessão → `/login`; onboarding
  pendente → `/onboarding`; rota de outro role → a mesma tela 404 de uma rota inexistente.
- `canMatch` não roda de novo sozinho: se a sessão cair ou o role mudar com o app aberto, a tela
  precisa reagir, como o `RoleGuardPage` faz hoje.
- `/sistema`, hoje sem proteção, passa a ser só de ADMIN. `/calculadora` e `/mercari` exigem login.
- Redirecione as URLs antigas, preservando query params (`?aba=`, `?pedido=`).
- Atualize todos os links: `NAV_BY_ROLE`, `MENSAGENS_POR_ROLE`, `dashboardForRole`, templates,
  services, notificações e os `link_url` já salvos em `notifications`. O `badge()` compara
  caminhos, e `/envios` serve a dois roles: decida também pelo role.
- No Worker, crie um helper reutilizável de autorização (ex.: `exigirRole`) e use-o nas rotas
  restritas. `/api/pricing` passa a exigir sessão.

**Verificação**

- Joiner em `/fila`, `/membros`, `/usuarios` e `/sistema` vê o 404.
- `/cegs` mostra a tela certa por role, inclusive ao recarregar e ao trocar de conta.
- URLs antigas e links de notificação abrem a página nova. `/api/pricing` sem sessão → 401.

## Etapa 2 · Política de troca de @usuário (servidor)

- Uma troca a cada 30 dias (constante única). A escolha no onboarding não conta.
- O @ antigo fica reservado para a conta que o usava; ela pode voltar a ele, respeitando o prazo.
- Guarde a data da última troca e o histórico no banco. Valide em `PATCH /api/auth/perfil`, de
  modo que requisições simultâneas não burlem o prazo. O onboarding recusa @ reservado.
- Enviar o mesmo @ não conta como troca. Mudar só maiúsculas/minúsculas é livre.
- `PATCH /api/auth/onboarding` recusa contas com `onboarding_ok = 1`, senão serviria de atalho.
- Exponha à própria pessoa a data em que a próxima troca será liberada.

**Verificação:** pela API, a segunda troca no prazo é recusada, outra conta não consegue usar um @
antigo e o onboarding não pode ser repetido.

## Etapa 3 · Senha para contas Google

Objetivo: a mesma conta entra pelo Google ou por e-mail + senha.

- Depois do cadastro com Google, o onboarding tem a etapa obrigatória "crie sua senha", com
  confirmação e o medidor `getPasswordStrength`. Contas Google antigas sem senha passam só por
  essa etapa no próximo acesso.
- Exponha apenas um booleano (ex.: `temSenha`), nunca o hash.
- `POST /api/auth/senha`, sempre na conta da sessão: sem senha, aceita `{ novaSenha }`; com senha,
  exige também `senhaAtual`, com limite de tentativas por conta.
- Reaproveite `senhaNova` e `gerarHashSenha`. Ao salvar, encerre as outras sessões e mantenha a
  atual.
- Entrar com Google depois não pode apagar a senha. Preserve a proteção de `contaDoGoogle`, que
  anula a senha de contas cujo e-mail nunca foi verificado.

**Verificação:** simule no banco local uma conta Google sem senha; crie a senha, saia e entre com
e-mail + senha. Se não houver credenciais do Google no ambiente, registre que o fluxo real com o
Google não foi testado.

## Etapa 4 · Perfil, edição e bug de scroll

**API:** `GET /api/perfis/:username`, para qualquer pessoa logada. Devolva só nome, @, avatar,
capa, faves, wishlist, data de cadastro e se é o próprio perfil. Nunca e-mail, telefone, role,
status ou dados de compras. Conta suspensa, com onboarding pendente ou inexistente → o mesmo 404.
Um @ antigo leva ao perfil atual da dona.

**Página `/perfil/:username`** (sem `@` na URL), no estilo do X (antigo Twitter):

- Capa, avatar sobreposto, nome, @, faves, wishlist e "na KNODORI desde <mês/ano>". Botão "editar
  perfil" só no próprio perfil.
- A capa é um campo novo e opcional, com as validações do avatar; sem imagem, gradiente do tema.
- Carregamento, erro e "perfil não encontrado". Mobile-first, claro/escuro e os 5 temas. Não
  invente seguidores, posts nem outras funções do X.

**Edição**

- Abre sobre a página de perfil, com "salvar" no topo, em tela cheia no celular. Ao salvar, a
  página reflete os dados; se o @ mudou, a URL também. Avise antes de descartar alterações.
- Junto do @, mostre a regra dos 30 dias; dentro do prazo, desabilite o campo e informe a data.
  Peça confirmação antes de trocar.
- Indique que telefone e e-mail não aparecem no perfil público.
- `wishlistUrl` aceita só links `http(s)`, validados no servidor. Remova o "envie um arquivo", que
  salva só o nome. Links externos com `rel="noopener noreferrer"`.
- No menu do avatar, "configurações de perfil" vira "meu perfil". Remova
  `ProfileSettingsModalComponent`.
- Aparência e "alterar senha" ficam em uma área de configurações para todos os roles, acessível
  pelo próprio perfil.

**Scroll:** reproduza o bug no modal atual antes de removê-lo e encontre a causa. Verifique
`max-h-[90vh]` em vez de `dvh`, `no-scrollbar`, o header `sticky` sem z-index e o bloqueio de
scroll do `<body>` em `DialogComponent`. Se a causa estiver nele, corrija lá e confira outros
diálogos.

**Verificação**

- A resposta da API de perfis não contém campos privados.
- Recarregar `/perfil/ana.k` (com ponto) funciona no dev e no `npm run preview`.
- Em 360×640 e em desktop baixo, a edição rola até o fim, a página de trás não rola, e o scroll
  volta ao normal ao fechar ou navegar.

## Etapa 5 · Links de perfil em todo o app

- Componente compartilhado de link de perfil no chat e na fila de claims, mensagens, membros,
  envios, repasses, fila mercari, `<app-assinatura>` e usuários do admin. Não aninhe links em
  botões ou em outros links.
- Componente compartilhado de avatar: foto `data:`, foto `https:` (a do Google hoje não aparece no
  header), emoji pronto e iniciais.
- Pessoas que só existem nos mocks caem em "perfil não encontrado", sem quebrar a tela.

**Verificação:** abra um perfil a partir de cada uma dessas telas.

## Etapa 6 · Remover as cerejas

- Procure com `grep -rniE "cherry|cereja|🍒" src server seeds` e remova da interface, do código e
  dos dados de exemplo: onboarding, `PRESET_EMOJIS`, `ceg-posts.service.ts`, mocks e a cor
  `"cherry"` em `metricas-globais`. Nos mocks, use o mesmo substituto em todos os arquivos.
- Migre o id `cherry` salvo em `users.avatar_url` para `heart`.
- O logo não tem cerejas; não mexa nele.

**Verificação:** a busca não encontra nada nessas pastas; em `migrations/`, só a troca do id.

---

## Etapas 7 a 14 · Dados mockados para a API

Regra: nenhum dado restrito a um role ou a uma pessoa fica no bundle. Ele vem do D1, pela API, com
sessão e role validados.

| Etapa | Domínio                                                                          |
| ----- | -------------------------------------------------------------------------------- |
| 7     | Admin: usuários, moderação, métricas, logs e chaves de API                       |
| 8     | Comunidade, equipe e membros                                                     |
| 9     | CEGs (a leitura já existe em `GET /api/cegs`), itens, banco de itens e novidades |
| 10    | Comprovantes e claims                                                            |
| 11    | Pedidos mercari, caixas e repasses                                               |
| 12    | Envios                                                                           |
| 13    | Financeiro, cobranças e extrato                                                  |
| 14    | Mensagens e notificações                                                         |

**Em cada uma**

- Migre de ponta a ponta: leitura, escrita, tela e remoção do mock. Use as tabelas da migração
  0001, conferindo o schema antes. Organize as rotas por domínio em `server/`.
- Mova os dados de exemplo para `seeds/` e apague os arrays do cliente, inclusive os de `data` em
  `app.routes.ts`. Tipos e helpers puros continuam em `lib/`.
- Mantenha a interface pública dos services quando possível. Trate carregamento, vazio e erro, e
  desfaça a atualização otimista se a API falhar.
- Se outro domínio ainda mockado depender do que saiu, adapte-o sem devolver dados ao bundle e
  registre a pendência.
- Operações concorrentes (fila de claims, reserva de item, repasse) são atômicas no banco.
- Grave a autoria na tabela `auditoria` quando a ação altera dados.

**Acesso**

- JOINER: só os próprios pedidos, claims, envios, pagamentos, mensagens e notificações, e as CEGs
  das comunidades em que participa. Nunca o contato de outra joiner.
- GOM: só a própria comunidade (`comunidadeId` da sessão). Ações exclusivas da dona verificam
  `papel`.
- ADMIN: rotas de administração. Troca de role exige a senha da própria admin, conferida no
  servidor, com limite de tentativas. Conta admin sem senha precisa criá-la antes.

**Particularidades**

- Comprovantes: use um binding R2 com a simulação local do `wrangler dev`, com upload e download
  pelo Worker e acesso conferido por registro. Limite de 25 MB por arquivo; valide o tipo no
  servidor pelo conteúdo. Não crie o bucket real: registre em "Pendências para a Carol" que ele é
  necessário antes do deploy.
- Chat de claims: consulta periódica à API. O tempo real via Durable Object (`docs/claims.md`)
  fica fora deste plano.
- Métricas e logs sem fonte real: mostre estado vazio, sem números inventados.

**Verificação de cada domínio**

- Chamando a API direto, com duas joiners e GOMs de duas comunidades: sem sessão → 401; role
  errado → 403; id alheio → 404, na leitura e na escrita.
- O fluxo principal funciona na tela e continua lá depois de recarregar.
- Após `npm run build`, nomes e ids dos mocks do domínio não aparecem em `dist/`.

## Etapa 15 · Revisão final

- Liste todas as rotas `/api` com o role exigido e o filtro de dono aplicado; corrija lacunas.
- Repita as verificações das etapas 1 a 6 e percorra o app com os três roles, no celular e no
  desktop.
- Aplique todas as migrações em um banco local novo, sem apagar o atual.
- Confira se o CLAUDE.md descreve o estado final.
- Entregue um resumo: o que mudou, o que foi testado, o que não foi, bloqueios, decisões tomadas e
  o que a Carol precisa fazer antes do deploy (bucket R2, migrações remotas, segredos).

---

## Progresso

Situação: pendente · em andamento · concluída · bloqueada

| Etapa                         | Situação  | Commit           | Testado / não testado                                                                                                                                                                                                                                                                                                                                     |
| ----------------------------- | --------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0 · Preparação                | concluída | 62dfb62, c7295df | Testado: lint, build, migrações locais, login por API dos 3 roles e das 2 comunidades. Backup do banco local feito antes.                                                                                                                                                                                                                                 |
| 1 · URLs e acesso             | concluída | c30fdf4          | Testado no Chrome (build de produção + Worker local): 404 por role, tela certa por role, recarregar, troca de conta, URLs antigas com query, notificações, /api/pricing sem sessão. Não testado aqui: role alterado no servidor com o app aberto (conferido na etapa 7).                                                                                  |
| 2 · Política de @             | concluída | 2a6053e          | Testado pela API: segunda troca no prazo, 6 trocas simultâneas (só 1 passa), @ antigo reservado (perfil e onboarding), volta ao @ antigo, maiúsculas livres, onboarding não repete.                                                                                                                                                                       |
| 3 · Senha Google              | concluída | 634187f          | Testado: API (senha simultânea, limite, sessões derrubadas), tela completa com conta só-Google simulada, e o callback do Google com o servidor do Google simulado (senha mantida ao voltar pelo Google; anulada se o e-mail nunca foi verificado). Não testado: login real com o Google, que exige uma pessoa.                                            |
| 4 · Perfil e scroll           | concluída | b076225          | Testado: campos exatos da API, 404 iguais, wishlist/capa inválidas, edição em 360×640 e 1280×480, voltar com alterações, @ antigo, /perfil/ana.k no ng serve e no build, 10 combinações de tema. Não testado: iPhone/Safari real.                                                                                                                         |
| 5 · Links de perfil           | concluída | 68a610c          | Testado: link abre o perfil no chat e na fila de claims, mensagens, membros, envios, repasses/CEGs, fila mercari, assinatura, usuários do admin e super admin; nenhum link dentro de botão ou de outro link; foto https no header.                                                                                                                        |
| 6 · Cerejas                   | concluída | b0f0a1b          | Testado: busca vazia em src, server e seeds; migração troca o id salvo cherry por heart; dist sem cerejas; lint e build.                                                                                                                                                                                                                                  |
| 7 · Admin                     | concluída | 9dc568e          | Testado: 401/403/404 em todas as rotas, pedido e decisão simultâneos (só um vale), banimento derruba a sessão, senha errada e limite na troca de role, telas do admin; role mudado e sessão revogada com o app aberto (pendência da etapa 1).                                                                                                             |
| 8 · Comunidade                | concluída | 7c291e6          | Testado: 401/403/404 em todas as rotas, isolamento entre as 2 comunidades, ações só da dona, remoção derruba a sessão, taxas por comunidade no preço, telas de membros, ajustes e taxas no celular com persistência. Não testado: aceite de convite com o Google real.                                                                                    |
| 9 · CEGs e itens              | concluída | 2969d2b          | Testado: 88 checagens de API (401/403/404 nas 2 comunidades, códigos únicos com criações simultâneas, mesmo item do banco disputado por 3 CEGs, pagamentos simultâneos) e fluxo na tela com persistência.                                                                                                                                                 |
| 10 · Comprovantes e claims    | concluída | 2969d2b          | Testado: 58 checagens de API (corrida de claims de 3 joiners, decisões simultâneas, privacidade, tipo e tamanho de arquivo, download por outra joiner e outra GOM, cron) e fluxo ao vivo com GOM no computador e joiner no celular. Não testado: bucket R2 real.                                                                                          |
| 11 · Mercari e repasses       | concluída | eb04a54          | Testado: 115 checagens de API (401/403/404 nas 2 comunidades, preço forjado, link e arquivo inválidos, caixas/fechamentos/cobranças/repasses simultâneos, rateio no centavo) e o fluxo na tela (calculadora no celular, fila, compra com proof, repasse). Não testado: bucket R2 real.                                                                    |
| 12 · Envios                   | concluída | 5255cb2          | Testado: 80 checagens de API (401/403/404 nas 2 comunidades, todas as transições fora de ordem, pedidos e avaliações simultâneos, retirada, cancelamento) e o ciclo inteiro na tela, com joiner no celular e GOM no computador. Não testado: bucket R2 real.                                                                                              |
| 13 · Financeiro               | concluída | b26cf39          | Testado: 30 checagens de API (401/403/404, duas comunidades, débito de outra joiner, cobrança dupla simultânea, totais iguais aos do banco) e na tela: extrato no celular, cobrança e liberação de pagamento com comunicado no computador. Não testado: abrir o WhatsApp de verdade (só o link foi conferido).                                            |
| 14 · Mensagens e notificações | concluída | 150d655          | Testado: 54 checagens de API (401/403/404 nas 2 comunidades, imagens, primeira mensagem simultânea, leitura pela equipe, saída da comunidade, notificações por pessoa e por role, lembretes do cron uma única vez) e a conversa ao vivo na tela entre joiner no celular e GOM no computador. Não testado: bucket R2 real e som/vibração em aparelho real. |
| 15 · Revisão final            | concluída | 8bfe9a2          | Testado: 88 rotas (301 checagens de 401/403/404), regressão da API das etapas 1 a 14, 64 telas (3 roles, celular e desktop), migrações 0001 a 0007 e seeds em um banco novo. Corrigido: /sistema rolava para o lado no celular e o menu lateral não aparecia ao lado no desktop. Não testado: login real com o Google, bucket R2 real, iPhone/Safari.     |

### Decisões tomadas

- Etapa 1: `/api/pricing` no cliente usava `environment.api_url` (outro servidor, sem o cookie da sessão). Passou a chamar o próprio Worker, já que a rota agora exige login. Os arquivos de `environments` ficaram sem uso, mas não foram apagados.
- Etapa 1: sem sessão, um caminho que existe leva a `/login` e um inexistente mostra o 404.
- Etapa 1: conta com cadastro incompleto recebe 403 em toda rota de dados.
- Etapa 1: um 403 da API faz o app reler a sessão; se o role mudou, a tela reage na hora.
- Etapa 2: se o @ é recusado, nenhum outro campo enviado junto é salvo.
- Etapa 2: `PATCH /api/auth/perfil` recusa contas que ainda não concluíram o onboarding.
- Etapa 4: a causa do bug de scroll estava em três pontos: o foco não entrava no diálogo (teclado não rolava), o cabeçalho `sticky` não tinha z-index (a foto passava por cima) e `90vh` ignorava a barra do navegador no celular. Corrigido em `DialogComponent` e em todos os diálogos.
- Etapa 4: aparência e senha ficam em `/preferencias`, porque `/configuracoes` já é a página do admin.
- Etapa 4: wishlists antigas que eram só nome de arquivo foram apagadas pela migração 0005 (não abriam nada).
- Etapa 4: a capa fica em tabela própria (`perfil_capas`), para não passar do limite de 2 MB por linha do D1.
- Etapa 7: ao virar GOM, quem não tem equipe ganha uma comunidade própria como dona; ao deixar de ser GOM, admin de comunidade sai da equipe e a comunidade de uma dona é mantida.
- Etapa 7: contas de admin não podem ser rebaixadas, suspensas nem editadas por outra admin pela API.
- Etapa 7: chaves de API ficaram só para consulta (rótulo e prefixo). O botão de regenerar saiu, porque nada no app usa essas chaves ainda.
- Etapa 7: suporte, pedidos de acesso GOM e logs não têm tabela nem origem: as seções ficam vazias.
- Etapa 8: 'inadimplente' é quem tem algum débito em aberto há mais de 15 dias; com débito mais novo, 'pendente'.
- Etapa 8: remover uma admin da comunidade tira o role GOM (volta a JOINER) e encerra as sessões dela.
- Etapa 8: as taxas são editadas por toda a equipe (dona e admins), como a tela já permitia.
- Etapas 9 e 10 em um commit só: inventário, claims e comprovantes usam o mesmo serviço e as mesmas tabelas, e separar deixaria o app quebrado no meio.
- Etapa 9: o status de uma caixa mercari só muda pelas ações da fila (o select da CEG fica travado e a API recusa).
- Etapa 10: valor de item já pago não muda, item abandonado não pode ser marcado como pago, e o pagamento não volta para pendente se o item já está em um envio.
- Etapa 10: no celular o painel 'meus claims' ficava escondido e não havia como enviar o comprovante; a faixa de claims ganhou o botão 'pagar'.
- Etapa 10: avisos de abertura saem do Cron Trigger do próprio Worker (a cada minuto) e das leituras, cada um uma vez.
- Etapa 11: o preço do pedido é recalculado no servidor com as taxas da comunidade; a tela só mostra os valores finais, sem os percentuais do cartão (que estavam no bundle).
- Etapa 11: a joiner destinatária do repasse é achada pelo @ exato, só dentro da mesma comunidade. O código de cadastro (KN-…) não aparecia em nenhuma tela, então ninguém tinha como informá-lo.
- Etapa 11: a página /mercari era só demonstração, com pedidos inventados. Saiu, e o endereço leva para /calculadora.
- Etapa 11: item em um envio, ou ainda não pago, não pode ser repassado; os centavos que sobram no rateio do frete vão para as primeiras joiners da caixa.
- Etapa 11: 'confirmar pagamento' no painel e no financeiro passou a pedir o comprovante, como na fila (antes o clique não fazia nada).
- Etapa 11: 'minhas CEGs' inclui também as CEGs em que a joiner tem claim confirmado (as notificações já levavam para lá).
- Etapa 12: item com repasse em análise não aparece como pronto para envio, e cada envio leva itens de uma comunidade só.
- Etapa 12: cancelar apaga o envio (os itens voltam para prontos) e o cancelamento fica na auditoria, com quem fez.
- Etapa 13: o envio falso pela API do WhatsApp saiu. A GOM abre a mensagem pronta no próprio WhatsApp, e a cobrança fica registrada e avisada no app.
- Etapa 13: o "lucro estimado" (12% inventados) e as parcelas de cartão fictícias do extrato saíram; as telas só mostram valores somados dos registros.
- Etapa 13: a mesma joiner não pode ser cobrada duas vezes no mesmo minuto (evita clique duplo e duas pessoas da equipe ao mesmo tempo).
- Etapa 13: o texto do comunicado de "liberar pagamento" vira o aviso de pagamento confirmado.
- Etapa 14: a conversa é sempre da joiner com a dona; a equipe inteira lê e responde por ela, e a leitura de uma vale para todas.
- Etapa 14: joiner que saiu da comunidade continua lendo a conversa, mas nenhum dos lados escreve mais.
- Etapa 14: há um só aviso não lido por conversa (o novo substitui o anterior), e a central mostra as 300 notificações mais recentes.
- Etapa 14: mensagens não entram na auditoria (a tabela não tem essa área); quem escreveu fica gravado na própria mensagem.

### Depois do plano: entrada, senha, push e WhatsApp

- Entrada: o código sozinho não dá acesso. A equipe (dona e admins) aprova cada pedido, e só a dona troca o código. Quem foi recusada pode pedir de novo.
- Senha: o link vale 1 hora e uma vez; redefinir encerra todas as sessões da conta.
- Push: vale por aparelho e termina junto com a sessão. O conteúdo é o mesmo da notificação do app.
- WhatsApp: a joiner começa sem receber no privado e ativa em preferências. Quem não ativou recebe só a notificação do app, inclusive na cobrança individual.
- WhatsApp: os grupos não aceitam envio automático; o app gera um texto sem nomes nem valores e a GOM escolhe o grupo.
- Chat em grupo: já existia, um por CEG e só nos claims, para a equipe e as joiners da comunidade.

### Pendências para a Carol

- Etapa 10: criar o bucket R2 'knodori-arquivos' antes do deploy (npx wrangler r2 bucket create knodori-arquivos). Sem ele o deploy falha, porque o wrangler.jsonc já declara o binding ARQUIVOS.
- Etapa 10: o wrangler.jsonc passou a ter um Cron Trigger (a cada minuto), que é criado junto com o deploy.
- E-mail, push e WhatsApp: criar as contas e cadastrar as chaves (docs/como-testar.pdf, anexo A).
- Tempo real (Durable Object) não foi feito: chats e notificações usam consulta periódica.
- Confirmar o e-mail no cadastro ainda não existe (recuperar a senha confirma).
- Fazer um login real com o Google e um aceite de convite de admin (não dá para testar sem uma pessoa).
- Os arquivos src/environments/ não são mais usados e podem ser apagados (tirando também o fileReplacements do angular.json).
- O banco ainda aceita comprovante de até 500 MB na checagem da tabela; quem limita a 25 MB é o servidor.
- Antes do deploy, nesta ordem: criar o bucket R2; cadastrar GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET com npx wrangler secret put; cadastrar o endereço de produção (/api/auth/google/callback) no Google Cloud Console; aplicar as migrações com npx wrangler d1 migrations apply knodori-db --remote. Nunca rodar os seeds com --remote. Depois, criar a primeira conta de admin direto no banco (não há tela para isso).
