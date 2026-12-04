import { AppDataSource } from "../../../data-source";
import { ListaJoia } from "../../../models/ListaJoia";
import { ListaRota } from "../../../models/ListaRota";
import { Motorista } from "../../../models/Motorista";
import { OrdemJoinha } from "../../../models/OrdemJoinha";
import { Rota } from "../../../models/Rota";
import { RotaAtribuida } from "../../../models/RotaAtribuida";
import IRotasAtivas from "../../../interfaces/IRotasAtivas";
import { PeriodoRota, TipoDia } from "../../../interfaces/ITipos";
import calcularPosicaoApoio from "../../../utils/helpers/CalcularPosicaoApoio";
import { adicionarDias } from "../calendario/CalendarioOperacional";
import { buscarFilaDaLista, identificarTipoDia } from "./ConsultasEscala";
import { compararRotasParaEscala, ehSegundaComum, limiteDePlantao, moverApoioParaFimDasRotas } from "./RegrasEscala";
import { montarRelatorioEscala } from "./RelatorioEscala";

type TipoAtribuicao = "ROTA" | "APOIO" | "PLANTAO";

/** Deslocamento aplicado em dia livre a quem não pode fazer rota (vai para o fim). */
const DESLOCAMENTO_DIA_LIVRE = 50;
const TAMANHO_LOTE_GRAVACAO = 100;

interface ListasDeRotaDoDia {
  tarde: ListaRota;
  madrugada: ListaRota;
  tardeDoDiaSeguinte: ListaRota;
}

/**
 * Geração da escala a partir da fila de joinhas:
 * reposiciona o apoio, grava as atribuições e devolve o texto para o grupo.
 */
export class GeracaoEscala {
  private readonly listaRepositorio = AppDataSource.getRepository(ListaJoia);
  private readonly rotaRepositorio = AppDataSource.getRepository(Rota);
  private readonly atribuicaoRepositorio = AppDataSource.getRepository(RotaAtribuida);
  private readonly listaRotaRepositorio = AppDataSource.getRepository(ListaRota);

  async gerar(listaId: number): Promise<string> {
    const lista = await this.buscarListaOuFalhar(listaId);
    const filaOriginal = await buscarFilaDaLista(listaId);
    const rotas = await this.rotasAtivas();
    const qtdMaxRotas = Math.max(rotas.rotasTarde.length, rotas.rotasMadrugada.length);
    const contagemRotas = { qtdTarde: rotas.rotasTarde.length, qtdMadrugada: rotas.rotasMadrugada.length };

    const dataMadrugada = adicionarDias(lista.dia, 2);
    const tipoDia = await identificarTipoDia(dataMadrugada);

    const indiceDoApoio = calcularPosicaoApoio(contagemRotas) - 1;
    const fila = tipoDia === "DIA_COMUM"
      ? moverApoioParaFimDasRotas(filaOriginal, indiceDoApoio, qtdMaxRotas)
      : [...filaOriginal];

    await this.atribuicaoRepositorio.delete({ listaJoia: { id: listaId } });
    await this.gravarAtribuicoes(fila, rotas, lista, tipoDia, qtdMaxRotas);

    return montarRelatorioEscala(
      fila,
      { tipoDia, ehSegundaComum: ehSegundaComum(dataMadrugada, tipoDia), qtdMaxRotas, dataReferencia: dataMadrugada },
      lista.dia,
      contagemRotas,
    );
  }

  async rotasAtivas(): Promise<IRotasAtivas> {
    const [rotasTarde, rotasMadrugada] = await Promise.all([
      this.rotasDoPeriodo("ROTA_TARDE"),
      this.rotasDoPeriodo("ROTA_MADRUGADA"),
    ]);
    return { rotasTarde, rotasMadrugada };
  }

  private async rotasDoPeriodo(periodo: PeriodoRota): Promise<Rota[]> {
    const rotas = await this.rotaRepositorio.find({ where: { tipo_rota: periodo } });
    return rotas.sort(compararRotasParaEscala);
  }

  /**
   * Regras de gravação:
   *  1. as rotas da tarde e da madrugada são preenchidas, na ordem, por quem pode fazer rota;
   *  2. apoio manual fica travado na vaga do apoio;
   *  3. em dia comum, quem cai na vaga do apoio assume a última rota da tarde do dia seguinte;
   *  4. em dia livre, quem não pode fazer rota vai para o fim da fila.
   */
  private async gravarAtribuicoes(
    fila: OrdemJoinha[],
    rotas: IRotasAtivas,
    lista: ListaJoia,
    tipoDia: TipoDia,
    qtdMaxRotas: number,
  ): Promise<void> {
    const dataTarde = adicionarDias(lista.dia, 1);
    const dataMadrugada = adicionarDias(lista.dia, 2);
    const listas = await this.listasDeRotaDoDia(dataTarde, dataMadrugada);
    const atribuicoes: RotaAtribuida[] = [];

    const habilitadosParaRota = fila.filter(registro => registro.motorista?.podeFazerRota === true);
    rotas.rotasTarde.forEach((rota, i) => {
      const registro = habilitadosParaRota[i];
      if (registro) atribuicoes.push(this.atribuicao(lista, registro.motorista, rota, listas.tarde, dataTarde, "ROTA"));
    });
    rotas.rotasMadrugada.forEach((rota, i) => {
      const registro = habilitadosParaRota[i];
      if (registro) atribuicoes.push(this.atribuicao(lista, registro.motorista, rota, listas.madrugada, dataMadrugada, "ROTA"));
    });

    const limitePlantao = limiteDePlantao(dataMadrugada, tipoDia);
    const vagaDoApoio = qtdMaxRotas + 1;
    const ultimaRotaTarde = rotas.rotasTarde[rotas.rotasTarde.length - 1];

    fila.forEach((registro, i) => {
      const posicao = i + 1;
      const naoPodeFazerRota = registro.motorista?.podeFazerRota === false;

      if (registro.isApoioManual === true) {
        registro.posicaoEfetiva = vagaDoApoio;
        registro.posicao = vagaDoApoio;
        return;
      }

      if (tipoDia !== "DIA_COMUM") {
        if (naoPodeFazerRota) registro.posicaoEfetiva = qtdMaxRotas + DESLOCAMENTO_DIA_LIVRE + i;
        return;
      }

      const ehVagaDoApoio = posicao > limitePlantao && posicao === vagaDoApoio;
      if (ehVagaDoApoio && ultimaRotaTarde && !naoPodeFazerRota) {
        atribuicoes.push(
          this.atribuicao(lista, registro.motorista, ultimaRotaTarde, listas.tardeDoDiaSeguinte, dataMadrugada, "APOIO"),
        );
      }
    });

    for (let i = 0; i < atribuicoes.length; i += TAMANHO_LOTE_GRAVACAO) {
      await this.atribuicaoRepositorio.save(atribuicoes.slice(i, i + TAMANHO_LOTE_GRAVACAO));
    }
  }

  private async listasDeRotaDoDia(dataTarde: Date, dataMadrugada: Date): Promise<ListasDeRotaDoDia> {
    return {
      tarde: await this.buscarOuCriarListaDeRota(dataTarde, "ROTA_TARDE", `Escala Tarde - ${dataTarde.getDate()}`),
      madrugada: await this.buscarOuCriarListaDeRota(dataMadrugada, "ROTA_MADRUGADA", `Escala Madrugada - ${dataMadrugada.getDate()}`),
      tardeDoDiaSeguinte: await this.buscarOuCriarListaDeRota(dataMadrugada, "ROTA_TARDE", `Escala Tarde - ${dataMadrugada.getDate()}`),
    };
  }

  private async buscarOuCriarListaDeRota(dataReferencia: Date, tipo: PeriodoRota, nomeLista: string): Promise<ListaRota> {
    const existente = await this.listaRotaRepositorio.findOneBy({ dataReferencia, tipo_lista: tipo });
    if (existente) return existente;
    const nova = this.listaRotaRepositorio.create({ nomeLista, dataReferencia, tipo_lista: tipo });
    await this.listaRotaRepositorio.save(nova);
    return nova;
  }

  private atribuicao(
    lista: ListaJoia, motorista: Motorista, rota: Rota, listaRota: ListaRota, data: Date, tipo: TipoAtribuicao,
  ): RotaAtribuida {
    return this.atribuicaoRepositorio.create({
      listaJoia: lista, motorista, rota, listaRota, dataGeracao: data, tipoAtribuicao: tipo,
    });
  }

  async buscarListaOuFalhar(id: number): Promise<ListaJoia> {
    const lista = await this.listaRepositorio.findOneBy({ id });
    if (!lista) throw new Error("Lista de joinha não encontrada.");
    return lista;
  }
}
