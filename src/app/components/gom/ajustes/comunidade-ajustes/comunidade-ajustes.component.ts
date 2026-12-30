import {
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { ActivatedRoute } from "@angular/router";
import { PAPEL_META, STATUS_MEMBRO_META } from "@/lib/comunidade-types";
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
import { CadastrarComunidadeComponent } from "@/components/joiner/cadastrar-comunidade/cadastrar-comunidade.component";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

/** Dados da comunidade + cadastro das administradoras (só a dona gerencia). */
@Component({
  selector: "app-comunidade-ajustes",
  imports: [
    AvatarComponent,
    CadastrarComunidadeComponent,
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
  protected readonly STATUS_META = STATUS_MEMBRO_META;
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

  // Nova admin
  protected readonly nome = signal("");
  protected readonly email = signal("");
  protected readonly username = signal("");
  protected readonly erro = signal("");
  protected readonly convidada = signal("");

  /** "/ajustes#outra-comunidade", do menu da foto. */
  private readonly fragmento = toSignal(inject(ActivatedRoute).fragment);
  private readonly outra = viewChild("outra", { read: ElementRef<HTMLElement> });

  constructor() {
    afterRenderEffect(() => {
      if (this.fragmento() === "outra-comunidade") {
        this.outra()?.nativeElement.scrollIntoView({ block: "center" });
      }
    });
    effect(() => {
      const c = this.comunidade();
      this.nomeComunidade.set(c.nome);
      this.instagram.set(c.instagram ?? "");
    });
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

  protected readonly codigoCopiado = signal(false);

  protected async copiarCodigo(): Promise<void> {
    const ok = await this.avisos.tentar(
      navigator.clipboard.writeText(this.comunidade().codigoEntrada ?? ""),
    );
    this.codigoCopiado.set(ok);
  }

  protected async gerarCodigo(): Promise<void> {
    const ok = await this.confirm.confirmar({
      titulo: "gerar outro código?",
      mensagem: "o código atual para de funcionar. os pedidos já enviados continuam valendo.",
      confirmar: "gerar outro",
      icone: "caution",
    });
    if (!ok) return;
    await this.avisos.tentar(this.comunidadeService.gerarCodigo());
    this.codigoCopiado.set(false);
  }

  protected async cadastrar(): Promise<void> {
    if (this.enviando()) return;
    const email = this.email().trim().toLowerCase();
    this.enviando.set(true);
    this.erro.set("");
    this.convidada.set("");
    try {
      await this.comunidadeService.adicionarAdmin({
        nome: this.nome(),
        email,
        username: this.username(),
      });
      this.convidada.set(email);
      this.nome.set("");
      this.email.set("");
      this.username.set("");
    } catch (e) {
      this.erro.set(e instanceof Error ? e.message : "não deu para cadastrar.");
    } finally {
      this.enviando.set(false);
    }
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
