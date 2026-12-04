import { AppDataSource } from "../../data-source";
import { Motorista } from "../../models/Motorista";
import MotoristaService from "../../service/MotoristaService";
import {
  definirSistema, estadoDosSistemas, ligadoPeloTexto, sistemaPeloNome, textoDoEstado,
} from "../../service/sistemas/SistemasDeEscala";
import { anoMesDoDiaFuturo, hojeEmSaoPaulo } from "../../service/whatsapp/calendario/CalendarioOperacional";
import { escalaRotativaService } from "../../service/whatsapp/rotativa/EscalaRotativaService";
import { execucaoPadrao, listasGerais, PeriodoDaLista } from "../../service/whatsapp/lista/ListaGeralDeRotas";
import { avisos } from "../../service/corridas/AvisosDeCorrida";
import { ComandoAdmin, diaValido } from "./ComandoAdmin";

const USO_SISTEMA = "❌ Use: `@sistema` (ver) ou `@sistema joinha|rotativa ligar|desligar`.";

/**
 * @sistema                         → mostra quais escalas estão ligadas
 * @sistema joinha ligar|desligar
 * @sistema rotativa ligar|desligar
 */
export async function configurarSistemas({ partes, responder }: ComandoAdmin): Promise<void> {
  if (partes.length === 1) {
    await responder("⚙️ SISTEMAS DE ESCALA", textoDoEstado(await estadoDosSistemas()));
    return;
  }

  const sistema = sistemaPeloNome(partes[1]);
  const ligar = ligadoPeloTexto(partes[2]);
  if (!sistema || ligar === null) {
    await responder("ERRO", USO_SISTEMA);
    return;
  }

  const estado = await definirSistema(sistema, ligar, "whatsapp");
  await responder("⚙️ SISTEMAS DE ESCALA", `✅ Alterado.\n\n${textoDoEstado(estado)}`);
}

/**
 * Dia de publicação da escala rotativa no comando: sem dia = hoje;
 * com dia = próxima ocorrência desse dia (se já passou, mês seguinte).
 */
function dataDaRotativa(parametro?: string): Date | null {
  if (!parametro) return hojeEmSaoPaulo();
  const dia = diaValido(parametro);
  if (dia === null) return null;
  const { ano, mes } = anoMesDoDiaFuturo(dia, hojeEmSaoPaulo());
  return new Date(ano, mes, dia);
}

/** @rotativa [dia] — escala rotativa publicada no dia (padrão: hoje). */
export async function mostrarEscalaRotativa({ parametro, chatId, ctx, responder }: ComandoAdmin): Promise<void> {
  const data = dataDaRotativa(parametro);
  if (!data) {
    await responder("ERRO", "❌ Use: `@rotativa` (hoje) ou `@rotativa [dia]`.");
    return;
  }
  await ctx.mensageiro.enviarTexto(chatId, await escalaRotativaService.texto(data));
}

/** @rotativa_madrugada [dia] — rotas da madrugada (dia seguinte) com os motoristas. */
/**
 * @lista_tarde [dia] / @lista_madrugada [dia] — publica as listas gerais (ida e volta) no grupo.
 * Sem dia: tarde de hoje / madrugada de amanhã. Com dia: o dia de execução.
 */
export const publicarListaGeral = (periodo: PeriodoDaLista) => async ({ parametro, ctx, responder }: ComandoAdmin): Promise<void> => {
  let execucao = execucaoPadrao(periodo, hojeEmSaoPaulo());
  if (parametro && String(parametro).trim()) {
    const dia = diaValido(String(parametro).trim().split(/\s+/)[0]);
    if (dia === null) {
      await responder("ERRO", `❌ Use: \`@lista_${periodo === "ROTA_TARDE" ? "tarde" : "madrugada"}\` ou com o dia de execução, ex.: \`@lista_${periodo === "ROTA_TARDE" ? "tarde" : "madrugada"} 5\`.`);
      return;
    }
    const { ano, mes } = anoMesDoDiaFuturo(dia, hojeEmSaoPaulo());
    execucao = new Date(ano, mes, dia);
  }
  const listas = await listasGerais(periodo, execucao);
  if (listas.length === 0) {
    await responder("LISTA GERAL", `📭 Nenhuma rota da ${periodo === "ROTA_TARDE" ? "tarde" : "madrugada"} cadastrada.`);
    return;
  }
  for (const lista of listas) avisos.noChat(ctx.grupos.principal, lista.texto, lista.mencoes);
  await responder("LISTA GERAL", `📤 Listas de ida e volta enviadas no grupo dos motoristas (saem com 20 s de intervalo).`);
};

/** @refazer_rotativa [dia] — gera de novo (ex.: depois de ativar/inativar motoristas). */
export async function refazerEscalaRotativa({ parametro, chatId, ctx, responder }: ComandoAdmin): Promise<void> {
  const data = dataDaRotativa(parametro);
  if (!data) {
    await responder("ERRO", "❌ Use: `@refazer_rotativa` (hoje) ou `@refazer_rotativa [dia]`.");
    return;
  }
  await escalaRotativaService.refazer(data);
  await ctx.mensageiro.enviarTexto(chatId, await escalaRotativaService.texto(data));
}

/** @backup_permanente @Motorista — liga/desliga o backup permanente do motorista. */
export async function alternarBackupPermanente({ lidMencionado, responder }: ComandoAdmin): Promise<void> {
  if (!lidMencionado) {
    await responder("ERRO", "❌ Marque o motorista: `@backup_permanente @Motorista`.");
    return;
  }
  const motorista = await MotoristaService.buscarPorLid(lidMencionado);
  if (!motorista) {
    await responder("ERRO", "❌ Motorista não encontrado no banco de dados.");
    return;
  }
  const ativar = !motorista.backupPermanente;
  await AppDataSource.getRepository(Motorista).update({ id: motorista.id }, { backupPermanente: ativar });
  await responder("ESCALA ROTATIVA", ativar
    ? `🛡️ *${motorista.nome}* agora é *backup permanente* e sai do rodízio a partir da próxima escala gerada.`
    : `🔄 *${motorista.nome}* voltou para o *rodízio* a partir da próxima escala gerada.`);
}
