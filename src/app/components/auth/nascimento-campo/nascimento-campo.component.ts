import { Component, computed, model, signal } from "@angular/core";
import { IDADE_MINIMA, dataDeHoje, erroNascimento } from "@/lib/auth";
import { inputValue } from "@/shared/dom";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { inputCls, labelCls } from "../auth-form.styles";

/** Data de nascimento, obrigatória no cadastro e no aceite de quem ainda não informou. */
@Component({
  selector: "app-nascimento-campo",
  imports: [IconeSolidoDirective],
  templateUrl: "./nascimento-campo.component.html",
  styleUrl: "./nascimento-campo.component.scss",
})
export class NascimentoCampoComponent {
  /** AAAA-MM-DD, ou vazio. */
  readonly valor = model.required<string>();

  protected readonly labelCls = labelCls;
  protected readonly inputCls = inputCls;
  protected readonly val = inputValue;
  protected readonly hoje = dataDeHoje();
  protected readonly minima = IDADE_MINIMA;
  protected readonly tocado = signal(false);
  protected readonly erro = computed(() => (this.tocado() ? erroNascimento(this.valor()) : null));
}
