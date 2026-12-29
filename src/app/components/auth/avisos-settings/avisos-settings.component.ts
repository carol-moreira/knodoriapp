import { Component, computed, inject, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { BellRing, MessageCircle } from "lucide-angular";
import { telefoneWhatsApp } from "@/lib/financeiro-types";
import { rotaPerfil } from "@/lib/perfil";
import { AuthService } from "@/services/auth.service";
import { PushService, type EstadoPush } from "@/services/push.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { IconDirective } from "@/shared/icon.directive";

const TEXTO_PUSH: Record<EstadoPush, string> = {
  CARREGANDO: "verificando este aparelho…",
  INDISPONIVEL: "este navegador não recebe notificações push do app.",
  INSTALAR:
    "no iPhone ou iPad, toque em compartilhar › adicionar à tela de início e abra a KNODORI por lá para ativar.",
  BLOQUEADO:
    "as notificações estão bloqueadas. libere nas configurações do navegador para este site.",
  DESLIGADO: "receba os avisos mesmo com o app fechado.",
  LIGADO: "ligadas neste aparelho. sair da conta desliga.",
};

/** Como a pessoa quer ser avisada: push neste aparelho e pagamentos no WhatsApp (joiner). */
@Component({
  selector: "app-avisos-settings",
  imports: [IconDirective, RouterLink],
  templateUrl: "./avisos-settings.component.html",
  styleUrl: "./avisos-settings.component.scss",
})
export class AvisosSettingsComponent {
  protected readonly auth = inject(AuthService);
  protected readonly push = inject(PushService);
  private readonly avisos = inject(AvisosService);

  protected readonly icons = { BellRing, MessageCircle };
  protected readonly salvando = signal(false);

  protected readonly textoPush = computed(() => TEXTO_PUSH[this.push.estado()]);
  protected readonly podePush = computed(() =>
    ["LIGADO", "DESLIGADO"].includes(this.push.estado()),
  );
  protected readonly ehJoiner = computed(() => this.auth.user()?.role === "JOINER");
  protected readonly temTelefone = computed(
    () => !!telefoneWhatsApp(this.auth.user()?.telefone ?? ""),
  );
  protected readonly meuPerfil = computed(() => rotaPerfil(this.auth.user()?.username ?? ""));

  protected async alternarPush(): Promise<void> {
    const acao = this.push.estado() === "LIGADO" ? this.push.desligar() : this.push.ligar();
    await this.executar(acao);
  }

  protected async alternarWhatsApp(): Promise<void> {
    const ligado = !!this.auth.user()?.whatsappPagamentos;
    await this.executar(this.auth.salvarPerfil({ whatsappPagamentos: !ligado }));
  }

  private async executar(acao: Promise<void>): Promise<void> {
    this.salvando.set(true);
    await this.avisos.tentar(acao);
    this.salvando.set(false);
  }
}
