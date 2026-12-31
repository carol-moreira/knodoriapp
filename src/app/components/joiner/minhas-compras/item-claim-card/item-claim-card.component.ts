import { CEG_STATUS_META } from "@/lib/ceg-status";
import { Component, computed, inject, input, output } from "@angular/core";
import { RouterLink } from "@angular/router";
import { rotuloEtapa } from "@/lib/envios-types";
import { COMPROVANTE_ENVIADO } from "@/lib/sucesso";
import { ClaimsService } from "@/services/claims.service";
import { EnviosService } from "@/services/envios.service";
import type { SolicitacaoRepasse } from "@/lib/repasse-types";
import { RepassesService } from "@/services/repasses.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ComprovanteChipComponent } from "@/shared/comprovante/comprovante-chip.component";
import { ComprovanteService } from "@/shared/comprovante/comprovante.service";
import { EstrelasComponent } from "@/shared/estrelas/estrelas.component";
import { FotoItemComponent } from "@/shared/foto-item/foto-item.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";
import { AnunciarRepasseComponent } from "../anunciar-repasse/anunciar-repasse.component";
import {
  ORIGEM_COMPRA,
  SITUACAO_META,
  brl,
  fmtDate,
  repasseDoClaim,
  situacaoDoClaim,
  type ItemClaimJoiner,
} from "../minhas-compras.model";

/** Item de CEG ou avulso em minhas compras: pagamento, etapa, envio, repasse e feedback. */
@Component({
  selector: "app-item-claim-card",
  imports: [
    AnunciarRepasseComponent,
    ComprovanteChipComponent,
    EstrelasComponent,
    FotoItemComponent,
    IconeSolidoDirective,
    LinkPerfilComponent,
    RouterLink,
  ],
  templateUrl: "./item-claim-card.component.html",
  styleUrl: "./item-claim-card.component.scss",
})
export class ItemClaimCardComponent {
  readonly item = input.required<ItemClaimJoiner>();
  /** Marcado para pagar junto com outros. */
  readonly escolhido = input(false);
  readonly escolher = output<void>();
  readonly pagar = output<void>();
  readonly repassar = output<void>();
  readonly darFeedback = output<void>();

  private readonly claims = inject(ClaimsService);
  private readonly envios = inject(EnviosService);
  private readonly repasses = inject(RepassesService);
  private readonly comprovantes = inject(ComprovanteService);
  private readonly avisos = inject(AvisosService);
  protected readonly ORIGEM = ORIGEM_COMPRA;
  protected readonly STATUS = CEG_STATUS_META;
  protected readonly brl = brl;
  protected readonly fmtDate = fmtDate;

  protected readonly situacao = computed(() => situacaoDoClaim(this.item()));
  protected readonly meta = computed(() => SITUACAO_META[this.situacao()]);
  protected readonly envio = computed(() => {
    const envio = this.envios.envioDoItem(this.item().id);
    return envio ? rotuloEtapa(envio.status) : null;
  });
  protected readonly enviado = computed(() => this.envios.itemEnviado(this.item().id));
  protected readonly pronto = computed(() =>
    this.envios.prontos().some((i) => i.refId === this.item().id),
  );
  protected readonly itemRepasse = computed(() => repasseDoClaim(this.item()));
  protected readonly repasse = computed(() => this.repasses.pendentePorItem().get(this.item().id));

  protected cancelarRepasse(r: SolicitacaoRepasse): void {
    void this.repasses.cancelar(r);
  }

  /** O primeiro comprovante vai pelo pagamento em grupo; aqui só os seguintes. */
  protected async enviarOutro(): Promise<void> {
    const i = this.item();
    const r = await this.comprovantes.pedir({
      titulo: `outro comprovante de #${i.codigo}`,
      mensagem: `${i.nome}: a equipe confere junto com o que você já enviou.`,
      valor: i.valor,
    });
    if (r?.arquivo) {
      await this.avisos.tentar(this.claims.enviarComprovante(i.id, r.arquivo), COMPROVANTE_ENVIADO);
    }
  }
}
