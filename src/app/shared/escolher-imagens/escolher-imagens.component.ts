import { Component, DestroyRef, inject, input, model, signal } from "@angular/core";
import { prepararImagem } from "@/lib/imagem";
import { TIPOS_IMAGEM } from "@/lib/mensagens-types";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

export interface ImagemEscolhida {
  arquivo: File;
  url: string;
}

/** Escolhe várias imagens antes de enviar, com prévia. Fotos acima de 4 MB são reduzidas. */
@Component({
  selector: "app-escolher-imagens",
  imports: [IconeSolidoDirective],
  templateUrl: "./escolher-imagens.component.html",
  styleUrl: "./escolher-imagens.component.scss",
})
export class EscolherImagensComponent {
  readonly imagens = model.required<ImagemEscolhida[]>();
  /** Sem ele, não há limite de quantidade. */
  readonly max = input(Infinity);
  /** Miniaturas pequenas em linha, para listas de itens. */
  readonly compacto = input(false);
  /** Texto do botão no modo compacto (leitor de tela). */
  readonly rotulo = input("adicionar imagens");
  readonly desabilitado = input(false);

  private readonly confirm = inject(ConfirmService);
  protected readonly ACEITA = TIPOS_IMAGEM.join(",");
  protected readonly erro = signal("");
  private readonly urls = new Set<string>();

  constructor() {
    inject(DestroyRef).onDestroy(() => this.urls.forEach((u) => URL.revokeObjectURL(u)));
  }

  protected async escolher(e: Event): Promise<void> {
    const campo = e.target as HTMLInputElement;
    const arquivos = [...(campo.files ?? [])];
    campo.value = "";
    this.erro.set("");
    for (const original of arquivos) {
      try {
        const arquivo = await prepararImagem(original);
        if (this.imagens().length >= this.max()) {
          this.erro.set(`máximo de ${this.max()} imagens.`);
          return;
        }
        const url = URL.createObjectURL(arquivo);
        this.urls.add(url);
        this.imagens.update((l) => [...l, { arquivo, url }]);
      } catch (err) {
        this.erro.set((err as Error).message);
      }
    }
  }

  protected async tirar(url: string): Promise<void> {
    if (!(await this.confirm.confirmar({ titulo: "excluir esta imagem?" }))) return;
    this.imagens.update((l) => l.filter((i) => i.url !== url));
    this.urls.delete(url);
    URL.revokeObjectURL(url);
  }
}
