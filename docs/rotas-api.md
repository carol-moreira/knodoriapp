# Rotas da API

Referência das rotas do Worker, com o role exigido e o filtro aplicado. A fonte é a tabela de cada
domínio em `server/` (`rota(método, caminho, roles, handler)`). Em todas elas: sem sessão → 401; role
errado → 403; registro de outra pessoa ou comunidade → 404. "Comunidade" é sempre a da sessão.

## Conta (`server/auth/`)

| Rota                                                                    | Quem         | Filtro                                             |
| ----------------------------------------------------------------------- | ------------ | -------------------------------------------------- |
| `POST /api/auth/register`, `/login`, `/logout`                          | pública      | limite de tentativas no login                      |
| `POST /api/auth/senha/esqueci`, `/senha/redefinir`                      | pública      | limite por IP e por conta; token de uso único, 1 h |
| `GET /api/auth/google`, `/google/callback`                              | pública      | `state`, `nonce` e PKCE                            |
| `GET /api/auth/me`, `PATCH /onboarding`, `PATCH /perfil`, `POST /senha` | conta logada | só a própria conta                                 |

## Dados

| Rota                                                                                  | Role        | Filtro                                                   |
| ------------------------------------------------------------------------------------- | ----------- | -------------------------------------------------------- |
| `/api/admin/*` (usuários, status, role, CEGs, métricas, sistema)                      | ADMIN       | outra admin não pode ser alterada; role pede a senha     |
| `GET /api/moderacao`                                                                  | ADMIN, GOM  | GOM: só os pedidos da comunidade                         |
| `POST /api/moderacao`                                                                 | GOM         | joiner da comunidade                                     |
| `POST /api/moderacao/:id/aprovar`, `/recusar`                                         | ADMIN       | —                                                        |
| `/api/comunidade` (dados, membros, joiners, histórico, taxas)                         | GOM         | comunidade; dados e equipe só pela dona                  |
| `GET /api/comunidade/pedidos`, `POST /api/comunidade/pedidos/:id/aprovar`, `/recusar` | GOM         | pedidos da comunidade                                    |
| `POST /api/comunidade/codigo`                                                         | GOM         | só a dona                                                |
| `GET`/`POST /api/entrada`, `DELETE /api/entrada/:id`                                  | JOINER      | só os pedidos dela; limite de códigos por hora           |
| `GET /api/minhas-comunidades`                                                         | JOINER      | comunidades em que participa                             |
| `GET /api/cegs`                                                                       | todas       | GOM: comunidade; JOINER: comunidades em que participa    |
| `POST`/`PATCH /api/cegs`, itens, agenda, `encerrar-claims`, `itens-do-banco`          | GOM         | comunidade                                               |
| `/api/banco-itens`, `/api/itens/:id/*`, `/api/ceg-pagamentos/*`                       | GOM         | comunidade                                               |
| `GET /api/novidades`                                                                  | GOM, JOINER | comunidade; joiner: CEGs que ela vê                      |
| `POST /api/cegs/:id/novidades`, `DELETE /api/novidades/:id`                           | GOM         | comunidade                                               |
| `GET /api/claims`, `GET`/`POST /api/cegs/:id/mensagens`                               | GOM, JOINER | CEGs que a sessão vê; sem contato nem comprovante alheio |
| `POST /api/cegs/:id/claims`                                                           | JOINER      | participa da comunidade e rodada aberta                  |
| `POST /api/claims/:id/confirmar`, `/rejeitar`                                         | GOM         | comunidade                                               |
| `POST /api/comprovantes/:contexto/:ref`, `GET /api/comprovantes/:id`                  | GOM, JOINER | dona do pagamento ou equipe da comunidade                |
| `GET /api/pedidos`, `GET /api/proofs/:id`                                             | GOM, JOINER | comunidade; joiner: só os dela                           |
| `POST /api/pedidos`                                                                   | JOINER      | dona = sessão; preço calculado no servidor               |
| `POST /api/pedidos/:id/*`, `POST /api/caixas/:id/*`                                   | GOM         | comunidade                                               |
| `GET /api/repasses`                                                                   | GOM, JOINER | comunidade; joiner: só os dela                           |
| `POST /api/repasses`, `GET /api/joiners/:username`                                    | JOINER      | item dela; destinatária da mesma comunidade              |
| `POST /api/repasses/:id/confirmar`                                                    | GOM         | comunidade                                               |
| `GET /api/envios`, `DELETE /api/envios/:id`, `POST /api/envios/:id/entregue`          | GOM, JOINER | comunidade; joiner: só os dela                           |
| `POST /api/envios`, `POST /api/envios/:id/feedback`                                   | JOINER      | itens e envio dela                                       |
| `POST /api/envios/:id/*` (demais etapas)                                              | GOM         | comunidade                                               |
| `GET /api/devedores`, `GET /api/financeiro`, `POST /api/cobrancas`                    | GOM         | comunidade                                               |
| `POST /api/cobrancas/disparo`                                                         | GOM         | joiners da comunidade; valor somado no servidor          |
| `GET /api/extrato`                                                                    | JOINER      | só os dela                                               |
| `/api/conversas/*`, `GET /api/mensagens/imagens/:id`                                  | GOM, JOINER | os dois lados da conversa                                |
| `/api/notificacoes`, `/lidas`, `/limpar`                                              | todas       | só as da conta                                           |
| `GET /api/push/chave`, `POST /api/push/inscricao`, `/cancelar`                        | todas       | aparelho ligado à sessão; só serviços de push conhecidos |
| `GET /api/perfis/:username`, `GET /api/avatares/:id`                                  | todas       | só dados públicos                                        |
| `POST /api/pricing`                                                                   | todas       | taxas da comunidade, sem expor percentuais               |
