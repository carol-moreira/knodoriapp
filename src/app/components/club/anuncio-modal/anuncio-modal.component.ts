import { Component, computed, inject, input, linkedSignal, output, signal } from "@angular/core";
import { INPUT_CLS } from "@/components/gom/gerenciamento-cegs/cegs.model";
import type { ItemRepasse } from "@/components/joiner/minhas-compras/minhas-compras.model";
import {
  AVISO_REPASSE,
  AVISO_VENDA,
  MAX_CONTATO,
  MAX_DESCRICAO_ANUNCIO,
  MAX_FOTOS_ANUNCIO,
  MAX_ITENS_ANUNCIO,
  MAX_NOME_ITEM,
  MAX_TITULO_ANUNCIO,
  type Anuncio,
  type DadosAnuncio,
  type TipoAnuncio,
} from "@/lib/anuncios";
import { brl } from "@/lib/financeiro-types";
import type { Imagem } from "@/lib/imagem-types";
import { AuthService } from "@/services/auth.service";
import { AnunciosService } from "@/services/anuncios.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { DialogComponent } from "@/shared/dialog.component";
import { inputValue } from "@/shared/dom";
import {
  EscolherImagensComponent,
  type ImagemEscolhida,
} from "@/shared/escolher-imagens/escolher-imagens.component";
import { GaleriaImagensComponent } from "@/shared/galeria-imagens/galeria-imagens.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { NumberValueDirective } from "@/shared/number-value.directive";

interface Linha {
  key: number;
  id?: string;
  nome: string;
  valor: number;
}

/** Cria ou edita um anúncio do joiner shop. */
@Component({
  selector: "app-anuncio-modal",
  imports: [
    DialogComponent,
    EscolherImagensComponent,
    GaleriaImagensComponent,
    IconeSolidoDirective,
    NumberValueDirective,
  ],
  templateUrl: "./anuncio-modal.component.html",
  styleUrl: "./anuncio-modal.component.scss",
})
export class AnuncioModalComponent {
  readonly editar = input<Anuncio | null>(null);
  /** Anuncia o repasse deste item de minhas compras. */
  readonly repasse = input<ItemRepasse | null>(null);
  readonly closed = output<void>();
  /** O item vem da comunidade: só valor, descrição, fotos e contato mudam. */
  protected readonly ehRepasse = computed(() => !!this.repasse() || !!this.editar()?.repasse);
  protected readonly AVISO_REPASSE = AVISO_REPASSE;

  private readonly service = inject(AnunciosService);
  private readonly confirm = inject(ConfirmService);
  private readonly avisos = inject(AvisosService);
  protected readonly INPUT_CLS = INPUT_CLS;
  protected readonly AVISO = AVISO_VENDA;
  private readonly auth = inject(AuthService);
  protected readonly telefoneVisivel = computed(() => !!this.auth.user()?.telefoneVisivel);
  protected readonly MAX = {
    titulo: MAX_TITULO_ANUNCIO,
    descricao: MAX_DESCRICAO_ANUNCIO,
    nome: MAX_NOME_ITEM,
    contato: MAX_CONTATO,
    itens: MAX_ITENS_ANUNCIO,
    fotos: MAX_FOTOS_ANUNCIO,
  };
  protected readonly TIPOS: { id: TipoAnuncio; nome: string; ajuda: string }[] = [
    { id: "UNITARIO", nome: "por unidade", ajuda: "cada item tem o seu valor" },
    { id: "SET", nome: "em set", ajuda: "um valor por tudo junto" },
  ];
  protected readonly val = inputValue;
  protected readonly brl = brl;

  private proximaKey = 0;
  private readonly linha = (i?: { id?: string; nome: string; valor?: number }): Linha => ({
    key: this.proximaKey++,
    id: i?.id,
    nome: i?.nome ?? "",
    valor: i?.valor ?? 0,
  });

  protected readonly tipo = linkedSignal<TipoAnuncio>(() => this.editar()?.tipo ?? "UNITARIO");
  protected readonly titulo = linkedSignal(
    () => this.repasse()?.descricao ?? this.editar()?.titulo ?? "",
  );
  protected readonly descricao = linkedSignal(() => this.editar()?.descricao ?? "");
  protected readonly valor = linkedSignal(() => this.editar()?.valor ?? 0);
  protected readonly itens = linkedSignal<Linha[]>(() => {
    const r = this.repasse();
    if (r) return [this.linha({ nome: r.descricao, valor: r.valor })];
    const atuais = this.editar()?.itens;
    return atuais ? atuais.map(this.linha) : [this.linha()];
  });
  protected readonly contato = linkedSignal(() => this.editar()?.contato ?? "");
  protected readonly fotosSalvas = linkedSignal<Imagem[]>(() => this.editar()?.fotos ?? []);
  protected readonly fotos = signal<ImagemEscolhida[]>([]);
  protected readonly erro = signal("");
  protected readonly salvando = signal(false);

  protected escolherTipo(tipo: TipoAnuncio): void {
    this.tipo.set(tipo);
    this.erro.set("");
    // Um set começa com espaço para dois itens
    if (tipo === "SET" && this.itens().length < 2) this.adicionar();
  }

  protected adicionar(): void {
    this.itens.update((l) => [...l, this.linha()]);
  }

  protected mudar(key: number, patch: Partial<Linha>): void {
    this.itens.update((l) => l.map((i) => (i.key === key ? { ...i, ...patch } : i)));
  }

  protected async tirar(i: Linha): Promise<void> {
    if (i.nome.trim() || i.valor > 0) {
      const titulo = `excluir ${i.nome.trim() || "o item"} do anúncio?`;
      if (!(await this.confirm.confirmar({ titulo }))) return;
    }
    this.itens.update((l) => {
      const resto = l.filter((x) => x.key !== i.key);
      return resto.length ? resto : [this.linha()];
    });
  }

  protected async excluirFoto(id: string): Promise<void> {
    if (!(await this.confirm.confirmar({ titulo: "excluir esta foto?" }))) return;
    try {
      await this.service.excluirFoto(id);
      this.fotosSalvas.update((l) => l.filter((f) => f.id !== id));
    } catch (e) {
      this.erro.set((e as Error).message);
    }
  }

  private dados(): DadosAnuncio {
    const set = this.tipo() === "SET";
    return {
      tipo: this.tipo(),
      titulo: this.titulo().trim(),
      descricao: this.descricao().trim(),
      valor: set ? this.valor() : undefined,
      itens: this.itens()
        .filter((i) => i.nome.trim() || (!set && i.valor > 0))
        .map(({ id, nome, valor }) => ({
          id,
          nome: nome.trim(),
          valor: set ? undefined : valor,
        })),
      contato: this.contato().trim(),
    };
  }

  private validar(d: DadosAnuncio): string | null {
    if (!d.titulo) return "dê um título para o anúncio.";
    if (d.itens.some((i) => !i.nome)) return "dê um nome para cada item.";
    if (d.tipo === "SET") {
      if (d.itens.length < 2) return "um set tem pelo menos 2 itens.";
      if (!(d.valor! > 0)) return "informe o valor do set.";
    } else {
      if (!d.itens.length) return "inclua pelo menos um item.";
      if (d.itens.some((i) => !(i.valor! > 0))) return "informe o valor de cada item.";
    }
    return null;
  }

  private criar(d: DadosAnuncio): Promise<{ id: string }> {
    const r = this.repasse();
    return r
      ? this.service.criarRepasse({
          origem: r.origem,
          refId: r.refId,
          valor: d.itens[0].valor!,
          descricao: d.descricao,
          contato: d.contato,
        })
      : this.service.criar(d);
  }

  protected async salvar(): Promise<void> {
    if (this.salvando()) return;
    const d = this.dados();
    const invalido = this.validar(d);
    this.erro.set(invalido ?? "");
    if (invalido) return;
    this.salvando.set(true);
    try {
      const atual = this.editar();
      if (atual) await this.service.editar(atual.id, d);
      const id = atual?.id ?? (await this.criar(d)).id;
      // O anúncio já existe: tentar de novo por causa de uma foto criaria outro
      const faltou =
        this.fotos().length > 0 &&
        (await this.service
          .incluirFotos(
            id,
            this.fotos().map((f) => f.arquivo),
          )
          .then(
            () => false,
            () => true,
          ));
      if (faltou) {
        this.avisos.mostrar(
          "o anúncio foi salvo, mas faltaram fotos. abra editar para incluir de novo.",
        );
      } else {
        this.avisos.sucesso({
          titulo: atual ? "anúncio salvo" : "anúncio no ar",
          icone: "shopping-bag",
        });
      }
      this.closed.emit();
    } catch (e) {
      this.erro.set((e as Error).message);
    } finally {
      this.salvando.set(false);
    }
  }
}
