import { Component, inject, input } from "@angular/core";
import { diaMes } from "@/lib/atraso";
import {
  resumoPorTipo,
  totalDaCobranca,
  type CobrancaCeg,
  type CobrancaDaJoiner,
} from "@/lib/cobranca-ceg";
import { AuthService } from "@/services/auth.service";
import { CegsService } from "@/services/cegs.service";
import { AssinaturaComponent } from "@/shared/assinatura/assinatura.component";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ComprovanteChipComponent } from "@/shared/comprovante/comprovante-chip.component";
import { ComprovanteService } from "@/shared/comprovante/comprovante.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";
import { brl, type CegGOM } from "../cegs.model";

/** Cobranças de frete e taxas da CEG, pessoa a pessoa, para a equipe conferir os pagamentos. */
@Component({
  selector: "app-cobrancas-ceg",
  imports: [
    AssinaturaComponent,
    ComprovanteChipComponent,
    IconeSolidoDirective,
    LinkPerfilComponent,
  ],
  templateUrl: "./cobrancas-ceg.component.html",
  styleUrl: "./cobrancas-ceg.component.scss",
})
export class CobrancasCegComponent {
  readonly ceg = input.required<CegGOM>();

  private readonly auth = inject(AuthService);
  private readonly cegs = inject(CegsService);
  private readonly avisos = inject(AvisosService);
  private readonly comprovantes = inject(ComprovanteService);
  private readonly confirm = inject(ConfirmService);
  protected readonly brl = brl;
  protected readonly diaMes = diaMes;
  protected readonly resumo = resumoPorTipo;
  protected readonly total = totalDaCobranca;

  protected pagos(c: CobrancaCeg): number {
    return c.joiners.filter((j) => j.pago).length;
  }

  protected podeCancelar(c: CobrancaCeg): boolean {
    return c.joiners.every(
      (j) => j.comprovantes.length === 0 && (!j.pago || j.joinerId === this.auth.user()?.gomId),
    );
  }

  /** Parte de quem é responsável, vista por ela: um pagamento para si, sem comprovante. */
  protected minhaParte(j: CobrancaDaJoiner): boolean {
    const user = this.auth.user();
    return !!user && user.id === user.gomId && j.joinerId === user.id;
  }

  protected async confirmar(c: CobrancaCeg, j: CobrancaDaJoiner): Promise<void> {
    if (this.minhaParte(j)) {
      await this.avisos.tentar(this.cegs.confirmarCobranca(c.id, j.joinerId));
      return;
    }
    const r = await this.comprovantes.pedir({
      titulo: `frete e taxas de ${j.username}`,
      mensagem: j.comprovantes.length
        ? "confira o comprovante recebido."
        : "anexe o comprovante do pagamento que você recebeu.",
      valor: totalDaCobranca(j),
      existentes: j.comprovantes,
      confirmar: "confirmar pagamento",
    });
    if (r) await this.avisos.tentar(this.cegs.confirmarCobranca(c.id, j.joinerId, r.arquivo));
  }

  protected async desfazer(c: CobrancaCeg, j: CobrancaDaJoiner): Promise<void> {
    const ok = await this.confirm.confirmar({
      titulo: `desfazer o pagamento de ${j.username}?`,
      mensagem: this.minhaParte(j)
        ? "sua parte do frete e das taxas volta a ficar em aberto."
        : "o frete e as taxas voltam a ficar em aberto, e a pessoa recebe um aviso. o comprovante continua guardado.",
      confirmar: "desfazer",
      icone: "back",
    });
    if (ok) await this.avisos.tentar(this.cegs.desfazerCobranca(c.id, j.joinerId));
  }

  protected async cancelar(c: CobrancaCeg): Promise<void> {
    const ok = await this.confirm.confirmar({
      titulo: "cancelar esta cobrança?",
      mensagem: "ninguém precisa mais pagar, e quem foi cobrado recebe um aviso.",
      confirmar: "cancelar cobrança",
    });
    if (ok) await this.avisos.tentar(this.cegs.cancelarCobranca(c.id));
  }
}
