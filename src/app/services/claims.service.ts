import { gruposSemPar, type Grupo } from "@/lib/grupos";
import {
  DestroyRef,
  Injectable,
  computed,
  effect,
  inject,
  signal,
  untracked,
  type Signal,
} from "@angular/core";
import {
  aguardaConferencia,
  compararClaims,
  estadoDaRodada,
  type CegItem,
  type CegSchedule,
  type Claim,
  type ClaimMensagem,
  type EstadoRodada,
  type ItemAvulso,
  type PagamentoItem,
} from "@/lib/claims-types";
import type { ItemKey } from "@/lib/gom-types";
import type { EnvioNaTela } from "@/lib/mensagens-types";
import {
  gravarRascunhos,
  lerRascunhos,
  textosDoRascunho,
  type Rascunhos,
} from "@/lib/rascunho-claim";
import { ApiService } from "./api.service";
import { AuthService } from "./auth.service";
import { CegsService } from "./cegs.service";
import { chatAoVivo } from "./chat-ao-vivo";
import { ComunidadeService } from "./comunidade.service";
import { FilaDeEnvio, type Envio } from "./fila-de-envio";

export interface NovoItem {
  codigo: string;
  nome: string;
  valor: number;
  /** % sobre o `valor`; 0 tira. */
  desconto?: number;
  /** null tira a categoria; ausente, ela fica como está. */
  categoria?: ItemKey | null;
  /** Ausentes, ficam como estão. */
  tags?: string[];
  /** null tira. */
  grupo?: Grupo | null;
  /** Grupo de k-pop; null tira. */
  grupoKpop?: string | null;
  avaria?: boolean;
  avariaNota?: string;
  abandonado?: boolean;
}

/** Um item do banco indo para uma CEG: código do claim e valor naquela CEG. */
export interface VinculoBanco {
  bancoId: string;
  codigo: string;
  valor: number;
}

/** Mensagem do chat da rodada; com `envio` enquanto o servidor não confirma. */
export interface ClaimMensagemNaTela extends ClaimMensagem {
  envio?: EnvioNaTela;
}

/** Chat da sala aberta na tela, com as mensagens a caminho no fim. */
export interface SalaAberta {
  /** null = carregando. */
  mensagens: Signal<ClaimMensagemNaTela[] | null>;
  falhou: Signal<boolean>;
}

/** Resultado de uma mensagem enviada no chat de claims. */
export interface ResultadoEnvio {
  mensagem: ClaimMensagem;
  /** Quantos claims foram criados. */
  claims: number;
  /** Itens citados que não geraram claim (já confirmados ou já pedidos pela joiner). */
  ignorados: { codigo: string; motivo: string }[];
}

interface Rodadas {
  /** Relógio do servidor no momento da resposta. */
  agora: string;
  /** Quando o servidor começou a ler: entre duas respostas, vale a maior. */
  lidoEm: string;
  /** CEGs de que esta resposta traz tudo. */
  cegs: string[];
  itens: CegItem[];
  agendas: CegSchedule[];
  claims: Claim[];
}

const VAZIO: Rodadas = { agora: "", lidoEm: "", cegs: [], itens: [], agendas: [], claims: [] };

/** Troca em `tudo` as CEGs que `parte` traz mais novas. */
function juntar(tudo: Rodadas, parte: Rodadas, cegs: Set<string>): Rodadas {
  const trocar = <T extends { cegId: string }>(antes: T[], novas: T[]) => [
    ...antes.filter((x) => !cegs.has(x.cegId)),
    ...novas.filter((x) => cegs.has(x.cegId)),
  ];
  return {
    ...tudo,
    itens: trocar(tudo.itens, parte.itens),
    agendas: trocar(tudo.agendas, parte.agendas),
    claims: trocar(tudo.claims, parte.claims),
  };
}

/** Repetição das salas abertas. O histórico (CEGs fechadas) muda pouco e se repete mais devagar. */
const ABERTAS_MS = 20_000;
const TUDO_MS = 120_000;

/**
 * Rodadas de claims das CEGs: itens, agenda, fila e chat. O servidor decide tudo (ordem da fila,
 * reserva, confirmação — server/claims.ts); aqui ficam as leituras, atualizadas por consulta
 * periódica (o chat aberto consulta com mais frequência, ver ClaimChatComponent).
 */
@Injectable({ providedIn: "root" })
export class ClaimsService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly cegs = inject(CegsService);
  private readonly comunidade = inject(ComunidadeService);

  readonly recurso = this.api.recurso<Rodadas>("/api/claims", VAZIO, {
    roles: ["GOM", "JOINER"],
    intervaloMs: TUDO_MS,
  });
  /** Leituras de uma sala ou das abertas: a última de cada CEG. */
  private readonly partes = signal<ReadonlyMap<string, Rodadas>>(new Map());
  /** Leitura parcial a caminho, e a que ficou esperando por ela. */
  private readonly lendo = new Map<string, { agora: Promise<void>; depois?: Promise<void> }>();
  /** Itens avulsos à venda nas comunidades da joiner logada. */
  readonly avulsos = this.api.recurso<ItemAvulso[]>("/api/vitrine/avulsos", [], {
    roles: ["JOINER"],
    intervaloMs: 20_000,
  });
  private readonly dados = computed(() => {
    const tudo = this.recurso.valor();
    if (!tudo.lidoEm) return tudo;
    const novas = new Map<Rodadas, Set<string>>();
    for (const [cegId, parte] of this.partes()) {
      if (parte.lidoEm > tudo.lidoEm) novas.set(parte, (novas.get(parte) ?? new Set()).add(cegId));
    }
    return [...novas].reduce((d, [parte, cegs]) => juntar(d, parte, cegs), tudo);
  });
  private readonly itens = computed(() => this.dados().itens);
  readonly claims = computed(() => this.dados().claims);

  /** Diferença entre o relógio do servidor e o do aparelho: a abertura vale pelo servidor. */
  private desvio = 0;
  /** Relógio (1 s) das contagens regressivas. */
  private readonly _agora = signal(Date.now());
  readonly agora = this._agora.asReadonly();

  /** Mensagens a caminho, de todas as salas. */
  private readonly fila = new FilaDeEnvio<string>(
    (envio) => this.mandar(envio),
    () => 20_000,
  );
  /** Chats na tela. */
  private readonly abertas = new Set<{
    acrescentar: (cegId: string, m: ClaimMensagem) => void;
    recarregar: () => Promise<void>;
  }>();
  /** O que aconteceu com a última mensagem confirmada (claims criados, itens ignorados). */
  private readonly _ultimoEnvio = signal<{
    cegId: string;
    resultado: ResultadoEnvio;
    /** A rodada aceitava claims? */
    aberta: boolean;
  } | null>(null);
  readonly ultimoEnvio = this._ultimoEnvio.asReadonly();

  /** Itens que a joiner separou em cada sala, antes de pedir. */
  private readonly rascunhos = signal<Rascunhos>({});

  /** Salas de claims: CEGs (caixas mercari não têm rodada) e a interna dos itens avulsos. */
  readonly cegsComClaims = computed(() =>
    this.cegs.todas().filter((c) => c.tipo !== "CAIXA_MERCARI"),
  );

  /** CEGs que aceitam itens do banco: abertas e com a rodada ainda não encerrada. */
  readonly cegsParaAtrelar = computed(() =>
    this.cegsComClaims().filter((c) => c.status === "ABERTA" && this.estado(c.id) !== "ENCERRADA"),
  );

  /** CEGs (com rodada) das comunidades da joiner logada — vitrine e sala de claims dela. */
  readonly cegsDaJoiner = computed(() => {
    const user = this.auth.user();
    if (!user) return [];
    const minhas = new Set(this.comunidade.minhas().map((c) => c.id));
    return this.cegsComClaims().filter((c) => minhas.has(c.comunidadeId));
  });

  /** Claims pendentes de todas as CEGs (badge da GOM). */
  readonly pendentes = computed(() => this.claims().filter((c) => c.status === "PENDENTE"));

  /** Claims da joiner logada, mais recentes primeiro. */
  readonly meusClaims = computed(() => {
    const id = this.auth.user()?.id;
    return this.claims()
      .filter((c) => c.joinerId === id)
      .sort((a, b) => compararClaims(b, a));
  });

  constructor() {
    effect(() => {
      const conta = this.auth.contaId();
      untracked(() => {
        this.rascunhos.set(lerRascunhos(conta ?? undefined));
        this.fila.limpar();
        this._ultimoEnvio.set(null);
      });
    });
    effect(() => {
      this.auth.contexto();
      untracked(() => {
        this.partes.set(new Map());
        this.lendo.clear();
      });
    });
    const abertas = setInterval(() => {
      if (!document.hidden && this.recurso.valor().lidoEm) void this.lerParte("abertas=1");
    }, ABERTAS_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(abertas));
    effect(() => {
      const { agora } = this.recurso.valor();
      if (!agora) return;
      this.desvio = Date.parse(agora) - Date.now();
      untracked(() => this._agora.set(Date.now() + this.desvio));
    });
    const timer = setInterval(() => this._agora.set(Date.now() + this.desvio), 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  // ── Leitura ──────────────────────────────────────────────────────────────

  /** Itens, agenda e fila de uma sala, sem buscar as outras. */
  private lerSala = (cegId: string) => this.lerParte(`ceg=${encodeURIComponent(cegId)}`);

  /**
   * Uma leitura por vez de cada parte. Quem pede com uma a caminho espera a seguinte, que já traz a
   * mudança: com muitos claims seguidos, as telas não acumulam consultas.
   */
  private lerParte(filtro: string): Promise<void> {
    const atual = this.lendo.get(filtro);
    if (atual) return (atual.depois ??= atual.agora.then(() => this.lerParte(filtro)));
    const contexto = untracked(this.auth.contexto);
    const estado = {} as { agora: Promise<void> };
    this.lendo.set(filtro, estado);
    return (estado.agora = this.api
      .get<Rodadas>(`/api/claims?${filtro}`)
      .then((parte) => {
        if (contexto !== untracked(this.auth.contexto)) return;
        this.partes.update((antes) => {
          const mapa = new Map(antes);
          for (const id of parte.cegs) {
            if ((mapa.get(id)?.lidoEm ?? "") < parte.lidoEm) mapa.set(id, parte);
          }
          return mapa;
        });
      })
      // O que está na tela continua; a próxima repetição tenta de novo
      .catch((e) => console.error("falha ao atualizar os claims", e))
      .finally(() => {
        if (this.lendo.get(filtro) === estado) this.lendo.delete(filtro);
      }));
  }

  itensDa(cegId: string): CegItem[] {
    return this.itens()
      .filter((i) => i.cegId === cegId)
      .sort((a, b) => a.codigo.localeCompare(b.codigo, "pt-BR", { numeric: true }));
  }

  agendaDa(cegId: string): CegSchedule | undefined {
    return this.dados().agendas.find((s) => s.cegId === cegId);
  }

  /** Estado da rodada. Uma CEG que saiu de "aberta" encerra a rodada (não aceita mais claims). */
  estado(cegId: string): EstadoRodada {
    const ceg = this.cegs.porId(cegId);
    // Os avulsos não têm rodada: aceitam claim a qualquer hora
    if (ceg?.avulsos) return "ABERTA";
    const estado = estadoDaRodada(this.agendaDa(cegId), this._agora());
    if (ceg && ceg.status !== "ABERTA" && (estado === "ABERTA" || estado === "AGENDADA")) {
      return "ENCERRADA";
    }
    return estado;
  }

  claimPorId(id: string): Claim | undefined {
    return this.claims().find((c) => c.id === id);
  }

  /** Fila de claims pendentes do item, na ordem de prioridade. */
  filaDoItem(itemId: string): Claim[] {
    return this.claims()
      .filter((c) => c.itemId === itemId && c.status === "PENDENTE")
      .sort(compararClaims);
  }

  /** Posição (1 = primeira) do claim pendente na fila do item. */
  posicaoNaFila(claim: Claim): number {
    return this.filaDoItem(claim.itemId).findIndex((c) => c.id === claim.id) + 1;
  }

  pendentesDa(cegId: string): Claim[] {
    return this.claims()
      .filter((c) => c.cegId === cegId && c.status === "PENDENTE")
      .sort(compararClaims);
  }

  /** Itens da CEG com comprovante esperando a equipe conferir. */
  comprovantesPorConferir(cegId: string): number {
    return this.itens().filter((i) => i.cegId === cegId && aguardaConferencia(i)).length;
  }

  /** Todos os claims do item (histórico), na ordem de chegada. */
  claimsDoItem(itemId: string): Claim[] {
    return this.claims()
      .filter((c) => c.itemId === itemId)
      .sort(compararClaims);
  }

  /** Claims da CEG agrupados por joiner (ordem alfabética). */
  claimsPorJoiner(cegId: string): { joinerId: string; claims: Claim[] }[] {
    const grupos = new Map<string, Claim[]>();
    for (const c of this.claims()
      .filter((x) => x.cegId === cegId)
      .sort(compararClaims)) {
      grupos.set(c.joinerId, [...(grupos.get(c.joinerId) ?? []), c]);
    }
    return [...grupos.entries()]
      .map(([joinerId, claims]) => ({ joinerId, claims }))
      .sort((a, b) => a.claims[0].joinerNome.localeCompare(b.claims[0].joinerNome, "pt-BR"));
  }

  /**
   * CegItem criado a partir do item do banco (undefined = o item está livre no banco). Avulso sem
   * claim ativo também é livre.
   */
  itemDoBanco(bancoId: string): CegItem | undefined {
    return this.itens().find(
      (i) =>
        i.bancoId === bancoId && !(i.status === "DISPONIVEL" && this.cegs.porId(i.cegId)?.avulsos),
    );
  }

  /** Claim confirmado (dono) do item. */
  donoDo(item: CegItem): Claim | undefined {
    return item.claimId ? this.claimPorId(item.claimId) : undefined;
  }

  // ── Configuração (GOM) ───────────────────────────────────────────────────

  /** Agenda (ou reagenda) a abertura. Reagendar rearma os avisos. */
  agendar(cegId: string, abreEm: string, avisoMinutos: number, fechaEm?: string): Promise<void> {
    return this.api.put(`/api/cegs/${cegId}/agenda`, { abreEm, avisoMinutos, fechaEm });
  }

  /** Encerra a rodada agora (claims pendentes continuam aguardando a GOM). */
  encerrar(cegId: string): Promise<void> {
    return this.api.post(`/api/cegs/${cegId}/encerrar-claims`);
  }

  /** `bancoId`: o item no banco, dono das fotos. */
  adicionarItem(cegId: string, novo: NovoItem): Promise<{ bancoId: string }> {
    return this.api.post(`/api/cegs/${cegId}/itens`, novo);
  }

  /** Vários itens novos de uma vez: todos ou nenhum. */
  adicionarItens(cegId: string, novos: NovoItem[]): Promise<void> {
    return this.api.post(`/api/cegs/${cegId}/itens-em-lote`, novos);
  }

  /** Atrela itens do banco à CEG, cada um com o seu código de claim e valor: todos ou nenhum. */
  atrelarDoBanco(cegId: string, vinculos: VinculoBanco[]): Promise<void> {
    return this.api.post(`/api/cegs/${cegId}/itens-do-banco`, vinculos);
  }

  atualizarItem(id: string, dados: NovoItem): Promise<void> {
    return this.api.patch(`/api/itens/${id}`, dados);
  }

  /** Item abandonado volta ao estoque e o claim confirmado vira rejeitado. */
  liberarItem(id: string): Promise<void> {
    return this.api.post(`/api/itens/${id}/liberar`);
  }

  /** Item livre fica com quem está na equipe, sem claim. */
  atrelarAMim(cegItemId: string): Promise<void> {
    return this.api.post(`/api/itens/${cegItemId}/para-mim`);
  }

  /** O mesmo, com um item livre do banco. */
  atrelarDoBancoAMim(bancoId: string): Promise<void> {
    return this.api.post(`/api/banco-itens/${bancoId}/para-mim`);
  }

  /** Item que atrelei a mim volta a ficar livre. */
  devolverMeuItem(cegItemId: string): Promise<void> {
    return this.api.delete(`/api/itens/${cegItemId}/para-mim`);
  }

  /** O item é da conta logada. */
  ehMeu(item: CegItem): boolean {
    return item.status === "CONFIRMADO" && this.donoDo(item)?.joinerId === this.auth.user()?.id;
  }

  /** Só itens sem claims. O item volta a ficar livre no banco. */
  removerItem(id: string): Promise<void> {
    return this.api.delete(`/api/itens/${id}`);
  }

  /** "pago" exige comprovante: o que a joiner enviou ou um anexado agora pela GOM. */
  async marcarPagamento(
    itemId: string,
    pagamento: PagamentoItem,
    comprovante?: File,
  ): Promise<void> {
    if (comprovante) await this.enviarComprovante(itemId, comprovante);
    await this.api.post(`/api/itens/${itemId}/pagamento`, { pagamento });
  }

  /** Comprovante do item ganho (a GOM confere e marca pago). */
  enviarComprovante(itemId: string, comprovante: File): Promise<void> {
    return this.api.enviarArquivo(`/api/comprovantes/CEG_ITEM/${itemId}`, comprovante);
  }

  // ── Chat e claims ────────────────────────────────────────────────────────

  /** Acompanha o chat da sala enquanto a tela existir. Chame em contexto de injeção. */
  acompanhar(cegId: Signal<string>): SalaAberta {
    const chat = chatAoVivo<ClaimMensagem>({
      sala: cegId,
      buscar: (id, desde) =>
        this.api.get(`/api/cegs/${id}/mensagens${desde ? `?desde=${desde}` : ""}`),
      aoLer: (sala, novas, primeira) => {
        this.fila.confirmar(new Set(novas.map((m) => m.id.replace(/^cmsg_/, ""))));
        // Claim novo ou decidido sempre deixa mensagem na sala: só aí a fila mudou
        if (!primeira && novas.some((m) => m.tipo !== "TEXTO")) void this.lerSala(sala);
      },
    });
    effect((onCleanup) => {
      this.abertas.add(chat);
      onCleanup(() => this.abertas.delete(chat));
    });
    const mensagens = computed<ClaimMensagemNaTela[] | null>(() => {
      const lista = chat.mensagens();
      if (!lista) return null;
      const gravadas = new Set(lista.map((m) => m.id));
      const eu = this.auth.user();
      return [
        ...lista,
        ...this.fila
          .da(cegId())
          .filter((e) => !gravadas.has(`cmsg_${e.id}`))
          .map((e): ClaimMensagemNaTela => ({
            id: `cmsg_${e.id}`,
            cegId: e.sala,
            autorId: eu?.id ?? "",
            autorUsername: eu?.username ?? "",
            texto: e.dados,
            data: e.data,
            tipo: "TEXTO",
            envio: { id: e.id, estado: e.estado, erro: e.erro },
          })),
      ];
    });
    return { mensagens, falhou: chat.falhou };
  }

  /**
   * Mensagem no chat da rodada: aparece na hora. De joiner, com a rodada aberta, o servidor cria um
   * claim por item citado, com os dados do perfil dela, e decide o lugar de cada um na fila.
   */
  enviar(cegId: string, texto: string): void {
    this.fila.adicionar(cegId, texto);
  }

  /** `id` do envio (`ClaimMensagemNaTela.envio`). */
  reenviar(id: string): void {
    this.fila.reenviar(id);
  }

  descartar(id: string): void {
    this.fila.descartar(id);
  }

  private async mandar(envio: Envio<string>): Promise<void> {
    const cegId = envio.sala;
    const resultado = await this.api.post<ResultadoEnvio>(
      `/api/cegs/${cegId}/mensagens`,
      { envioId: envio.id, texto: envio.dados },
      [],
    );
    for (const chat of this.abertas) chat.acrescentar(cegId, resultado.mensagem);
    this._ultimoEnvio.set({ cegId, resultado, aberta: this.estado(cegId) === "ABERTA" });
    if (resultado.claims > 0) void this.lerSala(cegId);
  }

  // ── Rascunho (joiner) ────────────────────────────────────────────────────

  /**
   * Itens separados na sala que ela ainda pode pedir. O que já foi confirmado para outra pessoa, já
   * foi pedido ou saiu da CEG some sozinho.
   */
  rascunhoDa(cegId: string): CegItem[] {
    const ids = this.rascunhos()[cegId] ?? [];
    if (!ids.length) return [];
    const itens = new Map(this.itensParaPedir(cegId).map((i) => [i.id, i] as const));
    return ids.map((id) => itens.get(id)).filter((i): i is CegItem => !!i);
  }

  /** Itens da sala sem dono e sem claim ativo da joiner logada. */
  itensParaPedir(cegId: string): CegItem[] {
    return this.itensDa(cegId).filter(
      (i) => i.status !== "CONFIRMADO" && !this.meuClaimNoItem(i.id),
    );
  }

  /** Põe o item no rascunho, ou tira. */
  alternarNoRascunho(cegId: string, itemId: string): void {
    const ids = this.rascunhoDa(cegId).map((i) => i.id);
    this.guardarRascunho(
      cegId,
      ids.includes(itemId) ? ids.filter((id) => id !== itemId) : [...ids, itemId],
    );
  }

  limparRascunho(cegId: string): void {
    this.guardarRascunho(cegId, []);
  }

  /** Pede tudo o que está no rascunho. Só com a rodada aberta: antes disso não viraria claim. */
  enviarRascunho(cegId: string): void {
    const itens = this.rascunhoDa(cegId);
    if (!itens.length || this.estado(cegId) !== "ABERTA") return;
    for (const texto of textosDoRascunho(itens)) this.enviar(cegId, texto);
    this.limparRascunho(cegId);
  }

  private guardarRascunho(cegId: string, ids: string[]): void {
    const conta = this.auth.contaId();
    if (!conta) return;
    // Aproveita para esquecer as rodadas que já acabaram
    const outros = Object.entries(this.rascunhos()).filter(
      ([id]) => id !== cegId && this.estado(id) !== "ENCERRADA",
    );
    const novos = Object.fromEntries(ids.length ? [...outros, [cegId, ids]] : outros);
    this.rascunhos.set(novos);
    gravarRascunhos(conta, novos);
  }

  /** Claim pela vitrine: segue o mesmo caminho do chat. */
  darClaim(cegId: string, itemId: string): Promise<ResultadoEnvio> {
    return this.mudar(
      this.api.post(`/api/cegs/${cegId}/claims`, { itemId }, [
        { recarregar: () => this.lerSala(cegId) },
      ]),
    );
  }

  /** Claim em um item avulso da vitrine (`id` do banco). */
  darClaimAvulso(id: string): Promise<ResultadoEnvio> {
    return this.mudar(this.api.post(`/api/vitrine/avulsos/${id}/claims`));
  }

  /** Por que a joiner logada não pode dar claim nesta CEG agora (null = pode). */
  bloqueioDeClaim(cegId: string): string | null {
    const estado = this.estado(cegId);
    if (estado === "AGENDADA") return "os claims ainda não abriram.";
    if (estado !== "ABERTA") return "a rodada de claims não está aberta.";
    return null;
  }

  /** Claim ativo (pendente/confirmado) da joiner logada no item. */
  meuClaimNoItem(itemId: string): Claim | undefined {
    const id = this.auth.user()?.id;
    return this.claims().find(
      (c) => c.itemId === itemId && c.joinerId === id && c.status !== "REJEITADO",
    );
  }

  /** Itens da CEG com claim ativo da pessoa, na fila ou confirmado. */
  itensPedidos(cegId: string, joinerId = this.auth.user()?.id): CegItem[] {
    const ids = new Set(
      this.claims()
        .filter((c) => c.cegId === cegId && c.joinerId === joinerId && c.status !== "REJEITADO")
        .map((c) => c.itemId),
    );
    return this.itensDa(cegId).filter((i) => ids.has(i.id));
  }

  /** O grupo do item pedido que ficou sem o par: a pessoa não tem claim em nenhum dos outros. */
  grupoSemPar(claim: Claim): Grupo | undefined {
    const pedidos = this.itensPedidos(claim.cegId, claim.joinerId);
    return gruposSemPar(
      pedidos.filter((i) => i.id === claim.itemId),
      pedidos,
    )[0];
  }

  /** GOM aceita o claim: o item fica com a joiner e os outros pedidos do item são recusados. */
  confirmar(claimId: string): Promise<void> {
    return this.mudar(this.api.post(`/api/claims/${claimId}/confirmar`));
  }

  rejeitar(claimId: string, motivo = ""): Promise<void> {
    return this.mudar(this.api.post(`/api/claims/${claimId}/rejeitar`, { motivo }));
  }

  private async mudar<T>(escrita: Promise<T>): Promise<T> {
    const r = await escrita;
    for (const chat of this.abertas) void chat.recarregar();
    return r;
  }
}
