import { COR_META, gruposSemPar, nomeDoGrupo, paresDoGrupo, regraDoGrupo } from "@/lib/grupos";
import { SeloGrupoComponent } from "@/shared/selo-grupo/selo-grupo.component";
import { FiltroTagsComponent } from "@/shared/filtro-tags/filtro-tags.component";
import { tagsComGrupo } from "@/lib/grupos-kpop";
import { tagsEmUso, temTags } from "@/lib/tags";
import {
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
  viewChild,
} from "@angular/core";
import { semEmojiFinal } from "@/lib/utils";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import {
  CLAIM_STATUS_META,
  ITEM_STATUS_META,
  itensCitados,
  type CegItem,
  type Claim,
} from "@/lib/claims-types";
import { ClaimsService, type ClaimMensagemNaTela } from "@/services/claims.service";
import { EstadoEntregaComponent } from "@/shared/estado-entrega/estado-entrega.component";
import { EstadoEnvioComponent } from "@/shared/estado-envio/estado-envio.component";
import { brl } from "@/components/gom/gerenciamento-cegs/cegs.model";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

interface LinhaChat {
  mensagem: ClaimMensagemNaTela;
  minha: boolean;
  /** A última própria já entregue: é a que escreve o estado. */
  ultimaMinha: boolean;
  claims: { claim: Claim; item: CegItem | undefined; posicao: number }[];
}

/**
 * Chat de uma rodada de claims. Mensagens de claim mostram cada item pedido com o status e,
 * enquanto pendente, a posição na fila. A joiner separa os itens antes da
 * abertura (rascunho) e pede todos com um toque quando a rodada abre.
 */
@Component({
  selector: "app-claim-chat",
  imports: [
    SeloGrupoComponent,
    FiltroTagsComponent,
    IconeSolidoDirective,
    LinkPerfilComponent,
    EstadoEnvioComponent,
    EstadoEntregaComponent,
  ],
  templateUrl: "./claim-chat.component.html",
  styleUrl: "./claim-chat.component.scss",
})
export class ClaimChatComponent {
  readonly cegId = input.required<string>();
  readonly meuId = input.required<string>();
  /** Joiner: mostra os itens para separar e o rascunho do claim. */
  readonly modoJoiner = input(false);

  protected readonly claimsService = inject(ClaimsService);

  protected readonly semEmojiFinal = semEmojiFinal;
  protected readonly CLAIM_META = CLAIM_STATUS_META;
  protected readonly ITEM_META = ITEM_STATUS_META;
  protected readonly brl = brl;

  protected readonly texto = linkedSignal(() => {
    this.cegId();
    return "";
  });

  protected readonly estado = computed(() => this.claimsService.estado(this.cegId()));
  protected readonly itens = computed(() => this.claimsService.itensDa(this.cegId()));
  /** Itens que a joiner ainda pode pedir. */
  protected readonly atalhos = computed(() =>
    this.modoJoiner() ? this.claimsService.itensParaPedir(this.cegId()) : [],
  );
  protected readonly tagsEscolhidas = linkedSignal<string, string[]>({
    source: this.cegId,
    computation: () => [],
  });
  /** Com o grupo de k-pop. Só as dos itens: as da CEG valem para todos e não separam nada. */
  protected readonly tags = computed(() => tagsEmUso(this.visiveis().map(tagsComGrupo)));
  protected readonly visiveis = computed(() =>
    this.atalhos().filter((i) => temTags(tagsComGrupo(i), this.tagsEscolhidas())),
  );
  /** Itens já separados, esperando o envio. */
  protected readonly rascunho = computed(() =>
    this.modoJoiner() ? this.claimsService.rascunhoDa(this.cegId()) : [],
  );
  protected readonly noRascunho = computed(() => new Set(this.rascunho().map((i) => i.id)));
  protected readonly totalRascunho = computed(() =>
    this.rascunho().reduce((s, i) => s + i.valor, 0),
  );
  /**
   * Grupos sem o par: do rascunho, do que está sendo digitado e dos claims na fila. O par também
   * pode ser um item já confirmado.
   */
  protected readonly semPar = computed(() => {
    if (!this.modoJoiner()) return [];
    const novos = [...this.rascunho(), ...itensCitados(this.texto(), this.atalhos())];
    const pedidos = this.claimsService.itensPedidos(this.cegId());
    const naFila = pedidos.filter((i) => i.status !== "CONFIRMADO");
    return gruposSemPar([...novos, ...naFila], [...novos, ...pedidos]);
  });
  protected readonly regra = regraDoGrupo;
  protected readonly pares = paresDoGrupo;
  protected readonly COR = COR_META;
  protected readonly nomeDoGrupo = nomeDoGrupo;
  /** Itens em lista, com nome inteiro e valor, em vez da fileira de códigos. */
  protected readonly listaAberta = signal(false);

  private readonly sala = this.claimsService.acompanhar(this.cegId);
  /** Mensagens da sala (null = carregando). */
  protected readonly mensagens = this.sala.mensagens;
  protected readonly falhou = this.sala.falhou;

  private readonly scroller = viewChild<ElementRef<HTMLElement>>("scroller");

  protected readonly linhas = computed<LinhaChat[]>(() => {
    const itens = new Map(this.itens().map((i) => [i.id, i] as const));
    const mensagens = this.mensagens() ?? [];
    const minha = (m: ClaimMensagemNaTela) => m.autorId === this.meuId();
    const ultimaMinha = mensagens.filter((m) => minha(m) && !m.envio).at(-1)?.id;
    return mensagens.map((m) => ({
      mensagem: m,
      minha: minha(m),
      ultimaMinha: m.id === ultimaMinha,
      claims: (m.claimIds ?? [])
        .map((id) => this.claimsService.claimPorId(id))
        .filter((c): c is Claim => !!c)
        .map((claim) => ({
          claim,
          item: itens.get(claim.itemId),
          posicao: claim.status === "PENDENTE" ? this.claimsService.posicaoNaFila(claim) : 0,
        })),
    }));
  });

  constructor() {
    // Só rola quando chega mensagem ou o envio falha (não a cada consulta)
    const ultima = computed(() => {
      const m = this.mensagens()?.at(-1);
      return m && `${m.id} ${m.envio?.estado}`;
    });
    afterRenderEffect(() => {
      ultima();
      const el = this.scroller()?.nativeElement;
      if (el) el.scrollTop = el.scrollHeight;
    });
  }

  protected alternar(item: CegItem): void {
    this.claimsService.alternarNoRascunho(this.cegId(), item.id);
  }

  protected enviarRascunho(): void {
    this.claimsService.enviarRascunho(this.cegId());
    this.listaAberta.set(false);
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      this.submit();
    }
  }

  protected submit(): void {
    const texto = this.texto().trim();
    if (!texto) return;
    this.claimsService.enviar(this.cegId(), texto);
    this.texto.set("");
  }

  protected placeholder(): string {
    if (!this.modoJoiner()) return "mensagem para a sala…";
    return this.estado() === "ABERTA"
      ? "código do item (ex: 03 e 05)…"
      : "converse enquanto não abre…";
  }

  protected fmtHora(iso: string): string {
    return new Date(iso).toLocaleTimeString("pt-BR", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  }

  protected bolhaClass(linha: LinhaChat): string {
    if (linha.minha) return "rounded-2xl rounded-br-md bg-primary text-primary-foreground";
    return linha.mensagem.tipo === "CLAIM"
      ? "rounded-2xl rounded-bl-md border border-amber-200 bg-amber-50/60 text-foreground dark:border-amber-500/30 dark:bg-amber-500/10"
      : "rounded-2xl rounded-bl-md border border-border/60 bg-muted/60 text-foreground";
  }
}
