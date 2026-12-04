import { Between } from "typeorm";
import { AppDataSource } from "../../../data-source";
import { Banimento } from "../../../models/Banimento";
import { ListaJoia } from "../../../models/ListaJoia";
import { Motorista } from "../../../models/Motorista";
import { OrdemJoinha } from "../../../models/OrdemJoinha";
import { IdentificadorLista } from "../../../interfaces/ITipos";
import calcularMetaConfiguracao from "../../../utils/helpers/CalcularMetaConfiguracao";
import { lidPuro, semPortaDoAparelho } from "../../../utils/whatsapp/IdentificadoresWhatsApp";
import MotoristaService from "../../MotoristaService";
import { hojeEmSaoPaulo, intervaloDoDia, meiaNoiteEmSaoPaulo } from "../calendario/CalendarioOperacional";
import { ORDEM_DA_FILA } from "../escala/ConsultasEscala";
import { posicaoApoioCongelada, renumerarPreservandoApoio } from "./RenumeracaoFila";

const MOTIVO_LARGADA_QUEIMADA = "Mensagem enviada na janela de banimento (Queimou a largada)";

/** Quem precisa saber que a fila mudou (normalmente: refazer a escala). */
export type AoAlterarFila = (listaId: number) => Promise<unknown>;

/**
 * Fila de joinhas de cada dia: entrada pelo 👍, penalidades e ajustes manuais por data.
 */
export class FilaDeJoinhas {
  private readonly ordemRepositorio = AppDataSource.getRepository(OrdemJoinha);
  private readonly listaRepositorio = AppDataSource.getRepository(ListaJoia);
  private readonly banimentoRepositorio = AppDataSource.getRepository(Banimento);

  constructor(private readonly aoAlterarFila: AoAlterarFila) {}

  // ---------------- lista do dia ----------------
  async buscarOuCriarListaDoDia(identificador: IdentificadorLista = "CAPTURA_DIARIA", dataAlvo?: Date): Promise<ListaJoia> {
    const dia = dataAlvo ? meiaNoiteEmSaoPaulo(dataAlvo) : hojeEmSaoPaulo();
    const existente = await this.listaRepositorio.findOneBy({ dia });
    if (existente) return existente;

    const nova = this.listaRepositorio.create({ dia, identificador });
    try {
      await this.listaRepositorio.save(nova);
      return nova;
    } catch {
      // Outra mensagem criou a lista ao mesmo tempo: usa a que ficou gravada.
      return await this.listaRepositorio.findOneBy({ dia }) as ListaJoia;
    }
  }

  async limpar(listaId: number): Promise<void> {
    await this.listaOuFalhar(listaId);
    await this.ordemRepositorio.delete({ listaJoia: { id: listaId } });
    console.log(`[SERVICE] Fila da lista ${listaId} foi zerada.`);
  }

  async penalizados(listaId: number): Promise<Motorista[]> {
    const registros = await this.ordemRepositorio.find({
      where: { listaJoia: { id: listaId }, isPenalizado: true },
      relations: ["motorista"],
      order: { horaDoJoinha: "ASC" },
    });
    return registros.map(registro => registro.motorista);
  }

  // ---------------- joinha 👍 ----------------
  /**
   * Grava (ou atualiza) o joinha com a hora do MySQL em microssegundos.
   * O upsert evita duplicidade quando o motorista reage duas vezes.
   */
  async registrarJoinha(whatsappId: string, listaId: number, penalizado: boolean): Promise<OrdemJoinha> {
    const motorista = await this.motoristaAtivoOuFalhar(semPortaDoAparelho(whatsappId));
    const lista = await this.listaOuFalhar(listaId);

    try {
      await this.ordemRepositorio.createQueryBuilder()
        .insert()
        .into(OrdemJoinha)
        .values({
          posicao: 1,
          isPenalizado: penalizado,
          motoristaId: motorista.id,
          listaJoiaId: lista.id,
          horaDoJoinha: () => "NOW(6)",
        })
        .orUpdate(["horaDoJoinha", "isPenalizado"], ["motoristaId", "listaJoiaId"])
        .execute();

      return await this.ordemRepositorio.findOneOrFail({ where: { motoristaId: motorista.id, listaJoiaId: lista.id } });
    } catch (error) {
      const contexto = penalizado ? "ADICIONAR PENALIZADO" : "ADICIONAR JOINHA";
      console.error(`[ERRO CONCORRÊNCIA ${contexto}]`, error);
      throw error;
    }
  }

  /**
   * Mensagem na janela proibida (19:57–19:59): bane o motorista no dia
   * e devolve o aviso a ser enviado (ou null se já estava banido / não é motorista).
   */
  async banirPorLargadaQueimada(whatsappId: string): Promise<string | null> {
    const motorista = await MotoristaService.buscarPorLid(semPortaDoAparelho(whatsappId));
    if (!motorista) return null;

    const hoje = hojeEmSaoPaulo();
    if (await this.estaBanido(motorista, hoje)) return null;

    await this.banimentoRepositorio.save(this.banimentoRepositorio.create({
      dia: hoje, motorista, motivo: MOTIVO_LARGADA_QUEIMADA,
    }));
    return `⚠️ O motorista *${motorista.nome}* enviou mensagem na janela de banimento e foi penalizado!`;
  }

  async estaBanido(motorista: Motorista, dia: Date = hojeEmSaoPaulo()): Promise<boolean> {
    const banimento = await this.banimentoRepositorio.findOne({ where: { motorista: { id: motorista.id }, dia } });
    return !!banimento;
  }

  // ---------------- ajustes manuais por data ----------------
  /** Coloca o motorista no fim da fila do dia (ou "renova" o registro se já estava). */
  async adicionarNoFim(whatsappId: string, dataLista: Date): Promise<OrdemJoinha> {
    const motorista = await MotoristaService.buscarPorLid(lidPuro(whatsappId));
    if (!motorista || !motorista.ativo) throw new Error("Motorista não encontrado ou inativo.");

    const lista = await this.listaDaDataOuFalhar(dataLista, "Lista não encontrada para a data informada.");
    let registro = await this.ordemRepositorio.findOne({ where: { motoristaId: motorista.id, listaJoiaId: lista.id } });

    if (registro) {
      registro.isPenalizado = false;
      registro.horaDoJoinha = new Date();
    } else {
      const ultimo = await this.ordemRepositorio.findOne({
        where: { listaJoiaId: lista.id },
        order: { posicaoEfetiva: "DESC" },
      });
      const proximaPosicao = ultimo?.posicaoEfetiva ? ultimo.posicaoEfetiva + 1 : 1;
      registro = this.ordemRepositorio.create({
        motoristaId: motorista.id,
        listaJoiaId: lista.id,
        posicao: proximaPosicao,
        posicaoEfetiva: proximaPosicao,
        isPenalizado: false,
        horaDoJoinha: new Date(),
      });
    }

    const salvo = await this.ordemRepositorio.save(registro);
    await this.aoAlterarFila(lista.id);
    return salvo;
  }

  /** Insere o motorista na posição informada, mantendo congelado quem está no apoio. */
  async inserirNaPosicao(whatsappId: string, dataLista: Date, posicaoAlvo: number): Promise<void> {
    const motorista = await MotoristaService.buscarPorLid(lidPuro(whatsappId));
    if (!motorista) throw new Error("Motorista não cadastrado.");

    const lista = await this.listaDaDataOuFalhar(dataLista, "Não foi encontrada nenhuma lista criada para o dia informado.");
    const vagaDoApoio = await this.vagaDoApoioCongelada(lista);

    const filaAtual = await this.ordemRepositorio.find({
      where: { listaJoia: { id: lista.id } },
      relations: ["motorista", "listaJoia"],
      order: ORDEM_DA_FILA,
    });

    const registro = filaAtual.find(item => item.motorista?.id === motorista.id)
      ?? this.ordemRepositorio.create({ motorista, listaJoia: lista, posicao: 1, isPenalizado: false });

    const novaFila = filaAtual.filter(item => item.motorista?.id !== motorista.id);
    novaFila.splice(Math.max(0, posicaoAlvo - 1), 0, registro);
    renumerarPreservandoApoio(novaFila, vagaDoApoio, posicaoAlvo === vagaDoApoio);

    await this.ordemRepositorio.save(novaFila);
    await this.aoAlterarFila(lista.id);
  }

  /** Tira o motorista da fila do dia e fecha o buraco, sem mexer no apoio. */
  async remover(whatsappId: string, dataLista: Date): Promise<void> {
    const motorista = await MotoristaService.buscarPorLid(lidPuro(whatsappId));
    if (!motorista) throw new Error("Motorista não cadastrado.");

    const lista = await this.listaDaDataOuFalhar(dataLista, "Lista não encontrada para a data informada.");
    const filaAtual = await this.ordemRepositorio.find({
      where: { listaJoia: { id: lista.id } },
      relations: ["motorista"],
      order: ORDEM_DA_FILA,
    });
    const vagaDoApoio = await this.vagaDoApoioCongelada(lista);

    await this.ordemRepositorio.delete({ motorista: { id: motorista.id }, listaJoia: { id: lista.id } });

    const filaRestante = filaAtual.filter(item => item.motorista?.id !== motorista.id);
    await this.ordemRepositorio.save(renumerarPreservandoApoio(filaRestante, vagaDoApoio));
    await this.aoAlterarFila(lista.id);
  }

  // ---------------- apoio ----------------
  private async vagaDoApoioCongelada(lista: ListaJoia): Promise<number> {
    const meta = await calcularMetaConfiguracao(lista.dia);
    return posicaoApoioCongelada(meta.tipoDia, meta.qtdMaxRotasValidas);
  }

  private async listaDaDataOuFalhar(data: Date, mensagem: string): Promise<ListaJoia> {
    const { inicio, fim } = intervaloDoDia(data);
    const lista = await this.listaRepositorio.findOne({ where: { dia: Between(inicio, fim) } });
    if (!lista) throw new Error(mensagem);
    return lista;
  }

  private async listaOuFalhar(id: number): Promise<ListaJoia> {
    const lista = await this.listaRepositorio.findOneBy({ id });
    if (!lista) throw new Error("Lista não encontrada.");
    return lista;
  }

  private async motoristaAtivoOuFalhar(whatsAppLid: string): Promise<Motorista> {
    const motorista = await MotoristaService.buscarPorLid(whatsAppLid);
    if (!motorista || !motorista.ativo) {
      throw new Error(`Motorista com identificador ${whatsAppLid} não cadastrado ou inativo.`);
    }
    return motorista;
  }
}
