import { Component, computed, inject, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { EntrarComunidadeComponent } from "@/components/joiner/entrar-comunidade/entrar-comunidade.component";
import { RodadaStatusComponent } from "@/components/claims/rodada-status/rodada-status.component";
import {
  CLAIM_STATUS_META,
  ITEM_STATUS_META,
  type CegItem,
  type ItemAvulso,
} from "@/lib/claims-types";
import { AuthService } from "@/services/auth.service";
import { ClaimsService, type ResultadoEnvio } from "@/services/claims.service";
import { ComunidadeService } from "@/services/comunidade.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { rotuloOrigem } from "@/lib/origem";
import { GaleriaImagensComponent } from "@/shared/galeria-imagens/galeria-imagens.component";
import { FotoItemComponent } from "@/shared/foto-item/foto-item.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { brl, fmtDate, type CegGOM } from "@/components/gom/gerenciamento-cegs/cegs.model";

type Filtro = "TODAS" | "ABERTA" | "EM_BREVE";

const FILTROS: { value: Filtro; label: string }[] = [
  { value: "TODAS", label: "todas" },
  { value: "ABERTA", label: "claims abertos" },
  { value: "EM_BREVE", label: "em breve" },
];

/**
 * Rota "/vitrine" — CEGs abertas das comunidades da joiner e itens avulsos (livres no banco), com o
 * claim direto. Item com claim confirmado sai da vitrine.
 * O claim feito aqui vira uma mensagem na sala da rodada (mesmo fluxo do chat de claims).
 */
@Component({
  selector: "app-vitrine-cegs",
  imports: [
    EntrarComunidadeComponent,
    FotoItemComponent,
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
  protected readonly ITEM_META = ITEM_STATUS_META;
  protected readonly CLAIM_META = CLAIM_STATUS_META;
  protected readonly filtros = FILTROS;
  protected readonly brl = brl;
  protected readonly rotuloOrigem = rotuloOrigem;
  protected readonly fmtDate = fmtDate;

  protected readonly filtro = signal<Filtro>("TODAS");
  /** Retorno do último claim, por CEG (ou `avulsos:<comunidade>`). */
  protected readonly feedback = signal<Partial<Record<string, { ok: boolean; texto: string }>>>({});

  protected readonly comunidades = computed(() => {
    const id = this.auth.user()?.id;
    return id ? this.comunidade.minhas() : [];
  });

  /** CEGs abertas das comunidades da joiner: claims abertos primeiro, depois as agendadas. */
  protected readonly vitrine = computed(() => {
    const ordem = { ABERTA: 0, AGENDADA: 1, SEM_AGENDA: 2, ENCERRADA: 3 };
    return this.claims
      .cegsDaJoiner()
      .filter((c) => c.status === "ABERTA")
      .map((ceg) => ({
        ceg,
        estado: this.claims.estado(ceg.id),
        itens: this.claims.itensDa(ceg.id).filter((i) => i.status !== "CONFIRMADO"),
        temItens: this.claims.itensDa(ceg.id).length > 0,
        comunidade: this.comunidades().find((c) => c.id === ceg.comunidadeId)?.nome ?? "",
      }))
      .filter((v) => {
        if (this.filtro() === "ABERTA") return v.estado === "ABERTA";
        if (this.filtro() === "EM_BREVE")
          return v.estado === "AGENDADA" || v.estado === "SEM_AGENDA";
        return true;
      })
      .sort((a, b) => ordem[a.estado] - ordem[b.estado]);
  });

  /** Itens avulsos por comunidade; não têm rodada, então ficam fora do filtro "em breve". */
  protected readonly avulsos = computed(() => {
    if (this.filtro() === "EM_BREVE") return [];
    return this.comunidades()
      .map((c) => ({
        comunidade: c,
        itens: this.claims.avulsos.valor().filter((i) => i.comunidadeId === c.id),
        /** Sala dos avulsos: existe a partir do primeiro claim. */
        sala: this.claims.cegsDaJoiner().find((s) => s.avulsos && s.comunidadeId === c.id)?.id,
      }))
      .filter((g) => g.itens.length > 0);
  });

  protected darClaim(ceg: CegGOM, item: CegItem): Promise<void> {
    return this.pedir(ceg.id, item, this.claims.filaDoItem(item.id).length, () =>
      this.claims.darClaim(ceg.id, item.id),
    );
  }

  protected darClaimAvulso(item: ItemAvulso): Promise<void> {
    return this.pedir(`avulsos:${item.comunidadeId}`, item, item.naFila, () =>
      this.claims.darClaimAvulso(item.id),
    );
  }

  /** Confirma, envia o claim e mostra o retorno no cartão `chave`. */
  private async pedir(
    chave: string,
    item: { codigo: string; nome: string; valor: number },
    fila: number,
    enviar: () => Promise<ResultadoEnvio>,
  ): Promise<void> {
    const confirmou = await this.confirm.confirmar({
      titulo: `dar claim no #${item.codigo}?`,
      mensagem: `${item.nome} · ${brl(item.valor)}${
        fila > 0 ? ` — você entra na fila em ${fila + 1}º lugar.` : ""
      } a equipe confirma em seguida.`,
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
        mensagem: "agora é só esperar a confirmação.",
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
