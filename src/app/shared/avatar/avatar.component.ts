import { Component, computed, input, signal } from "@angular/core";
import { AVATAR_PRESETS, iniciais } from "@/lib/avatar";
import { IconeSolidoDirective } from "../icone-solido/icone-solido.directive";

/**
 * Avatar de uma pessoa: foto enviada (`data:`), foto do Google (`https:`), ícone pronto ou as
 * iniciais (também quando a foto não carrega). Serve também para a logo de uma comunidade. Decorativo: o nome vem do texto ao lado.
 * Tamanho, raio e fonte vêm das classes de quem usa:
 *
 *   <app-avatar [src]="user.avatarUrl" [nome]="user.nome" class="h-8 w-8 rounded-xl text-xs" />
 */
@Component({
  selector: "app-avatar",
  imports: [IconeSolidoDirective],
  templateUrl: "./avatar.component.html",
  styleUrl: "./avatar.component.scss",
  host: {
    "aria-hidden": "true",
    "[class]": "fundo()",
  },
})
export class AvatarComponent {
  readonly src = input<string | null | undefined>();
  readonly nome = input.required<string>();

  /** Foto que não carregou: volta para as iniciais. */
  protected readonly falhou = signal("");

  protected readonly foto = computed(() => {
    const src = this.src();
    return src &&
      /^(data:image\/|https:|\/api\/(avatares|logos)\/)/.test(src) &&
      src !== this.falhou()
      ? src
      : null;
  });
  protected readonly preset = computed(() => AVATAR_PRESETS.find((p) => p.id === this.src()));
  protected readonly iniciais = computed(() => iniciais(this.nome()));

  protected readonly fundo = computed(() => {
    if (this.foto()) return "bg-muted";
    return this.preset()?.bg ?? "bg-primary font-bold text-primary-foreground";
  });
}
