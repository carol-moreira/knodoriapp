import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from "@angular/core";
import {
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
import { ApiService } from "./api.service";
import { AuthService } from "./auth.service";
import { CegsService } from "./cegs.service";
import { ComunidadeService } from "./comunidade.service";

export interface NovoItem {
  codigo: string;
  nome: string;
  valor: number;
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

/** Resultado de uma mensagem enviada no chat de claims. */
export interface ResultadoEnvio {
  /** Quantos claims foram criados. */
  claims: number;
  /** Itens citados que não geraram claim (já confirmados ou já pedidos pela joiner). */
  ignorados: { codigo: string; motivo: string }[];
}

interface Rodadas {
  /** Relógio do servidor no momento da resposta. */
  agora: string;
  itens: CegItem[];
  agendas: CegSchedule[];
  claims: Claim[];
}

const VAZIO: Rodadas = { agora: "", itens: [], agendas: [], claims: [] };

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
    intervaloMs: 20_000,
  });
  /** Itens avulsos à venda nas comunidades da joiner logada. */
  readonly avulsos = this.api.recurso<ItemAvulso[]>("/api/vitrine/avulsos", [], {
    roles: ["JOINER"],
    intervaloMs: 20_000,
  });
  private readonly dados = this.recurso.valor;
  private readonly itens = computed(() => this.dados().itens);
  readonly claims = computed(() => this.dados().claims);

  /** Diferença entre o relógio do servidor e o do aparelho: a abertura vale pelo servidor. */
  private desvio = 0;
  /** Relógio (1 s) das contagens regressivas. */
  private readonly _agora = signal(Date.now());
  readonly agora = this._agora.asReadonly();

  /** Muda a cada escrita: o chat aberto busca as mensagens de novo. */
  private readonly _versao = signal(0);
  readonly versao = this._versao.asReadonly();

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
      const { agora } = this.dados();
      if (!agora) return;
      this.desvio = Date.parse(agora) - Date.now();
      untracked(() => this._agora.set(Date.now() + this.desvio));
    });
    const timer = setInterval(() => this._agora.set(Date.now() + this.desvio), 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  // ── Leitura ──────────────────────────────────────────────────────────────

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

  adicionarItem(cegId: string, novo: NovoItem): Promise<void> {
    return this.api.post(`/api/cegs/${cegId}/itens`, novo);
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

  mensagens(cegId: string): Promise<ClaimMensagem[]> {
    return this.api.get(`/api/cegs/${cegId}/mensagens`);
  }

  /**
   * Mensagem no chat da rodada. De joiner, com a rodada aberta, cada item citado vira um claim
   * com os dados do perfil dela; itens já reservados entram na fila.
   */
  enviar(cegId: string, texto: string): Promise<ResultadoEnvio> {
    return this.mudar(this.api.post(`/api/cegs/${cegId}/mensagens`, { texto }, [this.recurso]));
  }

  /** Claim pela vitrine: segue o mesmo caminho do chat. */
  darClaim(cegId: string, itemId: string): Promise<ResultadoEnvio> {
    return this.mudar(this.api.post(`/api/cegs/${cegId}/claims`, { itemId }, [this.recurso]));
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

  /** GOM aceita o claim: o item fica com a joiner e os outros pedidos do item são recusados. */
  confirmar(claimId: string): Promise<void> {
    return this.mudar(this.api.post(`/api/claims/${claimId}/confirmar`));
  }

  rejeitar(claimId: string, motivo = ""): Promise<void> {
    return this.mudar(this.api.post(`/api/claims/${claimId}/rejeitar`, { motivo }));
  }

  private async mudar<T>(escrita: Promise<T>): Promise<T> {
    const r = await escrita;
    this._versao.update((v) => v + 1);
    return r;
  }
}
