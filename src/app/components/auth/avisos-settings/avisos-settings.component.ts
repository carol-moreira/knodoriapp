import { Component, computed, inject, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import type { UserRole } from "@/lib/auth";
import { telefoneWhatsApp } from "@/lib/financeiro-types";
import { GRUPOS_PUSH, type GrupoPush } from "@/lib/notificacoes-types";
import { rotaPerfil } from "@/lib/perfil";
import { AuthService } from "@/services/auth.service";
import { ComunidadeService } from "@/services/comunidade.service";
import { PushService, type EstadoPush } from "@/services/push.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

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

/** Como a pessoa quer ser avisada: push neste aparelho, por grupo de avisos, e pagamentos no WhatsApp (joiner). */
@Component({
  selector: "app-avisos-settings",
  imports: [IconeSolidoDirective, RouterLink],
  templateUrl: "./avisos-settings.component.html",
  styleUrl: "./avisos-settings.component.scss",
})
export class AvisosSettingsComponent {
  protected readonly auth = inject(AuthService);
  protected readonly push = inject(PushService);
  private readonly avisos = inject(AvisosService);
  private readonly comunidade = inject(ComunidadeService);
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

  /** Os papéis da conta em todas as comunidades dela: a escolha dos grupos vale para todas. */
  private readonly papeis = computed(() => {
    const daConta = this.comunidade
      .minhas()
      .map((c): UserRole => (c.papel === "JOINER" ? "JOINER" : "GOM"));
    return new Set([this.auth.user()?.role, ...daConta]);
  });
  protected readonly grupos = computed(() => {
    const desligados = this.auth.user()?.pushDesligados ?? [];
    return GRUPOS_PUSH.flatMap((g) => {
      const de = (r: UserRole) => (this.papeis().has(r) ? g.texto[r] : undefined);
      const [joiner, equipe] = [de("JOINER"), de("GOM")];
      const texto = joiner && equipe ? `${joiner} na equipe: ${equipe}` : (joiner ?? equipe);
      const mostrar = texto ?? de("ADMIN");
      return mostrar
        ? [
            {
              value: g.value,
              titulo: g.titulo,
              texto: mostrar,
              ligado: !desligados.includes(g.value),
            },
          ]
        : [];
    });
  });

  protected async alternarGrupo(grupo: GrupoPush, ligado: boolean): Promise<void> {
    await this.executar(this.push.mudarGrupo(grupo, ligado));
  }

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
