import { AppDataSource } from "../../../data-source";
import { Motorista } from "../../../models/Motorista";
import { Rota } from "../../../models/Rota";
import { RotaAtribuida } from "../../../models/RotaAtribuida";
import calcularMetaConfiguracao from "../../../utils/helpers/CalcularMetaConfiguracao";
import { buscarFilaDaLista, buscarListaPorDataIso, buscarRotasOrdenadasNoBanco } from "./ConsultasEscala";
import { categoriaNaEscalaMae } from "./RegrasEscala";

/** Escala mãe de um dia operacional: a lista de joinhas gerada dois dias antes. */
const DIAS_ATE_A_ESCALA_MAE = 2;

/**
 * Motorista do apoio para o dia operacional informado, segundo a escala mãe (X-2).
 * Prioriza quem foi fixado manualmente no apoio.
 */
export async function motoristaDoApoioNaEscalaMae(ano: number, mes: number, dia: number): Promise<Motorista | null> {
  const dataEscalaMae = new Date(ano, mes, dia - DIAS_ATE_A_ESCALA_MAE, 12, 0, 0, 0);
  const listaMae = await buscarListaPorDataIso(dataEscalaMae);
  if (!listaMae) return null;

  const meta = await calcularMetaConfiguracao(dataEscalaMae);
  if (!meta) return null;

  const filaQuePodeFazerRota = (await buscarFilaDaLista(listaMae.id))
    .filter(registro => registro.motorista?.podeFazerRota !== false);

  const apoioManual = filaQuePodeFazerRota.find(registro => registro.isApoioManual === true);
  if (apoioManual?.motorista) return apoioManual.motorista;

  const apoioPelaPosicao = filaQuePodeFazerRota.find((_, i) => categoriaNaEscalaMae(i + 1, meta) === "APOIO");
  return apoioPelaPosicao?.motorista || null;
}

/**
 * Quem é o motorista responsável pela rota no dia operacional.
 *  - Última rota da tarde = vaga do apoio: vem da escala mãe (ou ninguém).
 *  - Demais rotas: atribuição gravada na lista de origem.
 */
export async function motoristaResponsavelPelaRota(
  rotaId: number,
  listaOrigemId: number,
  dataOperacional: Date,
): Promise<Motorista | null> {
  const rota = await AppDataSource.getRepository(Rota).findOneBy({ id: rotaId });
  if (!rota) return null;

  if (await ehVagaDoApoio(rota)) {
    console.log(`[ESCALA-CONSULTA] Rota ${rotaId} é Apoio. Rastreando escala mãe...`);
    return motoristaDoApoioNaEscalaMae(
      dataOperacional.getFullYear(), dataOperacional.getMonth(), dataOperacional.getDate(),
    );
  }

  const atribuicao = await AppDataSource.getRepository(RotaAtribuida).findOne({
    where: { rota: { id: rotaId }, listaJoia: { id: listaOrigemId } },
    relations: ["motorista"],
  });
  return atribuicao?.motorista || null;
}

/** A vaga do apoio é a última rota da tarde. */
async function ehVagaDoApoio(rota: Rota): Promise<boolean> {
  if (rota.tipo_rota !== "ROTA_TARDE") return false;
  const rotasTarde = await buscarRotasOrdenadasNoBanco("ROTA_TARDE");
  return rotasTarde.length > 0 && rotasTarde[rotasTarde.length - 1].id === rota.id;
}
