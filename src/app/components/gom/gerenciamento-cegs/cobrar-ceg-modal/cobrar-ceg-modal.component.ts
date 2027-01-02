import {
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  type OnInit,
} from "@angular/core";
import { PRAZO_PADRAO, diaBrasilia } from "@/lib/atraso";
import {
  TIPOS_COBRANCA,
  nomeDoTipo,
  parteDaJoiner,
  resumoPorTipo,
  type JoinerACobrar,
  type TipoCobranca,
  type ValoresPorTipo,
} from "@/lib/cobranca-ceg";
import { erroDe } from "@/services/api.service";
import { AtrasoService } from "@/services/atraso.service";
import { CegsService } from "@/services/cegs.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { inputValue } from "@/shared/dom";
import { DialogComponent } from "@/shared/dialog.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { NumberValueDirective } from "@/shared/number-value.directive";
import { PagamentosConfirmadosComponent } from "@/components/gom/pagamentos-confirmados/pagamentos-confirmados.component";
import { INPUT_CLS, brl, type CegGOM } from "../cegs.model";

/** Cobrança de frete e taxas: quanto ficou cada unidade, por tipo de item. */
@Component({
  selector: "app-cobrar-ceg-modal",
  imports: [
    DialogComponent,
    IconeSolidoDirective,
    NumberValueDirective,
    PagamentosConfirmadosComponent,
  ],
  templateUrl: "./cobrar-ceg-modal.component.html",
  styleUrl: "./cobrar-ceg-modal.component.scss",
})
export class CobrarCegModalComponent implements OnInit {
  readonly ceg = input.required<CegGOM>();
  readonly closed = output<void>();

  private readonly cegs = inject(CegsService);
  private readonly avisos = inject(AvisosService);
  private readonly atraso = inject(AtrasoService);
  protected readonly INPUT_CLS = INPUT_CLS;
  protected readonly brl = brl;
  protected readonly val = inputValue;
  protected readonly nomeDoTipo = nomeDoTipo;
  protected readonly resumo = resumoPorTipo;
  protected readonly hoje = diaBrasilia();

  /** null enquanto carrega. */
  protected readonly joiners = signal<JoinerACobrar[] | null>(null);
  protected readonly erro = signal("");
  protected readonly enviando = signal(false);
  protected readonly valores = signal<ValoresPorTipo>({});
  protected readonly vence = linkedSignal(() =>
    diaBrasilia(this.atraso.taxa()?.prazoDias ?? PRAZO_PADRAO),
  );

  protected readonly caixaAberta = computed(
    () => this.ceg().tipo === "CAIXA_MERCARI" && this.ceg().status === "ABERTA",
  );
  /** Falta a confirmação dos pagamentos, ou entrou um item ainda em aberto. */
  protected readonly bloqueada = computed(
    () => !this.cegs.situacaoPagamentos(this.cegs.porId(this.ceg().id) ?? this.ceg()).liberada,
  );
  protected readonly podeCobrar = computed(
    () => this.tipos().length > 0 && !this.caixaAberta() && !this.bloqueada(),
  );
  protected readonly tipos = computed(() =>
    TIPOS_COBRANCA.map((tipo) => ({
      tipo,
      qtd: (this.joiners() ?? []).reduce((t, j) => t + (j.itens[tipo] ?? 0), 0),
    })).filter((t) => t.qtd > 0),
  );
  protected readonly partes = computed(() =>
    (this.joiners() ?? []).map((j) => {
      const { frete, taxa } = parteDaJoiner(j.itens, this.valores());
      return { ...j, total: (frete + taxa) / 100 };
    }),
  );
  protected readonly total = computed(
    () => this.partes().reduce((t, p) => t + Math.round(p.total * 100), 0) / 100,
  );
  protected readonly cobrados = computed(() => this.partes().filter((p) => p.total > 0).length);

  ngOnInit(): void {
    void this.carregar();
  }

  private async carregar(): Promise<void> {
    this.erro.set(
      (await erroDe(
        this.cegs.previaCobranca(this.ceg().id).then((lista) => this.joiners.set(lista)),
      )) ?? "",
    );
  }

  protected mudar(tipo: TipoCobranca, campo: "frete" | "taxa", e: Event): void {
    const valor = Math.max(0, +inputValue(e) || 0);
    this.valores.update((v) => ({
      ...v,
      [tipo]: { frete: 0, taxa: 0, ...v[tipo], [campo]: valor },
    }));
  }

  protected async cobrar(): Promise<void> {
    if (this.enviando() || !this.cobrados() || !this.vence()) return;
    this.enviando.set(true);
    const n = this.cobrados();
    const erro = await erroDe(this.cegs.cobrar(this.ceg().id, this.valores(), this.vence()));
    this.enviando.set(false);
    this.erro.set(erro ?? "");
    if (erro) {
      // Os itens podem ter mudado: a prévia mostra os de agora
      await this.cegs.previaCobranca(this.ceg().id).then(
        (lista) => this.joiners.set(lista),
        () => undefined,
      );
      return;
    }
    this.avisos.sucesso({
      titulo: "cobrança enviada",
      mensagem: `${n} ${n === 1 ? "pessoa já recebeu" : "pessoas já receberam"} a notificação.`,
      icone: "bill",
    });
    this.closed.emit();
  }
}
