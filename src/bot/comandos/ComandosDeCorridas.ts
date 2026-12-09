import { corridaService, ErroDeCorrida, ResumoDaCorrida } from "../../service/corridas/CorridaService";
import { juntarNomes } from "../../utils/texto/Plural";
import { horarioParaTexto } from "../../service/corridas/LeituraDoPedido";
import { anoMesDoDiaFuturo, diaMes, hojeEmSaoPaulo, nomeDoDiaDaSemana } from "../../service/whatsapp/calendario/CalendarioOperacional";
import { ComandoAdmin, diaValido } from "./ComandoAdmin";

const SITUACAO = { NORMAL: "", DISPONIVEL: " 🆓 *disponível*", ASSUMIDA: " 🔁 assumida", ATENDIDA_CENTRAL: " 🏢 *atendida pela Central*", NAO_ATENDIDA: " 🚫 *não atendida*" } as const;

function linhaDaCorrida(c: ResumoDaCorrida): string {
  const chegada = c.horarioDesejado ? ` ⏰${horarioParaTexto(c.horarioDesejado)}` : "";
  const motorista = c.motorista ? ` → ${c.motorista.nome}${c.confirmada ? " ✅" : ""}` : " → _(sem motorista)_";
  return `#${c.id} ${c.passageiro.nome} · ${c.tipoTurno}${chegada} · ${(c.rota?.ordem || "sem rota").trim()}${motorista}${SITUACAO[c.situacao]}`;
}

/** @corridas [dia] — corridas pedidas para o dia (padrão: hoje). */
export async function listarCorridas({ parametro, responder }: ComandoAdmin): Promise<void> {
  let dia = hojeEmSaoPaulo();
  if (parametro) {
    const numero = diaValido(parametro);
    if (numero === null) {
      await responder("ERRO", "❌ Use: `@corridas` (hoje) ou `@corridas [dia]`.");
      return;
    }
    const { ano, mes } = anoMesDoDiaFuturo(numero, hojeEmSaoPaulo());
    dia = new Date(ano, mes, numero);
  }
  const corridas = await corridaService.doDia(dia);
  const rotas = await corridaService.rotasLiberadasDoDia(dia);
  const linhasDasRotas = rotas.map(r => `🔓 ${(r.rota.ordem || "").trim()} · ${r.tipoTurno} → ${r.assumidaPor ? `assumida por ${r.assumidaPor.nome}` : `*liberada* (${r.pedidosEsperando} esperando)`}`);
  const texto = [
    corridas.length ? corridas.map(linhaDaCorrida).join("\n") : "📭 Nenhuma corrida pedida para esse dia.",
    ...(linhasDasRotas.length ? ["", "*Rotas liberadas:*", ...linhasDasRotas] : []),
  ].join("\n");
  await responder(`🚐 CORRIDAS — ${nomeDoDiaDaSemana(dia)} (${diaMes(dia)})`, texto);
}

/** @liberar 12 13 — o admin deixa uma ou várias corridas disponíveis. */
export async function liberarCorridas({ parametro, responder }: ComandoAdmin): Promise<void> {
  const ids = String(parametro || "").split(/[\s,]+/).map(p => Number(p.replace("#", ""))).filter(n => Number.isInteger(n) && n > 0);
  if (ids.length === 0) {
    await responder("ERRO", "❌ Use: `@liberar [nº]` ou `@liberar 12 13 14`.");
    return;
  }
  try {
    await corridaService.liberar(ids, { tipo: "ADMIN" });
    await responder("🚐 CORRIDAS", `🆓 ${juntarNomes(ids.map(id => `*#${id}*`))} ${ids.length > 1 ? "ficaram disponíveis" : "ficou disponível"} para outros motoristas.`);
  } catch (erro) {
    if (!(erro instanceof ErroDeCorrida)) console.error("[ERRO @liberar]", erro);
    await responder("ERRO", `❌ ${(erro as Error).message}`);
  }
}

/** @bloquear_aceite 12 — desfaz o aceite; a corrida volta a ficar disponível. */
export async function bloquearAceite({ parametro, responder }: ComandoAdmin): Promise<void> {
  const id = Number(String(parametro || "").replace("#", ""));
  if (!Number.isInteger(id) || id <= 0) {
    await responder("ERRO", "❌ Use: `@bloquear_aceite [número da corrida]`.");
    return;
  }
  try {
    await corridaService.bloquearAceite(id);
    await responder("🚐 CORRIDAS", `⛔ Aceite da corrida *#${id}* bloqueado. Ela voltou a ficar disponível.`);
  } catch (erro) {
    if (!(erro instanceof ErroDeCorrida)) console.error("[ERRO @bloquear_aceite]", erro);
    await responder("ERRO", `❌ ${(erro as Error).message}`);
  }
}
