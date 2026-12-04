import { AppDataSource } from "../../../data-source";
import { DiasTipo } from "../../../models/DiasTipo";
import { ListaRota } from "../../../models/ListaRota";
import { Motorista } from "../../../models/Motorista";
import { OrdemJoinha } from "../../../models/OrdemJoinha";
import { Rota } from "../../../models/Rota";
import { RotaAtribuida } from "../../../models/RotaAtribuida";
import { TipoDia } from "../../../interfaces/ITipos";
import MotoristaService from "../../MotoristaService";
import { lidPuro } from "../../../utils/whatsapp/IdentificadoresWhatsApp";
import { adicionarDias, dataDeTextoBr, dataIso, diaMesAno } from "../calendario/CalendarioOperacional";
import { renumerarSequencialmente } from "../fila/RenumeracaoFila";
import { ORDEM_DA_FILA } from "./ConsultasEscala";
import { GeracaoEscala } from "./GeracaoEscala";

/**
 * Ajustes feitos pelo administrador na fila de uma lista (por ID da lista),
 * no apoio e no calendário de dias livres.
 */
export class AjustesManuaisEscala {
  private readonly ordemRepositorio = AppDataSource.getRepository(OrdemJoinha);
  private readonly atribuicaoRepositorio = AppDataSource.getRepository(RotaAtribuida);
  private readonly listaRotaRepositorio = AppDataSource.getRepository(ListaRota);
  private readonly diasTipoRepositorio = AppDataSource.getRepository(DiasTipo);

  constructor(private readonly geracao: GeracaoEscala) {}

  async removerDaFila(whatsappId: string, listaId: number): Promise<void> {
    const motorista = await this.motoristaOuFalhar(whatsappId, "Motorista não cadastrado.");
    const resultado = await this.ordemRepositorio.delete({ motoristaId: motorista.id, listaJoiaId: listaId });
    if (resultado.affected === 0) throw new Error("O motorista não está escalado nesta lista.");

    const filaRestante = await this.filaDaLista(listaId);
    await this.ordemRepositorio.save(renumerarSequencialmente(filaRestante));
  }

  async inserirNaPosicao(whatsappId: string, listaId: number, posicaoAlvo: number): Promise<void> {
    const motorista = await this.motoristaOuFalhar(whatsappId, "Motorista não cadastrado.");
    const filaAtual = await this.filaDaLista(listaId);

    const registro = filaAtual.find(item => item.motoristaId === motorista.id)
      ?? this.ordemRepositorio.create({ motoristaId: motorista.id, listaJoiaId: listaId, posicao: 1, isPenalizado: false });

    const novaFila = filaAtual.filter(item => item.motoristaId !== motorista.id);
    novaFila.splice(Math.max(0, posicaoAlvo - 1), 0, registro);
    await this.ordemRepositorio.save(renumerarSequencialmente(novaFila));
  }

  async moverNaFila(whatsappId: string, listaId: number, novaPosicao: number): Promise<void> {
    const motorista = await this.motoristaOuFalhar(whatsappId, "Motorista não cadastrado.");
    const estaNaFila = await this.ordemRepositorio.findOne({ where: { motoristaId: motorista.id, listaJoiaId: listaId } });
    if (!estaNaFila) throw new Error("O motorista informado não está escalado nesta lista para ser movido.");
    await this.inserirNaPosicao(whatsappId, listaId, novaPosicao);
  }

  /**
   * Fixa o motorista na vaga do apoio (isApoioManual). Só um apoio fixo por lista.
   * Depois, refaz a escala para consolidar.
   */
  async fixarNoApoio(whatsappId: string, listaId: number): Promise<void> {
    const motorista = await this.motoristaOuFalhar(whatsappId, "Motorista não cadastrado no sistema.");
    const { rotasTarde, rotasMadrugada } = await this.geracao.rotasAtivas();
    const vagaDoApoio = Math.max(rotasTarde.length, rotasMadrugada.length) + 1;

    await this.ordemRepositorio.update({ listaJoiaId: listaId, isApoioManual: true }, { isApoioManual: false });

    const registro = await this.ordemRepositorio.findOne({ where: { motoristaId: motorista.id, listaJoiaId: listaId } })
      ?? this.ordemRepositorio.create({ motoristaId: motorista.id, listaJoiaId: listaId, posicao: vagaDoApoio, isPenalizado: false });

    registro.posicaoEfetiva = vagaDoApoio;
    registro.posicao = vagaDoApoio;
    registro.isApoioManual = true;
    await this.ordemRepositorio.save(registro);

    await this.geracao.gerar(listaId);
  }

  /** Coloca o motorista direto na rota do apoio (tarde do dia seguinte). */
  async fixarNaRotaDoApoio(whatsappId: string, listaId: number, rotaId: number): Promise<void> {
    const motorista = await this.motoristaOuFalhar(whatsappId, "Motorista não cadastrado no sistema.");
    if (motorista.podeFazerRota === false) {
      throw new Error(`🚫 Operação abortada! O motorista ${motorista.nome} está configurado como 'Apenas Plantão' e nunca poderá assumir uma rota.`);
    }

    const lista = await this.geracao.buscarListaOuFalhar(listaId);
    const dataMadrugada = adicionarDias(lista.dia, 2);

    const listaRotaTardeSeguinte = await this.listaRotaRepositorio.findOneBy({ dataReferencia: dataMadrugada, tipo_lista: "ROTA_TARDE" });
    if (!listaRotaTardeSeguinte) {
      throw new Error("A lista de rotas operacionais do dia seguinte ainda não foi inicializada.");
    }

    await this.atribuicaoRepositorio.manager.query(
      "DELETE FROM `atribuicao_final` WHERE `listaJoiaId` = ? AND `rotaId` = ? AND `tipoAtribuicao` = 'APOIO' AND `dataGeracao` = ?",
      [listaId, rotaId, dataIso(dataMadrugada)],
    );

    await this.atribuicaoRepositorio.save(this.atribuicaoRepositorio.create({
      listaJoia: lista,
      motorista,
      rota: { id: rotaId } as Rota,
      listaRota: listaRotaTardeSeguinte,
      dataGeracao: dataMadrugada,
      tipoAtribuicao: "APOIO",
    }));
  }

  async definirTipoDia(dataBr: string, tipo: TipoDia): Promise<void> {
    const data = dataDeTextoBr(dataBr);
    const registro = await this.diasTipoRepositorio.findOneBy({ data }) ?? this.diasTipoRepositorio.create({ data, tipo });
    registro.tipo = tipo;
    await this.diasTipoRepositorio.save(registro);
  }

  async removerTipoDia(dataBr: string): Promise<void> {
    await this.diasTipoRepositorio.delete({ data: dataDeTextoBr(dataBr) });
  }

  async listarDiasManuais(): Promise<string> {
    const dias = await this.diasTipoRepositorio.find({ order: { data: "ASC" } });
    if (dias.length === 0) return "📅 Nenhuma data manual cadastrada.";
    return dias.reduce(
      (texto, d) => `${texto}• ${diaMesAno(new Date(d.data))}: *${d.tipo}*\n`,
      "*Datas Manuais Cadastradas:*\n",
    );
  }

  private filaDaLista(listaId: number): Promise<OrdemJoinha[]> {
    return this.ordemRepositorio.find({ where: { listaJoiaId: listaId }, order: ORDEM_DA_FILA });
  }

  private async motoristaOuFalhar(whatsappId: string, mensagem: string): Promise<Motorista> {
    const motorista = await MotoristaService.buscarPorLid(lidPuro(whatsappId));
    if (!motorista) throw new Error(mensagem);
    return motorista;
  }
}
