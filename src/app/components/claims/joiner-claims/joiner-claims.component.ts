import {
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
  untracked,
} from "@angular/core";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { COMPROVANTE_ENVIADO } from "@/lib/sucesso";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { CLAIM_STATUS_META, type CegItem } from "@/lib/claims-types";
import { AuthService } from "@/services/auth.service";
import { erroDe } from "@/services/api.service";
import { ClaimsService, type ResultadoEnvio } from "@/services/claims.service";
import { ComprovanteChipComponent } from "@/shared/comprovante/comprovante-chip.component";
import { ComprovanteService } from "@/shared/comprovante/comprovante.service";
import { brl } from "@/components/gom/gerenciamento-cegs/cegs.model";
import { ClaimChatComponent } from "../claim-chat/claim-chat.component";
import { RodadaStatusComponent } from "../rodada-status/rodada-status.component";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

/** Rota "/claims" — rodadas de claims: chat + status dos meus claims. */
@Component({
  selector: "app-joiner-claims",
  imports: [
    IconeSolidoDirective,
    LinkPerfilComponent,
    ClaimChatComponent,
    RodadaStatusComponent,
    ComprovanteChipComponent,
  ],
  templateUrl: "./joiner-claims.component.html",
  styleUrl: "./joiner-claims.component.scss",
})
export class JoinerClaimsComponent {
  /** Query param `?ceg=` — abre direto na rodada (ex.: vindo de uma notificação). */
  readonly ceg = input<string | undefined>();

  protected readonly auth = inject(AuthService);
  protected readonly claims = inject(ClaimsService);
  private readonly comprovantes = inject(ComprovanteService);
  private readonly avisos = inject(AvisosService);
  protected readonly CLAIM_META = CLAIM_STATUS_META;
  protected readonly brl = brl;

  /** Só rodadas agendadas aparecem para as joiners. */
  protected readonly rodadas = computed(() => {
    const ordem = { ABERTA: 0, AGENDADA: 1, ENCERRADA: 2, SEM_AGENDA: 3 };
    return this.claims
      .cegsDaJoiner()
      .map((ceg) => ({ ceg, estado: this.claims.estado(ceg.id) }))
      .filter((r) => r.estado !== "SEM_AGENDA")
      .sort((a, b) => ordem[a.estado] - ordem[b.estado]);
  });

  protected readonly selecionadaId = linkedSignal<string | null>(() => this.ceg() ?? null);

  protected readonly selecionada = computed(
    () => this.rodadas().find((r) => r.ceg.id === this.selecionadaId())?.ceg ?? null,
  );

  /** Dados que vão automaticamente em cada claim. */
  protected readonly perfil = computed(() => {
    const user = this.auth.user();
    if (!user) return null;
    return {
      nome: user.nome,
      username: user.username,
      telefone: user.telefone,
    };
  });

  protected readonly meusClaims = computed(() => {
    const ceg = this.selecionada();
    if (!ceg) return [];
    const itens = new Map(this.claims.itensDa(ceg.id).map((i) => [i.id, i] as const));
    return this.claims
      .meusClaims()
      .filter((c) => c.cegId === ceg.id)
      .map((claim) => ({
        claim,
        item: itens.get(claim.itemId),
        posicao: claim.status === "PENDENTE" ? this.claims.posicaoNaFila(claim) : 0,
      }));
  });

  protected readonly totalConfirmado = computed(() =>
    this.meusClaims()
      .filter((m) => m.claim.status === "CONFIRMADO")
      .reduce((s, m) => s + (m.item?.valor ?? 0), 0),
  );

  /** Retorno do último envio (claims criados / itens ignorados). */
  protected readonly feedback = signal<{ tipo: "ok" | "aviso"; texto: string } | null>(null);

  constructor() {
    // Só os envios feitos com esta tela aberta: o que já estava lá é de antes
    const anterior = untracked(this.claims.ultimoEnvio);
    effect(() => {
      const envio = this.claims.ultimoEnvio();
      if (!envio || envio === anterior) return;
      if (envio.cegId !== untracked(this.selecionada)?.id) return;
      this.feedback.set(feedbackDe(envio.resultado, envio.aberta));
    });
  }

  /** Pagamento do item ganho: pix para a GOM + comprovante (ela confere e marca pago). */
  protected async enviarComprovante(item: CegItem): Promise<void> {
    const r = await this.comprovantes.pedir({
      titulo: `pagar #${item.codigo} ${item.nome}`,
      mensagem:
        "faça o pix para a comunidade e anexe o comprovante — a equipe confere e confirma o pagamento.",
      valor: item.valor,
    });
    if (!r?.arquivo) return;
    const erro = await erroDe(this.claims.enviarComprovante(item.id, r.arquivo));
    this.feedback.set(erro ? { tipo: "aviso", texto: erro } : null);
    if (!erro) this.avisos.sucesso(COMPROVANTE_ENVIADO);
  }

  protected selecionar(id: string | null): void {
    this.selecionadaId.set(id);
    this.feedback.set(null);
  }

  protected rodadaClass(id: string): string {
    return `flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition ${
      this.selecionadaId() === id ? "bg-primary/10" : "hover:bg-muted/60"
    }`;
  }
}

function feedbackDe(
  r: ResultadoEnvio,
  aberta: boolean,
): { tipo: "ok" | "aviso"; texto: string } | null {
  const partes: string[] = [];
  if (r.claims > 0) {
    partes.push(
      `${r.claims} claim${r.claims > 1 ? "s" : ""} enviado${r.claims > 1 ? "s" : ""} — aguardando a equipe da comunidade.`,
    );
  }
  for (const { codigo, motivo } of r.ignorados) partes.push(`#${codigo}: ${motivo}.`);
  if (partes.length > 0) {
    return { tipo: r.claims > 0 ? "ok" : "aviso", texto: partes.join(" ") };
  }
  // Mensagem comum: só avisa se parecia uma tentativa de claim com a rodada aberta
  return aberta
    ? { tipo: "aviso", texto: "nenhum item reconhecido — use o código (ex: 03) ou o nome exato." }
    : null;
}
