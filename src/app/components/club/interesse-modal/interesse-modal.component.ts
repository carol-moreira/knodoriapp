import { Component, computed, inject, input, linkedSignal, output, signal } from "@angular/core";
import { INPUT_CLS } from "@/components/gom/gerenciamento-cegs/cegs.model";
import { AVISO_VENDA, MAX_CONTATO, type Anuncio, type DadosInteresse } from "@/lib/anuncios";
import { brl } from "@/lib/financeiro-types";
import { AnunciosService } from "@/services/anuncios.service";
import { AuthService } from "@/services/auth.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { DialogComponent } from "@/shared/dialog.component";
import { inputValue } from "@/shared/dom";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

/** Enviar ou editar: quem quer comprar escolhe os itens e o contato que quem vende vai receber. */
@Component({
  selector: "app-interesse-modal",
  imports: [DialogComponent, IconeSolidoDirective],
  templateUrl: "./interesse-modal.component.html",
  styleUrl: "./interesse-modal.component.scss",
})
export class InteresseModalComponent {
  readonly anuncio = input.required<Anuncio>();
  /** O interesse já enviado, para editar. */
  readonly atual = input<DadosInteresse>();
  readonly enviado = output<DadosInteresse>();
  readonly closed = output<void>();

  private readonly service = inject(AnunciosService);
  private readonly auth = inject(AuthService);
  private readonly avisos = inject(AvisosService);
  protected readonly INPUT_CLS = INPUT_CLS;
  protected readonly MAX_CONTATO = MAX_CONTATO;
  protected readonly AVISO = AVISO_VENDA;
  protected readonly val = inputValue;
  protected readonly brl = brl;

  protected readonly aVenda = computed(() =>
    this.anuncio().tipo === "SET" ? [] : this.anuncio().itens.filter((i) => i.status !== "VENDIDO"),
  );
  /** Com um item só, ele já vem marcado. Ao editar, vêm os escolhidos que ainda estão à venda. */
  protected readonly escolhidos = linkedSignal<string[]>(() => {
    const ids = this.aVenda().map((i) => i.id);
    const antes = this.atual()?.itens;
    if (antes) return antes.filter((id) => ids.includes(id));
    return ids.length === 1 ? ids : [];
  });
  /** O que a pessoa tinha escolhido e saiu de venda; "" = nada. */
  protected readonly sairam = computed(() => {
    const { tipo, itens } = this.anuncio();
    if (tipo === "SET") return "";
    const aVenda = new Set(this.aVenda().map((i) => i.id));
    const fora = (this.atual()?.itens ?? []).filter((id) => !aVenda.has(id));
    return fora.map((id) => itens.find((i) => i.id === id)?.nome ?? "um item excluído").join(", ");
  });
  protected readonly telefoneDaConta = computed(() => this.auth.user()?.telefone);
  protected readonly telefone = linkedSignal(
    () => this.atual()?.telefone ?? !!this.auth.user()?.telefoneVisivel,
  );
  protected readonly contato = linkedSignal(() => this.atual()?.contato ?? "");
  protected readonly erro = signal("");
  protected readonly enviando = signal(false);

  protected alternar(id: string): void {
    this.erro.set("");
    this.escolhidos.update((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));
  }

  protected async enviar(): Promise<void> {
    if (this.enviando()) return;
    const telefone = this.telefone() && !!this.telefoneDaConta();
    const contato = this.contato().trim();
    const invalido =
      this.aVenda().length && !this.escolhidos().length
        ? this.atual()
          ? "escolha pelo menos um item. para desistir, use “tirar interesse” no anúncio."
          : "escolha pelo menos um item."
        : telefone || contato
          ? ""
          : "deixe um contato para quem vende falar com você.";
    this.erro.set(invalido);
    if (invalido) return;
    this.enviando.set(true);
    try {
      const dados = { itens: this.escolhidos(), telefone, contato };
      if (this.atual()) {
        await this.service.editarInteresse(this.anuncio().id, dados);
        this.avisos.sucesso({ titulo: "interesse atualizado", icone: "like" });
      } else {
        await this.service.mostrarInteresse(this.anuncio().id, dados);
        this.avisos.sucesso({
          titulo: "interesse enviado",
          mensagem: "quem vende recebe um aviso e entra em contato com você.",
          icone: "like",
        });
      }
      this.enviado.emit(dados);
      this.closed.emit();
    } catch (e) {
      this.erro.set((e as Error).message);
    } finally {
      this.enviando.set(false);
    }
  }
}
