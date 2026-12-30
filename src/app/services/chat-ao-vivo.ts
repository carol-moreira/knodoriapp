import { effect, signal, untracked, type Signal } from "@angular/core";
import { MAX_MENSAGENS_LEITURA } from "@/lib/mensagens-types";

/** Consulta do chat aberto. PENDENTE: tempo real por Durable Object (docs/claims.md). */
const INTERVALO_MS = 2_500;
/**
 * As leituras incrementais voltam um pouco no tempo: uma mensagem pode ser gravada com horário
 * anterior ao da última que já chegou aqui. As repetidas são reconhecidas pelo id.
 */
const SOBREPOSICAO_MS = 30_000;
/** Uma consulta que não responde não pode parar as seguintes. */
const LIMITE_CONSULTA_MS = 15_000;

interface MensagemDeChat {
  id: string;
  data: string; // ISO
}

export interface ChatAoVivo<M> {
  /** null = carregando. */
  mensagens: Signal<M[] | null>;
  falhou: Signal<boolean>;
  /** Busca agora as mensagens novas. */
  recarregar: () => Promise<void>;
  /** Põe na tela uma mensagem que já se sabe gravada. */
  acrescentar: (sala: string, m: M) => void;
  ajustar: (fn: (lista: M[]) => M[]) => void;
}

/**
 * Mensagens da sala aberta (diretas e claims): a primeira leitura traz a conversa e as seguintes
 * só o que chegou depois. Repete com a aba visível e ao voltar para ela. Chame em contexto de
 * injeção.
 */
export function chatAoVivo<M extends MensagemDeChat>(opcoes: {
  sala: Signal<string | null>;
  buscar: (sala: string, desde?: string) => Promise<M[]>;
  /** Depois de cada leitura, com as mensagens que ainda não estavam na tela. */
  aoLer?: (sala: string, novas: M[], primeira: boolean) => void;
}): ChatAoVivo<M> {
  const mensagens = signal<M[] | null>(null);
  const falhou = signal(false);
  /** Muda ao trocar de sala: respostas da anterior são ignoradas. */
  let visita = 0;
  let consulta: { iniciada: number } | null = null;
  /** Horário da última mensagem lida do servidor (as acrescentadas aqui não contam). */
  let ultimaLida: string | undefined;

  const juntar = (novas: M[]) =>
    mensagens.update((atuais) => {
      const porId = new Map([...(atuais ?? []), ...novas].map((m) => [m.id, m]));
      return [...porId.values()].sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));
    });

  const recarregar = async () => {
    const sala = untracked(opcoes.sala);
    if (!sala) return;
    const agora = Date.now();
    if (consulta && agora - consulta.iniciada < LIMITE_CONSULTA_MS) return;
    const minha = (consulta = { iniciada: agora });
    const v = visita;
    const vale = () => v === visita && consulta === minha;
    try {
      const desde = ultimaLida && new Date(Date.parse(ultimaLida) - SOBREPOSICAO_MS).toISOString();
      const lidas = await opcoes.buscar(sala, desde);
      if (!vale()) return;
      const antes = untracked(mensagens);
      const conhecidas = new Set(antes?.map((m) => m.id));
      // Leitura cheia: pode haver mais mensagens entre a última da tela e a primeira desta lista
      if (desde && lidas.length >= MAX_MENSAGENS_LEITURA) mensagens.set(lidas);
      else juntar(lidas);
      ultimaLida = lidas.at(-1)?.data ?? ultimaLida;
      falhou.set(false);
      opcoes.aoLer?.(
        sala,
        lidas.filter((m) => !conhecidas.has(m.id)),
        antes === null,
      );
    } catch {
      if (vale()) falhou.set(true);
    } finally {
      if (consulta === minha) consulta = null;
    }
  };

  effect((onCleanup) => {
    const sala = opcoes.sala();
    visita++;
    consulta = null;
    ultimaLida = undefined;
    untracked(() => {
      mensagens.set(null);
      falhou.set(false);
    });
    if (!sala) return;
    const aoVer = () => !document.hidden && void recarregar();
    void recarregar();
    const t = setInterval(aoVer, INTERVALO_MS);
    document.addEventListener("visibilitychange", aoVer);
    onCleanup(() => {
      visita++;
      clearInterval(t);
      document.removeEventListener("visibilitychange", aoVer);
    });
  });

  return {
    mensagens: mensagens.asReadonly(),
    falhou: falhou.asReadonly(),
    recarregar,
    acrescentar: (sala, m) => {
      if (untracked(opcoes.sala) === sala && untracked(mensagens)) juntar([m]);
    },
    ajustar: (fn) => mensagens.update((l) => l && fn(l)),
  };
}
