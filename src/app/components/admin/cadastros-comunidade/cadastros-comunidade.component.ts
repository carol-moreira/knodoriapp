import { Component, inject, signal } from "@angular/core";
import type { CadastroComunidade } from "@/lib/comunidade-types";
import { ComunidadeService } from "@/services/comunidade.service";
import { AvatarComponent } from "@/shared/avatar/avatar.component";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

/** Fila da admin: GOMs que querem abrir uma comunidade na plataforma. */
@Component({
  selector: "app-cadastros-comunidade",
  imports: [AvatarComponent, IconeSolidoDirective, LinkPerfilComponent],
  templateUrl: "./cadastros-comunidade.component.html",
  styleUrl: "./cadastros-comunidade.component.scss",
})
export class CadastrosComunidadeComponent {
  protected readonly comunidade = inject(ComunidadeService);
  private readonly avisos = inject(AvisosService);
  private readonly confirm = inject(ConfirmService);
  protected readonly enviando = signal<string | null>(null);
  protected readonly respostas = signal<Partial<Record<string, string>>>({});

  protected setResposta(id: string, valor: string): void {
    this.respostas.update((r) => ({ ...r, [id]: valor }));
  }

  protected async responder(c: CadastroComunidade, aprovar: boolean): Promise<void> {
    if (this.enviando()) return;
    const ok = await this.confirm.confirmar(
      aprovar
        ? {
            titulo: `abrir a comunidade ${c.nome}?`,
            mensagem: `${c.gom.username} vira GOM e passa a cadastrar CEGs e receber joiners.`,
            confirmar: "aprovar",
            icone: "home",
          }
        : { titulo: `recusar a comunidade ${c.nome}?`, confirmar: "recusar", icone: "forbid" },
    );
    if (!ok) return;
    this.enviando.set(c.id);
    await this.avisos.tentar(
      this.comunidade.decidirCadastro(c.id, aprovar, this.respostas()[c.id] ?? ""),
      aprovar ? { titulo: `${c.nome} está no ar`, icone: "fireworks" } : undefined,
    );
    this.enviando.set(null);
  }
}
