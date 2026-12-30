import { Component, inject, input, model } from "@angular/core";
import type { Imagem } from "@/lib/imagem-types";
import { BancoItensService } from "@/services/banco-itens.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import {
  EscolherImagensComponent,
  type ImagemEscolhida,
} from "@/shared/escolher-imagens/escolher-imagens.component";
import { GaleriaImagensComponent } from "@/shared/galeria-imagens/galeria-imagens.component";

/** Fotos de um item em um formulário: as salvas (excluir vale na hora) e as novas, enviadas ao salvar. */
@Component({
  selector: "app-fotos-do-item",
  imports: [EscolherImagensComponent, GaleriaImagensComponent],
  templateUrl: "./fotos-do-item.component.html",
  styleUrl: "./fotos-do-item.component.scss",
})
export class FotosDoItemComponent {
  readonly salvas = input<Imagem[]>([]);
  readonly nome = input.required<string>();
  readonly novas = model.required<ImagemEscolhida[]>();
  readonly desabilitado = input(false);

  private readonly banco = inject(BancoItensService);
  private readonly confirm = inject(ConfirmService);
  private readonly avisos = inject(AvisosService);

  protected async excluir(id: string): Promise<void> {
    if (await this.confirm.confirmar({ titulo: "excluir esta foto do item?" })) {
      await this.avisos.tentar(this.banco.excluirFoto(id));
    }
  }
}
