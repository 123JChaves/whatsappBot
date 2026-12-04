import { OrdemJoinha } from "../../../models/OrdemJoinha";
import IConfiguracaoEscala from "../../../interfaces/IConfiguracaoEscala";
import IContagemRotas from "../../../interfaces/IContagemRotas";
import filtrarERecalcularEscala from "../../../utils/helpers/FiltrarOuRecalcularEscala";
import calcularPosicaoApoio from "../../../utils/helpers/CalcularPosicaoApoio";
import { adicionarDias, diaMes } from "../calendario/CalendarioOperacional";
import { LIMITE_PLANTAO_PADRAO, LIMITE_PLANTAO_SEGUNDA } from "./RegrasEscala";

interface BlocosDoRelatorio {
  plantao: string[];
  apoio: string;
  rota: string[];
  backup: string[];
}

/**
 * Monta o texto da escala publicado no grupo dos motoristas ("📋 ESCALA DO DIA").
 * Função pura: recebe a fila já ordenada e devolve o texto.
 */
export function montarRelatorioEscala(
  fila: OrdemJoinha[],
  config: IConfiguracaoEscala,
  dataGeracao: Date,
  contagemRotas: IContagemRotas,
): string {
  const { tipoDia, ehSegundaComum, qtdMaxRotas } = config;
  const limitePlantao = ehSegundaComum ? LIMITE_PLANTAO_SEGUNDA : LIMITE_PLANTAO_PADRAO;
  const posicaoDoApoio = calcularPosicaoApoio(contagemRotas);
  const filaValida = filtrarERecalcularEscala(fila, limitePlantao, tipoDia, posicaoDoApoio);

  const blocos = tipoDia === "DIA_LIVRE"
    ? distribuirDiaLivre(filaValida, limitePlantao, qtdMaxRotas)
    : distribuirDiaComum(filaValida, limitePlantao, qtdMaxRotas, posicaoDoApoio);

  const titulo = ehSegundaComum ? "MADRUGADA DE SEGUNDA" : tipoDia.replace("_", " ");
  let texto = `*Escala do dia ${diaMes(adicionarDias(dataGeracao, 1))}* (${titulo})\n`;
  texto += `*Execução:* Dia ${diaMes(adicionarDias(dataGeracao, 2))}\n\n`;
  texto += tipoDia === "DIA_COMUM" ? textoDiaComum(blocos) : textoDiaLivre(blocos);
  texto += `\n*Escala gerada dia: ${diaMes(dataGeracao)}*\n`;
  return texto;
}

function distribuirDiaLivre(fila: OrdemJoinha[], limitePlantao: number, qtdMaxRotas: number): BlocosDoRelatorio {
  const blocos: BlocosDoRelatorio = { plantao: [], apoio: "", rota: [], backup: [] };
  let contadorPlantao = 1;

  for (const { motorista } of fila) {
    if (!motorista.podeFazerRota) {
      blocos.backup.push(motorista.nome);
      continue;
    }

    if (contadorPlantao <= limitePlantao) {
      blocos.plantao.push(contadorPlantao === 1
        ? `*Plantão até o fim das rotas*\n1 ${motorista.nome}`
        : `${contadorPlantao} ${motorista.nome}`);
      contadorPlantao++;
      continue;
    }

    const posicaoNaFila = blocos.plantao.length + blocos.rota.length + 1;
    if (posicaoNaFila > qtdMaxRotas) {
      blocos.backup.push(motorista.nome);
    } else if (posicaoNaFila === limitePlantao + 2) {
      blocos.rota.push(`\n*Plantão das 04h00 às 06h00*\n${posicaoNaFila} ${motorista.nome}`);
    } else {
      blocos.rota.push(`${posicaoNaFila} ${motorista.nome}`);
    }
  }
  return blocos;
}

function distribuirDiaComum(
  fila: OrdemJoinha[],
  limitePlantao: number,
  qtdMaxRotas: number,
  posicaoDoApoio: number,
): BlocosDoRelatorio {
  const blocos: BlocosDoRelatorio = { plantao: [], apoio: "", rota: [], backup: [] };
  let posicaoVisual = limitePlantao + 1;

  for (const { motorista } of fila) {
    if (blocos.plantao.length < limitePlantao) {
      blocos.plantao.push(`${blocos.plantao.length + 1} ${motorista.nome}`);
      continue;
    }

    if (posicaoVisual === posicaoDoApoio) {
      blocos.apoio = ` ${motorista.nome} (Apoio/Plantão)`;
      posicaoVisual++;
      continue;
    }

    if (motorista.podeFazerRota && posicaoVisual <= qtdMaxRotas) {
      blocos.rota.push(`${posicaoVisual} ${motorista.nome}`);
      posicaoVisual++;
      continue;
    }

    blocos.backup.push(motorista.nome);
  }
  return blocos;
}

function textoDiaComum(blocos: BlocosDoRelatorio): string {
  let texto = `*Plantão*\n${blocos.plantao.join("\n")}\n`;
  if (blocos.apoio) texto += `${blocos.apoio}\n`;
  if (blocos.rota.length > 0) texto += `\n*Rota*\n${blocos.rota.join("\n")}\n`;
  if (blocos.backup.length > 0) texto += `\n*Backup*\n${blocos.backup.join("\n")}\n`;
  return texto;
}

function textoDiaLivre(blocos: BlocosDoRelatorio): string {
  let texto = `${blocos.plantao.join("\n")}\n`;
  if (blocos.rota.length > 0) texto += `${blocos.rota.join("\n")}\n`;
  if (blocos.backup.length > 0) {
    const primeiraPosicaoLivre = blocos.plantao.length + blocos.rota.length + 1;
    const linhas = blocos.backup.map((nome, i) => `${primeiraPosicaoLivre + i} ${nome}`);
    texto += `\n*Livre*\n${linhas.join("\n")}\n`;
  }
  return texto;
}
