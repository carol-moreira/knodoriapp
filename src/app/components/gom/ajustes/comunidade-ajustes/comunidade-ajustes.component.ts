import { Component, computed, effect, inject, signal } from "@angular/core";
import { prepararLogo } from "@/lib/imagem";
import { PAPEL_META } from "@/lib/comunidade-types";
import { AuthService } from "@/services/auth.service";
import { ComunidadeService } from "@/services/comunidade.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { AvatarComponent } from "@/shared/avatar/avatar.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { inputValue } from "@/shared/dom";
import { INPUT_CLS } from "@/components/gom/gerenciamento-cegs/cegs.model";
import { AssinaturaComponent } from "@/shared/assinatura/assinatura.component";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

/** Dados da comunidade, código de entrada e equipe (código e remoção, só a dona). */
@Component({
  selector: "app-comunidade-ajustes",
  imports: [
    AvatarComponent,
    LinkPerfilComponent,
    IconeSolidoDirective,
    AssinaturaComponent,
    EstadoListaComponent,
  ],
  templateUrl: "./comunidade-ajustes.component.html",
  styleUrl: "./comunidade-ajustes.component.scss",
})
export class ComunidadeAjustesComponent {
  private readonly auth = inject(AuthService);
  private readonly confirm = inject(ConfirmService);
  private readonly avisos = inject(AvisosService);
  protected readonly comunidadeService = inject(ComunidadeService);
  protected readonly INPUT_CLS = INPUT_CLS;
  protected readonly PAPEL_META = PAPEL_META;
  protected readonly val = inputValue;

  protected readonly user = this.auth.user;
  protected readonly ehDona = computed(() => this.auth.user()?.papel === "DONA");
  protected readonly comunidade = this.comunidadeService.comunidade;
  protected readonly membros = this.comunidadeService.membros;

  // Dados da comunidade
  protected readonly nomeComunidade = signal("");
  protected readonly instagram = signal("");
  protected readonly comunidadeSalva = signal(false);
  protected readonly enviando = signal(false);

  constructor() {
    effect(() => {
      const c = this.comunidade();
      this.nomeComunidade.set(c.nome);
      this.instagram.set(c.instagram ?? "");
    });
  }

  protected readonly salvandoLogo = signal(false);

  protected async escolherLogo(e: Event): Promise<void> {
    const el = e.target as HTMLInputElement;
    const arquivo = el.files?.[0];
    el.value = ""; // permite escolher o mesmo arquivo de novo
    if (arquivo) await this.trocarLogo(prepararLogo(arquivo));
  }

  protected async tirarLogo(): Promise<void> {
    const ok = await this.confirm.confirmar({
      titulo: "tirar a logo da comunidade?",
      mensagem: "o app volta a mostrar a logo da KNODORI para todo mundo.",
      confirmar: "tirar",
    });
    if (ok) await this.trocarLogo(Promise.resolve(null));
  }

  private async trocarLogo(nova: Promise<File | null>): Promise<void> {
    if (this.salvandoLogo()) return;
    this.salvandoLogo.set(true);
    const salvar = async () => {
      const logo = await this.comunidadeService.salvarLogo(await nova);
      // Troca também a do topo do app
      this.auth.updateUser({ comunidadeLogo: logo ?? undefined });
    };
    await this.avisos.tentar(salvar());
    this.salvandoLogo.set(false);
  }

  protected async salvarComunidade(): Promise<void> {
    if (this.enviando()) return;
    this.enviando.set(true);
    const ok = await this.avisos.tentar(
      this.comunidadeService.atualizarComunidade({
        nome: this.nomeComunidade(),
        instagram: this.instagram(),
      }),
    );
    this.enviando.set(false);
    if (!ok) return;
    // O nome da comunidade aparece no menu do avatar
    this.auth.updateUser({ comunidadeNome: this.comunidade().nome });
    this.comunidadeSalva.set(true);
  }

  /** Código recém-copiado; volta ao normal quando outro é copiado ou gerado. */
  protected readonly copiado = signal("");

  protected async copiar(codigo: string): Promise<void> {
    const ok = await this.avisos.tentar(navigator.clipboard.writeText(codigo));
    this.copiado.set(ok ? codigo : "");
  }

  protected async trancar(trancada: boolean): Promise<void> {
    const ok = await this.confirm.confirmar({
      titulo: trancada ? "trancar a comunidade?" : "abrir a comunidade?",
      mensagem: trancada
        ? "novas pessoas vão precisar do código e da aprovação da equipe. quem já participa continua."
        : "qualquer pessoa da KNODORI vai poder entrar na hora, sem código nem aprovação.",
      confirmar: trancada ? "trancar" : "abrir",
      icone: trancada ? "lock" : "home",
      suave: true,
    });
    if (ok) await this.avisos.tentar(this.comunidadeService.trancar(trancada));
  }

  protected async gerarCodigo(equipe: boolean): Promise<void> {
    const ok = await this.confirm.confirmar({
      titulo: `gerar outro código ${equipe ? "da equipe" : "de entrada"}?`,
      mensagem: "o código atual para de funcionar. os pedidos já enviados continuam valendo.",
      confirmar: "gerar outro",
      icone: "caution",
    });
    if (ok) await this.avisos.tentar(this.comunidadeService.gerarCodigo(equipe));
  }

  protected async remover(id: string, nome: string): Promise<void> {
    const ok = await this.confirm.confirmar({
      titulo: `remover ${nome}?`,
      mensagem: "a pessoa perde o acesso a esta comunidade na hora. as outras dela continuam.",
      confirmar: "remover",
      icone: "people-delete-one",
    });
    if (ok) await this.avisos.tentar(this.comunidadeService.removerAdmin(id));
  }

  protected fmtData(iso?: string): string {
    if (!iso) return "nunca entrou";
    return new Date(iso).toLocaleString("pt-BR", {
      day: "2-digit",
      month: "short",
      year: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  }
}
