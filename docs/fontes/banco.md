Este documento explica onde ficam os dados da KNODORI, como mexer neles sem risco, o que os protege e o que falta para a LGPD. A parte legal é um ponto de partida: valide com um escritório de advocacia. Isso ficou mais urgente: já há mais de uma comunidade usando, e não há idade mínima.

**Em resumo**

- Os dados ficam na Cloudflare: textos e números no **D1** (banco), imagens e PDFs no **R2** (arquivos).
- No dia a dia, mude os dados **pelo app**. Ele confere as regras, avisa as pessoas e registra quem fez.
- Mexa direto no banco só em exceções, sempre com uma cópia antes.
- A proteção técnica é boa. Para a LGPD, o app já tem aceite, cópia dos dados e exclusão; **falta a revisão jurídica** (seção 5.4).

## 1. Como o banco funciona

### 1.1 Dois bancos separados

| | Local | Produção |
| --- | --- | --- |
| Onde fica | No seu computador, em `.wrangler/state` | Na Cloudflare, com o nome `knodori-db` |
| Para que serve | Testar | O site publicado |
| Nos comandos | `--local` | `--remote` |
| Se estragar | Rode `npm run mocks:limpar` | Afeta pessoas reais |

> Antes de apertar Enter, confira se o comando tem `--local` ou `--remote`.

### 1.2 O que cada grupo de tabelas guarda

| Assunto | Tabelas principais |
| --- | --- |
| Contas | `users`, `sessoes`, `senha_tokens`, `username_historico`, `perfil_capas`, `aceites` (termos), `tutoriais` |
| Comunidades | `comunidades`, `comunidade_membros` (equipe), `comunidade_joiners`, `comunidade_pedidos` (entrada), `comunidade_cadastros` (comunidades novas), `config_taxas`, `config_markup_itens`, `config_atraso`, `mensagens_prontas` |
| CEGs e claims | `cegs`, `ceg_items`, `itens_banco`, `item_fotos`, `ceg_imagens`, `ceg_schedules`, `claims`, `claim_mensagens`, `ceg_posts` |
| Mercari | `pedidos_mercari`, `pedido_mercari_itens`, `pedido_mercari_proofs` |
| Pagamentos | `comprovantes`, `ceg_cobrancas` e `ceg_cobranca_joiners` (frete e taxas), `multas_atraso`, `cobrancas`, `repasses` |
| Envios e feedbacks | `envios`, `envio_itens`, `envio_eventos`, `feedbacks` |
| Conversas e avisos | `conversas`, `mensagens`, `mensagem_imagens`, `suporte_mensagens`, `suporte_imagens`, `notifications`, `push_subscriptions` |
| dori.club | `anuncios`, `anuncio_itens`, `anuncio_fotos`, `anuncio_interesses` |
| Controle | `auditoria`, `moderacao_solicitacoes`, `tentativas_login`, `d1_migrations` |

As visões `vw_compras` e `vw_debitos` somam compras e dívidas, e `vw_atrasos` calcula a taxa de atraso. Não guardam nada: calculam na hora.

Algumas tabelas ficaram de versões antigas ou esperam uma função futura, como `ceg_pagamentos`, `caixa_cobrancas`, `envio_feedbacks`, `ceg_importacao` e `mercari_wishlist`. Não apague: parte delas ainda guarda histórico.

Valores em reais ficam em **centavos**: `4590` é R$ 45,90.

### 1.3 Como várias comunidades convivem

Todas usam o mesmo banco. Cada CEG, pedido e envio guarda o `comunidade_id`, e o servidor só devolve o que é da comunidade que a pessoa está usando. Ele descobre a comunidade pela sessão, nunca pelo que o navegador informa.

A mesma conta pode estar em várias comunidades, com um papel em cada uma: `comunidade_membros` diz quem é da equipe, e `comunidade_joiners`, quem é joiner. Cada equipe vê apenas as compras feitas na própria comunidade.

A exceção é o **dori.club**. Anúncios, perfis públicos e a lista de comunidades são da plataforma inteira. Um anúncio de repasse aponta para o item comprado na comunidade.

`users.push_desligados` guarda, em uma lista, os assuntos que a conta não quer receber como push. Vazia, ela recebe todos.

## 2. Mudar a estrutura (migrações)

As tabelas são criadas pelos arquivos da pasta `migrations`, em ordem numérica. O banco anota em `d1_migrations` quais já rodaram, então repetir o comando é seguro.

**Exemplo: criar um campo para o TikTok da comunidade**

1. Crie o próximo arquivo, como `migrations/0051_tiktok_da_comunidade.sql`:

   ```
   ALTER TABLE comunidades ADD COLUMN tiktok TEXT;
   ```

2. Aplique no banco local e teste o app:

   ```
   npx wrangler d1 migrations apply knodori-db --local
   ```

3. Faça a cópia de segurança (seção 3.4), aplique em produção e só então publique o código que usa o campo:

   ```
   npx wrangler d1 migrations apply knodori-db --remote
   npm run deploy
   ```

**Regras**

- Nunca edite uma migração que já foi aplicada. Crie outra.
- Se a coluna guardar um dado pessoal, inclua também na cópia dos dados e na exclusão da conta (`server/privacidade.ts`).
- Evite apagar colunas ou tabelas. Se precisar, faça em uma publicação depois da que parou de usá-las.

## 3. Gerenciar os dados

### 3.1 O que fazer pelo app

| Para | Onde |
| --- | --- |
| Aprovar uma comunidade | administração › contas |
| Suspender uma conta ou mudar o acesso | administração › contas |
| Tirar alguém da comunidade | a equipe pede em joiners, a administração aprova |
| Sair de uma comunidade | a própria pessoa, em comunidades, no dori.club |
| Corrigir status de pedido, claim ou envio | telas da equipe |
| Mudar taxas, equipe, chave Pix ou mensagens | ajustes da comunidade |
| Ocultar um anúncio | administração › dori.club › joiner shop |

Mudar status ou pagamento direto no banco pula as regras: ninguém é avisado, e as contas podem deixar de bater.

### 3.2 Consultar

Há dois caminhos:

- **Painel:** em [dash.cloudflare.com](https://dash.cloudflare.com), abra o banco D1 `knodori-db` e use o console.
- **Terminal:** `npx wrangler d1 execute knodori-db --remote --command "…"`

Consultas úteis:

```
-- achar uma pessoa
SELECT id, nome, username, email, role, status FROM users WHERE email = 'pessoa@exemplo.com';

-- comunidades, com o total de joiners e de CEGs
SELECT c.nome AS comunidade, u.username AS responsavel,
       (SELECT COUNT(*) FROM comunidade_joiners j WHERE j.comunidade_id = c.id) AS joiners,
       (SELECT COUNT(*) FROM cegs g WHERE g.comunidade_id = c.id) AS cegs
  FROM comunidades c JOIN users u ON u.id = c.gom_id;

-- últimas ações registradas
SELECT em, area, texto FROM auditoria ORDER BY em DESC LIMIT 20;
```

`SELECT` só lê e não muda nada.

### 3.3 Corrigir um dado

Exemplo: alguém perdeu o acesso ao e-mail antigo.

1. Faça a cópia de segurança (3.4).
2. Rode o `SELECT` e confira que volta **uma linha só**. Anote o `id`.
3. Faça a mudança usando o `id`. O e-mail precisa estar em minúsculas:

   ```
   UPDATE users SET email = 'novo@exemplo.com', email_verificado = 0 WHERE id = 'ID-DA-CONTA';
   ```

4. Repita o `SELECT` para conferir.

> Um `UPDATE` ou `DELETE` sem `WHERE` muda **todas** as linhas da tabela.

Antes de trocar um e-mail, confirme que a conta é mesmo de quem está pedindo. Quem controla o e-mail controla a conta. Se a pessoa entra pelo Google, esse acesso continua ligado à conta do Google antiga.

### 3.4 Cópias de segurança

**Arquivo seu.** Faça antes de cada publicação que tenha migração e uma vez por semana:

```
npx wrangler d1 export knodori-db --remote --output ../backup-knodori.sql
```

O arquivo tem dados pessoais de todo mundo. Guarde em um lugar protegido, fora do projeto, nunca envie por mensagem e apague os antigos. Se um dia voltar uma cópia, aplique depois as migrações que vieram após ela.

**Voltar no tempo.** O D1 permite voltar o banco a qualquer minuto dos últimos 30 dias no plano pago, ou 7 dias no gratuito:

```
npx wrangler d1 time-travel info knodori-db
npx wrangler d1 time-travel restore knodori-db --timestamp=2026-12-28T15:00:00Z
```

O horário é o de Londres (UTC): some 3 horas ao de Brasília. O `restore` **substitui o banco inteiro**, e tudo o que foi feito depois daquele minuto se perde. Anote o código (bookmark) que ele mostra, porque é com ele que se desfaz a volta.

Essas cópias **não incluem os arquivos do R2**. Um comprovante apagado de lá não volta.

## 4. Os dados estão seguros?

### 4.1 O que já protege

| Risco | Proteção |
| --- | --- |
| Alguém copiar o banco e ler as senhas | Senhas guardadas só como hash (PBKDF2 com sal) |
| Roubo de sessão | O navegador guarda um cookie que os scripts da página não leem; o banco guarda só o hash dele |
| Adivinhar a senha | Bloqueio de 15 minutos após 5 erros na mesma conta e no mesmo endereço de internet, 20 erros no mesmo endereço ou 50 na mesma conta |
| Tomar uma conta trocando o e-mail dela | A administração precisa digitar a própria senha para trocar o e-mail de uma conta, e o endereço antigo recebe um aviso |
| Encher a equipe de mensagens | Há um limite de mensagens, claims e pedidos por conta em poucos minutos |
| Ver dados de outra comunidade | O servidor confere a sessão, o papel e de quem é o registro em cada pedido |
| Abrir comprovante alheio | Arquivos privados, com conferência a cada download |
| Foto revelar onde a pessoa mora | Os metadados, como a localização, são removidos de toda imagem enviada: chats, comprovantes, itens, feedbacks, anúncios, foto de perfil e capa |
| Foto de perfil rastrear quem a vê | Só vale imagem enviada, avatar do app ou a foto da conta Google, nunca o endereço de outro site |
| Comandos maliciosos nos campos (SQL injection) | Os valores nunca são colados dentro do comando SQL |
| Disputa entre dois cliques | A mudança de status é conferida no momento de gravar |
| Interceptação ou acesso ao disco | A Cloudflare criptografa os dados guardados e em trânsito |

Dados de cartão não passam pelo app: o pagamento é feito por fora, e só o comprovante é enviado.

### 4.2 O que depende de você

1. **Ative a verificação em duas etapas** na Cloudflare, no GitHub, no Google Cloud, na Resend e na Meta. Quem entra na sua Cloudflare tem o banco inteiro: é o maior risco hoje.
2. Não coloque chaves no código nem as mande por mensagem. Se uma vazar, gere outra.
3. Tenha poucas contas de administração, com senha exclusiva.
4. Não use dados reais nos testes. Para isso existem os mocks.

### 4.3 Limites conhecidos

- O e-mail não é confirmado no cadastro com senha. Com o Google, já vem confirmado. A administração vê essa diferença ao aprovar uma comunidade.
- A logo de uma comunidade é pública para quem tiver o link, porque o celular a busca com o app fechado.
- Não há segunda etapa no login do app.
- Endereços, telefones e mensagens ficam legíveis para quem tem acesso à sua Cloudflare.
- O app não passou por um teste de invasão independente.

## 5. LGPD

### 5.1 Que dados pessoais existem

| Dado | Para que serve | Quem vê |
| --- | --- | --- |
| Nome, @, foto e capa | Identificar a pessoa | Qualquer conta da plataforma, mesmo com o perfil privado |
| Resto do perfil, como bio e faves | Apresentar a pessoa | Qualquer conta, inclusive pela tela social. Com o perfil privado, só a equipe das comunidades em que é joiner |
| Itens e atividades | Mostrar o que a pessoa tem na comunidade | Itens, quem é da mesma comunidade; atividades, valores e pagamentos, só a pessoa e a equipe |
| E-mail | Entrar e recuperar a senha | A própria pessoa, a administração e, no caso da equipe, a comunidade |
| Data de nascimento | Avisar a equipe sobre quem tem até 16 anos | A data, só a própria pessoa; a idade, a equipe da comunidade e a administração |
| Telefone | Contato, frete e aviso no WhatsApp | A própria pessoa e a equipe. **Qualquer conta**, se a pessoa ligar “mostrar meu telefone” |
| Endereço | Envio nacional | A própria pessoa e a equipe que envia |
| Comprovantes | Provar o pagamento; podem mostrar banco e parte do CPF | A própria pessoa e a equipe |
| Mensagens | Atendimento e claims | Quem participa da conversa ou da comunidade |
| Suporte | Problemas com a plataforma | A própria pessoa e a administração |
| Anúncios | Venda no joiner shop | Qualquer conta da plataforma |
| Comunidades | Lista do dori.club | Qualquer conta: nome, logo, Instagram, total de joiners e o @ de quem é responsável, se o perfil não for privado |
| Contato deixado em “tenho interesse” | Combinar a venda | Quem deixou e quem anunciou |
| Endereço de internet e navegador | Segurança da sessão | Só quem acessa o banco |

### 5.2 Quem responde pelo quê

Na LGPD, a **controladora** decide como os dados são usados, e a **operadora** trata os dados em nome dela. Uma divisão provável, a confirmar na revisão jurídica:

- **Você, como plataforma,** é controladora dos dados da conta: login, perfil e segurança.
- **Cada comunidade** é controladora do que usa para vender: pedidos, endereços e pagamentos de joiners. Nessa parte, a plataforma é operadora.
- **O dori.club** não tem comunidade no meio. Os dados dos anúncios ficam sob a responsabilidade da plataforma, mesmo que a venda aconteça por fora.
- **Cloudflare, Google, Resend e Meta** são fornecedores que recebem parte dos dados.

Por isso, quem cadastra uma comunidade aceita um termo no app antes de abri-la, com o compromisso de usar os dados só para as CEGs.

**Por que você pode tratar esses dados.** Cada uso precisa de uma base legal. As mais prováveis aqui são a execução do contrato (compra, pagamento e envio), o legítimo interesse (segurança) e o consentimento (aviso no WhatsApp e telefone visível, que já começam desligados).

### 5.3 Quando alguém pede os próprios dados

A pessoa pode pedir confirmação, acesso, correção e eliminação, sem custo. A declaração completa de acesso deve sair em **até 15 dias**.

Quase tudo a própria pessoa resolve em **preferências › privacidade e dados**:

- **“baixar meus dados”** gera um arquivo com o que o app guarda sobre a conta. Mensagens recebidas, pedidos de moderação e registros da equipe ficam de fora, porque envolvem outras pessoas. Se a pessoa pedir esses, responda pelo contato.
- **“excluir minha conta”** pede a senha e marca a exclusão para **30 dias depois**. Até lá a conta funciona normalmente, e dá para cancelar. No fim do prazo, o app apaga nome, @, e-mail, telefone, endereços, fotos, acessos, anúncios e o texto das mensagens enviadas. Isso não dá para desfazer.

O pedido só é aceito sem pagamento, entrega, repasse ou análise em aberto. Uma pendência que surja nos 30 dias segura a exclusão. Compras pagas e comprovantes continuam, ligados a uma conta sem nome, para a comunidade não perder o histórico.

**Fica para você resolver à parte:**

- quem é responsável por uma comunidade e a administração da plataforma, que não se excluem pelo app;
- comprovantes, que podem mostrar nome e banco na própria imagem;
- suas cópias de segurança, que ainda têm os dados antigos;
- textos de outras pessoas que citam quem saiu.

> Não exclua contas direto no banco. O app limpa muitas tabelas de uma vez e confere as pendências.

### 5.4 O que já existe e o que falta

**Pronto no app:** páginas de termos, política de privacidade e termo para GOMs; responsável, contato e prazo de guarda preenchidos; aceite obrigatório, com data e versão; data de nascimento obrigatória; cópia dos dados e exclusão da conta em 30 dias; escolha de perfil privado e de telefone visível.

| Falta | Quem resolve | Prioridade |
| --- | --- | --- |
| Revisar os três textos e o prazo de guarda de 5 anos | Advocacia | Agora |
| Dizer o que é preciso para aceitar menores de idade (5.5) | Advocacia | Agora |
| Prazo para apagar endereços e comprovantes antigos | Você e a advocacia; depois dá para automatizar | Logo depois |
| Contratos e transferência internacional com os fornecedores | Advocacia | Logo depois |

Quando um texto mudar de um jeito que afete as pessoas, troque a data em `VERSOES`, no arquivo `src/app/lib/legal.ts`: o app pede o aceite de novo a todo mundo.

### 5.5 Menores de idade

O ECA Digital (Lei 15.211/2025) vale desde 17 de março de 2026, para serviços voltados a crianças e adolescentes ou de **acesso provável** por eles. Em redes sociais, contas de até 16 anos precisam estar vinculadas às de um responsável, e a autodeclaração de idade não basta quando a lei exige verificação.

A KNODORI tem perfis, chat, compras e, com o dori.club, uma lista pública de pessoas e anúncios. **Este é o ponto que mais precisa de revisão jurídica**, por causa de como o app funciona hoje:

- não há idade mínima, por decisão da plataforma;
- a data de nascimento é obrigatória, mas é uma autodeclaração: o app não confere documento;
- a equipe da comunidade recebe um aviso quando a pessoa tem 16 anos ou menos, e nada é bloqueado;
- menores aparecem na tela social, se o perfil for público, e podem anunciar e mostrar o telefone para toda a plataforma;
- não há vínculo com a conta de um responsável legal.

Pergunte se a KNODORI se enquadra na lei, se isso pode continuar assim e o que precisa mudar.

### 5.6 Se houver um vazamento

1. **Contenha:** troque as senhas e chaves afetadas e desconecte todo mundo com `DELETE FROM sessoes;`
2. **Registre:** o que houve, quando, quais dados e quantas pessoas.
3. **Avalie:** se houver risco relevante, avise a **ANPD e as pessoas afetadas em até 3 dias úteis** depois de saber que dados pessoais foram atingidos. Empresas pequenas podem ter prazo maior: confirme na revisão jurídica.
4. **Corrija** a causa e guarde o registro.

## 6. Rotina sugerida

| Quando | O quê |
| --- | --- |
| Antes de publicar | Cópia do banco, migrações, deploy |
| Toda semana | Cópia do banco; pedidos de comunidade e de moderação; suporte |
| Todo mês | Quem tem acesso à Cloudflare e quem é da administração; apagar cópias antigas |
| O quanto antes | Itens marcados “agora” na seção 5.4 |

## Fontes

Consultadas em 28 de dezembro de 2026.

- D1: [segurança](https://developers.cloudflare.com/d1/reference/data-security/) e [voltar no tempo](https://developers.cloudflare.com/d1/reference/time-travel/)
- LGPD: [texto da lei](https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/L13709compilado.htm) e [direitos dos titulares, ANPD](https://www.gov.br/anpd/pt-br/assuntos/titular-de-dados-1/direito-dos-titulares)
- Incidentes: [análise do regulamento da ANPD](https://www.machadomeyer.com.br/inteligencia-juridica/direito-digital-e-protecao-de-dados/anpd-publica-regulamento-de-comunicacao-de-incidente-de-seguranca)
- Transferência internacional: [Resolução 19/2024](https://www.in.gov.br/en/web/dou/-/resolucao-cd/anpd-n-19-de-23-de-agosto-de-2024-580095396)
- ECA Digital: [texto da lei](https://www2.camara.leg.br/legin/fed/lei/2025/lei-15211-17-setembro-2025-797997-normaatualizada-pl.pdf) e [resumo do Senado](https://www12.senado.leg.br/noticias/materias/2026/03/17/eca-digital-para-protecao-on-line-de-criancas-e-adolescentes-entra-em-vigor)
