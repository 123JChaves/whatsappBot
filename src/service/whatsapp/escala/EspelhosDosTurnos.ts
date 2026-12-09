import { AppDataSource } from "../../../data-source";
import { RotaAtribuida } from "../../../models/RotaAtribuida";
import { Motorista } from "../../../models/Motorista";
import { Rota } from "../../../models/Rota";
import {
  adicionarDias, anoMesDoDiaPassado, dataIso, diaMes, diaMesAno, intervaloDoDia, nomeDoDiaDaSemana,
} from "../calendario/CalendarioOperacional";
import {
  buscarListaPorDataIso, buscarListaPorIntervaloDoDia, buscarRotasComPassageiros,
  identificarTipoDiaPorIntervalo, passageirosQueConfirmaram,
} from "./ConsultasEscala";
import { blocoDaRota, iconeDaRota, iconesDasEmpresas, identificacaoDoMotorista, linhaDaRota, ResultadoEspelho } from "./EspelhoTurno";
import { motoristaDoApoioNaEscalaMae } from "./MotoristaResponsavel";
import { compararRotasParaEspelho } from "./RegrasEscala";
import { trocasManuaisDoDia } from "./TrocasManuais";

const HORARIO_PADRAO_TARDE = "18h00";
const HORARIO_PADRAO_MADRUGADA = "04h00";

function erroListaNaoEncontrada(dia: number, mes: number): Error {
  return new Error(`Nenhuma lista encontrada para o dia ${dia}/${mes + 1}.`);
}

/**
 * Espelho do turno da TARDE (execução no dia X+1 da lista de joinhas do dia X).
 * Lista todas as rotas da tarde; a última, em dia comum, é a vaga do apoio.
 * O passageiro confirmado na IDA do dia recebe ✅.
 */
export async function espelhoDaTarde(diaDaLista: number): Promise<ResultadoEspelho> {
  const { ano, mes } = anoMesDoDiaPassado(diaDaLista);
  const lista = await buscarListaPorIntervaloDoDia(new Date(ano, mes, diaDaLista));
  if (!lista) throw erroListaNaoEncontrada(diaDaLista, mes);

  const dataTarde = new Date(lista.dia);
  dataTarde.setDate(dataTarde.getDate() + 1);
  dataTarde.setHours(12, 0, 0, 0);
  const { inicio, fim } = intervaloDoDia(dataTarde);

  const tipoDia = await identificarTipoDiaPorIntervalo(dataTarde);
  const rotas = (await buscarRotasComPassageiros("ROTA_TARDE")).sort(compararRotasParaEspelho);
  const mencoes: string[] = [];
  if (rotas.length === 0) return { texto: `📭 Nenhuma rota cadastrada para o turno da Tarde no sistema.`, mencoes };

  const atribuicoes = await AppDataSource.getRepository(RotaAtribuida).createQueryBuilder("atrib")
    .leftJoinAndSelect("atrib.motorista", "motorista")
    .leftJoinAndSelect("atrib.rota", "rota")
    .where("atrib.listaJoia = :listaId", { listaId: lista.id })
    .andWhere("atrib.dataGeracao BETWEEN :inicio AND :fim", { inicio, fim })
    .getMany();

  const motoristaDoApoio = tipoDia === "DIA_COMUM"
    ? await motoristaDoApoioNaEscalaMae(dataTarde.getFullYear(), dataTarde.getMonth(), dataTarde.getDate())
    : null;

  const confirmados = await passageirosQueConfirmaram(idsDosPassageiros(rotas), dataIso(dataTarde), "IDA");
  const trocas = await trocasManuaisDoDia(dataTarde);

  let texto = `🌅 *Atendimento do turno da tarde:*\n📅 *Execução:* ${nomeDoDiaDaSemana(dataTarde)} (${diaMesAno(dataTarde)})\n\n`;
  const icones = iconesDasEmpresas(rotas);
  rotas.forEach((rota, indice) => {
    const ehVagaDoApoio = tipoDia === "DIA_COMUM" && indice === rotas.length - 1;
    const daEscala: Motorista | null = ehVagaDoApoio
      ? motoristaDoApoio
      : atribuicoes.find(a => a.rota && a.rota.id === rota.id)?.motorista || null;
    const motorista = trocas.get(rota.id) ?? daEscala;

    const linha = linhaDaRota(rota, rota.horario || HORARIO_PADRAO_TARDE, identificacaoDoMotorista(motorista, mencoes), "", iconeDaRota(rota, icones));
    texto += blocoDaRota(linha, rota.passageiros || [], confirmados);
  });

  return { texto: texto.trim(), mencoes };
}

/**
 * Espelho do turno da MADRUGADA (execução no dia X+2 da lista de joinhas do dia X).
 * O passageiro confirmado na VOLTA do dia recebe ✅.
 */
export async function espelhoDaMadrugada(diaDaLista: number): Promise<ResultadoEspelho> {
  const { ano, mes } = anoMesDoDiaPassado(diaDaLista);
  const lista = await buscarListaPorDataIso(new Date(ano, mes, diaDaLista, 0, 0, 0, 0));
  if (!lista) throw erroListaNaoEncontrada(diaDaLista, mes);

  const dataMadrugada = new Date(lista.dia);
  dataMadrugada.setDate(dataMadrugada.getDate() + 2);
  dataMadrugada.setHours(0, 0, 0, 0);
  const dataMadrugadaIso = dataIso(dataMadrugada);

  const rotas = (await buscarRotasComPassageiros("ROTA_MADRUGADA")).sort(compararRotasParaEspelho);
  const mencoes: string[] = [];
  if (rotas.length === 0) return { texto: `📭 Nenhuma rota cadastrada para o turno da Madrugada no sistema.`, mencoes };

  const atribuicoes = await AppDataSource.getRepository(RotaAtribuida).createQueryBuilder("atrib")
    .leftJoinAndSelect("atrib.motorista", "motorista")
    .leftJoinAndSelect("atrib.rota", "rota")
    .where("atrib.listaJoiaId = :listaId", { listaId: lista.id })
    .andWhere("DATE(atrib.dataGeracao) = :dataMadrugadaIso", { dataMadrugadaIso })
    .getMany();

  const confirmados = await passageirosQueConfirmaram(idsDosPassageiros(rotas), dataMadrugadaIso, "VOLTA");
  const trocas = await trocasManuaisDoDia(dataMadrugada);

  let texto = `🌌 *Atendimento do turno da madrugada:*\n📅 *Execução:* ${nomeDoDiaDaSemana(dataMadrugada)} (${diaMesAno(dataMadrugada)})\n\n`;
  const icones = iconesDasEmpresas(rotas);
  for (const rota of rotas) {
    const atribuicao = atribuicoes.find(a => a.rota?.id === rota.id);
    const sufixoApoio = atribuicao?.tipoAtribuicao === "APOIO" ? "/Apoio" : "";
    const motorista = trocas.get(rota.id) ?? atribuicao?.motorista ?? null;

    const linha = linhaDaRota(
      rota, rota.horario || HORARIO_PADRAO_MADRUGADA, identificacaoDoMotorista(motorista, mencoes), sufixoApoio, iconeDaRota(rota, icones),
    );
    texto += blocoDaRota(linha, rota.passageiros || [], confirmados);
  }

  return { texto: texto.trim(), mencoes };
}

/**
 * Dados da tarde para o painel do app (rotas, motorista e passageiros).
 * `dataParam` é a data da viagem em "AAAA-MM-DD"; a lista de origem é a de dois dias antes.
 */
export async function escalaDaTardeParaPainel(dataParam: string): Promise<unknown> {
  const [ano, mes, dia] = dataParam.split("-").map(Number);
  const dataOrigem = adicionarDias(new Date(ano, mes - 1, dia, 0, 0, 0, 0), -2);
  const lista = await buscarListaPorDataIso(dataOrigem);
  if (!lista) throw new Error(`Nenhuma lista de Joinha processada para o dia correspondente.`);

  const dataTarde = adicionarDias(lista.dia, 1);

  const rotas = await AppDataSource.getRepository(Rota).createQueryBuilder("rota")
    .leftJoinAndSelect("rota.passageiros", "passageiro")
    .leftJoinAndSelect("passageiro.endereco", "endereco")
    .leftJoinAndSelect("passageiro.endereco.bairro", "bairro")
    .leftJoinAndSelect("rota.empresas", "empresas")
    .where("rota.tipo_rota = 'ROTA_TARDE'")
    .orderBy("CAST(REGEXP_REPLACE(rota.ordem, '[^0-9]', '') AS UNSIGNED)", "ASC")
    .getMany();

  const atribuicoes = await AppDataSource.getRepository(RotaAtribuida).find({
    where: { listaJoia: { id: lista.id }, dataGeracao: dataTarde },
    relations: ["motorista", "rota"],
  });

  const dados = rotas.map((rota, indice) => {
    const atribuicao = atribuicoes.find(a => a.rota?.id === rota.id);
    const motorista = atribuicao?.motorista || null;
    return {
      id_atribuicao: atribuicao?.id || null,
      tipo_atribuicao: atribuicao?.tipoAtribuicao || "ROTA",
      motorista: motorista ? {
        id: motorista.id,
        nome: motorista.nome,
        whatsAppLid: motorista.whatsAppLid,
        posicaoJoinha: indice + 1,
      } : null,
      rota: { id: rota.id, nome: rota.nome, ordem: rota.ordem, horario: rota.horario },
      passageiros: (rota.passageiros || [])
        .sort((a, b) => (a.ordem_na_rota || 0) - (b.ordem_na_rota || 0))
        .map(p => ({
          id_passageiro: p.id,
          nome: p.nome,
          telefoneWhatsApp: p.telefoneWhatsApp,
          ordem_na_rota: p.ordem_na_rota,
          bairro: p.endereco?.bairro?.nome || null,
          logradouro: p.endereco?.nome || "Não cadastrado",
          numero: p.endereco?.numero || null,
        })),
    };
  });

  return { dataExibicaoTexto: diaMes(dataTarde), dados };
}

function idsDosPassageiros(rotas: { passageiros?: { id: number }[] }[]): number[] {
  return rotas.flatMap(rota => (rota.passageiros || []).map(p => p.id));
}
