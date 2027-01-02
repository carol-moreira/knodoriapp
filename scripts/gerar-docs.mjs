// Gera os PDFs de docs/ a partir dos textos em docs/fontes/. Uso: npm run docs
// Precisa do Chrome ou do Edge instalado. Uma linha "[[foto: legenda | foto: legenda]]" no texto vira
// uma fileira de imagens de docs/fontes/fotos/ (PNG).
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Marked } from "marked";
import { chromium } from "playwright-core";

const DOCS = new URL("../docs/", import.meta.url);
const FOTOS = new URL("fontes/fotos/", DOCS);

const DOCUMENTOS = [
  {
    fonte: "guia.md",
    pdf: "guia-de-uso-e-testes.pdf",
    titulo: "Guia da KNODORI: uso, testes e publicação",
    /** Seções que começam em uma página nova. */
    novaPagina: /^[1-7A]/,
  },
  { fonte: "banco.md", pdf: "banco-de-dados.pdf", titulo: "Banco de dados da KNODORI" },
];

async function figura(texto) {
  const [, nome, legenda] = /^\s*([\w-]+):\s*(.+?)\s*$/.exec(texto);
  const imagem = await readFile(new URL(`${nome}.png`, FOTOS), "base64");
  return `<figure><img alt="${legenda}" src="data:image/png;base64,${imagem}"><figcaption>${legenda}</figcaption></figure>`;
}

async function comFotos(texto) {
  const linhas = texto.split(/\r?\n/).map(async (linha) => {
    const fotos = /^\[\[(.+)\]\]$/.exec(linha);
    if (!fotos) return linha;
    const figuras = await Promise.all(fotos[1].split("|").map(figura));
    return `<div class="fotos">${figuras.join("")}</div>`;
  });
  return (await Promise.all(linhas)).join("\n");
}

async function montarHtml({ fonte, titulo, novaPagina }, css) {
  const indice = [];
  const marked = new Marked({
    renderer: {
      heading({ tokens, depth }) {
        const texto = this.parser.parseInline(tokens);
        const id = texto.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-");
        const link = `<a class="n${depth}" href="#${id}">${texto}</a>`;
        if (depth === 2 || !indice.length) indice.push(link);
        else indice[indice.length - 1] += link;
        const classe = depth === 2 && novaPagina?.test(texto) ? ' class="parte"' : "";
        return `<h${depth} id="${id}"${classe}>${texto}</h${depth}>`;
      },
    },
  });
  const corpo = marked.parse(
    await comFotos(await readFile(new URL(`fontes/${fonte}`, DOCS), "utf8")),
  );
  // O índice entra depois da introdução
  const inicio = corpo.indexOf("<h2");
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${titulo}</title>
<style>${css}</style></head><body><h1>${titulo}</h1>${corpo.slice(0, inicio)}
<nav><h2 class="i">Índice</h2>${indice.map((secao) => `<div>${secao}</div>`).join("")}</nav>${corpo.slice(inicio)}</body></html>`;
}

async function abrirNavegador() {
  for (const channel of ["chrome", "msedge"]) {
    try {
      return await chromium.launch({ channel });
    } catch {
      // não instalado: tenta o próximo
    }
  }
  throw new Error("não consegui abrir o Chrome nem o Edge: instale um deles para gerar os PDFs.");
}

const css = await readFile(new URL("gerar-docs.css", import.meta.url), "utf8");
const navegador = await abrirNavegador();
try {
  for (const doc of DOCUMENTOS) {
    const pagina = await navegador.newPage();
    await pagina.setContent(await montarHtml(doc, css), { waitUntil: "load" });
    await pagina.pdf({
      path: fileURLToPath(new URL(doc.pdf, DOCS)),
      format: "A4",
      preferCSSPageSize: true,
      displayHeaderFooter: true,
      headerTemplate: "<span></span>",
      footerTemplate: `<div style="width:100%;font:8px Segoe UI;color:#667;text-align:center">${doc.titulo} · <span class="pageNumber"></span> de <span class="totalPages"></span></div>`,
      printBackground: true,
      outline: true,
      tagged: true,
    });
    console.log(`docs/${doc.pdf}`);
  }
} finally {
  await navegador.close();
}
