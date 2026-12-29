import { Component, computed, effect, input, model, output, signal } from "@angular/core";
import { AlertCircle, CheckCircle2, Eye, EyeOff } from "lucide-angular";
import { getPasswordStrength, senhaAceita } from "@/lib/auth";
import { IconDirective } from "@/shared/icon.directive";
import { inputValue } from "@/shared/dom";
import { inputCls, labelCls } from "../auth-form.styles";

const REQUIREMENTS = [
  { label: "8+ caracteres", test: (p: string) => p.length >= 8 },
  { label: "letra maiúscula", test: (p: string) => /[A-Z]/.test(p) },
  { label: "número", test: (p: string) => /[0-9]/.test(p) },
  { label: "caractere especial", test: (p: string) => /[^A-Za-z0-9]/.test(p) },
];

const STRENGTH_COLORS = [
  "bg-red-400",
  "bg-orange-400",
  "bg-amber-400",
  "bg-lime-400",
  "bg-lime-500",
];

/** Senha nova + confirmação, com medidor de força. Usado no cadastro, no onboarding e na troca. */
@Component({
  selector: "app-nova-senha-campos",
  imports: [IconDirective],
  templateUrl: "./nova-senha-campos.component.html",
  styleUrl: "./nova-senha-campos.component.scss",
})
export class NovaSenhaCamposComponent {
  readonly rotulo = input("senha");
  readonly mostrarErros = input(false);
  readonly senha = model("");
  /** True quando a senha segue a regra e a confirmação confere. */
  readonly validaChange = output<boolean>();

  protected readonly icons = { AlertCircle, CheckCircle2, Eye, EyeOff };
  protected readonly labelCls = labelCls;
  protected readonly inputCls = inputCls;
  protected readonly val = inputValue;
  protected readonly strengthColors = STRENGTH_COLORS;
  protected readonly bars = [0, 1, 2, 3];

  protected readonly confirma = signal("");
  protected readonly showPassword = signal(false);
  protected readonly tocouSenha = signal(false);
  protected readonly tocouConfirma = signal(false);

  protected readonly strength = computed(() => getPasswordStrength(this.senha()));
  protected readonly requirements = computed(() =>
    REQUIREMENTS.map(({ label, test }) => ({ label, ok: test(this.senha()) })),
  );
  protected readonly senhaErro = computed(() => {
    if (!this.tocouSenha() && !this.mostrarErros()) return "";
    if (this.senha().length < 8) return "mínimo de 8 caracteres.";
    if (!senhaAceita(this.senha())) return "use letras e números.";
    return "";
  });
  protected readonly confirmaErro = computed(() =>
    (this.tocouConfirma() || this.mostrarErros()) && this.confirma() !== this.senha()
      ? "as senhas não coincidem."
      : "",
  );

  constructor() {
    effect(() => {
      this.validaChange.emit(senhaAceita(this.senha()) && this.confirma() === this.senha());
    });
  }
}
