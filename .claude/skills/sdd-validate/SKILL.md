---
name: sdd-validate
description: Verifica se a KNODORI está pronta para lançar depois de uma alteração e devolve a lista do que precisa ser mexido antes. Uso - /sdd-validate <ponto foco> ou /sdd-validate all para o projeto completo.
argument-hint: "<ponto foco da validação> | all"
disable-model-invocation: true
allowed-tools: Read, Grep, Glob, Bash(node .claude/skills/sdd-validate/scripts/banco-local.mjs), Bash(node .claude/skills/sdd-validate/scripts/banco-producao.mjs), Bash(npx ng build), Bash(npx tsc -p tsconfig.worker.json --noEmit), Bash(npx eslint .), Bash(npm audit --omit=dev), Bash(git status *), Bash(git diff *), Bash(git log *)
---

# Validação para lançamento

Pedido: **$ARGUMENTS**

- `all`: valide o projeto completo.
- Qualquer outro texto é o ponto foco: valide-o a fundo, com tudo o que ele toca.
- Vazio: pergunte qual é o foco, sugerindo as áreas alteradas no `git status`, e pare.

O resultado é um relatório. **Não corrija, não faça commit, não aplique migração e não publique**:
quem decide é a pessoa, depois de ler. Em produção, só leitura. Nunca mostre valores do `.dev.vars`,
de chaves ou dados pessoais.

## 1. Verificações automáticas

Rode sempre, com qualquer foco, todas ao mesmo tempo em uma única rodada de chamadas:

| Comando                                                       | O que prova                                                                                                           |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `npx ng build`                                                | o app compila para produção                                                                                           |
| `npx tsc -p tsconfig.worker.json --noEmit`                    | tipos do Worker (o build do Angular não os confere)                                                                   |
| `npx eslint .`                                                | lint, também cobrado no PR                                                                                            |
| `npm audit --omit=dev`                                        | falhas conhecidas nas dependências                                                                                    |
| `node .claude/skills/sdd-validate/scripts/banco-local.mjs`    | migrações do zero, fluxos completos pela API e integridade, em um banco temporário                                    |
| `node .claude/skills/sdd-validate/scripts/banco-producao.mjs` | migrações, estrutura, admin, contas de exemplo, bucket e chaves em produção (só leitura; precisa de `wrangler login`) |
| `git status --short` e `git log -5 --format="%h %cI %s"`      | o que ainda não foi commitado, para comparar com a data da última publicação                                          |

Leia a saída inteira. Se algo falhar, ache a causa no código antes de relatar: pode ser o app ou o
próprio script, que ficou desatualizado depois de uma mudança de propósito. Diga qual dos dois.
Rota em "sem cobertura neste script" precisa ser conferida no código, e a falta de teste entra no
relatório como melhoria.

## 2. Leitura do código

Leia os arquivos, não só trechos de busca. O `CLAUDE.md` descreve as regras de cada área; trate-o
como o que o código **deveria** fazer e confirme.

**Com foco:** comece pelo `git diff` e pelos commits recentes ligados ao foco. Siga o caminho
completo: tela → serviço em `src/app/services/` → rota em `server/` → SQL → migração → notificação.
Depois procure com Grep quem mais usa cada função, tipo, tabela ou rota encontrada e leia também.

**Com `all`:** leia tudo, nesta ordem, uma área por vez, anotando os achados antes de passar à
próxima: `migrations/`; `server/`; `src/app/lib/` e `services/`; `app.routes.ts` e `pages/`;
`components/` e `shared/`; `public/`, `wrangler.jsonc`, `.github/`, `mocks/`, `docs/`. Se não
conseguir ler tudo, diga no relatório o que ficou de fora.

O que procurar:

- **Banco:** SQL que cita coluna ou tabela inexistente; valor fora de um `CHECK`; mudança de status
  sem `transacao()`; várias escritas ligadas fora de uma transação; migração já aplicada que foi
  editada; tabela que uma tela lê e nenhuma rota preenche.
- **Acesso:** rota sem o role certo; handler que não filtra por dona ou comunidade; resposta para
  joiner com telefone, pagamento ou comprovante de outra; taxa interna chegando ao navegador.
- **Dinheiro:** conta em reais em vez de centavos; valor aceito do cliente; total que não bate entre
  extrato, devedores e financeiro.
- **Telas:** lista sem estado de erro, carregando ou vazio; ação que falha sem aviso; botão sem
  função; link para rota que não existe; tela que não cabe no celular; exclusão sem confirmação.
- **Privacidade:** dado pessoal novo fora de `PARTES` ou de `excluirConta`; `null` em
  `PLATAFORMA`; texto legal alterado sem trocar `VERSOES`.
- **Lançamento:** chave usada no código e ausente em produção; `PENDENTE:` que afeta quem usa;
  endereço local, dado de exemplo ou senha de teste no que vai ao ar.

## 3. Confirmar cada achado

Antes de relatar, releia o trecho e descreva o caso concreto: quem faz o quê e o que dá errado. Sem
caso concreto, descarte ou coloque em "não deu para verificar". Não relate gosto pessoal nem o que o
`CLAUDE.md` já declara como decisão ou recurso ainda não construído, a não ser que quebre algo.

## 4. Relatório

Responda em português, em linguagem simples, na conversa (sem criar arquivo), neste formato:

```markdown
# Validação: <foco ou projeto completo>

**Pode lançar?** Sim | Não | Sim, com ressalvas — <uma frase com o motivo>

## Precisa mexer antes de lançar

1. **<problema>** — [arquivo:linha](caminho#Llinha)
   O que acontece: <caso concreto>
   Como resolver: <ação, com o comando se houver>

## Vale corrigir logo

## Pode ficar para depois

## O que foi verificado

<resultado de cada verificação automática e áreas lidas>

## Não deu para verificar

<o que ficou de fora e como a pessoa confere>
```

- **Precisa mexer antes**: impede o uso, perde ou expõe dados, erra dinheiro, ou deixa a produção
  incompatível com o código. Um item aqui significa "Não".
- Ordene por gravidade e omita seções vazias, menos as duas últimas.
- Comandos precisam funcionar em Git Bash e cmd. Quando a ordem importar (cópia do banco → migração →
  publicação), dê a sequência completa.
- Termine oferecendo corrigir os itens que dependem de código.
