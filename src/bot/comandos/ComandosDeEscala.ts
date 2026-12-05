import MotoristaService from "../../service/MotoristaService";
import { Motorista } from "../../models/Motorista";
import { mencionar } from "../../utils/whatsapp/Mencoes";
import { dataDoDiaDigitado } from "../../service/whatsapp/calendario/CalendarioOperacional";
import { buscarListaPorIntervaloDoDia } from "../../service/whatsapp/escala/ConsultasEscala";
import { ResultadoEspelho } from "../../service/whatsapp/escala/EspelhoTurno";
import { ComandoAdmin, diaValido, doisDigitos } from "./ComandoAdmin";
import { NOTIFICAR_USO_CORRETO } from "../textos/TextosDoBot";

/** Marcadores que iniciam cada bloco de rota nos espelhos dos turnos. */
const INICIO_DE_BLOCO = "📌|🔸|🔹|🌅|🌌";

/**
 * @escala [dia] e @refazer [dia] — refaz a escala da lista de joinhas daquele dia
 * e publica o relatório no chat.
 */
export function refazerEscala(acao: "@escala" | "@refazer") {
  return async ({ ctx, parametro, responder }: ComandoAdmin): Promise<void> => {
    const dia = diaValido(parametro);
    if (dia === null) {
      await responder("ERRO", `❌ Use: \`${acao} [dia]\` (Exemplo: \`${acao} 10\`).`);
      return;
    }

    const aviso = acao === "@escala"
      ? `🔄 Buscando a lista gerada no dia *${doisDigitos(dia)}*...`
      : `🔄 Localizando a lista gerada no dia ${doisDigitos(dia)} para reprocessar...`;
    await responder("SISTEMA", aviso);

    try {
      const lista = await buscarListaPorIntervaloDoDia(dataDoDiaDigitado(dia), true);
      if (!lista) {
        await responder("ERRO", `🚫 Não localizei nenhuma lista registrada no dia *${doisDigitos(dia)}*.`);
        return;
      }
      await responder("📋 ESCALA ATUALIZADA", await ctx.escalaService.gerarEscalaCompleta(lista.id));
    } catch (erro: any) {
      console.error(`Falha ao reprocessar comando admin ${acao}:`, erro);
      await responder("FALHA CRÍTICA", `❌ Erro interno ao reprocessar: ${erro.message}`);
    }
  };
}

type Turno = "tarde" | "madrugada" | "completa";

const USO_DO_ESPELHO: Record<Turno, string> = {
  tarde: "❌ *Escolha o dia da lista.*\n\nUse: `@tarde [dia]` (Exemplo: `@tarde 4`).",
  madrugada: "❌ *Escolha o dia da lista.*\n\nUse: `@madrugada [dia]` (Exemplo: `@madrugada 4`).",
  completa: "❌ *Escolha o dia da lista.*\n\nUse: `@escala_completa [dia]` (Exemplo: `@escala_completa 4`).",
};

const ERRO_DO_ESPELHO: Record<Turno, string> = {
  tarde: "Erro ao extrair turno da tarde",
  madrugada: "Erro ao extrair turno da madrugada",
  completa: "Erro ao extrair texto completo",
};

/** @tarde [dia], @madrugada [dia] e @escala_completa [dia] — espelhos com menções. */
export function publicarEspelho(turno: Turno) {
  return async ({ ctx, parametro, chatId, responder }: ComandoAdmin): Promise<void> => {
    const dia = diaValido(parametro);
    if (dia === null) {
      await responder("ERRO", USO_DO_ESPELHO[turno]);
      return;
    }

    try {
      const diaDaLista = dataDoDiaDigitado(dia).getDate();
      const { texto, mencoes } = await montarEspelho(ctx.escalaService, turno, diaDaLista);
      await ctx.mensageiro.enviarTexto(chatId, texto, mencoes);
    } catch (erro: any) {
      await responder("ERRO EXPORTAÇÃO", `❌ ${ERRO_DO_ESPELHO[turno]}: ${erro.message}`);
    }
  };
}

async function montarEspelho(
  escala: ComandoAdmin["ctx"]["escalaService"], turno: Turno, diaDaLista: number,
): Promise<ResultadoEspelho> {
  if (turno === "tarde") return escala.obterTextoPeriodoTarde(diaDaLista);
  if (turno === "madrugada") return escala.obterTextoPeriodoMadrugada(diaDaLista);

  const tarde = await escala.obterTextoPeriodoTarde(diaDaLista);
  const madrugada = await escala.obterTextoPeriodoMadrugada(diaDaLista);
  return {
    texto: `${tarde.texto}\n\n=============================\n\n${madrugada.texto}`,
    mencoes: [...tarde.mencoes, ...madrugada.mencoes],
  };
}

/**
 * @notificar @Motorista [tarde|madrugada] dia — manda no privado do motorista
 * o bloco da rota dele nos espelhos do dia.
 */
export async function notificarMotorista({ ctx, texto, lidMencionado, responder }: ComandoAdmin): Promise<void> {
  if (!lidMencionado) {
    await responder("ERRO", NOTIFICAR_USO_CORRETO);
    return;
  }

  try {
    const diaEncontrado = texto.match(/\b\d{1,2}\b/);
    if (!diaEncontrado) throw new Error("Informe o dia da escala no comando. Exemplo: `26`.");
    const dia = parseInt(diaEncontrado[0], 10);

    const minusculo = texto.toLowerCase();
    const soTarde = minusculo.includes("tarde");
    const soMadrugada = minusculo.includes("madrugada");
    const ambos = !soTarde && !soMadrugada;

    const motorista = await MotoristaService.buscarPorLid(lidMencionado);
    if (!motorista || !motorista.whatsAppLid) throw new Error("Motorista não cadastrado no sistema ou sem LID de rede.");
    const lid = motorista.whatsAppLid;

    const blocoTarde = soTarde || ambos
      ? await blocoDoMotorista(() => ctx.escalaService.obterTextoPeriodoTarde(dia), motorista, "TARDE")
      : "";
    const blocoMadrugada = soMadrugada || ambos
      ? await blocoDoMotorista(() => ctx.escalaService.obterTextoPeriodoMadrugada(dia), motorista, "MADRUGADA")
      : "";

    if (!blocoTarde && !blocoMadrugada) {
      let aviso = `❌ O motorista *${motorista.nome}* não foi localizado em nenhuma rota ativa na escala do dia *${dia}*.`;
      if (soTarde) aviso = `❌ O motorista *${motorista.nome}* não está escalado no turno da *TARDE* para o dia *${dia}*.`;
      if (soMadrugada) aviso = `❌ O motorista *${motorista.nome}* não está escalado no turno da *MADRUGADA* para o dia *${dia}*.`;
      await responder("AVISO", aviso);
      return;
    }

    let mensagemPrivada = `👋 *Olá Motorista!* Segue o espelho de solicitações atualizado:\n\n`;
    let confirmacao = "✅ Relatório enviado contendo: ";
    if (blocoTarde) {
      mensagemPrivada += `🌅 *TURNO DA TARDE*\n${blocoTarde}\n\n`;
      confirmacao += "[Turno Tarde] ";
    }
    if (blocoMadrugada) {
      mensagemPrivada += `🌌 *TURNO DA MADRUGADA*\n${blocoMadrugada}\n\n`;
      confirmacao += "[Turno Madrugada] ";
    }

    const jidPrivado = lid.includes("@") ? lid : `${lid}@lid`;
    await ctx.mensageiro.enviarTexto(jidPrivado, mensagemPrivada.trim());
    await responder("SUCESSO", `${confirmacao}enviado para o privado de *${motorista.nome}*.`);
  } catch (erro: any) {
    await responder("ERRO", `❌ Falha ao processar comando @notificacao: ${erro.message}`);
  }
}

/** Recorta do espelho o bloco que menciona o motorista, trocando "@lid" pelo nome. */
async function blocoDoMotorista(
  espelho: () => Promise<ResultadoEspelho>, motorista: Motorista, turno: string,
): Promise<string> {
  try {
    const { texto } = await espelho();
    // O motorista aparece no espelho com a mesma menção que mencionar() gera (LID, ou telefone se for o próprio bot).
    const marca = mencionar(motorista, []).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?!\\d)";
    const bloco = texto.match(new RegExp(`([^\\n]*${marca}[\\s\\S]*?)(?=\\n(?:${INICIO_DE_BLOCO})|$)`, "i"));
    return bloco?.[1] ? bloco[1].replace(new RegExp(marca, "g"), `*${motorista.nome}*`).trim() : "";
  } catch (erro) {
    console.warn(`[AVISO NOTIFICAÇÃO ${turno}]: `, (erro as Error).message);
    return "";
  }
}
