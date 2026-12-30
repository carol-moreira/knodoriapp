import {
  Injectable,
  computed,
  effect,
  inject,
  signal,
  untracked,
  type Signal,
} from "@angular/core";
import {
  FEEDBACKS_POR_PAGINA,
  type DadosFeedback,
  type Feedback,
  type FiltroFeedbacks,
  type ItemParaAvaliar,
  type PaginaFeedbacks,
  type ResumoFeedbacks,
} from "@/lib/feedbacks-types";
import { ApiService, erroDe, type EstadoRecurso } from "./api.service";

/** Galeria aberta na tela, carregada aos poucos. */
export interface GaleriaFeedbacks {
  feedbacks: Signal<Feedback[]>;
  /** null até a primeira resposta. */
  resumo: Signal<ResumoFeedbacks | null>;
  estado: Signal<EstadoRecurso>;
  temMais: Signal<boolean>;
  /** A última busca de mais itens falhou. */
  falhouMais: Signal<boolean>;
  carregarMais: () => Promise<void>;
  /** Busca de novo o que já está na tela. */
  recarregar: () => Promise<void>;
}

/**
 * Feedbacks da comunidade. As regras ficam no servidor (server/feedbacks.ts). Os itens que esperam
 * feedback vêm com os envios (`EnviosService.esperandoFeedback`). As ações devolvem uma mensagem de
 * erro, ou null se deu certo.
 */
@Injectable({ providedIn: "root" })
export class FeedbacksService {
  private readonly api = inject(ApiService);

  /**
   * Galeria de uma comunidade com o filtro escolhido; trocar um dos dois recomeça a lista.
   * `comunidade` null = ainda não se sabe qual. Chame em contexto de injeção.
   */
  galeria(comunidade: Signal<string | null>, filtro: Signal<FiltroFeedbacks>): GaleriaFeedbacks {
    const feedbacks = signal<Feedback[]>([]);
    const resumo = signal<ResumoFeedbacks | null>(null);
    const estado = signal<EstadoRecurso>("carregando");
    const proximo = signal<string | null>(null);
    const falhouMais = signal(false);
    let busca = 0;
    let buscandoMais = false;

    const url = computed(() => {
      const id = comunidade();
      const f = filtro();
      if (!id) return null;
      const q = new URLSearchParams({ comunidade: id });
      if (f.estrelas) q.set("estrelas", String(f.estrelas));
      if (f.comFoto) q.set("foto", "1");
      if (f.ocultos) q.set("ocultos", "1");
      return `/api/feedbacks?${q}`;
    });

    const recarregar = async () => {
      const base = untracked(url);
      if (!base) return;
      const n = ++busca;
      const limite = Math.max(FEEDBACKS_POR_PAGINA, untracked(feedbacks).length);
      try {
        const p = await this.api.get<PaginaFeedbacks>(`${base}&limite=${limite}`);
        if (n !== busca) return;
        feedbacks.set(p.feedbacks);
        resumo.set(p.resumo);
        proximo.set(p.proximo);
        falhouMais.set(false);
        estado.set("pronto");
      } catch {
        // Se já havia itens na tela, eles continuam
        if (n === busca && untracked(estado) !== "pronto") estado.set("erro");
      }
    };

    const carregarMais = async () => {
      const base = untracked(url);
      const cursor = untracked(proximo);
      if (!base || !cursor || buscandoMais) return;
      const n = busca;
      buscandoMais = true;
      falhouMais.set(false);
      try {
        const p = await this.api.get<PaginaFeedbacks>(
          `${base}&antes=${encodeURIComponent(cursor)}`,
        );
        if (n !== busca) return;
        feedbacks.update((f) => [...f, ...p.feedbacks]);
        proximo.set(p.proximo);
      } catch {
        if (n === busca) falhouMais.set(true);
      } finally {
        buscandoMais = false;
      }
    };

    effect((onCleanup) => {
      url();
      untracked(() => {
        feedbacks.set([]);
        proximo.set(null);
        estado.set("carregando");
        void recarregar();
      });
      onCleanup(() => busca++);
    });

    return {
      feedbacks: feedbacks.asReadonly(),
      resumo: resumo.asReadonly(),
      estado: estado.asReadonly(),
      temMais: computed(() => !!proximo()),
      falhouMais: falhouMais.asReadonly(),
      carregarMais,
      recarregar,
    };
  }

  // ── Joiner ───────────────────────────────────────────────────────────────

  criar(item: ItemParaAvaliar, dados: DadosFeedback): Promise<string | null> {
    const form = formulario(dados);
    form.set("origem", item.origem);
    form.set("refId", item.refId);
    return erroDe(this.api.post("/api/feedbacks", form));
  }

  editar(id: string, dados: DadosFeedback): Promise<string | null> {
    return erroDe(this.api.put(url(id), formulario(dados)));
  }

  /** O próprio feedback ou, para a equipe, uma imagem incluída por ela. */
  excluir(id: string): Promise<void> {
    return this.api.delete(url(id));
  }

  // ── Equipe ───────────────────────────────────────────────────────────────

  incluirImagens(imagens: File[]): Promise<string | null> {
    return erroDe(this.api.enviarArquivo("/api/feedbacks/imagens", imagens));
  }

  ocultar(id: string): Promise<void> {
    return this.api.post(`${url(id)}/ocultar`);
  }

  mostrar(id: string): Promise<void> {
    return this.api.post(`${url(id)}/mostrar`);
  }
}

const url = (id: string) => `/api/feedbacks/${encodeURIComponent(id)}`;

function formulario({ nota, texto, foto, removerFoto }: DadosFeedback): FormData {
  const form = new FormData();
  form.set("nota", String(nota));
  form.set("texto", texto);
  if (removerFoto) form.set("removerFoto", "1");
  if (foto) form.append("arquivo", foto, foto.name);
  return form;
}
