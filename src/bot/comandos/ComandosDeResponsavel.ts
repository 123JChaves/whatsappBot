import { AppDataSource } from "../../data-source";
import { Rota } from "../../models/Rota";
import MotoristaService from "../../service/MotoristaService";
import { anoMesDoDiaFuturo, diaMes, hojeEmSaoPaulo, nomeDoDiaDaSemana } from "../../service/whatsapp/calendario/CalendarioOperacional";
import { ResponsavelDaRota, responsavelDoDiaService } from "../../service/whatsapp/responsavel/ResponsavelDoDiaService";
import { ComandoAdmin, diaValido } from "./ComandoAdmin";

const TURNOS: Record<string, Rota["tipo_rota"]> = { tarde: "ROTA_TARDE", madrugada: "ROTA_MADRUGADA" };
const NOME_DA_ORIGEM = { MANUAL: "troca manual", ROTATIVA: "rotativa", JOINHA: "joinha" } as const;
const USO_TROCAR = "❌ Use: `@trocar_motorista tarde|madrugada [rota] @Motorista [dia]`\n💡 Exemplo: `@trocar_motorista madrugada 8 @Carlos 25`";
const USO_DESFAZER = "❌ Use: `@desfazer_troca tarde|madrugada [rota] [dia]`\n💡 Exemplo: `@desfazer_troca madrugada 8 25`";

/** Dia de execução: sem dia = hoje; com dia = próxima ocorrência (se já passou, mês seguinte). */
function diaDeExecucao(texto?: string): Date | null {
  if (!texto) return hojeEmSaoPaulo();
  const dia = diaValido(texto);
  if (dia === null) return null;
  const { ano, mes } = anoMesDoDiaFuturo(dia, hojeEmSaoPaulo());
  return new Date(ano, mes, dia);
}

/** Rota do turno pelo número ou pelo texto da ordem ("8", "ROTA 8"). */
async function buscarRota(turno: string, identificador: string): Promise<Rota | null> {
  const tipo = TURNOS[(turno || "").toLowerCase()];
  if (!tipo || !identificador) return null;
  const rotas = await AppDataSource.getRepository(Rota).find({ where: { tipo_rota: tipo } });
  const numero = identificador.replace(/\D/g, "");
  return rotas.find(r => numero && (r.ordem || "").replace(/\D/g, "") === numero)
    ?? rotas.find(r => (r.ordem || "").toLowerCase().includes(identificador.toLowerCase()))
    ?? null;
}

/** Último número solto (1–31) depois da rota, ignorando menções. */
function diaInformado(partes: string[]): string | undefined {
  return partes.slice(3).filter(p => !p.startsWith("@")).find(p => /^\d{1,2}$/.test(p));
}

function linhaDoResponsavel(item: ResponsavelDaRota): string {
  const rota = `${(item.rota.ordem || "").trim()} ${item.rota.horario || ""}`.trim();
  if (!item.responsavel) return `${rota} — _(sem motorista)_`;
  const origem = item.origem ? ` (${NOME_DA_ORIGEM[item.origem]})` : "";
  const escala = item.daEscala ? ` — na escala: ${item.daEscala.nome}` : "";
  return `${rota} — *${item.responsavel.nome}*${origem}${escala}`;
}

/** @responsaveis [dia] — quem atende cada rota no dia de execução (padrão: hoje). */
export async function listarResponsaveis({ parametro, responder }: ComandoAdmin): Promise<void> {
  const dia = diaDeExecucao(parametro);
  if (!dia) {
    await responder("ERRO", "❌ Use: `@responsaveis` (hoje) ou `@responsaveis [dia]`.");
    return;
  }
  const itens = await responsavelDoDiaService.doDia(dia);
  const bloco = (tipo: Rota["tipo_rota"], titulo: string) => {
    const linhas = itens.filter(i => i.rota.tipo === tipo).map(linhaDoResponsavel);
    return linhas.length ? `${titulo}\n${linhas.join("\n")}` : "";
  };
  const texto = [bloco("ROTA_TARDE", "🌅 *Tarde*"), bloco("ROTA_MADRUGADA", "🌌 *Madrugada*")].filter(Boolean).join("\n\n");
  await responder(`🚐 RESPONSÁVEIS — ${nomeDoDiaDaSemana(dia)} (${diaMes(dia)})`, texto || "📭 Nenhuma rota cadastrada.");
}

/** @trocar_motorista tarde|madrugada [rota] @Motorista [dia] — coloca outro motorista na rota naquele dia. */
export async function trocarMotorista({ partes, lidMencionado, responder }: ComandoAdmin): Promise<void> {
  const rota = await buscarRota(partes[1], partes[2]);
  const dia = diaDeExecucao(diaInformado(partes));
  if (!rota || !lidMencionado || !dia) {
    await responder("ERRO", USO_TROCAR);
    return;
  }
  const motorista = await MotoristaService.buscarPorLid(lidMencionado);
  if (!motorista) {
    await responder("ERRO", "❌ Motorista não encontrado no banco de dados.");
    return;
  }
  try {
    await responsavelDoDiaService.definir(rota.id, dia, motorista.id, null, "whatsapp");
    await responder("🔁 TROCA DE MOTORISTA",
      `✅ *${motorista.nome}* assume a *${(rota.ordem || "").trim()}* (${partes[1].toLowerCase()}) em ${nomeDoDiaDaSemana(dia)} (${diaMes(dia)}).\nAs solicitações dos passageiros dessa rota vão para ele.`);
  } catch (erro: any) {
    await responder("ERRO", `❌ ${erro.message}`);
  }
}

/** @desfazer_troca tarde|madrugada [rota] [dia] — a rota volta a seguir a escala. */
export async function desfazerTroca({ partes, responder }: ComandoAdmin): Promise<void> {
  const rota = await buscarRota(partes[1], partes[2]);
  const dia = diaDeExecucao(partes[3]);
  if (!rota || !dia) {
    await responder("ERRO", USO_DESFAZER);
    return;
  }
  const removida = await responsavelDoDiaService.remover(rota.id, dia, "whatsapp");
  await responder("🔁 TROCA DE MOTORISTA", removida
    ? `✅ A *${(rota.ordem || "").trim()}* volta a seguir a escala em ${nomeDoDiaDaSemana(dia)} (${diaMes(dia)}).`
    : `ℹ️ Não havia troca para a *${(rota.ordem || "").trim()}* nesse dia.`);
}
