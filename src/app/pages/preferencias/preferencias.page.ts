import {
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  inject,
  signal,
  viewChild,
} from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { ActivatedRoute, RouterLink } from "@angular/router";
import { CadastrarComunidadeComponent } from "@/components/joiner/cadastrar-comunidade/cadastrar-comunidade.component";
import { EntrarComunidadeComponent } from "@/components/joiner/entrar-comunidade/entrar-comunidade.component";
import { AvisosSettingsComponent } from "@/components/auth/avisos-settings/avisos-settings.component";
import { MeusDadosComponent } from "@/components/auth/meus-dados/meus-dados.component";
import { TelefoneVisivelComponent } from "@/components/auth/telefone-visivel/telefone-visivel.component";
import { PrivacidadePerfilComponent } from "@/components/auth/privacidade-perfil/privacidade-perfil.component";
import { SenhaFormComponent } from "@/components/auth/senha-form/senha-form.component";
import { TutorialSettingsComponent } from "@/components/tutorial/tutorial-settings/tutorial-settings.component";
import { rotaPerfil } from "@/lib/perfil";
import { AuthService } from "@/services/auth.service";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

/** Rota "/preferencias" — avisos, perfil privado, tutorial, comunidades, senha e privacidade, para todos os roles (link no menu da foto). */
@Component({
  selector: "app-preferencias-page",
  imports: [
    CadastrarComunidadeComponent,
    AvisosSettingsComponent,
    EntrarComunidadeComponent,
    IconeSolidoDirective,
    MeusDadosComponent,
    PrivacidadePerfilComponent,
    TelefoneVisivelComponent,
    RouterLink,
    SenhaFormComponent,
    TutorialSettingsComponent,
  ],
  templateUrl: "./preferencias.page.html",
  styleUrl: "./preferencias.page.scss",
})
export class PreferenciasPage {
  protected readonly auth = inject(AuthService);
  protected readonly meuPerfil = computed(() => rotaPerfil(this.auth.user()?.username ?? ""));
  protected readonly trocandoSenha = signal(false);
  protected readonly senhaSalva = signal(false);

  /** "#comunidades", do menu da foto, e "#visibilidade", da tela social. */
  private readonly fragmento = toSignal(inject(ActivatedRoute).fragment);
  private readonly comunidades = viewChild("comunidades", { read: ElementRef<HTMLElement> });
  private readonly visibilidade = viewChild("visibilidade", { read: ElementRef<HTMLElement> });

  constructor() {
    afterRenderEffect(() => {
      const f = this.fragmento();
      const parte =
        f === "comunidades"
          ? this.comunidades()
          : f === "visibilidade"
            ? this.visibilidade()
            : null;
      if (parte) {
        parte.nativeElement.scrollIntoView({ block: "start" });
      }
    });
  }

  protected abrirSenha(): void {
    this.senhaSalva.set(false);
    this.trocandoSenha.set(true);
  }

  protected aoSalvarSenha(): void {
    this.trocandoSenha.set(false);
    this.senhaSalva.set(true);
  }
}
