import { LessThan, MoreThan, MoreThanOrEqual } from "typeorm";
import { AppDataSource } from "../../../data-source";
import { EscalaRotativaDia } from "../../../models/EscalaRotativaDia";
import { EscalaRotativaBase } from "../../../models/EscalaRotativaBase";
import { Motorista } from "../../../models/Motorista";
import { Rota } from "../../../models/Rota";
import { CanaisEventos, eventBus } from "../../../infra/eventos/EventBus";
import { adicionarDias, dataIso, diaMes, nomeDoDiaDaSemana } from "../calendario/CalendarioOperacional";
import { compararRotasParaEscala } from "../escala/RegrasEscala";
import {
  DatasDaEscala, DiaDoTexto, diasEntre, distribuirNasRotas, encaixarNovos, filaPelaBase, girarFila, LinhaDoTexto, reconciliarFila, separarMotoristas, textoDaEscalaRotativa,
} from "./RegrasRotativa";

interface RotaResumo { id: number; ordem: string; nome: string; horario: string }

export interface ItemEscalaRotativa {
  posicao: number;
  categoria: EscalaRotativaDia["categoria"];
  motorista: { id: number; nome: string; whatsAppLid?: string | null; backupPermanente: boolean; podeFazerRota: boolean };
  rotaTarde: RotaResumo | null;
  rotaMadrugada: RotaResumo | null;
}

export interface EscalaRotativa {
  /** Dia de publicação da escala ("AAAA-MM-DD"). */
  data: string;
  /** Dia em que as rotas da tarde rodam (o próprio dia) — null se não há rotas da tarde. */
  execucaoTarde: string | null;
  /** Dia em que as rotas da madrugada rodam (dia seguinte) — null se não há rotas da madrugada. */
  execucaoMadrugada: string | null;
  itens: ItemEscalaRotativa[];
}


/** Data local (meia-noite) a partir de "AAAA-MM-DD". */
function dataLocal(iso: string): Date {
  const [ano, mes, dia] = iso.split("-").map(Number);
  return new Date(ano, mes - 1, dia);
}

const diaDoTexto = (data: Date): DiaDoTexto => ({ diaMes: diaMes(data), diaSemana: nomeDoDiaDaSemana(data) });

/**
 * Escala rotativa (só motoristas ativos que podem fazer rota). Com a ordem permanente salva pelo admin,
 * cada dia gira a fila uma posição por dia corrido em cima dela; sem ela, gira a partir do último dia gravado
 * (independe de o sistema estar ligado).
 * A escala do dia D vale para a tarde de D e a madrugada de D+1.
 */
export class EscalaRotativaService {
  private readonly diasRepositorio = AppDataSource.getRepository(EscalaRotativaDia);
  private readonly motoristaRepositorio = AppDataSource.getRepository(Motorista);
  private readonly rotaRepositorio = AppDataSource.getRepository(Rota);
  private readonly baseRepositorio = AppDataSource.getRepository(EscalaRotativaBase);

  /** Escala do dia de publicação; gera e grava se ainda não existir. */
  async obter(dataPublicacao: Date): Promise<EscalaRotativa> {
    const iso = dataIso(dataPublicacao);
    const gravados = await this.diasRepositorio.find({ where: { data: iso }, order: { posicao: "ASC" } });
    if (gravados.length === 0) {
      await this.gerar(iso);
    } else {
      // Motoristas mudaram depois de gerada (novo, inativado, backup permanente...): ajusta mantendo a ordem.
      const motoristas = await this.motoristasAtivos();
      const naEscala = new Set(gravados.map(r => r.motoristaId));
      const atuais = [...motoristas.doRodizio, ...motoristas.permanentes];
      const permanentesGravados = gravados.filter(r => r.categoria === "BACKUP_PERMANENTE").map(r => r.motoristaId);
      const mudou = atuais.length !== naEscala.size || atuais.some(id => !naEscala.has(id))
        || motoristas.permanentes.length !== permanentesGravados.length || motoristas.permanentes.some(id => !permanentesGravados.includes(id));
      if (mudou) await this.reajustar(iso, gravados.filter(r => r.categoria !== "BACKUP_PERMANENTE").map(r => r.motoristaId), motoristas);
    }
    return this.carregar(iso);
  }

  /**
   * Reatribui as rotas do dia mantendo a ordem do dia (ex.: depois de mudar rotas,
   * motoristas ou o backup permanente). Quem entrou vai para o fim; quem saiu sai.
   */
  async refazer(dataPublicacao: Date): Promise<EscalaRotativa> {
    const iso = dataIso(dataPublicacao);
    const motoristas = await this.motoristasAtivos();
    const doDia = await this.diasRepositorio.find({ where: { data: iso }, order: { posicao: "ASC" } });
    if (doDia.length) await this.reajustar(iso, doDia.filter(r => r.categoria !== "BACKUP_PERMANENTE").map(r => r.motoristaId), motoristas);
    else await this.gerar(iso);
    // Os dias seguintes já gerados são refeitos pela ordem permanente (pegam as mudanças de motoristas e rotas).
    if (await this.baseRepositorio.exist({ where: { id: 1 } })) await this.diasRepositorio.delete({ data: MoreThan(iso) });
    return this.carregar(iso);
  }

  /**
   * Salva a ordem permanente: a partir deste dia a escala segue esta ordem e gira
   * uma posição por dia. As escalas já geradas deste dia em diante são refeitas.
   * Motoristas do rodízio que não estiverem na lista vão para o fim.
   */
  async definirOrdem(dataPublicacao: Date, motoristaIds: number[]): Promise<EscalaRotativa> {
    const iso = dataIso(dataPublicacao);
    const motoristas = await this.motoristasAtivos();
    const fila = reconciliarFila(motoristaIds.filter(id => motoristas.doRodizio.includes(id)), motoristas.doRodizio);
    await this.baseRepositorio.save({ id: 1, dataBase: iso, fila });
    await this.diasRepositorio.delete({ data: MoreThanOrEqual(iso) });
    await this.gravar(iso, fila, motoristas);
    return this.carregar(iso);
  }

  /** Ordem permanente salva (null se o admin ainda não organizou). */
  async ordemPermanente(): Promise<{ dataBase: string; motoristas: { id: number; nome: string }[] } | null> {
    const base = await this.baseRepositorio.findOneBy({ id: 1 });
    if (!base) return null;
    const ativos = await this.motoristaRepositorio.find({ where: { ativo: true } });
    const porId = new Map(ativos.map(m => [m.id, m]));
    return {
      dataBase: String(base.dataBase).slice(0, 10),
      motoristas: base.fila.filter(id => porId.has(id)).map(id => ({ id, nome: porId.get(id)!.nome })),
    };
  }

  /** Texto da escala publicado às 16h00. */
  async texto(dataPublicacao: Date): Promise<string> {
    const escala = await this.obter(dataPublicacao);
    const publicacao = dataLocal(escala.data);
    const datas: DatasDaEscala = {
      publicacao: diaDoTexto(publicacao),
      execucaoTarde: escala.execucaoTarde ? diaDoTexto(dataLocal(escala.execucaoTarde)) : null,
      execucaoMadrugada: escala.execucaoMadrugada ? diaDoTexto(dataLocal(escala.execucaoMadrugada)) : null,
    };
    const linhas: LinhaDoTexto[] = escala.itens.map(item => ({
      posicao: item.posicao,
      nome: item.motorista.nome,
      categoria: item.categoria,
      rotaTarde: resumoDaRota(item.rotaTarde),
      rotaMadrugada: resumoDaRota(item.rotaMadrugada),
    }));
    return textoDaEscalaRotativa(datas, linhas);
  }

  private async gerar(iso: string): Promise<void> {
    const motoristas = await this.motoristasAtivos();
    const qtdRotas = await this.quantidadeDeRotas();
    const base = await this.baseRepositorio.findOneBy({ id: 1 });
    let fila: number[];
    let novos: number[] = [];
    if (base) {
      ({ fila, novos } = filaPelaBase({ dataBase: String(base.dataBase).slice(0, 10), fila: base.fila }, motoristas.doRodizio, iso, qtdRotas));
    } else {
      const anterior = await this.ultimoDiaAntes(iso);
      const girada = anterior ? girarFila(anterior.fila.filter(id => motoristas.doRodizio.includes(id)), diasEntre(anterior.data, iso)) : [];
      ({ fila, novos } = encaixarNovos(girada, motoristas.doRodizio, anterior ? qtdRotas : 0));
    }
    await this.gravar(iso, fila, motoristas);
    if (novos.length) await this.fixarNaBase(iso, fila);
  }

  /** Mantém a ordem do dia: tira quem saiu e encaixa quem entrou no início do backup. */
  private async reajustar(iso: string, filaDoDia: number[], motoristas: MotoristasAtivos): Promise<void> {
    const { fila, novos } = encaixarNovos(filaDoDia, motoristas.doRodizio, await this.quantidadeDeRotas());
    await this.gravar(iso, fila, motoristas);
    if (novos.length) await this.fixarNaBase(iso, fila);
  }

  /** Motorista novo entrou: a ordem permanente passa a incluí-lo (a partir deste dia). */
  private async fixarNaBase(iso: string, fila: number[]): Promise<void> {
    if (!(await this.baseRepositorio.exist({ where: { id: 1 } }))) return;
    await this.baseRepositorio.save({ id: 1, dataBase: iso, fila });
    await this.diasRepositorio.delete({ data: MoreThan(iso) });
  }

  private async quantidadeDeRotas(): Promise<number> {
    const [tarde, madrugada] = await Promise.all([
      this.rotaRepositorio.count({ where: { tipo_rota: "ROTA_TARDE" } }),
      this.rotaRepositorio.count({ where: { tipo_rota: "ROTA_MADRUGADA" } }),
    ]);
    return Math.max(tarde, madrugada);
  }

  private async gravar(iso: string, fila: number[], motoristas: MotoristasAtivos): Promise<void> {
    const [rotasTarde, rotasMadrugada] = await Promise.all([this.rotasOrdenadas("ROTA_TARDE"), this.rotasOrdenadas("ROTA_MADRUGADA")]);
    const posicoes = distribuirNasRotas(fila, motoristas.permanentes, rotasTarde, rotasMadrugada);

    await AppDataSource.transaction(async manager => {
      await manager.delete(EscalaRotativaDia, { data: iso });
      if (posicoes.length) await manager.insert(EscalaRotativaDia, posicoes.map(p => ({ ...p, data: iso })));
    });
    await eventBus.publicar(CanaisEventos.ESCALA_ROTATIVA_GERADA, { data: iso, motoristas: posicoes.length });
  }

  /** Último dia gravado antes da data, com a fila do rodízio (sem os permanentes). */
  private async ultimoDiaAntes(iso: string): Promise<{ data: string; fila: number[] } | null> {
    const ultimo = await this.diasRepositorio.findOne({ where: { data: LessThan(iso) }, order: { data: "DESC" } });
    if (!ultimo) return null;
    const registros = await this.diasRepositorio.find({ where: { data: ultimo.data }, order: { posicao: "ASC" } });
    return {
      data: String(ultimo.data).slice(0, 10),
      fila: registros.filter(r => r.categoria !== "BACKUP_PERMANENTE").map(r => r.motoristaId),
    };
  }

  /** Ativos que podem fazer rota, em ordem de cadastro (os demais ficam fora da rotativa). */
  private async motoristasAtivos(): Promise<MotoristasAtivos> {
    const ativos = await this.motoristaRepositorio.find({ where: { ativo: true }, order: { id: "ASC" } });
    return separarMotoristas(ativos);
  }

  private async rotasOrdenadas(periodo: "ROTA_TARDE" | "ROTA_MADRUGADA"): Promise<number[]> {
    const rotas = await this.rotaRepositorio.find({ where: { tipo_rota: periodo } });
    return rotas.sort(compararRotasParaEscala).map(r => r.id);
  }

  private async carregar(iso: string): Promise<EscalaRotativa> {
    const [registros, qtdTarde, qtdMadrugada] = await Promise.all([
      this.diasRepositorio.find({ where: { data: iso }, relations: ["motorista", "rotaTarde", "rotaMadrugada"], order: { posicao: "ASC" } }),
      this.rotaRepositorio.count({ where: { tipo_rota: "ROTA_TARDE" } }),
      this.rotaRepositorio.count({ where: { tipo_rota: "ROTA_MADRUGADA" } }),
    ]);
    const publicacao = dataLocal(iso);
    const rota = (r: Rota | null) => r ? { id: r.id, ordem: r.ordem, nome: r.nome, horario: r.horario } : null;
    return {
      data: iso,
      execucaoTarde: qtdTarde > 0 ? iso : null,
      execucaoMadrugada: qtdMadrugada > 0 ? dataIso(adicionarDias(publicacao, 1)) : null,
      itens: registros.map(r => ({
        posicao: r.posicao,
        categoria: r.categoria,
        motorista: {
          id: r.motorista.id,
          nome: r.motorista.nome,
          whatsAppLid: r.motorista.whatsAppLid ?? null,
          backupPermanente: !!r.motorista.backupPermanente,
          podeFazerRota: r.motorista.podeFazerRota === true,
        },
        rotaTarde: rota(r.rotaTarde),
        rotaMadrugada: rota(r.rotaMadrugada),
      })),
    };
  }
}

interface MotoristasAtivos {
  doRodizio: number[];
  permanentes: number[];
}

function resumoDaRota(rota: RotaResumo | null): string | undefined {
  return rota ? `${(rota.ordem || "").trim()} ${rota.horario || ""}`.trim() : undefined;
}

export const escalaRotativaService = new EscalaRotativaService();
