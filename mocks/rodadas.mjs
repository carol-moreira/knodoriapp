/**
 * Cria duas rodadas de claims novas na comunidade Knodori do banco LOCAL: uma que abre daqui a
 * alguns minutos (para separar os itens no rascunho) e outra já aberta, com fila.
 *
 *   npm run mocks:claims          abre em 5 minutos
 *   npm run mocks:claims -- 2     abre em 2 minutos
 *
 * Pode rodar quantas vezes quiser: as rodadas de teste anteriores são encerradas, não apagadas.
 */
import { d1Sql, erroD1 } from "./d1.mjs";

const POR_RODADA = [
  ["pc wonyoung ver. a", 3200, "photocard"],
  ["pc yujin ver. a", 2800, "photocard"],
  ["pc rei ver. a", 3000, "photocard"],
  ["pc gaeul ver. b", 2500, "photocard"],
  ["pc liz ver. b", 2600, "photocard"],
  ["pc leeseo ver. b", 2700, "photocard"],
  ["pc karina lucky draw", 6500, "photocard"],
  ["pc winter lucky draw", 6200, "photocard"],
  ["pc giselle lucky draw", 5400, "photocard"],
  ["pc ningning lucky draw", 5600, "photocard"],
  ["postcard set grupo", 1800, "postcard"],
  ["postcard assinatura impressa", 1500, "postcard"],
  ["adesivos holográficos", 900, "adesivo"],
  ["cartela de adesivos mini", 700, "adesivo"],
  ["chaveiro acrílico", 2900, "pequeno"],
  ["pelúcia mini do mascote", 7900, "pelucia_pequena"],
  ["álbum versão digipack", 8900, "album"],
  ["álbum versão photobook", 11900, "album"],
  ["álbum edição limitada com pôster e caixa", 18900, "album"],
  ["lightstick oficial", 32900, "grande"],
];
const AGORA = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const daqui = (min) => `strftime('%Y-%m-%dT%H:%M:%fZ','now','${min} minutes')`;

export function criarRodadas(minutos = 5) {
  const t = Date.now().toString(36);
  const sql = [
    `UPDATE cegs SET status = 'EM_COMPRA' WHERE id LIKE 'ceg_rod_%' AND status = 'ABERTA'`,
  ];
  const rodada = (letra, nome, abre, aberta) => {
    const ceg = `ceg_rod_${t}${letra}`;
    sql.push(
      `INSERT INTO cegs (id, codigo, comunidade_id, nome, origem, pais, moeda, prazo, atualizado_por_id, atualizado_em)
       SELECT '${ceg}', 'CEG-' || printf('%03d', MAX(CAST(substr(codigo, 5) AS INTEGER)) + 1), 'com_01', '${nome}',
              'INTER', 'KR', 'KRW', date('now','+20 days'), 'usr_gom_01', ${AGORA}
         FROM cegs WHERE comunidade_id = 'com_01' AND tipo = 'CEG' AND codigo LIKE 'CEG-%'`,
      `INSERT INTO ceg_schedules (ceg_id, abre_em, aviso_minutos, aviso_enviado, abertura_enviada, por_id, atualizado_em)
       VALUES ('${ceg}', ${daqui(abre)}, 15, ${aberta}, ${aberta}, 'usr_gom_01', ${AGORA})`,
    );
    POR_RODADA.forEach(([item, cents, categoria], i) => {
      const cod = String(i + 1).padStart(2, "0");
      sql.push(
        `INSERT INTO itens_banco (id, codigo, comunidade_id, nome, valor_cents, categoria, atualizado_por_id, atualizado_em)
         SELECT 'bi_${ceg}_${cod}', 'ITM-' || printf('%04d', COALESCE(MAX(CAST(substr(codigo, 5) AS INTEGER)), 0) + 1),
                'com_01', '${item}', ${cents}, '${categoria}', 'usr_gom_01', ${AGORA}
           FROM itens_banco WHERE comunidade_id = 'com_01'`,
        `INSERT INTO ceg_items (id, ceg_id, codigo, banco_id, nome, valor_cents)
         VALUES ('it_${ceg}_${cod}', '${ceg}', '${cod}', 'bi_${ceg}_${cod}', '${item}', ${cents})`,
      );
    });
    return ceg;
  };
  rodada("a", "ive switch · abre já já", `+${minutos}`, 0);
  const aberta = rodada("b", "aespa armageddon · aberta", "-10", 1);
  sql.push(
    `INSERT INTO claim_mensagens (id, ceg_id, autor_id, autor_username, texto, data, tipo)
     VALUES ('cmsg_${aberta}_0', '${aberta}', 'sistema', 'sistema', 'claims abertos! digite o código ou o nome do item para dar claim', ${daqui(-10)}, 'SISTEMA')`,
  );
  // Fila: Ana e Marina no 07, Marina no 02 e a Lara já ficou com o 01
  let seq = 0;
  const claim = (joiner, codigos, min, confirmado = false) => {
    const msg = `cmsg_${aberta}_${seq + 1}`;
    sql.push(
      `INSERT INTO claim_mensagens (id, ceg_id, autor_id, autor_username, texto, data, tipo)
       SELECT '${msg}', '${aberta}', id, username, '${codigos.join(", ")}', ${daqui(min)}, 'CLAIM' FROM users WHERE id = '${joiner}'`,
    );
    for (const cod of codigos) {
      const item = `it_${aberta}_${cod}`;
      const id = `clm_${aberta}_${++seq}`;
      sql.push(
        `INSERT INTO claims (id, ceg_id, item_id, mensagem_id, joiner_id, joiner_nome, joiner_username, joiner_telefone, criado_em, seq, status, decidido_em, decidido_por_id)
         SELECT '${id}', '${aberta}', '${item}', '${msg}', id, nome, username, telefone, ${daqui(min)}, ${seq},
                ${confirmado ? `'CONFIRMADO', ${AGORA}, 'usr_gom_01'` : "'PENDENTE', NULL, NULL"} FROM users WHERE id = '${joiner}'`,
        confirmado
          ? `UPDATE ceg_items SET status = 'CONFIRMADO', claim_id = '${id}', pagamento = 'PENDENTE' WHERE id = '${item}'`
          : `UPDATE ceg_items SET status = 'RESERVADO' WHERE id = '${item}'`,
      );
    }
  };
  claim("j4", ["01"], -9, true);
  // Bia já ganhou quatro: dá para testar "pagar de uma vez" em minhas compras
  claim("j1", ["11", "12", "13", "15"], -9, true);
  claim("j2", ["07"], -8);
  claim("j3", ["02", "07"], -7);
  return sql.join(";\n") + ";";
}

if (process.argv[1]?.endsWith("rodadas.mjs")) {
  const minutos = Number(process.argv[2] ?? 5);
  try {
    if (!Number.isInteger(minutos) || minutos < 1 || minutos > 1440) {
      throw new Error("informe os minutos até abrir, de 1 a 1440.");
    }
    d1Sql(criarRodadas(minutos));
    console.log(`pronto: "ive switch" abre em ${minutos} min e "aespa armageddon" já está aberta.`);
  } catch (e) {
    erroD1(e);
  }
}
