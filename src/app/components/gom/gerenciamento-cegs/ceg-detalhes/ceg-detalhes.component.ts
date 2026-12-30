import { SeloGrupoComponent } from "@/shared/selo-grupo/selo-grupo.component";
import { PrecoComponent } from "@/shared/preco/preco.component";
import { FotoItemComponent } from "@/shared/foto-item/foto-item.component";
import {
  AcoesEmMassaComponent,
  type ItemMarcado,
} from "@/components/gom/acoes-em-massa/acoes-em-massa.component";
import { SelecaoItensService } from "@/services/selecao-itens.service";
import {
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from "@angular/core";
import { RouterLink } from "@angular/router";
import {
  CLAIM_STATUS_META,
  ITEM_STATUS_META,
  aguardaConferencia,
  type CegItem,
  type PagamentoItem,
} from "@/lib/claims-types";
import type { Comprovante } from "@/lib/comprovante";
import { MERCARI_STATUS_META } from "@/lib/gom-types";
import { resumoItens } from "@/lib/mensagens-types";
import { CEG_POST_META } from "@/lib/ceg-posts-types";
import { erroDe } from "@/services/api.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { CegPostsService } from "@/services/ceg-posts.service";
import { BancoItensService } from "@/services/banco-itens.service";
import { CegsService } from "@/services/cegs.service";
import { ClaimsService } from "@/services/claims.service";
import { PedidosMercariService } from "@/services/pedidos-mercari.service";
import { RepassesService } from "@/services/repasses.service";
import { rotuloOrigem } from "@/lib/origem";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { ComprovanteChipComponent } from "@/shared/comprovante/comprovante-chip.component";
import { ComprovanteService } from "@/shared/comprovante/comprovante.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { inputValue } from "@/shared/dom";
import { RodadaStatusComponent } from "@/components/claims/rodada-status/rodada-status.component";
import { ClaimsJoinerModalComponent } from "./claims-joiner-modal/claims-joiner-modal.component";
import { ItemModalComponent } from "./item-modal/item-modal.component";
import { GaleriaImagensComponent } from "@/shared/galeria-imagens/galeria-imagens.component";
import { prepararImagem } from "@/lib/imagem";
import { TIPOS_IMAGEM } from "@/lib/mensagens-types";
import { VerComprovantesComponent } from "@/shared/ver-comprovantes/ver-comprovantes.component";
import {
  ColarListaModalComponent,
  type ItemColado,
} from "../colar-lista-modal/colar-lista-modal.component";
import { AtrelarItensModalComponent } from "@/components/gom/banco-itens/atrelar-itens-modal/atrelar-itens-modal.component";
import {
  CEG_STATUS_META,
  INPUT_CLS,
  PAGAMENTO_META,
  brl,
  fmtDate,
  type CegGOM,
  type PagamentoJoiner,
} from "../cegs.model";
import { AssinaturaComponent } from "@/shared/assinatura/assinatura.component";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

export const AVISO_OPCOES = [0, 5, 15, 30, 60];

/**
 * Dropdown do card da CEG com todos os detalhes: resumo, pagamentos, novidades, pedidos da
 * caixa (caixas mercari) e, nas demais CEGs, a agenda dos claims e o inventário dos itens.
 */
@Component({
  selector: "app-ceg-detalhes",
  imports: [
    SeloGrupoComponent,
    PrecoComponent,
    FotoItemComponent,
    AcoesEmMassaComponent,
    LinkPerfilComponent,
    IconeSolidoDirective,
    RouterLink,
    RodadaStatusComponent,
    ItemModalComponent,
    AtrelarItensModalComponent,
    ClaimsJoinerModalComponent,
    AssinaturaComponent,
    ComprovanteChipComponent,
    VerComprovantesComponent,
    GaleriaImagensComponent,
    ColarListaModalComponent,
  ],
  templateUrl: "./ceg-detalhes.component.html",
  styleUrl: "./ceg-detalhes.component.scss",
})
export class CegDetalhesComponent {
  readonly ceg = input.required<CegGOM>();
  /** Pagamentos da CEG por joiner — estado do pai. */
  readonly pagamentos = input<PagamentoJoiner[]>([]);
  /** Joiner cujos claims o pai pediu para abrir (de qualquer CEG). */
  readonly joinerAberta = input<{ cegId: string; joinerId: string } | null>(null);

  readonly abrirNovidades = output<void>();
  /** O modal de claims fechou: o pai esquece a `joinerAberta`. */
  readonly joinerFechada = output<void>();
  readonly abrirPagamentos = output<void>();
  readonly abrirRepasses = output<void>();
  readonly excluir = output<void>();

  protected readonly claims = inject(ClaimsService);
  private readonly cegs = inject(CegsService);
  private readonly confirm = inject(ConfirmService);
  protected readonly ACEITA_IMAGEM = TIPOS_IMAGEM.join(",");
  protected readonly enviandoImagens = signal(false);
  private readonly avisos = inject(AvisosService);
  private readonly comprovantes = inject(ComprovanteService);
  private readonly posts = inject(CegPostsService);
  private readonly pedidos = inject(PedidosMercariService);
  private readonly repassesClaim = inject(RepassesService);
  private readonly banco = inject(BancoItensService);
  protected readonly STATUS_META = CEG_STATUS_META;
  protected readonly PAGAMENTO_META = PAGAMENTO_META;
  protected readonly POST_META = CEG_POST_META;
  protected readonly MERCARI_META = MERCARI_STATUS_META;
  protected readonly rotuloOrigem = rotuloOrigem;
  protected readonly fmtDate = fmtDate;
  protected readonly resumoItens = resumoItens;
  protected readonly INPUT_CLS = INPUT_CLS;
  protected readonly ITEM_META = ITEM_STATUS_META;
  protected readonly CLAIM_META = CLAIM_STATUS_META;
  protected readonly avisoOpcoes = AVISO_OPCOES;
  protected readonly brl = brl;
  protected readonly val = inputValue;

  // Agenda
  protected readonly abreEm = signal("");
  protected readonly fechaEm = signal("");
  protected readonly avisoMinutos = signal(15);
  protected readonly agendaErro = signal("");
  protected readonly agendaSalva = signal(false);

  /** Modal do item aberto (id null = novo item). */
  protected readonly itemModal = signal<{ id: string | null } | null>(null);
  /** Modal "do banco de itens" aberto. */
  protected readonly atrelarOpen = signal(false);
  protected readonly colarOpen = signal(false);
  protected readonly codigos = computed(() => this.linhas().map((l) => l.item.codigo));
  protected readonly incluirColados = (itens: ItemColado[]): Promise<string | null> =>
    erroDe(this.claims.adicionarItens(this.ceg().id, itens));

  /** CEG aberta com rodada não encerrada — pode receber itens do banco. */
  protected readonly aceitaDoBanco = computed(() =>
    this.claims.cegsParaAtrelar().some((c) => c.id === this.ceg().id),
  );
  /** Modal de claims por joiner aberto (joinerId null = primeira da lista). */
  protected readonly joinerModal = linkedSignal<{ joinerId: string | null } | null>(() => {
    const pedida = this.joinerAberta();
    return pedida?.cegId === this.ceg().id ? { joinerId: pedida.joinerId } : null;
  });

  protected fecharJoiner(): void {
    this.joinerModal.set(null);
    this.joinerFechada.emit();
  }

  protected readonly ehCaixa = computed(() => this.ceg().tipo === "CAIXA_MERCARI");

  protected readonly totais = computed(() => {
    const lista = this.pagamentos();
    return {
      total: lista.reduce((s, r) => s + r.valorTotal, 0),
      pago: lista.reduce((s, r) => s + r.valorPago, 0),
      pendentes: lista.filter((r) => r.status !== "PAGO").length,
    };
  });

  protected readonly ultimosPosts = computed(() => this.posts.daCeg(this.ceg().id).slice(0, 3));
  protected readonly totalPosts = computed(() => this.posts.daCeg(this.ceg().id).length);
  protected readonly repassesPendentes = computed(() =>
    this.repassesClaim.pendentesDaCeg(this.ceg().id),
  );
  protected readonly pedidosDaCaixa = computed(() =>
    this.ehCaixa() ? this.pedidos.pedidosDaCaixa(this.ceg().id) : [],
  );

  /** Frete internacional + taxas da caixa, joiner a joiner. */
  protected readonly cobrancaJoiners = computed(() => {
    const cob = this.ceg().cobranca;
    if (!cob) return [];
    const pedidos = this.pedidosDaCaixa();
    return Object.entries(cob.porJoiner).map(([joinerId, valor]) => {
      const pedido = pedidos.find((p) => p.joinerId === joinerId);
      return {
        joinerId,
        nome: pedido?.joinerNome ?? joinerId,
        username: pedido?.joinerUsername ?? "",
        valor,
        pago: cob.pagoPor?.includes(joinerId) ?? false,
        comprovantes: cob.comprovantes?.[joinerId] ?? [],
      };
    });
  });

  protected async confirmarCaixa(l: {
    joinerId: string;
    username: string;
    valor: number;
    comprovantes: Comprovante[];
  }): Promise<void> {
    const r = await this.comprovantes.pedir({
      titulo: `frete + taxas de ${l.username}`,
      mensagem: l.comprovantes.length
        ? "confira o comprovante recebido."
        : "anexe o comprovante do pagamento que você recebeu.",
      valor: l.valor,
      existentes: l.comprovantes,
      confirmar: "confirmar pagamento",
    });
    if (r) {
      await this.avisos.tentar(
        this.pedidos.confirmarPagamentoCaixa(this.ceg().id, l.joinerId, r.arquivo),
      );
    }
  }

  protected readonly agenda = computed(() => this.claims.agendaDa(this.ceg().id));
  protected readonly estado = computed(() => this.claims.estado(this.ceg().id));

  protected readonly linhas = computed(() =>
    this.claims.itensDa(this.ceg().id).map((item) => ({
      item,
      dono: this.claims.donoDo(item),
      fila: this.claims.filaDoItem(item.id),
      aguardando: aguardaConferencia(item),
    })),
  );
  protected readonly porConferir = computed(() => this.linhas().filter((l) => l.aguardando).length);
  /** Mostra só os itens com comprovante para conferir (volta ao normal quando acabam). */
  private readonly querSoConferir = signal(false);
  protected readonly soConferir = computed(() => this.querSoConferir() && this.porConferir() > 0);
  protected readonly linhasVisiveis = computed(() =>
    this.soConferir() ? this.linhas().filter((l) => l.aguardando) : this.linhas(),
  );

  protected readonly resumo = computed(() => {
    const itens = this.linhas().map((l) => l.item);
    const confirmados = itens.filter((i) => i.status === "CONFIRMADO");
    return {
      total: itens.length,
      disponiveis: itens.filter((i) => i.status === "DISPONIVEL").length,
      reservados: itens.filter((i) => i.status === "RESERVADO").length,
      confirmados: confirmados.length,
      valorConfirmado: confirmados.reduce((s, i) => s + i.valor, 0),
      valorPago: confirmados.filter((i) => i.pagamento === "PAGO").reduce((s, i) => s + i.valor, 0),
      avarias: itens.filter((i) => i.avaria).length,
      abandonados: itens.filter((i) => i.abandonado).length,
    };
  });

  // Seleção para as ações em massa
  protected readonly selecao = inject(SelecaoItensService);
  protected readonly selecionando = computed(() => this.selecao.onde() === this.ceg().id);
  private readonly visiveisIds = computed(() =>
    this.linhasVisiveis().flatMap((l) => l.item.bancoId ?? []),
  );
  protected readonly todosMarcados = computed(
    () => this.visiveisIds().length > 0 && this.visiveisIds().every((id) => this.marcado(id)),
  );
  /** Só o que ainda está na CEG: o que saiu dela deixa de contar. */
  protected readonly marcados = computed<ItemMarcado[]>(() =>
    this.linhas().flatMap(({ item }) =>
      this.marcado(item.bancoId)
        ? [
            {
              bancoId: item.bancoId!,
              naCeg: true,
              comClaim: item.status !== "DISPONIVEL",
              valorTravado: item.pagamento === "PAGO",
            },
          ]
        : [],
    ),
  );

  protected marcado(bancoId: string | undefined): boolean {
    return !!bancoId && this.selecao.ids().has(bancoId);
  }

  protected alternarSelecao(): void {
    if (this.selecionando()) this.selecao.fechar(this.ceg().id);
    else this.selecao.abrir(this.ceg().id);
  }

  protected marcarTodos(): void {
    this.selecao.alternarTodos(this.visiveisIds());
  }

  constructor() {
    inject(DestroyRef).onDestroy(() => this.selecao.fechar(this.ceg().id));
    // Preenche o formulário com a agenda salva. A consulta periódica devolve um objeto novo com
    // os mesmos valores: só preenche de novo se algo mudou, para não desfazer a edição.
    const salva = computed(() => this.agenda(), {
      equal: (a, b) =>
        a?.abreEm === b?.abreEm && a?.fechaEm === b?.fechaEm && a?.avisoMinutos === b?.avisoMinutos,
    });
    effect(() => {
      const agenda = salva();
      this.abreEm.set(agenda ? toLocalInput(agenda.abreEm) : "");
      this.fechaEm.set(agenda?.fechaEm ? toLocalInput(agenda.fechaEm) : "");
      this.avisoMinutos.set(agenda?.avisoMinutos ?? 15);
    });
  }

  protected async salvarAgenda(): Promise<void> {
    this.agendaErro.set("");
    this.agendaSalva.set(false);
    const abre = this.abreEm() ? new Date(this.abreEm()) : null;
    const fecha = this.fechaEm() ? new Date(this.fechaEm()) : null;
    if (!abre || Number.isNaN(abre.getTime())) {
      this.agendaErro.set("escolha a data e o horário de abertura.");
      return;
    }
    if (fecha && fecha <= abre) {
      this.agendaErro.set("o encerramento precisa ser depois da abertura.");
      return;
    }
    const erro = await erroDe(
      this.claims.agendar(
        this.ceg().id,
        abre.toISOString(),
        this.avisoMinutos(),
        fecha?.toISOString(),
      ),
    );
    this.agendaErro.set(erro ?? "");
    this.agendaSalva.set(!erro);
  }

  protected async encerrar(): Promise<void> {
    await this.avisos.tentar(this.claims.encerrar(this.ceg().id));
  }

  /** Código do item no banco (ITM-…). */
  protected codigoBanco(item: CegItem): string | undefined {
    return item.bancoId ? this.banco.porId(item.bancoId)?.codigo : undefined;
  }

  protected async removerItem(item: CegItem): Promise<void> {
    const banco = this.codigoBanco(item);
    const ok = await this.confirm.confirmar({
      titulo: `tirar o #${item.codigo} da CEG?`,
      mensagem: `${item.nome} sai do inventário da CEG e ${banco ?? "o item"} volta livre para o banco de itens.`,
      confirmar: "tirar da CEG",
    });
    if (ok) await this.avisos.tentar(this.claims.removerItem(item.id));
  }

  protected async atrelarAMim(item: CegItem): Promise<void> {
    await this.avisos.tentar(this.claims.atrelarAMim(item.id), {
      titulo: "o item é seu",
      icone: "like",
    });
  }

  protected async devolver(item: CegItem): Promise<void> {
    const ok = await this.confirm.confirmar({
      titulo: `devolver o #${item.codigo}?`,
      mensagem: `${item.nome} deixa de ser seu e volta a ficar disponível.`,
      confirmar: "devolver",
      icone: "caution",
    });
    if (ok) await this.avisos.tentar(this.claims.devolverMeuItem(item.id));
  }

  /** "pago" pede o comprovante: o que a joiner enviou (para conferir) ou um anexado agora. */
  protected async onPagamento(item: CegItem, e: Event): Promise<void> {
    const select = e.target as HTMLSelectElement;
    const pagamento = select.value as PagamentoItem;
    // Controlado: o select só muda junto com o estado (o comprovante pode ser cancelado)
    select.value = item.pagamento ?? "PENDENTE";
    if (pagamento !== "PAGO") {
      await this.avisos.tentar(this.claims.marcarPagamento(item.id, pagamento));
      return;
    }
    const r = await this.comprovantes.pedir({
      titulo: `pagamento do #${item.codigo}`,
      mensagem: item.comprovantes?.length
        ? "confira o comprovante recebido antes de marcar como pago."
        : "anexe o comprovante do pagamento que você recebeu.",
      valor: item.valor,
      existentes: item.comprovantes,
      confirmar: "marcar como pago",
    });
    if (r) await this.avisos.tentar(this.claims.marcarPagamento(item.id, "PAGO", r.arquivo));
  }

  protected alternarConferir(): void {
    this.querSoConferir.set(!this.soConferir());
  }

  protected tituloPagamento(item: CegItem): string {
    return `#${item.codigo} ${item.nome} · ${brl(item.valor)}`;
  }

  /** Depois de ver os comprovantes enviados. */
  protected async confirmarPago(item: CegItem): Promise<void> {
    await this.avisos.tentar(this.claims.marcarPagamento(item.id, "PAGO"));
  }

  protected async incluirImagens(e: Event): Promise<void> {
    const campo = e.target as HTMLInputElement;
    const escolhidas = [...(campo.files ?? [])];
    campo.value = "";
    if (escolhidas.length === 0 || this.enviandoImagens()) return;
    this.enviandoImagens.set(true);
    const enviar = async () =>
      this.cegs.incluirImagens(this.ceg().id, await Promise.all(escolhidas.map(prepararImagem)));
    await this.avisos.tentar(enviar(), { titulo: "imagens incluídas", icone: "like" });
    this.enviandoImagens.set(false);
  }

  protected async excluirImagem(id: string): Promise<void> {
    if (await this.confirm.confirmar({ titulo: "excluir esta imagem da CEG?" })) {
      await this.avisos.tentar(this.cegs.excluirImagem(id));
    }
  }

  protected fmtDataHora(iso: string): string {
    return new Date(iso).toLocaleString("pt-BR", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  /** Quantas joiners receberam a cobrança da caixa. */
  protected qtdCobrados(porJoiner: Record<string, number>): number {
    return Object.keys(porJoiner).length;
  }

  /** Link do WhatsApp (só dígitos, com DDI 55). */
  protected whatsapp(telefone: string): string {
    return `https://wa.me/55${telefone.replace(/\D/g, "")}`;
  }
}

/** ISO → valor de <input type="datetime-local"> no fuso local. */
function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
