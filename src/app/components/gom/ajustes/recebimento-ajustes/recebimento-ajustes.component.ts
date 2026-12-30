import { Component, computed, inject, linkedSignal, signal } from "@angular/core";
import { telefoneValido } from "@/lib/auth";
import {
  PIX_CIDADE_MAX,
  PIX_NOME_MAX,
  TIPOS_CHAVE_PIX,
  normalizarChave,
  type TipoChavePix,
} from "@/lib/pix";
import { AuthService } from "@/services/auth.service";
import { ComunidadeService } from "@/services/comunidade.service";
import { AssinaturaComponent } from "@/shared/assinatura/assinatura.component";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { inputValue } from "@/shared/dom";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { INPUT_CLS } from "@/components/gom/gerenciamento-cegs/cegs.model";

/** Chave Pix e WhatsApp da comunidade: é com eles que joiners pagam os itens de claims. */
@Component({
  selector: "app-recebimento-ajustes",
  imports: [AssinaturaComponent, EstadoListaComponent, IconeSolidoDirective],
  templateUrl: "./recebimento-ajustes.component.html",
  styleUrl: "./recebimento-ajustes.component.scss",
})
export class RecebimentoAjustesComponent {
  private readonly auth = inject(AuthService);
  private readonly avisos = inject(AvisosService);
  protected readonly comunidade = inject(ComunidadeService);
  protected readonly INPUT_CLS = INPUT_CLS;
  protected readonly TIPOS = TIPOS_CHAVE_PIX;
  protected readonly NOME_MAX = PIX_NOME_MAX;
  protected readonly CIDADE_MAX = PIX_CIDADE_MAX;
  protected readonly val = inputValue;

  protected readonly ehDona = computed(() => this.auth.user()?.papel === "DONA");
  protected readonly salvo = computed(() => this.comunidade.comunidade().recebimento);
  /** Muda só quando os dados mudam: recarregar a lista não apaga o que está sendo digitado. */
  private readonly pix = computed(() => this.salvo()?.pix ?? null, {
    equal: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  });

  protected readonly tipo = linkedSignal<TipoChavePix>(() => this.pix()?.tipo ?? "EMAIL");
  protected readonly chave = linkedSignal(() => this.pix()?.chave ?? "");
  protected readonly nome = linkedSignal(() => this.pix()?.nome ?? "");
  protected readonly cidade = linkedSignal(() => this.pix()?.cidade ?? "");
  private readonly whatsappSalvo = computed(() => this.salvo()?.whatsapp ?? "");
  protected readonly whatsapp = linkedSignal(() => this.whatsappSalvo());
  protected readonly enviando = signal(false);

  protected readonly exemplo = computed(
    () => TIPOS_CHAVE_PIX.find((t) => t.value === this.tipo())!.exemplo,
  );
  /** Telefone da própria conta, para preencher com um toque. */
  protected readonly meuTelefone = computed(() => this.auth.user()?.telefone ?? "");

  protected readonly erro = computed(() => {
    const [chave, nome, cidade, zap] = [
      this.chave(),
      this.nome(),
      this.cidade(),
      this.whatsapp(),
    ].map((s) => s.trim());
    if (chave || nome || cidade) {
      if (!chave) return "informe a chave Pix.";
      if (!normalizarChave(this.tipo(), chave)) {
        return "a chave Pix não é válida para o tipo escolhido.";
      }
      if (!nome) return "informe o nome de quem recebe.";
      if (!cidade) return "informe a cidade de quem recebe.";
    }
    return zap && !telefoneValido(zap) ? "informe o WhatsApp com DDD." : null;
  });

  protected async salvar(): Promise<void> {
    if (this.enviando() || this.erro()) return;
    this.enviando.set(true);
    await this.avisos.tentar(
      this.comunidade.salvarRecebimento({
        pix: this.chave().trim()
          ? {
              tipo: this.tipo(),
              chave: this.chave(),
              nome: this.nome(),
              cidade: this.cidade(),
            }
          : null,
        whatsapp: this.whatsapp().trim(),
      }),
      {
        titulo: "recebimento salvo",
        mensagem: "já vale para os próximos pagamentos.",
        icone: "bill",
      },
    );
    this.enviando.set(false);
  }
}
