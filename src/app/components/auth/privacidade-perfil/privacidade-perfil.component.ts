import { Component, computed, inject, signal } from "@angular/core";
import { AuthService } from "@/services/auth.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

/** Perfil público ou privado, em preferências e no próprio perfil. */
@Component({
  selector: "app-privacidade-perfil",
  imports: [IconeSolidoDirective],
  templateUrl: "./privacidade-perfil.component.html",
  styleUrl: "./privacidade-perfil.component.scss",
})
export class PrivacidadePerfilComponent {
  private readonly auth = inject(AuthService);
  private readonly avisos = inject(AvisosService);
  protected readonly salvando = signal(false);
  protected readonly privado = computed(() => !!this.auth.user()?.perfilPrivado);

  protected async alternar(): Promise<void> {
    this.salvando.set(true);
    await this.avisos.tentar(this.auth.salvarPerfil({ perfilPrivado: !this.privado() }));
    this.salvando.set(false);
  }
}
