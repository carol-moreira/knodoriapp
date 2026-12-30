import {
  Component,
  ElementRef,
  computed,
  inject,
  input,
  model,
  signal,
  viewChild,
} from "@angular/core";
import { MAX_TAG, MAX_TAGS, juntarTags, lerTags, semAcento, tagsEmUso } from "@/lib/tags";
import { BancoItensService } from "@/services/banco-itens.service";
import { CegsService } from "@/services/cegs.service";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { inputValue } from "@/shared/dom";

/**
 * Campo de tags da equipe. Enter, vírgula ou sair do campo inclui o que foi digitado; as tags que a
 * comunidade já usa aparecem como sugestão, para a mesma tag não ser escrita de dois jeitos.
 */
@Component({
  selector: "app-campo-tags",
  imports: [IconeSolidoDirective],
  templateUrl: "./campo-tags.component.html",
  styleUrl: "./campo-tags.component.scss",
})
export class CampoTagsComponent {
  readonly tags = model<string[]>([]);
  readonly rotulo = input("tags");
  readonly placeholder = input("grupo, membro, era…");

  private readonly cegs = inject(CegsService);
  private readonly banco = inject(BancoItensService);
  private readonly campo = viewChild<ElementRef<HTMLInputElement>>("campo");
  protected readonly texto = signal("");
  protected readonly foco = signal(false);
  protected readonly cheio = computed(() => this.tags().length >= MAX_TAGS);

  protected readonly sugestoes = computed(() => {
    if (!this.foco() || this.cheio()) return [];
    const usadas = new Set(this.tags().map(semAcento));
    const q = semAcento(this.texto().trim());
    return tagsEmUso([
      ...this.cegs.cegs().map((c) => c.tags),
      ...this.banco.itens().map((i) => i.tags),
    ])
      .filter((t) => !usadas.has(semAcento(t)) && semAcento(t).includes(q))
      .slice(0, 6);
  });

  protected digitar(e: Event): void {
    const texto = inputValue(e);
    this.texto.set(texto);
    if (texto.includes(",")) this.incluir(texto);
  }

  protected onKeydown(e: KeyboardEvent): void {
    if (e.isComposing) return;
    if (e.key === "Enter" && this.texto().trim()) {
      e.preventDefault();
      this.incluir(this.texto());
    } else if (e.key === "Backspace" && !this.texto()) {
      this.tags.update((t) => t.slice(0, -1));
    }
  }

  protected incluir(texto: string): void {
    const novas = lerTags(texto).map((t) => t.slice(0, MAX_TAG).trim());
    this.tags.update((t) => juntarTags(t, novas).slice(0, MAX_TAGS));
    this.texto.set("");
    // Na hora, sem esperar a tela: quem digita rápido não emenda a próxima tag nesta
    const campo = this.campo()?.nativeElement;
    if (campo) campo.value = "";
  }

  protected sair(): void {
    this.foco.set(false);
    if (this.texto().trim()) this.incluir(this.texto());
  }

  protected tirar(tag: string): void {
    this.tags.update((t) => t.filter((x) => x !== tag));
  }
}
