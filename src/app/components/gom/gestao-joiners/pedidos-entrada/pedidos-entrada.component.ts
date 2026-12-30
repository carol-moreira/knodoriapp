import { Component, inject, signal } from "@angular/core";
import { avisarIdade } from "@/lib/auth";
import { PAPEL_META, type PedidoEntrada } from "@/lib/comunidade-types";
import { ComunidadeService } from "@/services/comunidade.service";
import { AvatarComponent } from "@/shared/avatar/avatar.component";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

/** Quem usou um código da comunidade e espera aprovação. Pedidos para a equipe só a dona recebe. */
@Component({
  selector: "app-pedidos-entrada",
  imports: [AvatarComponent, IconeSolidoDirective, LinkPerfilComponent],
  templateUrl: "./pedidos-entrada.component.html",
  styleUrl: "./pedidos-entrada.component.scss",
})
export class PedidosEntradaComponent {
  protected readonly comunidade = inject(ComunidadeService);
  private readonly avisos = inject(AvisosService);
  private readonly confirm = inject(ConfirmService);
  protected readonly avisarIdade = avisarIdade;
  protected readonly PAPEL_META = PAPEL_META;
  protected readonly enviando = signal<string | null>(null);

  protected async responder(p: PedidoEntrada, aprovar: boolean): Promise<void> {
    if (this.enviando()) return;
    const equipe = p.papel === "ADMIN";
    if (aprovar && equipe) {
      const ok = await this.confirm.confirmar({
        titulo: `dar acesso de admin a ${p.nome}?`,
        mensagem:
          "admins veem os dados de joiners e gerenciam CEGs, pagamentos, envios e mensagens desta comunidade.",
        confirmar: "dar acesso",
        icone: "protect",
      });
      if (!ok) return;
    }
    if (!aprovar) {
      const ok = await this.confirm.confirmar({
        titulo: `recusar a entrada de ${p.nome}?`,
        mensagem: "a pessoa recebe um aviso e pode pedir de novo com o código.",
        confirmar: "recusar",
        icone: "forbid",
      });
      if (!ok) return;
    }
    this.enviando.set(p.id);
    await this.avisos.tentar(
      this.comunidade.responderEntrada(p.id, aprovar),
      aprovar
        ? {
            titulo: `${p.nome} entrou na ${equipe ? "equipe" : "comunidade"}`,
            icone: "people-plus",
          }
        : undefined,
    );
    this.enviando.set(null);
  }
}
