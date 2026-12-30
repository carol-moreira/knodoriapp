import { Component, computed, inject, signal } from "@angular/core";
import { AuthService } from "@/services/auth.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

/** Mostrar ou esconder o telefone da comunidade: em preferências, no próprio perfil e ao anunciar. */
@Component({
  selector: "app-telefone-visivel",
  imports: [IconeSolidoDirective],
  templateUrl: "./telefone-visivel.component.html",
  styleUrl: "./telefone-visivel.component.scss",
})
export class TelefoneVisivelComponent {
  private readonly auth = inject(AuthService);
  private readonly avisos = inject(AvisosService);
  protected readonly salvando = signal(false);
  protected readonly telefone = computed(() => this.auth.user()?.telefone);
  protected readonly visivel = computed(
    () => !!this.telefone() && !!this.auth.user()?.telefoneVisivel,
  );

  protected async alternar(): Promise<void> {
    this.salvando.set(true);
    await this.avisos.tentar(this.auth.salvarPerfil({ telefoneVisivel: !this.visivel() }));
    this.salvando.set(false);
  }
}
