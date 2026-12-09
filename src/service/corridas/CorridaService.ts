import { AppDataSource } from "../../data-source";
import { juntarNomes, plural, quantidade } from "../../utils/texto/Plural";
import { mencionar } from "../../utils/whatsapp/Mencoes";
import { Motorista } from "../../models/Motorista";
import { DesfechoDoAdmin, ehDesfechoDoAdmin, SituacaoCorrida, SolicitacaoCorrida } from "../../models/SolicitaçãoCorrida";
import { RotaLiberadaDia } from "../../models/RotaLiberadaDia";
import { Rota } from "../../models/Rota";
import { CanaisEventos, eventBus } from "../../infra/eventos/EventBus";
import { In } from "typeorm";
import { dataIso, diaMes } from "../whatsapp/calendario/CalendarioOperacional";
import { responsavelDoDiaService } from "../whatsapp/responsavel/ResponsavelDoDiaService";
import { avisos, avisosDoMotorista, avisosNosGrupos } from "./AvisosDeCorrida";
import { push } from "./PushDosMotoristas";
import { garantirViagens, juntarNaPrimeira, moverParaViagem, separarEmNovaViagem, tirarDasViagens } from "./Viagens";
import { horarioParaTexto, horarioValido } from "./LeituraDoPedido";

export class ErroDeCorrida extends Error {}

export type Turno = "IDA" | "VOLTA";

export type QuemPede = { tipo: "MOTORISTA"; motorista: Motorista } | { tipo: "ADMIN"; nome?: string };

export interface ResumoDaRotaLiberada {
  rota: { id: number; ordem: string; nome: string; tipo: string };
  dataViagem: string;
  tipoTurno: Turno;
  situacao: "LIBERADA" | "ASSUMIDA";
  assumidaPor: { id: number; nome: string } | null;
  /** Pedidos esperando motorista nesta rota. */
  pedidosEsperando: number;
}

export interface ResumoDaCorrida {
  id: number;
  dataViagem: string;
  tipoTurno: "IDA" | "VOLTA";
  horarioDesejado: string | null;
  situacao: SituacaoCorrida;
  passageiro: { id: number; nome: string; endereco: string | null };
  rota: { id: number; ordem: string; nome: string; tipo: string } | null;
  motorista: { id: number; nome: string } | null;
  /** De onde vem o motorista: split (ASSUMIDA) ou responsável da rota. */
  origemDoMotorista: "SPLIT" | "MANUAL" | "ROTATIVA" | "JOINHA" | null;
  /** O motorista atual confirmou pelo app. */
  confirmada: boolean;
  /** Horário de embarque informado (ida). */
  horarioEmbarque: string | null;
  /** A confirmação já foi avisada no grupo. */
  avisada: boolean;
  /** Marcado no bloquinho: pediu, mas não estava no local. */
  naoCompareceu: boolean;
  /** Rota em que o admin compilou a corrida (null = da própria rota ou avulsa). */
  compiladaNaRotaId: number | null;
  /** Corrida criada pelo admin sem o passageiro ter pedido. */
  criadaPeloAdmin: boolean;
  /** Viagem do motorista (rota realizada); null enquanto não confirmada. */
  viagem: { id: number; numero: number } | null;
}

const RELACOES = ["passageiro", "passageiro.rota", "passageiro.endereco", "motorista", "viagem"];

function dataLocal(iso: string): Date {
  const [ano, mes, dia] = String(iso).slice(0, 10).split("-").map(Number);
  return new Date(ano, mes - 1, dia);
}

/**
 * Corridas individuais e o split: o motorista libera um passageiro,
 * outro motorista assume, e o admin pode bloquear o aceite.
 */
export class CorridaService {
  private readonly repositorio = AppDataSource.getRepository(SolicitacaoCorrida);

  async buscar(id: number): Promise<SolicitacaoCorrida> {
    const corrida = await this.repositorio.findOne({ where: { id }, relations: RELACOES });
    if (!corrida) throw new ErroDeCorrida(`Corrida #${id} não encontrada.`);
    return corrida;
  }

  /** Motorista que atende a corrida agora (null quando está disponível ou sem responsável). */
  async motoristaDaCorrida(corrida: SolicitacaoCorrida): Promise<{ motorista: Motorista; origem: ResumoDaCorrida["origemDoMotorista"] } | null> {
    if (corrida.situacao === "ASSUMIDA" && corrida.motorista) return { motorista: corrida.motorista, origem: "SPLIT" };
    if (corrida.situacao === "DISPONIVEL" || ehDesfechoDoAdmin(corrida.situacao) || !corrida.passageiro?.rota) return null;
    const responsavel = await responsavelDoDiaService.daRota(corrida.passageiro.rota.id, dataLocal(corrida.dataViagem));
    return responsavel ? { motorista: responsavel.motorista, origem: responsavel.origem } : null;
  }

  /** Corridas do dia (para o app e o comando @corridas). */
  async doDia(data: Date): Promise<ResumoDaCorrida[]> {
    const corridas = await this.repositorio.find({ where: { dataViagem: dataIso(data) }, relations: RELACOES, order: { id: "ASC" } });
    const resumos: ResumoDaCorrida[] = [];
    for (const corrida of corridas) resumos.push(await this.resumir(corrida));
    return resumos.sort((a, b) => (a.rota?.ordem || "").localeCompare(b.rota?.ordem || "") || a.id - b.id);
  }

  async resumir(corrida: SolicitacaoCorrida): Promise<ResumoDaCorrida> {
    const atual = await this.motoristaDaCorrida(corrida);
    const rota = corrida.passageiro?.rota;
    const endereco = corrida.passageiro?.endereco;
    return {
      id: corrida.id,
      dataViagem: String(corrida.dataViagem).slice(0, 10),
      tipoTurno: corrida.tipoTurno,
      horarioDesejado: corrida.horarioDesejado,
      situacao: corrida.situacao,
      passageiro: {
        id: corrida.passageiro.id,
        nome: corrida.passageiro.nome,
        endereco: endereco ? `${endereco.nome}${endereco.numero ? `, ${endereco.numero}` : ""}` : null,
      },
      rota: rota ? { id: rota.id, ordem: rota.ordem, nome: rota.nome, tipo: rota.tipo_rota } : null,
      motorista: atual ? { id: atual.motorista.id, nome: atual.motorista.nome } : null,
      origemDoMotorista: atual?.origem ?? null,
      confirmada: !!atual && corrida.confirmadaPorId === atual.motorista.id,
      horarioEmbarque: corrida.horarioEmbarque,
      avisada: !!atual && corrida.confirmadaPorId === atual.motorista.id && !!corrida.confirmacaoAvisadaEm,
      naoCompareceu: !!corrida.naoCompareceu,
      compiladaNaRotaId: corrida.compiladaNaRotaId ?? null,
      criadaPeloAdmin: !!corrida.criadaPeloAdmin,
      viagem: corrida.viagem && atual && corrida.confirmadaPorId === atual.motorista.id ? { id: corrida.viagem.id, numero: corrida.viagem.numero } : null,
    };
  }

  /** Corridas do motorista no dia (as que ele atende agora). */
  async doMotorista(motoristaId: number, data: Date): Promise<ResumoDaCorrida[]> {
    return (await this.doDia(data)).filter(c => c.motorista?.id === motoristaId);
  }

  /** Corridas disponíveis que o motorista pode assumir (sem as que o admin bloqueou para ele). */
  async disponiveisPara(motoristaId: number, data: Date): Promise<ResumoDaCorrida[]> {
    const corridas = await this.repositorio.find({ where: { dataViagem: dataIso(data), situacao: "DISPONIVEL" }, relations: RELACOES, order: { id: "ASC" } });
    const resumos: ResumoDaCorrida[] = [];
    for (const c of corridas.filter(c => !(c.motoristasBloqueados || []).includes(motoristaId))) resumos.push(await this.resumir(c));
    return resumos;
  }

  private async buscarVarias(ids: number[]): Promise<SolicitacaoCorrida[]> {
    const unicos = [...new Set(ids)];
    if (unicos.length === 0) throw new ErroDeCorrida("Escolha ao menos uma corrida.");
    const corridas = await this.repositorio.find({ where: { id: In(unicos) }, relations: RELACOES, order: { id: "ASC" } });
    const faltando = unicos.filter(id => !corridas.some(c => c.id === id));
    if (faltando.length) throw new ErroDeCorrida(`${plural(faltando.length, "Corrida", "Corridas")} ${juntarNomes(faltando.map(id => `#${id}`))} ${plural(faltando.length, "não encontrada", "não encontradas")}.`);
    return corridas;
  }

  /** Confirma que o motorista vai atender (sem mensagem: o aviso no grupo é um passo à parte). */
  async confirmar(ids: number[], motorista: Motorista): Promise<SolicitacaoCorrida[]> {
    const corridas = await this.buscarVarias(ids);
    await this.garantirQueSaoDele(corridas, motorista);
    await this.registrarConfirmacao(corridas, motorista);
    return this.buscarVarias(ids);
  }

  /**
   * Marca as corridas como do motorista (sem avisar ninguém) e põe na viagem 1.
   * No app não há mais botão "Confirmar": isso acontece ao assumir uma disponível,
   * ao avisar no grupo e ao montar viagens.
   */
  private async registrarConfirmacao(corridas: SolicitacaoCorrida[], motorista: Motorista): Promise<void> {
    const novas = corridas.filter(c => c.confirmadaPorId !== motorista.id);
    if (novas.length) {
      await this.repositorio.update({ id: In(novas.map(c => c.id)) }, { confirmadaPorId: motorista.id, confirmadaEm: new Date() });
      await eventBus.publicar(CanaisEventos.CORRIDA_CONFIRMADA, { corridas: novas.map(c => c.id), motoristaId: motorista.id });
    }
    await garantirViagens(motorista.id, await this.buscarVarias(corridas.map(c => c.id)));
  }

  /**
   * Avisa no grupo dos passageiros as confirmações escolhidas, com o horário de embarque
   * de cada passageiro (obrigatório na ida). Uma mensagem por grupo, dia e turno.
   * horarios: corridaId → "03:20" (aceita 03h20, 3:20, 3h).
   */
  async avisarConfirmacao(ids: number[], motorista: Motorista, horarios: Map<number, string> = new Map()): Promise<SolicitacaoCorrida[]> {
    const corridas = await this.buscarVarias(ids);
    await this.garantirQueSaoDele(corridas, motorista);
    for (const corrida of corridas) {
      const informado = horarios.get(corrida.id);
      const horario = informado ? horarioValido(informado) : corrida.horarioEmbarque;
      if (informado && !horario) throw new ErroDeCorrida(`Horário inválido para ${corrida.passageiro.nome}. Use 03h20 ou 03:20.`);
      if (corrida.tipoTurno === "IDA" && !horario) throw new ErroDeCorrida(`Informe o horário de embarque de ${corrida.passageiro.nome}.`);
      corrida.horarioEmbarque = horario ?? null;
    }
    // Avisar no grupo é a confirmação para o passageiro: quem ainda não estava confirmado passa a estar.
    await this.registrarConfirmacao(corridas, motorista);

    for (const grupo of agruparParaOGrupo(corridas)) {
      const mencoes: string[] = [];
      const texto = textoDeConfirmacao(grupo, motorista, mencoes);
      if (grupo[0].grupoWhatsApp) avisosDoMotorista.noChat(grupo[0].grupoWhatsApp, texto, [...new Set(mencoes)]);
    }
    const agora = new Date();
    for (const corrida of corridas) {
      await this.repositorio.update({ id: corrida.id }, {
        confirmacaoAvisadaEm: agora,
        horarioEmbarque: corrida.horarioEmbarque,
        embarqueAvisadoEm: corrida.horarioEmbarque ? agora : null,
      });
    }
    return this.buscarVarias(ids);
  }

  /** O motorista divide a própria rota: os escolhidos vão para uma nova viagem (outro horário). */
  async separarViagem(ids: number[], motorista: Motorista): Promise<SolicitacaoCorrida[]> {
    const corridas = await this.buscarVarias(ids);
    await this.garantirQueSaoDele(corridas, motorista);
    await this.registrarConfirmacao(corridas, motorista);
    await separarEmNovaViagem(motorista.id, corridas);
    return this.buscarVarias(ids);
  }

  /** Compila: os escolhidos (podem ser de outras rotas) vão para uma viagem dele (máx. 4 endereços). */
  async moverParaViagem(ids: number[], motorista: Motorista, viagemId: number): Promise<SolicitacaoCorrida[]> {
    const corridas = await this.buscarVarias(ids);
    await this.garantirQueSaoDele(corridas, motorista);
    await this.registrarConfirmacao(corridas, motorista);
    await moverParaViagem(motorista.id, corridas, viagemId);
    return this.buscarVarias(ids);
  }

  /** Os escolhidos voltam para a viagem 1 da rota. */
  async juntarViagem(ids: number[], motorista: Motorista): Promise<SolicitacaoCorrida[]> {
    const corridas = await this.buscarVarias(ids);
    await this.garantirQueSaoDele(corridas, motorista);
    await this.registrarConfirmacao(corridas, motorista);
    await juntarNaPrimeira(motorista.id, corridas);
    return this.buscarVarias(ids);
  }

  /** Bloquinho: o passageiro pediu, mas não estava no local (✅ → ❌), ou volta para ✅. */
  async marcarComparecimento(id: number, motorista: Motorista, compareceu: boolean): Promise<SolicitacaoCorrida> {
    const corrida = await this.buscar(id);
    await this.garantirQueSaoDele([corrida], motorista);
    await this.repositorio.update({ id }, { naoCompareceu: !compareceu });
    return this.buscar(id);
  }

  private async garantirQueSaoDele(corridas: SolicitacaoCorrida[], motorista: Motorista): Promise<void> {
    for (const corrida of corridas) {
      const atual = await this.motoristaDaCorrida(corrida);
      if (atual?.motorista.id !== motorista.id) throw new ErroDeCorrida(`A corrida #${corrida.id} não é sua.`);
    }
  }

  /**
   * Split: o motorista abre mão de um, alguns ou todos os passageiros (todos = a rota toda).
   * O admin também pode liberar.
   */
  async liberar(ids: number[], quem: QuemPede): Promise<SolicitacaoCorrida[]> {
    const corridas = await this.buscarVarias(ids);
    const jaDisponivel = corridas.find(c => c.situacao === "DISPONIVEL");
    if (jaDisponivel) throw new ErroDeCorrida(`A corrida #${jaDisponivel.id} já está disponível.`);

    let rotaToda = false;
    if (quem.tipo === "MOTORISTA") {
      for (const corrida of corridas) {
        const atual = await this.motoristaDaCorrida(corrida);
        if (atual?.motorista.id !== quem.motorista.id) throw new ErroDeCorrida(`A corrida #${corrida.id} não é sua.`);
      }
      const doDia = await this.doMotorista(quem.motorista.id, dataLocal(corridas[0].dataViagem));
      rotaToda = ehARotaToda(corridas, doDia);
      const rota = corridas[0].passageiro?.rota;
      if (rotaToda && rota) {
        await this.liberarRota(rota.id, dataLocal(corridas[0].dataViagem), corridas[0].tipoTurno, quem);
        return this.buscarVarias(ids);
      }
    }

    // Ida e volta do passageiro andam juntas: libera também o outro turno, se for do mesmo motorista.
    const todas = [...corridas, ...(await this.paresDoMesmoMotorista(corridas))];
    await tirarDasViagens(todas.map(c => c.id));
    await this.repositorio.update({ id: In(todas.map(c => c.id)) }, { situacao: "DISPONIVEL", motoristaId: null, confirmadaPorId: null, confirmadaEm: null, confirmacaoAvisadaEm: null, compiladaNaRotaId: null, posicaoNaRota: null, atribuidaPeloAdmin: false });
    const liberadas = await this.buscarVarias(todas.map(c => c.id));
    const por = quem.tipo === "MOTORISTA" ? quem.motorista.nome : `administrador${quem.nome ? ` (${quem.nome})` : ""}`;
    await this.anunciarDisponiveis(liberadas, `${rotaToda ? "rota toda liberada" : "liberada"} por ${por}`, quem.tipo === "MOTORISTA" ? quem.motorista.id : null);
    return liberadas;
  }

  /** A corrida do outro turno (ida ↔ volta) do mesmo passageiro e dia. */
  private async parDaCorrida(corrida: Pick<SolicitacaoCorrida, "passageiroId" | "dataViagem" | "tipoTurno">): Promise<SolicitacaoCorrida | null> {
    return this.repositorio.findOne({
      where: { passageiroId: corrida.passageiroId, dataViagem: String(corrida.dataViagem).slice(0, 10), tipoTurno: outroTurno(corrida.tipoTurno) },
      relations: RELACOES,
    });
  }

  /**
   * Pares (outro turno) que estão com o mesmo motorista das corridas escolhidas:
   * quem faz a ida do passageiro faz a volta, então liberar uma libera a outra.
   */
  private async paresDoMesmoMotorista(corridas: SolicitacaoCorrida[]): Promise<SolicitacaoCorrida[]> {
    const ids = new Set(corridas.map(c => c.id));
    const pares: SolicitacaoCorrida[] = [];
    for (const corrida of corridas) {
      const par = await this.parDaCorrida(corrida);
      if (!par || ids.has(par.id) || par.situacao === "DISPONIVEL" || ehDesfechoDoAdmin(par.situacao)) continue;
      const [deQuem, doPar] = [await this.motoristaDaCorrida(corrida), await this.motoristaDaCorrida(par)];
      if (deQuem?.motorista.id !== doPar?.motorista.id) continue;
      ids.add(par.id);
      pares.push(par);
    }
    return pares;
  }

  /**
   * O admin encerra a corrida com um desfecho: "Atendida pela Central" (nenhum motorista
   * cadastrado atendeu) ou "Solicitação não atendida" (o passageiro desistiu). A corrida sai
   * do motorista, das disponíveis, das viagens e do relatório; quem atendia recebe um push.
   * Para reabrir, o admin usa "Liberar" (volta a ficar disponível).
   */
  async marcarDesfecho(id: number, desfecho: DesfechoDoAdmin, admin?: string): Promise<SolicitacaoCorrida> {
    if (!ehDesfechoDoAdmin(desfecho)) throw new ErroDeCorrida("Desfecho inválido. Use ATENDIDA_CENTRAL ou NAO_ATENDIDA.");
    const corrida = await this.buscar(id);
    if (corrida.situacao === desfecho) return corrida;
    const anterior = await this.motoristaDaCorrida(corrida);

    await tirarDasViagens([id]);
    await this.repositorio.update({ id }, {
      situacao: desfecho, motoristaId: null, confirmadaPorId: null, confirmadaEm: null,
      confirmacaoAvisadaEm: null, compiladaNaRotaId: null, posicaoNaRota: null, atribuidaPeloAdmin: false, horarioEmbarque: null, embarqueAvisadoEm: null, naoCompareceu: false,
    });

    const rotulo = desfecho === "ATENDIDA_CENTRAL" ? "atendida pela Central" : "marcada como não atendida";
    if (anterior) {
      await push.paraMotorista(anterior.motorista.id, { titulo: `Corrida ${rotulo}`, corpo: `${corrida.passageiro.nome} · ${viagemDe(corrida)}`, tela: "dia" });
    }
    await eventBus.publicar(CanaisEventos.CORRIDA_DESFECHO_DO_ADMIN, { corridaId: id, desfecho, motoristaAnteriorId: anterior?.motorista.id ?? null, admin: admin ?? null });
    return this.buscar(id);
  }

  /** O primeiro motorista ativo que assumir leva (uma ou várias corridas de uma vez). */
  async assumir(ids: number[], motorista: Motorista, opcoes: { atribuidaPeloAdmin?: boolean } = {}): Promise<SolicitacaoCorrida[]> {
    if (!motorista.ativo) throw new ErroDeCorrida("Motorista inativo não pode assumir corridas.");
    const unicos = [...new Set(ids)];
    if (unicos.length === 0) throw new ErroDeCorrida("Escolha ao menos uma corrida.");

    await AppDataSource.transaction(async manager => {
      const corridas = await manager.find(SolicitacaoCorrida, { where: { id: In(unicos) }, lock: { mode: "pessimistic_write" } });
      for (const id of unicos) {
        const corrida = corridas.find(c => c.id === id);
        if (!corrida) throw new ErroDeCorrida(`Corrida #${id} não encontrada.`);
        if (corrida.situacao !== "DISPONIVEL") throw new ErroDeCorrida(`A corrida #${id} não está mais disponível.`);
        if ((corrida.motoristasBloqueados || []).includes(motorista.id)) {
          throw new ErroDeCorrida(`O administrador bloqueou o seu aceite na corrida #${id}.`);
        }
      }
      // Quem assume a ida do passageiro assume a volta (e vice-versa), se o outro turno estiver disponível.
      const pares = await manager.find(SolicitacaoCorrida, {
        where: { passageiroId: In(corridas.map(c => c.passageiroId)), situacao: "DISPONIVEL" },
        lock: { mode: "pessimistic_write" },
      });
      for (const par of pares) {
        const dela = corridas.find(c => c.passageiroId === par.passageiroId && String(c.dataViagem).slice(0, 10) === String(par.dataViagem).slice(0, 10) && c.tipoTurno !== par.tipoTurno);
        if (dela && !unicos.includes(par.id) && !(par.motoristasBloqueados || []).includes(motorista.id)) unicos.push(par.id);
      }
      await tirarDasViagens(unicos, manager);
      await manager.update(SolicitacaoCorrida, { id: In(unicos) }, { situacao: "ASSUMIDA", motoristaId: motorista.id, confirmadaPorId: motorista.id, confirmadaEm: new Date(), confirmacaoAvisadaEm: null, compiladaNaRotaId: null, posicaoNaRota: null, atribuidaPeloAdmin: false });
    });
    // Confirmar uma disponível = tirar a disponibilidade dos outros motoristas; já entra na viagem 1.
    await garantirViagens(motorista.id, await this.buscarVarias(unicos));

    const assumidas = await this.buscarVarias(unicos);
    const nosGrupos = avisosNosGrupos(!opcoes.atribuidaPeloAdmin);
    for (const grupo of agruparParaOGrupo(assumidas)) {
      nosGrupos.paraPassageirosNoGrupo(grupo[0].grupoWhatsApp, grupo.map(c => c.passageiro), textoDeNovoMotorista(grupo, motorista.nome));
    }
    // Corrida assumida não é anunciada no grupo dos motoristas (só os passageiros e o push).
    await eventBus.publicar(CanaisEventos.CORRIDA_ASSUMIDA, { corridas: unicos, motoristaId: motorista.id });
    if (opcoes.atribuidaPeloAdmin) {
      await push.paraMotorista(motorista.id, { titulo: plural(assumidas.length, "Corrida atribuída a você", "Corridas atribuídas a você"), corpo: `${juntarNomes(assumidas.map(c => c.passageiro.nome))} · avise no grupo pelo app`, tela: "dia" });
    }
    return assumidas;
  }

  // ---------------- rota toda ----------------

  private readonly rotasLiberadas = AppDataSource.getRepository(RotaLiberadaDia);

  async rotaLiberada(rotaId: number, data: Date, tipoTurno: Turno): Promise<RotaLiberadaDia | null> {
    return this.rotasLiberadas.findOne({ where: { rotaId, dataViagem: dataIso(data), tipoTurno }, relations: ["assumidaPor"] });
  }

  /**
   * Situação de um pedido novo. Primeiro o outro turno do mesmo passageiro e dia (quem faz a
   * ida faz a volta): se ele foi assumido por alguém, o pedido já vai para essa pessoa; se está
   * disponível, este também fica. Depois a rota: liberada → disponível; assumida → quem assumiu.
   */
  async situacaoDoPedidoNovo(rotaId: number | undefined, data: Date, tipoTurno: Turno, passageiroId?: number): Promise<Pick<SolicitacaoCorrida, "situacao" | "motoristaId">> {
    if (passageiroId) {
      const par = await this.repositorio.findOneBy({ passageiroId, dataViagem: dataIso(data), tipoTurno: outroTurno(tipoTurno) });
      if (par?.situacao === "ASSUMIDA" && par.motoristaId) return { situacao: "ASSUMIDA", motoristaId: par.motoristaId };
      if (par?.situacao === "DISPONIVEL") return { situacao: "DISPONIVEL", motoristaId: null };
    }
    const liberada = rotaId ? await this.rotaLiberada(rotaId, data, tipoTurno) : null;
    if (liberada?.situacao === "LIBERADA") return { situacao: "DISPONIVEL", motoristaId: null };
    if (liberada?.situacao === "ASSUMIDA" && liberada.assumidaPorId) return { situacao: "ASSUMIDA", motoristaId: liberada.assumidaPorId };
    return { situacao: "NORMAL", motoristaId: null };
  }

  /**
   * O motorista responsável (ou quem assumiu a rota, ou o admin) abre mão da rota toda no dia,
   * mesmo antes de chegar pedido: IDA e VOLTA juntas (quem faz a ida faz a volta). O turno pedido
   * precisa poder ser liberado; o outro vai junto quando for do mesmo motorista e ainda não estiver
   * liberado. Os pedidos atuais e os que chegarem ficam disponíveis.
   */
  async liberarRota(rotaId: number, data: Date, tipoTurno: Turno, quem: QuemPede): Promise<RotaLiberadaDia> {
    const turnos: Turno[] = [tipoTurno];
    await this.validarLiberacaoDaRota(rotaId, data, tipoTurno, quem);
    try {
      await this.validarLiberacaoDaRota(rotaId, data, outroTurno(tipoTurno), quem);
      turnos.push(outroTurno(tipoTurno));
    } catch (erro) {
      if (!(erro instanceof ErroDeCorrida)) throw erro; // o outro turno já está liberado ou é de outra pessoa
    }

    const liberadaPorId = quem.tipo === "MOTORISTA" ? quem.motorista.id : null;
    const esperando: SolicitacaoCorrida[] = [];
    for (const turno of turnos) {
      const atual = await this.rotaLiberada(rotaId, data, turno);
      await this.rotasLiberadas.upsert(
        { rotaId, dataViagem: dataIso(data), tipoTurno: turno, situacao: "LIBERADA", liberadaPorId, assumidaPorId: null },
        ["rotaId", "dataViagem", "tipoTurno"],
      );
      // Pedidos que eram de quem libera (pela rota ou porque assumiu a rota) ficam disponíveis.
      const daRota = await this.corridasDaRota(rotaId, data, turno);
      const deQuemLibera = daRota.filter(c => c.situacao === "NORMAL" || (c.situacao === "ASSUMIDA" && atual?.situacao === "ASSUMIDA" && c.motoristaId === atual.assumidaPorId));
      if (deQuemLibera.length) {
        await tirarDasViagens(deQuemLibera.map(c => c.id));
        await this.repositorio.update({ id: In(deQuemLibera.map(c => c.id)) }, { situacao: "DISPONIVEL", motoristaId: null, confirmadaPorId: null, confirmadaEm: null, confirmacaoAvisadaEm: null, compiladaNaRotaId: null, posicaoNaRota: null, atribuidaPeloAdmin: false });
      }
      esperando.push(...(await this.corridasDaRota(rotaId, data, turno)).filter(c => c.situacao === "DISPONIVEL"));
      await eventBus.publicar(CanaisEventos.ROTA_LIBERADA, { rotaId, dataViagem: dataIso(data), tipoTurno: turno, liberadaPorId });
    }

    const rota = await AppDataSource.getRepository(Rota).findOneByOrFail({ id: rotaId });
    const por = quem.tipo === "MOTORISTA" ? quem.motorista.nome : `administrador${quem.nome ? ` (${quem.nome})` : ""}`;
    const rotulo = rotuloDosTurnos(turnos);
    const texto = textoRotaDisponivel(rota, data, rotulo, por, esperando);
    // Rota livre não é anunciada no grupo dos motoristas: só administradores (privado) e push no app.
    await avisos.paraOsAdministradores(texto);
    await push.paraTodos({ titulo: `Rota disponível: ${(rota.ordem || "").trim()}`, corpo: `${rotulo} · ${diaMes(data)} · ${quantidade(esperando.length, "pedido esperando", "pedidos esperando")}`, tela: "disponiveis" }, liberadaPorId);
    return (await this.rotaLiberada(rotaId, data, tipoTurno))!;
  }

  /** Confere se quem pede pode liberar a rota naquele turno (lança ErroDeCorrida se não). */
  private async validarLiberacaoDaRota(rotaId: number, data: Date, tipoTurno: Turno, quem: QuemPede): Promise<void> {
    const atual = await this.rotaLiberada(rotaId, data, tipoTurno);
    if (atual?.situacao === "LIBERADA") throw new ErroDeCorrida("Essa rota já está liberada neste dia.");
    if (quem.tipo === "MOTORISTA") {
      const dono = atual?.situacao === "ASSUMIDA"
        ? atual.assumidaPorId
        : (await responsavelDoDiaService.daRota(rotaId, data))?.motorista.id;
      if (dono !== quem.motorista.id) throw new ErroDeCorrida("Você não é o motorista dessa rota neste dia.");
    }
  }

  /**
   * Outro motorista assume a rota liberada: os pedidos que esperavam passam para ele
   * (aparecem no app para confirmar) e os próximos já chegam para ele.
   */
  async assumirRota(rotaId: number, data: Date, tipoTurno: Turno, motorista: Motorista, opcoes: { atribuidaPeloAdmin?: boolean } = {}): Promise<SolicitacaoCorrida[]> {
    if (!motorista.ativo) throw new ErroDeCorrida("Motorista inativo não pode assumir rotas.");
    const dataViagem = dataIso(data);

    // Ida e volta juntas: o turno pedido precisa estar liberado; o outro vai junto se também estiver.
    const turnos: Turno[] = [];
    const assumidas = await AppDataSource.transaction(async manager => {
      const ids: number[] = [];
      for (const turno of [tipoTurno, outroTurno(tipoTurno)]) {
        const liberada = await manager.findOne(RotaLiberadaDia, { where: { rotaId, dataViagem, tipoTurno: turno }, lock: { mode: "pessimistic_write" } });
        if (!liberada || liberada.situacao !== "LIBERADA") {
          if (turno === tipoTurno) throw new ErroDeCorrida("Essa rota não está disponível.");
          continue;
        }
        await manager.update(RotaLiberadaDia, { id: liberada.id }, { situacao: "ASSUMIDA", assumidaPorId: motorista.id });
        turnos.push(turno);

        const esperando = await manager.find(SolicitacaoCorrida, { where: { dataViagem, tipoTurno: turno, situacao: "DISPONIVEL" }, relations: ["passageiro", "passageiro.rota"], lock: { mode: "pessimistic_write", tables: ["solicitacao_corrida"] } });
        const daRota = esperando.filter(c => c.passageiro?.rota?.id === rotaId && !(c.motoristasBloqueados || []).includes(motorista.id));
        if (daRota.length) {
          await tirarDasViagens(daRota.map(c => c.id), manager);
          await manager.update(SolicitacaoCorrida, { id: In(daRota.map(c => c.id)) }, { situacao: "ASSUMIDA", motoristaId: motorista.id, confirmadaPorId: null, confirmadaEm: null, confirmacaoAvisadaEm: null, compiladaNaRotaId: null, posicaoNaRota: null, atribuidaPeloAdmin: false });
        }
        ids.push(...daRota.map(c => c.id));
      }
      return ids;
    });

    const corridas = assumidas.length ? await this.buscarVarias(assumidas) : [];
    const nosGrupos = avisosNosGrupos(!opcoes.atribuidaPeloAdmin);
    for (const grupo of agruparParaOGrupo(corridas)) {
      nosGrupos.paraPassageirosNoGrupo(grupo[0].grupoWhatsApp, grupo.map(c => c.passageiro), textoDeNovoMotorista(grupo, motorista.nome));
    }
    const rota = await AppDataSource.getRepository(Rota).findOneByOrFail({ id: rotaId });
    // Rota assumida não é anunciada no grupo dos motoristas.
    await eventBus.publicar(CanaisEventos.ROTA_ASSUMIDA, { rotaId, dataViagem, tipoTurno, motoristaId: motorista.id, corridas: assumidas });
    if (opcoes.atribuidaPeloAdmin) {
      // O admin entregou a rota: o motorista recebe no privado a lista da ida (5 s).
      const { avisarRotaAtribuida } = await import("../appMotorista/AvisoDeRotaAtribuida");
      await avisarRotaAtribuida(motorista.id, rotaId, data).catch(erro => console.error("❌ [ROTA ATRIBUÍDA]", erro.message));
      await push.paraMotorista(motorista.id, { titulo: `${(rota.ordem || "").trim()} atribuída a você`, corpo: `${rotuloDosTurnos(turnos)} · ${diaMes(data)} · ${quantidade(corridas.length, "pedido", "pedidos")} para confirmar`, tela: "dia" });
    }
    return corridas;
  }

  /** Rotas liberadas no dia (para o app dos motoristas e o de gestão). */
  async rotasLiberadasDoDia(data: Date): Promise<ResumoDaRotaLiberada[]> {
    const rotas = await this.rotasLiberadas.find({ where: { dataViagem: dataIso(data) }, relations: ["rota", "assumidaPor"] });
    const disponiveis = await this.repositorio.find({ where: { dataViagem: dataIso(data), situacao: "DISPONIVEL" }, relations: ["passageiro", "passageiro.rota"] });
    return rotas.map(r => ({
      rota: { id: r.rota.id, ordem: r.rota.ordem, nome: r.rota.nome, tipo: r.rota.tipo_rota },
      dataViagem: String(r.dataViagem).slice(0, 10),
      tipoTurno: r.tipoTurno,
      situacao: r.situacao,
      assumidaPor: r.assumidaPor ? { id: r.assumidaPor.id, nome: r.assumidaPor.nome } : null,
      pedidosEsperando: disponiveis.filter(c => c.tipoTurno === r.tipoTurno && c.passageiro?.rota?.id === r.rotaId).length,
    }));
  }

  private async corridasDaRota(rotaId: number, data: Date, tipoTurno: Turno): Promise<SolicitacaoCorrida[]> {
    const doDia = await this.repositorio.find({ where: { dataViagem: dataIso(data), tipoTurno }, relations: RELACOES, order: { id: "ASC" } });
    return doDia.filter(c => c.passageiro?.rota?.id === rotaId);
  }

  /** O admin desfaz o aceite: a corrida volta a ficar disponível e aquele motorista não pode reassumir. */
  async bloquearAceite(id: number): Promise<SolicitacaoCorrida> {
    const corrida = await this.buscar(id);
    if (corrida.situacao !== "ASSUMIDA" || !corrida.motorista) {
      throw new ErroDeCorrida(`A corrida #${id} não foi assumida por nenhum motorista.`);
    }
    const bloqueado = corrida.motorista;
    const bloqueados = [...new Set([...(corrida.motoristasBloqueados || []), bloqueado.id])];
    await tirarDasViagens([id]);
    await this.repositorio.update({ id }, { situacao: "DISPONIVEL", motoristaId: null, motoristasBloqueados: bloqueados, confirmadaPorId: null, confirmadaEm: null, confirmacaoAvisadaEm: null, compiladaNaRotaId: null, posicaoNaRota: null, atribuidaPeloAdmin: false });

    const liberada = await this.buscar(id);
    avisos.paraPessoa(bloqueado,
      `⛔ *Olá ${bloqueado.nome}!* O administrador desfez o seu aceite da corrida *#${id}* (${liberada.passageiro.nome}). Ela voltou a ficar disponível para outros motoristas.`);
    avisos.paraPassageiroNoGrupo(liberada.grupoWhatsApp, liberada.passageiro,
      `*SOLICITAÇÃO*\n\n⏳ Olá *${liberada.passageiro.nome}*, o motorista da sua viagem de *${viagemDe(liberada)}* ainda está sendo definido.`);
    await eventBus.publicar(CanaisEventos.CORRIDA_ACEITE_BLOQUEADO, { corridaId: id, motoristaId: bloqueado.id });
    await push.paraMotorista(bloqueado.id, { titulo: "Aceite desfeito pelo administrador", corpo: `Corrida #${id} (${liberada.passageiro.nome})`, tela: "dia" });
    await this.anunciarDisponiveis([liberada], `aceite de ${bloqueado.nome} bloqueado pelo administrador`);
    return liberada;
  }

  /** Avisos de corrida disponível: administradores (privado), evento e push no app — nada no grupo dos motoristas. */
  async anunciarDisponiveis(corridas: SolicitacaoCorrida[], motivo: string, quemCausou: number | null = null): Promise<void> {
    const texto = textoCorridasDisponiveis(corridas, motivo);
    await avisos.paraOsAdministradores(texto);
    await eventBus.publicar(CanaisEventos.CORRIDA_DISPONIVEL, { corridas: corridas.map(c => c.id), motivo });
    await push.paraTodos({ titulo: corridas.length === 1 ? "Corrida disponível" : `${corridas.length} corridas disponíveis`, corpo: `${juntarNomes(corridas.map(c => c.passageiro.nome))} · ${viagemDe(corridas[0])}`, tela: "disponiveis" }, quemCausou);
  }
}

function viagemDe(corrida: SolicitacaoCorrida): string {
  return `${corrida.tipoTurno} do dia ${diaMes(dataLocal(corrida.dataViagem))}`;
}

/** Todas as corridas do motorista no mesmo dia, turno e rota foram escolhidas? */
export function ehARotaToda(
  escolhidas: Pick<SolicitacaoCorrida, "id" | "tipoTurno" | "passageiro">[],
  doMotoristaNoDia: Pick<ResumoDaCorrida, "id" | "tipoTurno" | "rota">[],
): boolean {
  const { tipoTurno } = escolhidas[0];
  const rotaId = escolhidas[0].passageiro?.rota?.id;
  if (escolhidas.some(c => c.tipoTurno !== tipoTurno || c.passageiro?.rota?.id !== rotaId)) return false;
  const daRota = doMotoristaNoDia.filter(c => c.tipoTurno === tipoTurno && c.rota?.id === rotaId).map(c => c.id);
  return daRota.length > 0 && daRota.every(id => escolhidas.some(c => c.id === id));
}

/** Uma mensagem por grupo de passageiros, dia e turno. */
export function agruparParaOGrupo<T extends Pick<SolicitacaoCorrida, "grupoWhatsApp" | "dataViagem" | "tipoTurno">>(corridas: T[]): T[][] {
  const grupos = new Map<string, T[]>();
  for (const c of corridas) {
    const chave = `${c.grupoWhatsApp}|${String(c.dataViagem).slice(0, 10)}|${c.tipoTurno}`;
    grupos.set(chave, [...(grupos.get(chave) || []), c]);
  }
  return [...grupos.values()];
}

/** Anúncio no grupo dos passageiros quando o motorista confirma pelo app. */
export { juntarNomes };

/** Aviso ao passageiro de que outro motorista fará a viagem (singular/plural). */
export function textoDeNovoMotorista(corridas: SolicitacaoCorrida[], motorista: string): string {
  const nomes = juntarNomes(corridas.map(c => `*${c.passageiro.nome}*`));
  const varios = corridas.length > 1;
  return `*SOLICITAÇÃO*\n\nOlá ${nomes}, a viagem de *${viagemDe(corridas[0])}* ${varios ? "de vocês " : ""}será feita pelo motorista *${motorista}*.`;
}

/**
 * Confirmação no grupo dos passageiros, depois que o motorista confirma no app e define os embarques:
 *   Olá A, B e C, a viagem de IDA, dia 05/12, de vocês foi confirmada!
 *   Motorista: @M
 *
 *   🚨Embarques:
 *   @A: 03h20
 * Menções de verdade no motorista e nos embarques; os embarques em ordem de horário.
 */
export function textoDeConfirmacao(corridas: SolicitacaoCorrida[], motorista: Pick<Motorista, "nome" | "whatsAppLid" | "telefoneWhatsApp">, mencoes: string[]): string {
  const ordenadas = [...corridas].sort((a, b) => (a.horarioEmbarque || "99").localeCompare(b.horarioEmbarque || "99"));
  const varios = ordenadas.length > 1;
  const linhas = [
    "*SOLICITAÇÃO*",
    "",
    `Olá ${juntarNomes(ordenadas.map(c => c.passageiro.nome))}, a viagem de *${ordenadas[0].tipoTurno}*, dia *${diaMes(dataLocal(ordenadas[0].dataViagem))}*, ${varios ? "de vocês " : ""}foi confirmada!`,
    `Motorista: ${mencionar(motorista, mencoes)}`,
  ];
  const comEmbarque = ordenadas.filter(c => c.horarioEmbarque);
  if (comEmbarque.length) {
    linhas.push("", `🚨*${plural(comEmbarque.length, "Embarque", "Embarques")}:*`, ...comEmbarque.map(c => `${mencionar(c.passageiro, mencoes)}: ${horarioParaTexto(c.horarioEmbarque)}`));
  }
  return linhas.join("\n");
}

/** Anúncio da rota toda liberada (com os pedidos que já estão esperando). */
/** Ida ↔ volta. */
export function outroTurno(turno: Turno): Turno {
  return turno === "IDA" ? "VOLTA" : "IDA";
}

/** "IDA", "VOLTA" ou "IDA e VOLTA". */
export function rotuloDosTurnos(turnos: Turno[]): string {
  const unicos = (["IDA", "VOLTA"] as Turno[]).filter(t => turnos.includes(t));
  return unicos.join(" e ") || "IDA";
}

export function textoRotaDisponivel(rota: Pick<Rota, "ordem" | "nome">, data: Date, tipoTurno: string, por: string, esperando: SolicitacaoCorrida[]): string {
  return [
    `🆓 *ROTA DISPONÍVEL: ${(rota.ordem || "").trim()} - ${(rota.nome || "").trim()}*`,
    `🧭 ${tipoTurno} · 📅 ${diaMes(data)} · liberada por ${por}`,
    "",
    esperando.length ? `${quantidade(esperando.length, "pedido esperando", "pedidos esperando")} motorista:` : "Nenhum pedido ainda. Os próximos ficam esperando quem assumir.",
    ...esperando.map(textoCorridaDisponivel),
    "",
    "Para assumir a rota: app dos motoristas.",
  ].join("\n");
}

/** Anúncio das corridas liberadas (uma mensagem só, mesmo quando são várias). */
export function textoCorridasDisponiveis(corridas: SolicitacaoCorrida[], motivo: string): string {
  const titulo = corridas.length === 1 ? `🆓 *CORRIDA DISPONÍVEL #${corridas[0].id}*` : `🆓 *${corridas.length} CORRIDAS DISPONÍVEIS*`;
  return [titulo, `ℹ️ ${motivo}`, "", ...corridas.map(textoCorridaDisponivel), "", "Para assumir: app dos motoristas."].join("\n");
}

export function textoCorridaDisponivel(corrida: SolicitacaoCorrida): string {
  const { passageiro } = corrida;
  const rota = passageiro.rota ? `${(passageiro.rota.ordem || "").trim()} - ${(passageiro.rota.nome || "").trim()}` : "sem rota";
  const endereco = passageiro.endereco ? `${passageiro.endereco.nome}${passageiro.endereco.numero ? `, ${passageiro.endereco.numero}` : ""}` : "endereço não cadastrado";
  const chegada = corrida.horarioDesejado ? ` · ⏰ chegada ${horarioParaTexto(corrida.horarioDesejado)}` : "";
  return [
    `#${corrida.id} 👤 ${passageiro.nome} — ${rota}`,
    `   🧭 ${corrida.tipoTurno} · 📅 ${diaMes(dataLocal(corrida.dataViagem))}${chegada}`,
    `   📍 ${endereco}`,
  ].join("\n");
}

export const corridaService = new CorridaService();
