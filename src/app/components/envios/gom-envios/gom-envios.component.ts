import { RouterLink } from "@angular/router";
import { Component, computed, inject, signal } from "@angular/core";
import { AvisosService } from "@/shared/avisos/avisos.service";
import type { Sucesso } from "@/lib/sucesso";
import {
  ANTES_DE_POSTAR,
  ETAPAS_ENVIO,
  STATUS_ENVIO_META,
  etapaAntesDeAguardar,
  type EnvioNacional,
  type StatusEnvio,
} from "@/lib/envios-types";
import { EnviosService } from "@/services/envios.service";
import { ComprovanteService } from "@/shared/comprovante/comprovante.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { telefoneWhatsApp } from "@/lib/financeiro-types";
import { inputValue } from "@/shared/dom";
import { EnvioCardComponent } from "../envio-card/envio-card.component";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

/** "a fazer" = o que espera a GOM (mesma regra do badge da nav). */
type Filtro = "A_FAZER" | "TODOS" | StatusEnvio;

/** Rota "/envios" — envios nacionais da comunidade: embalar, combinar o frete, conferir, postar, entregar. */
/** Cada passo avisa a joiner. */
const AVISADA = "o aviso já foi enviado.";
const SUCESSO = {
  embalado: { titulo: "pacote embalado", mensagem: AVISADA, icone: "gift" },
  opcoes: {
    titulo: "opções de frete enviadas",
    mensagem: "agora é esperar o comprovante. " + AVISADA,
    icone: "bill",
  },
  retirada: { titulo: "retirada em mãos", mensagem: AVISADA, icone: "like" },
  fretePago: { titulo: "frete pago", mensagem: AVISADA, icone: "success" },
  postado: { titulo: "pacote a caminho", mensagem: AVISADA, icone: "transporter" },
  entregue: { titulo: "pacote entregue", mensagem: AVISADA, icone: "like" },
} satisfies Record<string, Sucesso>;

@Component({
  selector: "app-gom-envios",
  imports: [
    LinkPerfilComponent,
    IconeSolidoDirective,
    RouterLink,
    EnvioCardComponent,
    EstadoListaComponent,
  ],
  templateUrl: "./gom-envios.component.html",
  styleUrl: "./gom-envios.component.scss",
})
export class GomEnviosComponent {
  protected readonly envios = inject(EnviosService);
  private readonly confirm = inject(ConfirmService);
  private readonly comprovantes = inject(ComprovanteService);
  private readonly avisos = inject(AvisosService);
  protected readonly STATUS = STATUS_ENVIO_META;
  protected readonly val = inputValue;

  /** Filtros na ordem oficial dos status. */
  protected readonly filtros: { value: Filtro; label: string }[] = [
    { value: "A_FAZER", label: "a fazer" },
    { value: "TODOS", label: "todos" },
    ...ETAPAS_ENVIO.map((s) => ({ value: s as Filtro, label: STATUS_ENVIO_META[s].label })),
  ];

  /** Ações de um clique (o template não cria funções). */
  protected readonly acoes = {
    embalar: (id: string) => () => this.envios.embalar(id),
    marcarEntregue: (id: string) => () => this.envios.marcarEntregue(id),
    retomar: (id: string) => () => this.envios.retomar(id),
    opcoes: (id: string) => () => this.envios.opcoesEnviadas(id),
    retirada: (id: string, sim: boolean) => () => this.envios.marcarRetirada(id, sim),
  };

  protected readonly SUCESSO = SUCESSO;

  protected readonly filtro = signal<Filtro>("A_FAZER");
  protected readonly busca = signal("");

  /** Valores digitados por envio (rastreio, motivo do "aguardando"). */
  protected readonly rastreios = signal<Partial<Record<string, string>>>({});
  protected readonly motivos = signal<Partial<Record<string, string>>>({});
  /** Envio com o formulário de "aguardando" aberto. */
  protected readonly aguardandoId = signal<string | null>(null);
  /** Envio com uma ação em andamento. */
  protected readonly agindo = signal<string | null>(null);
  protected readonly erros = signal<Partial<Record<string, string>>>({});

  private readonly aFazer = computed(() => new Set(this.envios.pendentesGom().map((e) => e.id)));

  protected readonly contagem = computed(() => {
    const c: Partial<Record<Filtro, number>> = {
      A_FAZER: this.aFazer().size,
      TODOS: this.envios.todos().length,
    };
    for (const e of this.envios.todos()) c[e.status] = (c[e.status] ?? 0) + 1;
    return c;
  });

  protected readonly lista = computed(() => {
    const q = this.busca().trim().toLowerCase();
    const f = this.filtro();
    return this.envios
      .todos()
      .filter((e) => f === "TODOS" || (f === "A_FAZER" ? this.aFazer().has(e.id) : e.status === f))
      .filter(
        (e) =>
          !q ||
          e.joinerNome.toLowerCase().includes(q) ||
          e.joinerUsername.toLowerCase().includes(q) ||
          (e.rastreio ?? "").toLowerCase().includes(q),
      );
  });

  /** Pode ir para "aguardando": antes de postar, ou já postado (retenção na transportadora). */
  protected podeAguardar(e: EnvioNacional): boolean {
    return ANTES_DE_POSTAR.includes(e.status) || e.status === "A_CAMINHO";
  }

  protected podeCancelar(e: EnvioNacional): boolean {
    const etapa = e.status === "AGUARDANDO" ? etapaAntesDeAguardar(e) : e.status;
    return ANTES_DE_POSTAR.includes(etapa);
  }

  /** Espera a ação do envio e mostra o erro no card. Um clique por vez. */
  protected async agir(
    id: string,
    acao: () => Promise<string | null>,
    sucesso?: Sucesso,
  ): Promise<boolean> {
    if (this.agindo()) return false;
    this.agindo.set(id);
    const erro = await acao();
    this.agindo.set(null);
    this.erros.update((x) => ({ ...x, [id]: erro ?? undefined }));
    if (!erro && sucesso) this.avisos.sucesso(sucesso);
    return !erro;
  }

  /** Conversa da própria GOM com quem pediu; o print das opções vai por lá. */
  protected whatsapp(e: EnvioNacional): string | null {
    const tel = telefoneWhatsApp(e.joinerTelefone ?? "");
    const texto = `oi, ${e.joinerNome.split(" ")[0]}! seu pacote está embalado. seguem as opções de frete:`;
    return tel ? `https://wa.me/${tel}?text=${encodeURIComponent(texto)}` : null;
  }

  /** Marcada antes do pagamento do frete, enquanto não há comprovante. */
  protected podeRetirar(e: EnvioNacional): boolean {
    return (
      e.modalidade !== "RETIRADA" &&
      (e.status === "PENDENTE" ||
        e.status === "EMBALADO" ||
        (e.status === "COTACAO_ENVIADA" && !e.comprovantes?.length))
    );
  }

  protected podeDesfazerRetirada(e: EnvioNacional): boolean {
    return (
      e.modalidade === "RETIRADA" &&
      !!e.endereco &&
      (e.status === "PENDENTE" || e.status === "EMBALADO")
    );
  }

  protected postar(e: EnvioNacional): void {
    void this.agir(
      e.id,
      () => this.envios.postar(e.id, this.rastreios()[e.id] ?? ""),
      SUCESSO.postado,
    );
  }

  /** Conferir o comprovante da joiner, ou anexar um (pix recebido por fora do app). */
  protected async confirmarPagamento(e: EnvioNacional): Promise<void> {
    const r = await this.comprovantes.pedir({
      titulo: `frete de ${e.joinerUsername}`,
      mensagem: e.comprovantes?.length
        ? "confira o comprovante recebido antes de confirmar."
        : "anexe o comprovante do pagamento que você recebeu.",
      valor: e.frete,
      existentes: e.comprovantes,
      confirmar: "confirmar frete pago",
    });
    if (r)
      await this.agir(
        e.id,
        () => this.envios.confirmarPagamento(e.id, r.arquivo),
        SUCESSO.fretePago,
      );
  }

  protected async marcarAguardando(e: EnvioNacional): Promise<void> {
    const motivo = this.motivos()[e.id] ?? "";
    if (await this.agir(e.id, () => this.envios.marcarAguardando(e.id, motivo))) {
      this.aguardandoId.set(null);
      this.motivos.update((m) => ({ ...m, [e.id]: undefined }));
    }
  }

  protected async cancelar(e: EnvioNacional): Promise<void> {
    const ok = await this.confirm.confirmar({
      titulo: `cancelar o envio de ${e.joinerNome}?`,
      mensagem:
        "o pedido de envio é apagado, os itens voltam para “prontos para envio” e quem pediu recebe um aviso.",
      confirmar: "cancelar envio",
      icone: "forbid",
      cancelar: "voltar",
    });
    if (ok) await this.agir(e.id, () => this.envios.cancelar(e.id));
  }

  protected setRastreio(id: string, e: Event): void {
    this.rastreios.update((r) => ({ ...r, [id]: inputValue(e) }));
  }

  protected setMotivo(id: string, e: Event): void {
    this.motivos.update((m) => ({ ...m, [id]: inputValue(e) }));
  }

  protected filtroClass(f: Filtro): string {
    return `flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-pill px-3.5 py-1.5 text-xs font-medium transition ${
      this.filtro() === f
        ? "bg-primary text-primary-foreground shadow-sm"
        : "bg-muted text-muted-foreground hover:text-foreground"
    }`;
  }

  protected brl(v: number): string {
    return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  }
}
