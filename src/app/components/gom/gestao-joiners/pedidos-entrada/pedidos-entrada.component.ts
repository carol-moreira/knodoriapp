import { Component, inject, signal } from "@angular/core";
import type { PedidoEntrada } from "@/lib/comunidade-types";
import { ComunidadeService } from "@/services/comunidade.service";
import { AvatarComponent } from "@/shared/avatar/avatar.component";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

/** Joiners que usaram o código da comunidade e esperam a aprovação da equipe. */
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
  protected readonly enviando = signal<string | null>(null);

  protected async responder(p: PedidoEntrada, aprovar: boolean): Promise<void> {
    if (this.enviando()) return;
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
      aprovar ? { titulo: `${p.nome} entrou na comunidade`, icone: "people-plus" } : undefined,
    );
    this.enviando.set(null);
  }
}
