import { Component, inject, signal } from "@angular/core";
import { Clock, House } from "lucide-angular";
import { AceiteCamposComponent } from "@/components/auth/aceite-campos/aceite-campos.component";
import { VERSOES, type DocumentoAceite } from "@/lib/legal";
import { erroDe } from "@/services/api.service";
import { ComunidadeService } from "@/services/comunidade.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { inputValue } from "@/shared/dom";
import { IconDirective } from "@/shared/icon.directive";

/** Quem é GOM pede o cadastro da própria comunidade; a admin da plataforma aprova. */
@Component({
  selector: "app-cadastrar-comunidade",
  imports: [AceiteCamposComponent, IconDirective],
  templateUrl: "./cadastrar-comunidade.component.html",
  styleUrl: "./cadastrar-comunidade.component.scss",
})
export class CadastrarComunidadeComponent {
  protected readonly comunidade = inject(ComunidadeService);
  private readonly avisos = inject(AvisosService);
  private readonly confirm = inject(ConfirmService);

  protected readonly icons = { Clock, House };
  protected readonly val = inputValue;
  protected readonly pedido = this.comunidade.recursoCadastro.valor;

  protected readonly aberto = signal(false);
  protected readonly nome = signal("");
  protected readonly instagram = signal("");
  protected readonly mensagem = signal("");
  protected readonly documentos: DocumentoAceite[] = ["GOM"];
  protected readonly aceito = signal(false);
  protected readonly enviando = signal(false);
  protected readonly erro = signal("");

  protected readonly campo =
    "w-full rounded-xl border border-border bg-muted/40 px-3 py-2.5 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20";

  protected async enviar(): Promise<void> {
    if (this.nome().trim().length < 3 || !this.aceito() || this.enviando()) return;
    this.enviando.set(true);
    const erro = await erroDe(
      this.comunidade.pedirCadastro({
        nome: this.nome().trim(),
        instagram: this.instagram().trim(),
        mensagem: this.mensagem().trim(),
        aceite: VERSOES.GOM,
      }),
    );
    this.enviando.set(false);
    this.erro.set(erro ?? "");
    if (!erro) this.aberto.set(false);
  }

  protected async cancelar(): Promise<void> {
    const ok = await this.confirm.confirmar({
      titulo: "cancelar o pedido da comunidade?",
      confirmar: "cancelar pedido",
    });
    if (ok) await this.avisos.tentar(this.comunidade.cancelarCadastro());
  }
}
