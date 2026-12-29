import { Component, computed, inject, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { ArrowLeft, CheckCircle2, KeyRound } from "lucide-angular";
import { AparenciaSettingsComponent } from "@/components/auth/aparencia-settings/aparencia-settings.component";
import { CadastrarComunidadeComponent } from "@/components/joiner/cadastrar-comunidade/cadastrar-comunidade.component";
import { AvisosSettingsComponent } from "@/components/auth/avisos-settings/avisos-settings.component";
import { MeusDadosComponent } from "@/components/auth/meus-dados/meus-dados.component";
import { SenhaFormComponent } from "@/components/auth/senha-form/senha-form.component";
import { rotaPerfil } from "@/lib/perfil";
import { AuthService } from "@/services/auth.service";
import { IconDirective } from "@/shared/icon.directive";

/** Rota "/preferencias" — aparência, avisos, senha e privacidade, para todos os roles (link no próprio perfil). */
@Component({
  selector: "app-preferencias-page",
  imports: [
    CadastrarComunidadeComponent,
    AparenciaSettingsComponent,
    AvisosSettingsComponent,
    IconDirective,
    MeusDadosComponent,
    RouterLink,
    SenhaFormComponent,
  ],
  templateUrl: "./preferencias.page.html",
  styleUrl: "./preferencias.page.scss",
})
export class PreferenciasPage {
  protected readonly auth = inject(AuthService);

  protected readonly icons = { ArrowLeft, CheckCircle2, KeyRound };
  protected readonly meuPerfil = computed(() => rotaPerfil(this.auth.user()?.username ?? ""));
  protected readonly trocandoSenha = signal(false);
  protected readonly senhaSalva = signal(false);

  protected abrirSenha(): void {
    this.senhaSalva.set(false);
    this.trocandoSenha.set(true);
  }

  protected aoSalvarSenha(): void {
    this.trocandoSenha.set(false);
    this.senhaSalva.set(true);
  }
}
