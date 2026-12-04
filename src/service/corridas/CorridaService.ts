import { AppDataSource } from "../../data-source";
import { Motorista } from "../../models/Motorista";
import { SituacaoCorrida, SolicitacaoCorrida } from "../../models/SolicitaçãoCorrida";
import { RotaLiberadaDia } from "../../models/RotaLiberadaDia";
import { Rota } from "../../models/Rota";
import { CanaisEventos, eventBus } from "../../infra/eventos/EventBus";
import { In } from "typeorm";
import { dataIso, diaMes } from "../whatsapp/calendario/CalendarioOperacional";
import { responsavelDoDiaService } from "../whatsapp/responsavel/ResponsavelDoDiaService";
import { avisos } from "./AvisosDeCorrida";
import { push } from "./PushDosMotoristas";
import { horarioParaTexto } from "./LeituraDoPedido";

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
}

const RELACOES = ["passageiro", "passageiro.rota", "passageiro.endereco", "motorista"];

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
    if (corrida.situacao === "DISPONIVEL" || !corrida.passageiro?.rota) return null;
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
    if (faltando.length) throw new ErroDeCorrida(`Corrida ${faltando.map(id => `#${id}`).join(", ")} não encontrada.`);
    return corridas;
  }

  /** Confirma que o motorista vai atender (sem mensagem: o aviso no grupo é um passo à parte). */
  async confirmar(ids: number[], motorista: Motorista): Promise<SolicitacaoCorrida[]> {
    const corridas = await this.buscarVarias(ids);
    await this.garantirQueSaoDele(corridas, motorista);
    const novas = corridas.filter(c => c.confirmadaPorId !== motorista.id);
    if (novas.length) {
      await this.repositorio.update({ id: In(novas.map(c => c.id)) }, { confirmadaPorId: motorista.id, confirmadaEm: new Date() });
      await eventBus.publicar(CanaisEventos.CORRIDA_CONFIRMADA, { corridas: novas.map(c => c.id), motoristaId: motorista.id });
    }
    return this.buscarVarias(ids);
  }

  /** Avisa no grupo dos passageiros as confirmações escolhidas (uma mensagem por grupo, dia e turno). */
  async avisarConfirmacao(ids: number[], motorista: Motorista): Promise<SolicitacaoCorrida[]> {
    const corridas = await this.buscarVarias(ids);
    await this.garantirQueSaoDele(corridas, motorista);
    const semConfirmar = corridas.find(c => c.confirmadaPorId !== motorista.id);
    if (semConfirmar) throw new ErroDeCorrida(`Confirme a corrida de ${semConfirmar.passageiro.nome} antes de avisar no grupo.`);
    for (const grupo of agruparParaOGrupo(corridas)) {
      avisos.paraPassageirosNoGrupo(grupo[0].grupoWhatsApp, grupo.map(c => c.passageiro), textoDeConfirmacao(grupo, motorista.nome));
    }
    await this.repositorio.update({ id: In(corridas.map(c => c.id)) }, { confirmacaoAvisadaEm: new Date() });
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

    await this.repositorio.update({ id: In(corridas.map(c => c.id)) }, { situacao: "DISPONIVEL", motoristaId: null, confirmadaPorId: null, confirmadaEm: null, confirmacaoAvisadaEm: null });
    const liberadas = await this.buscarVarias(ids);
    const por = quem.tipo === "MOTORISTA" ? quem.motorista.nome : `administrador${quem.nome ? ` (${quem.nome})` : ""}`;
    await this.anunciarDisponiveis(liberadas, `${rotaToda ? "rota toda liberada" : "liberada"} por ${por}`, quem.tipo === "MOTORISTA" ? quem.motorista.id : null);
    return liberadas;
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
      await manager.update(SolicitacaoCorrida, { id: In(unicos) }, { situacao: "ASSUMIDA", motoristaId: motorista.id, confirmadaPorId: null, confirmadaEm: null, confirmacaoAvisadaEm: null });
    });

    const assumidas = await this.buscarVarias(unicos);
    for (const grupo of agruparParaOGrupo(assumidas)) {
      const nomes = grupo.map(c => `*${c.passageiro.nome}*`).join(", ");
      avisos.paraPassageirosNoGrupo(grupo[0].grupoWhatsApp, grupo.map(c => c.passageiro),
        `*SOLICITAÇÃO*\n\n🔁 Olá ${nomes}, a viagem de *${viagemDe(grupo[0])}* será feita pelo motorista *${motorista.nome}*.`);
    }
    avisos.paraOGrupoDosMotoristas(`✅ *${motorista.nome}* assumiu: ${assumidas.map(c => `#${c.id} (${c.passageiro.nome}, ${viagemDe(c)})`).join("; ")}.`);
    await eventBus.publicar(CanaisEventos.CORRIDA_ASSUMIDA, { corridas: unicos, motoristaId: motorista.id });
    if (opcoes.atribuidaPeloAdmin) {
      await push.paraMotorista(motorista.id, { titulo: "Corrida atribuída a você", corpo: `${assumidas.map(c => c.passageiro.nome).join(", ")} · confirme no app`, tela: "dia" });
    }
    return assumidas;
  }

  // ---------------- rota toda ----------------

  private readonly rotasLiberadas = AppDataSource.getRepository(RotaLiberadaDia);

  async rotaLiberada(rotaId: number, data: Date, tipoTurno: Turno): Promise<RotaLiberadaDia | null> {
    return this.rotasLiberadas.findOne({ where: { rotaId, dataViagem: dataIso(data), tipoTurno }, relations: ["assumidaPor"] });
  }

  /**
   * Situação de um pedido novo: rota liberada → fica disponível (não vai para quem liberou);
   * rota assumida → já vai para quem assumiu.
   */
  async situacaoDoPedidoNovo(rotaId: number | undefined, data: Date, tipoTurno: Turno): Promise<Pick<SolicitacaoCorrida, "situacao" | "motoristaId">> {
    const liberada = rotaId ? await this.rotaLiberada(rotaId, data, tipoTurno) : null;
    if (liberada?.situacao === "LIBERADA") return { situacao: "DISPONIVEL", motoristaId: null };
    if (liberada?.situacao === "ASSUMIDA" && liberada.assumidaPorId) return { situacao: "ASSUMIDA", motoristaId: liberada.assumidaPorId };
    return { situacao: "NORMAL", motoristaId: null };
  }

  /**
   * O motorista responsável (ou quem assumiu a rota, ou o admin) abre mão da rota toda no dia e turno,
   * mesmo antes de chegar pedido. Os pedidos atuais e os que chegarem ficam disponíveis.
   */
  async liberarRota(rotaId: number, data: Date, tipoTurno: Turno, quem: QuemPede): Promise<RotaLiberadaDia> {
    const atual = await this.rotaLiberada(rotaId, data, tipoTurno);
    if (atual?.situacao === "LIBERADA") throw new ErroDeCorrida("Essa rota já está liberada neste dia.");

    if (quem.tipo === "MOTORISTA") {
      const dono = atual?.situacao === "ASSUMIDA"
        ? atual.assumidaPorId
        : (await responsavelDoDiaService.daRota(rotaId, data))?.motorista.id;
      if (dono !== quem.motorista.id) throw new ErroDeCorrida("Você não é o motorista dessa rota neste dia.");
    }

    const liberadaPorId = quem.tipo === "MOTORISTA" ? quem.motorista.id : null;
    await this.rotasLiberadas.upsert(
      { rotaId, dataViagem: dataIso(data), tipoTurno, situacao: "LIBERADA", liberadaPorId, assumidaPorId: null },
      ["rotaId", "dataViagem", "tipoTurno"],
    );

    // Pedidos que eram de quem libera (pela rota ou porque assumiu a rota) ficam disponíveis.
    const daRota = await this.corridasDaRota(rotaId, data, tipoTurno);
    const deQuemLibera = daRota.filter(c => c.situacao === "NORMAL" || (c.situacao === "ASSUMIDA" && atual?.situacao === "ASSUMIDA" && c.motoristaId === atual.assumidaPorId));
    if (deQuemLibera.length) {
      await this.repositorio.update({ id: In(deQuemLibera.map(c => c.id)) }, { situacao: "DISPONIVEL", motoristaId: null, confirmadaPorId: null, confirmadaEm: null, confirmacaoAvisadaEm: null });
    }

    const rota = await AppDataSource.getRepository(Rota).findOneByOrFail({ id: rotaId });
    const por = quem.tipo === "MOTORISTA" ? quem.motorista.nome : `administrador${quem.nome ? ` (${quem.nome})` : ""}`;
    const esperando = (await this.corridasDaRota(rotaId, data, tipoTurno)).filter(c => c.situacao === "DISPONIVEL");
    const texto = textoRotaDisponivel(rota, data, tipoTurno, por, esperando);
    avisos.paraOGrupoDosMotoristas(texto);
    await avisos.paraOsAdministradores(texto);
    await eventBus.publicar(CanaisEventos.ROTA_LIBERADA, { rotaId, dataViagem: dataIso(data), tipoTurno, liberadaPorId });
    await push.paraTodos({ titulo: `🆓 Rota disponível: ${(rota.ordem || "").trim()}`, corpo: `${tipoTurno} · ${diaMes(data)} · ${esperando.length} pedido(s) esperando`, tela: "disponiveis" }, liberadaPorId);
    return (await this.rotaLiberada(rotaId, data, tipoTurno))!;
  }

  /**
   * Outro motorista assume a rota liberada: os pedidos que esperavam passam para ele
   * (aparecem no app para confirmar) e os próximos já chegam para ele.
   */
  async assumirRota(rotaId: number, data: Date, tipoTurno: Turno, motorista: Motorista, opcoes: { atribuidaPeloAdmin?: boolean } = {}): Promise<SolicitacaoCorrida[]> {
    if (!motorista.ativo) throw new ErroDeCorrida("Motorista inativo não pode assumir rotas.");
    const dataViagem = dataIso(data);

    const assumidas = await AppDataSource.transaction(async manager => {
      const liberada = await manager.findOne(RotaLiberadaDia, { where: { rotaId, dataViagem, tipoTurno }, lock: { mode: "pessimistic_write" } });
      if (!liberada || liberada.situacao !== "LIBERADA") throw new ErroDeCorrida("Essa rota não está disponível.");
      await manager.update(RotaLiberadaDia, { id: liberada.id }, { situacao: "ASSUMIDA", assumidaPorId: motorista.id });

      const esperando = await manager.find(SolicitacaoCorrida, { where: { dataViagem, tipoTurno, situacao: "DISPONIVEL" }, relations: ["passageiro", "passageiro.rota"], lock: { mode: "pessimistic_write", tables: ["solicitacao_corrida"] } });
      const daRota = esperando.filter(c => c.passageiro?.rota?.id === rotaId && !(c.motoristasBloqueados || []).includes(motorista.id));
      if (daRota.length) {
        await manager.update(SolicitacaoCorrida, { id: In(daRota.map(c => c.id)) }, { situacao: "ASSUMIDA", motoristaId: motorista.id, confirmadaPorId: null, confirmadaEm: null, confirmacaoAvisadaEm: null });
      }
      return daRota.map(c => c.id);
    });

    const corridas = assumidas.length ? await this.buscarVarias(assumidas) : [];
    for (const grupo of agruparParaOGrupo(corridas)) {
      const nomes = grupo.map(c => `*${c.passageiro.nome}*`).join(", ");
      avisos.paraPassageirosNoGrupo(grupo[0].grupoWhatsApp, grupo.map(c => c.passageiro),
        `*SOLICITAÇÃO*\n\n🔁 Olá ${nomes}, a viagem de *${viagemDe(grupo[0])}* será feita pelo motorista *${motorista.nome}*.`);
    }
    const rota = await AppDataSource.getRepository(Rota).findOneByOrFail({ id: rotaId });
    avisos.paraOGrupoDosMotoristas(`✅ *${motorista.nome}* assumiu a *${(rota.ordem || "").trim()}* (${tipoTurno} · ${diaMes(data)}) com ${corridas.length} pedido(s).`);
    await eventBus.publicar(CanaisEventos.ROTA_ASSUMIDA, { rotaId, dataViagem, tipoTurno, motoristaId: motorista.id, corridas: assumidas });
    if (opcoes.atribuidaPeloAdmin) {
      await push.paraMotorista(motorista.id, { titulo: `${(rota.ordem || "").trim()} atribuída a você`, corpo: `${tipoTurno} · ${diaMes(data)} · ${corridas.length} pedido(s) para confirmar`, tela: "dia" });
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
    await this.repositorio.update({ id }, { situacao: "DISPONIVEL", motoristaId: null, motoristasBloqueados: bloqueados, confirmadaPorId: null, confirmadaEm: null, confirmacaoAvisadaEm: null });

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

  /** Avisos de corrida disponível: grupo dos motoristas, administradores e evento (push no app). */
  async anunciarDisponiveis(corridas: SolicitacaoCorrida[], motivo: string, quemCausou: number | null = null): Promise<void> {
    const texto = textoCorridasDisponiveis(corridas, motivo);
    avisos.paraOGrupoDosMotoristas(texto);
    await avisos.paraOsAdministradores(texto);
    await eventBus.publicar(CanaisEventos.CORRIDA_DISPONIVEL, { corridas: corridas.map(c => c.id), motivo });
    const nomes = corridas.map(c => c.passageiro.nome).join(", ");
    await push.paraTodos({ titulo: corridas.length === 1 ? "🆓 Corrida disponível" : `🆓 ${corridas.length} corridas disponíveis`, corpo: `${nomes} · ${viagemDe(corridas[0])}`, tela: "disponiveis" }, quemCausou);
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
export function textoDeConfirmacao(corridas: SolicitacaoCorrida[], motorista: string): string {
  const linhas = corridas.map(c => `✅ *${c.passageiro.nome}*${c.horarioDesejado ? ` — chegada ${horarioParaTexto(c.horarioDesejado)}` : ""}`);
  return [
    "*SOLICITAÇÃO*",
    "",
    `🚐 O motorista *${motorista}* confirmou a viagem de *${viagemDe(corridas[0])}*:`,
    "",
    ...linhas,
  ].join("\n");
}

/** Anúncio da rota toda liberada (com os pedidos que já estão esperando). */
export function textoRotaDisponivel(rota: Pick<Rota, "ordem" | "nome">, data: Date, tipoTurno: Turno, por: string, esperando: SolicitacaoCorrida[]): string {
  return [
    `🆓 *ROTA DISPONÍVEL: ${(rota.ordem || "").trim()} - ${(rota.nome || "").trim()}*`,
    `🧭 ${tipoTurno} · 📅 ${diaMes(data)} · liberada por ${por}`,
    "",
    esperando.length ? `Pedidos esperando motorista (${esperando.length}):` : "Nenhum pedido ainda. Os próximos ficam esperando quem assumir.",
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
