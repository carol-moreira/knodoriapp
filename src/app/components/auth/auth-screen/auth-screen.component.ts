import {
  Component,
  ElementRef,
  afterRenderEffect,
  input,
  output,
  signal,
  viewChild,
} from "@angular/core";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { CapaAberturaComponent } from "../capa-abertura/capa-abertura.component";
import { GoogleButtonComponent } from "../google-button/google-button.component";
import { LoginFormComponent } from "../login-form/login-form.component";
import { RegisterFormComponent } from "../register-form/register-form.component";

type AuthTab = "login" | "register";

/** Capa de abertura por cima do login/cadastro. Cores: visual padrão (ThemeService.setNeutro). */
@Component({
  selector: "app-auth-screen",
  imports: [
    IconeSolidoDirective,
    CapaAberturaComponent,
    GoogleButtonComponent,
    LoginFormComponent,
    RegisterFormComponent,
  ],
  templateUrl: "./auth-screen.component.html",
  styleUrl: "./auth-screen.component.scss",
})
export class AuthScreenComponent {
  /** True na etapa do formulário. Quem decide é a rota (o voltar do aparelho também funciona). */
  readonly formulario = input(false);
  readonly avancar = output<void>();
  readonly voltar = output<void>();
  readonly authSuccess = output<void>();

  protected readonly tab = signal<AuthTab>("login");
  private readonly titulo = viewChild.required<ElementRef<HTMLElement>>("titulo");

  constructor() {
    // A capa fica inerte ao sair: o foco vai para o título (depois do render, sem o inert)
    afterRenderEffect(() => {
      if (this.formulario()) this.titulo().nativeElement.focus({ preventScroll: true });
    });
  }
}
