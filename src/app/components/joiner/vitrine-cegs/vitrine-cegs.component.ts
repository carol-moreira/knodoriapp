import { gruposSemPar, nomeDoGrupo, paresDoGrupo, regraDoGrupo, type Grupo } from "@/lib/grupos";
import { ListaTagsComponent } from "@/shared/lista-tags/lista-tags.component";
import { FiltroTagsComponent } from "@/shared/filtro-tags/filtro-tags.component";
import { tagsComGrupo } from "@/lib/grupos-kpop";
import { achou, tagsEmUso, temTags } from "@/lib/tags";
import { inputValue } from "@/shared/dom";
import { AVULSO_EM_VENDA, CEG_STATUS_META } from "@/lib/ceg-status";
import { Component, computed, ElementRef, effect, inject, input, signal } from "@angular/core";
import { AnuncioCardComponent } from "@/components/club/anuncio-card/anuncio-card.component";
import { statusDoAnuncio } from "@/lib/anuncios";
import { AnunciosService } from "@/services/anuncios.service";
import { RouterLink } from "@angular/router";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { EntrarComunidadeComponent } from "@/components/joiner/entrar-comunidade/entrar-comunidade.component";
import { RodadaStatusComponent } from "@/components/claims/rodada-status/rodada-status.component";
import {
  CLAIM_STATUS_META,
  ITEM_STATUS_META,
  type CegItem,
  type Claim,
  type ItemAvulso,
} from "@/lib/claims-types";
import { AuthService } from "@/services/auth.service";
import { ClaimsService, type ResultadoEnvio } from "@/services/claims.service";
import { ComunidadeService } from "@/services/comunidade.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { rotuloOrigem } from "@/lib/origem";
import { GaleriaImagensComponent } from "@/shared/galeria-imagens/galeria-imagens.component";
import { descontoDe } from "@/lib/desconto";
import { ItemVitrineComponent, type ItemNaVitrine } from "./item-vitrine/item-vitrine.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import {
  INPUT_CLS,
  brl,
  fmtDate,
  type CegGOM,
} from "@/components/gom/gerenciamento-cegs/cegs.model";

type Filtro = "TODAS" | "SALE" | "ABERTA" | "EM_BREVE";

const FILTROS: { value: Filtro; label: string }[] = [
  { value: "TODAS", label: "todas" },
  { value: "SALE", label: "SALE" },
  { value: "ABERTA", label: "claims abertos" },
  { value: "EM_BREVE", label: "em breve" },
];

/**
 * Rota "/vitrine" — CEGs abertas da comunidade em que a joiner está e itens avulsos (fora de CEG), com o
 * claim direto. Item de CEG com claim confirmado sai da vitrine. Os que têm desconto vêm antes, em SALE.
 * O claim feito aqui vira uma mensagem na sala da rodada (mesmo fluxo do chat de claims).
 */
@Component({
  selector: "app-vitrine-cegs",
  imports: [
    AnuncioCardComponent,
    FiltroTagsComponent,
    ListaTagsComponent,
    EntrarComunidadeComponent,
    ItemVitrineComponent,
    GaleriaImagensComponent,
    IconeSolidoDirective,
    RouterLink,
    RodadaStatusComponent,
  ],
  templateUrl: "./vitrine-cegs.component.html",
  styleUrl: "./vitrine-cegs.component.scss",
})
export class VitrineCegsComponent {
  private readonly auth = inject(AuthService);
  private readonly comunidade = inject(ComunidadeService);
  private readonly confirm = inject(ConfirmService);
  private readonly avisos = inject(AvisosService);
  protected readonly claims = inject(ClaimsService);
  protected readonly rotuloOrigem = rotuloOrigem;
  protected readonly fmtDate = fmtDate;

  private readonly anuncios = inject(AnunciosService);
  /** `?repasse=<anúncio>`: quem veio do joiner shop vê o item em destaque. */
  readonly repasse = input<string>();

  /** Itens desta comunidade que joiners anunciaram para repasse; o que veio do joiner shop, antes. */
  protected readonly repasses = computed(() => {
    const atual = this.atual()?.id;
    if (!atual || this.filtro() !== "TODAS" || this.tagsEscolhidas().length) return [];
    return this.anuncios.recurso
      .valor()
      .filter(
        (a) =>
          a.repasse?.comunidade.id === atual &&
          !a.meu &&
          !a.oculto &&
          statusDoAnuncio(a) !== "VENDIDO" &&
          achou(this.busca(), [a.titulo, a.descricao, a.repasse.origem, a.autor.username]),
      )
      .sort((a, b) => Number(b.id === this.repasse()) - Number(a.id === this.repasse()));
  });
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);
  private rolou = false;
  private readonly _rolar = effect(() => {
    const id = this.repasse();
    if (this.rolou || !id || !this.repasses().some((a) => a.id === id)) return;
    this.rolou = true;
    setTimeout(() =>
      this.el.nativeElement
        .querySelector("[data-testid=repasses]")
        ?.scrollIntoView({ block: "start" }),
    );
  });
  /** O anúncio do link saiu da página (vendido, em envio ou excluído). */
  protected readonly repasseSumiu = computed(
    () =>
      !!this.repasse() &&
      this.anuncios.recurso.estado() === "pronto" &&
      !this.anuncios.recurso.valor().some((a) => a.id === this.repasse()),
  );

  protected readonly filtro = signal<Filtro>("TODAS");
  protected readonly busca = signal("");
  protected readonly tagsEscolhidas = signal<string[]>([]);
  protected readonly INPUT_CLS = INPUT_CLS;
  protected readonly val = inputValue;
  private readonly procurando = computed(
    () => !!this.busca().trim() || this.tagsEscolhidas().length > 0,
  );
  /** Retorno do último claim, por CEG (ou `avulsos` / `sale`). */
  protected readonly feedback = signal<Partial<Record<string, { ok: boolean; texto: string }>>>({});

  /** A comunidade ativa; undefined se a joiner não participa dela. */
  protected readonly atual = this.comunidade.daJoiner;
  protected readonly saiu = computed(() => !!this.auth.user()?.comunidadeId);

  /** CEGs abertas da comunidade: claims abertos primeiro, depois as agendadas. */
  protected readonly vitrine = computed(() => {
    const ordem = { ABERTA: 0, AGENDADA: 1, SEM_AGENDA: 2, ENCERRADA: 3 };
    return this.claims
      .cegsDaJoiner()
      .filter((c) => c.status === "ABERTA")
      .map((ceg) => ({
        ceg,
        estado: this.claims.estado(ceg.id),
        itens: this.claims
          .itensDa(ceg.id)
          .filter((i) => i.status !== "CONFIRMADO" && this.combina(i, ceg))
          .map((i) => this.daCeg(ceg, i)),
        temItens: this.claims.itensDa(ceg.id).length > 0,
      }))
      .filter((v) => {
        // Procurando, a CEG só fica se ela mesma ou algum item combina
        if (this.procurando() && !v.itens.length && !this.combina(undefined, v.ceg)) return false;
        if (this.filtro() === "ABERTA") return v.estado === "ABERTA";
        if (this.filtro() === "EM_BREVE")
          return v.estado === "AGENDADA" || v.estado === "SEM_AGENDA";
        return true;
      })
      .sort((a, b) => ordem[a.estado] - ordem[b.estado]);
  });

  /** Itens avulsos; não têm rodada, então ficam fora do filtro "em breve". */
  protected readonly avulsos = computed(() =>
    this.filtro() === "EM_BREVE"
      ? []
      : this.claims.avulsos
          .valor()
          .filter((i) => this.combina(i))
          .map((i) => this.doAvulso(i)),
  );

  /** Com desconto e à venda, de qualquer CEG ou avulso, do maior desconto para o menor. */
  protected readonly sale = computed(() =>
    [...this.vitrine().flatMap((v) => v.itens), ...this.avulsos()]
      .filter((i) => this.emSale(i))
      .sort((a, b) => descontoDe(b.valor, b.valorCheio) - descontoDe(a.valor, a.valorCheio)),
  );
  protected readonly soSale = computed(() => this.filtro() === "SALE");
  /** O avulso em SALE fica só lá; o de CEG também continua na lista da CEG dele. */
  protected readonly avulsosFora = computed(() => this.avulsos().filter((i) => !this.emSale(i)));
  protected readonly filtros = computed(() =>
    FILTROS.filter((f) => f.value !== "SALE" || this.soSale() || this.sale().length > 0),
  );

  private emSale(i: ItemNaVitrine): boolean {
    return i.acao !== "COMPRA" && !i.indisponivel && descontoDe(i.valor, i.valorCheio) > 0;
  }

  /** Tags do que está na tela, para refinar o filtro. */
  protected readonly tags = computed(() =>
    tagsEmUso([
      ...this.vitrine().flatMap((v) => [v.ceg.tags, ...v.itens.map(tagsComGrupo)]),
      ...this.avulsos().map(tagsComGrupo),
    ]),
  );

  /** O item responde pelas próprias tags e pelas da CEG dele; sem item, só a CEG. */
  private combina(item?: CegItem | ItemAvulso, ceg?: CegGOM): boolean {
    const tags = [...(item ? tagsComGrupo(item) : []), ...(ceg?.tags ?? [])];
    return (
      temTags(tags, this.tagsEscolhidas()) &&
      achou(this.busca(), [
        item?.codigo,
        item?.nome,
        ceg?.codigo,
        ceg?.nome,
        item?.grupo && nomeDoGrupo(item.grupo),
        ...tags,
      ])
    );
  }

  /** Sala dos avulsos: existe a partir do primeiro claim. */
  protected readonly salaAvulsos = computed(
    () => this.claims.cegsDaJoiner().find((s) => s.avulsos)?.id,
  );

  private daCeg(ceg: CegGOM, item: CegItem): ItemNaVitrine {
    const meu = this.claims.meuClaimNoItem(item.id);
    const fila = this.claims.filaDoItem(item.id).length;
    return {
      ...item,
      origem: ceg.nome,
      selos: [
        meu
          ? this.seloDoClaim(
              meu.status,
              meu.status === "PENDENTE" ? this.claims.posicaoNaFila(meu) : 0,
            )
          : this.seloDoItem(item.status, item.status === "RESERVADO" ? fila : 0),
      ],
      acao: meu ? null : "CLAIM",
      comFila: item.status === "RESERVADO",
      bloqueio:
        this.claims.estado(ceg.id) === "ABERTA"
          ? undefined
          : (this.claims.bloqueioDeClaim(ceg.id) ?? "claims fechados"),
      darClaim: (chave) => this.darClaim(ceg, item, chave),
    };
  }

  private doAvulso(item: ItemAvulso): ItemNaVitrine {
    const { etapa, minhaPosicao, naFila, aceitaClaim, meu } = item;
    return {
      ...item,
      origem: "item avulso",
      selos: [
        ...(AVULSO_EM_VENDA.includes(etapa)
          ? []
          : [{ texto: CEG_STATUS_META[etapa].label, cls: CEG_STATUS_META[etapa].badge }]),
        minhaPosicao
          ? this.seloDoClaim("PENDENTE", minhaPosicao)
          : this.seloDoItem(naFila > 0 || !aceitaClaim ? "RESERVADO" : "DISPONIVEL", naFila, meu),
      ],
      acao: meu ? "COMPRA" : minhaPosicao || !aceitaClaim ? null : "CLAIM",
      comFila: naFila > 0,
      indisponivel: !aceitaClaim,
      darClaim: (chave = "avulsos") =>
        this.pedir(chave, item, naFila, this.salaAvulsos(), () =>
          this.claims.darClaimAvulso(item.id),
        ),
    };
  }

  private seloDoClaim(status: Claim["status"], posicao: number) {
    const { label, badge } = CLAIM_STATUS_META[status];
    return {
      texto: `meu claim · ${label}${posicao > 1 ? ` (${posicao}º na fila)` : ""}`,
      cls: badge,
    };
  }

  private seloDoItem(status: CegItem["status"], fila: number, meu = false) {
    const { label, badge } = ITEM_STATUS_META[status];
    return {
      texto: `${label}${meu ? " para você" : ""}${fila > 0 ? ` · ${fila} na fila` : ""}`,
      cls: badge,
    };
  }

  private darClaim(ceg: CegGOM, item: CegItem, chave = ceg.id): Promise<void> {
    return this.pedir(chave, item, this.claims.filaDoItem(item.id).length, ceg.id, () =>
      this.claims.darClaim(ceg.id, item.id),
    );
  }

  /** Confirma, envia o claim e mostra o retorno no cartão `chave`. */
  private async pedir(
    chave: string,
    item: { codigo: string; nome: string; valor: number; grupo?: Grupo },
    fila: number,
    /** Onde procurar o par do grupo: a CEG do item ou a dos avulsos. */
    cegId: string | undefined,
    enviar: () => Promise<ResultadoEnvio>,
  ): Promise<void> {
    const [semPar] = gruposSemPar([item], cegId ? this.claims.itensPedidos(cegId) : []);
    const aviso = semPar
      ? ` atenção: ${regraDoGrupo(semPar)} dê claim também em um item do ${paresDoGrupo(semPar)}.`
      : "";
    const confirmou = await this.confirm.confirmar({
      titulo: `dar claim no #${item.codigo}?`,
      mensagem: `${item.nome} · ${brl(item.valor)}${
        fila > 0 ? ` — você entra na fila em ${fila + 1}º lugar.` : "."
      } a equipe confirma em seguida.${aviso}`,
      confirmar: "dar claim",
      icone: "five-five",
    });
    if (!confirmou) return;
    let ok = false;
    let texto: string;
    try {
      const r = await enviar();
      ok = r.claims > 0;
      texto = ok
        ? `claim do #${item.codigo} enviado — aguardando a equipe.`
        : `#${item.codigo}: ${r.ignorados[0]?.motivo ?? "não foi possível dar claim"}.`;
    } catch (e) {
      texto = (e as Error).message;
    }
    this.feedback.update((f) => ({ ...f, [chave]: { ok, texto } }));
    if (ok) {
      this.avisos.sucesso({
        titulo: "claim enviado",
        mensagem: semPar
          ? `falta um item do ${paresDoGrupo(semPar)} para sair junto.`
          : "agora é só esperar a confirmação.",
        icone: "five-five",
      });
    }
  }

  protected filtroClass(f: Filtro): string {
    return `shrink-0 rounded-pill px-3.5 py-1.5 text-xs font-medium transition ${
      this.filtro() === f
        ? "bg-primary text-primary-foreground shadow-sm"
        : "bg-muted text-muted-foreground hover:text-foreground"
    }`;
  }
}
