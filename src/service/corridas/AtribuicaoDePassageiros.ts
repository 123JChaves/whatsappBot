import { In } from "typeorm";
import { AppDataSource } from "../../data-source";
import { Motorista } from "../../models/Motorista";
import { ehDesfechoDoAdmin, SolicitacaoCorrida } from "../../models/SolicitaçãoCorrida";
import { CanaisEventos, eventBus } from "../../infra/eventos/EventBus";
import { juntarNomes, plural } from "../../utils/texto/Plural";
import { dataIso, diaMes } from "../whatsapp/calendario/CalendarioOperacional";
import { agruparParaOGrupo, corridaService, ErroDeCorrida, textoDeNovoMotorista } from "./CorridaService";
import { avisos, avisosNosGrupos } from "./AvisosDeCorrida";
import { push } from "./PushDosMotoristas";
import { garantirViagens, tirarDasViagens } from "./Viagens";
import { blocoDaRotaNoDia, rotaComPassageiros, textoDaRotaNoDia, textoDasCorridasAvulsas } from "../appMotorista/Bloquinho";

/**
 * Admin, na tela "Responsáveis do dia": em vez da rota toda, destaca um ou mais passageiros
 * da rota e os entrega a um motorista, como
 *  - corrida AVULSA (bloco só com essas corridas), ou
 *  - COMPILADA na rota de que o motorista é responsável, na posição escolhida no bloco.
 * Ida e volta do passageiro andam juntas. O motorista recebe o bloco no privado (5 s).
 */

export interface PassageiroParaAtribuir {
  passageiroId: number;
  nome: string;
  endereco: string;
  /** Pediu a ida / a volta neste dia (sem pedido, o admin pode atribuir: a ida é criada, sem ✅). */
  pediuIda: boolean;
  pediuVolta: boolean;
  /** Motorista que está com a corrida agora. */
  motoristaAtual: string | null;
  situacao: string | null;
}

export interface ItemDoBloco {
  passageiroId: number;
  nome: string;
  endereco: string;
  pediu: boolean;
  /** Rota de origem, quando o passageiro foi compilado de outra rota. */
  compiladoDe: string | null;
}

export interface PedidoDeAtribuicao {
  rotaId: number;
  dataViagem: Date;
  passageiroIds: number[];
  motoristaId: number;
  /** Rota do motorista em que as corridas entram; null/undefined = corrida avulsa. */
  compilarNaRotaId?: number | null;
  /** Ordem final do bloco (ids dos passageiros), vinda do arraste; sem ela, os novos vão para o fim. */
  ordem?: number[];
}

const enderecoDe = (p: { endereco?: { nome?: string; numero?: string | number | null } | null }) =>
  p.endereco?.nome ? `${p.endereco.nome}${p.endereco.numero ? `, ${p.endereco.numero}` : ""}` : "Endereço não cadastrado";

/** Posição (1, 2, 3...) de cada passageiro escolhido na ordem final do bloco. Puro, para os testes. */
export function posicoesNaOrdem(ordem: number[] | undefined, passageiroIds: number[], tamanhoDoBloco: number): Map<number, number> {
  const posicoes = new Map<number, number>();
  let fim = tamanhoDoBloco;
  for (const id of passageiroIds) {
    const indice = ordem ? ordem.indexOf(id) : -1;
    posicoes.set(id, indice >= 0 ? indice + 1 : ++fim);
  }
  return posicoes;
}

async function buscarMotorista(id: number): Promise<Motorista> {
  const motorista = await AppDataSource.getRepository(Motorista).findOneBy({ id });
  if (!motorista) throw new ErroDeCorrida("Motorista não encontrado.");
  if (!motorista.ativo) throw new ErroDeCorrida("Motorista inativo não pode receber corridas.");
  return motorista;
}

/** Passageiros da rota no dia, com o que pediram e quem está com eles. */
export async function passageirosParaAtribuir(rotaId: number, dataViagem: Date): Promise<PassageiroParaAtribuir[]> {
  const rota = await rotaComPassageiros(rotaId);
  const ids = (rota.passageiros || []).map(p => p.id);
  const corridas = ids.length ? await AppDataSource.getRepository(SolicitacaoCorrida).find({
    where: { passageiroId: In(ids), dataViagem: dataIso(dataViagem) }, relations: ["passageiro", "passageiro.rota", "motorista", "viagem"],
  }) : [];
  const lista: PassageiroParaAtribuir[] = [];
  for (const p of [...(rota.passageiros || [])].sort((a, b) => (a.ordem_na_rota || 0) - (b.ordem_na_rota || 0))) {
    const pedida = (turno: "IDA" | "VOLTA") => corridas.find(c => c.passageiroId === p.id && c.tipoTurno === turno && !ehDesfechoDoAdmin(c.situacao));
    const ida = pedida("IDA");
    const volta = pedida("VOLTA");
    const principal = ida || volta;
    const atual = principal ? await corridaService.motoristaDaCorrida(principal) : null;
    lista.push({
      passageiroId: p.id, nome: p.nome, endereco: enderecoDe(p),
      pediuIda: !!ida && !ida.criadaPeloAdmin, pediuVolta: !!volta && !volta.criadaPeloAdmin,
      motoristaAtual: atual?.motorista.nome ?? null, situacao: principal?.situacao ?? null,
    });
  }
  return lista;
}

/** Bloco (ida) da rota do motorista, na ordem atual, para o admin arrastar os novos passageiros. */
export async function blocoParaCompilar(motoristaId: number, rotaId: number, dataViagem: Date): Promise<ItemDoBloco[]> {
  const motorista = await buscarMotorista(motoristaId);
  const { passageiros, marcados } = await blocoDaRotaNoDia(motorista, rotaId, dataViagem, "IDA");
  const daRota = new Set(((await rotaComPassageiros(rotaId)).passageiros || []).map(p => p.id));
  return passageiros.map(p => {
    const compilado = !daRota.has(p.id);
    const origem = compilado ? /\(([^()]*)\)$/.exec(p.nome)?.[1] ?? null : null;
    return {
      passageiroId: p.id,
      nome: compilado ? p.nome.replace(/\s*\([^()]*\)$/, "") : p.nome,
      endereco: enderecoDe(p),
      pediu: marcados.has(p.id),
      compiladoDe: origem,
    };
  });
}

export async function atribuirPassageiros(pedido: PedidoDeAtribuicao): Promise<SolicitacaoCorrida[]> {
  const passageiroIds = [...new Set(pedido.passageiroIds)];
  if (passageiroIds.length === 0) throw new ErroDeCorrida("Escolha ao menos um passageiro.");
  const motorista = await buscarMotorista(pedido.motoristaId);
  const iso = dataIso(pedido.dataViagem);
  const compilarNa = pedido.compilarNaRotaId ?? null;
  if (compilarNa === pedido.rotaId) throw new ErroDeCorrida("Para compilar, escolha uma rota diferente da rota do passageiro.");

  const repositorio = AppDataSource.getRepository(SolicitacaoCorrida);
  const relacoes = ["passageiro", "passageiro.rota", "passageiro.endereco", "motorista", "viagem"];
  const daRota = new Set(((await rotaComPassageiros(pedido.rotaId)).passageiros || []).map(p => p.id));
  const naoEDaRota = passageiroIds.find(id => !daRota.has(id));
  if (naoEDaRota) throw new ErroDeCorrida("Só dá para atribuir passageiros desta rota.");

  // Passageiro sem solicitação no dia: o admin cria a corrida da ida para ele (avulsa ou compilada).
  const existentes = await repositorio.find({ where: { passageiroId: In(passageiroIds), dataViagem: iso } });
  const semPedido = passageiroIds.filter(id => !existentes.some(c => c.passageiroId === id && !ehDesfechoDoAdmin(c.situacao)));
  const criadas: number[] = [];
  for (const id of semPedido) {
    const encerrada = existentes.find(c => c.passageiroId === id && c.tipoTurno === "IDA");
    if (encerrada) {
      // Ida encerrada antes pelo admin (Central / não atendida): reabre para o motorista escolhido.
      await repositorio.update({ id: encerrada.id }, { situacao: "NORMAL", naoCompareceu: false, criadaPeloAdmin: true });
      criadas.push(encerrada.id);
      continue;
    }
    const anterior = await repositorio.findOne({ where: { passageiroId: id }, order: { id: "DESC" } });
    const nova = await repositorio.save(repositorio.create({
      passageiroId: id, dataViagem: iso, tipoTurno: "IDA", situacao: "NORMAL",
      horarioDesejado: null, grupoWhatsApp: anterior?.grupoWhatsApp ?? null, criadaPeloAdmin: true,
    }));
    criadas.push(nova.id);
  }
  if (criadas.length) console.log(`📝 [CORRIDA CRIADA PELO ADMIN] ida de ${iso} para ${criadas.length} passageiro(s) sem solicitação`);

  const corridas = (await repositorio.find({ where: { passageiroId: In(passageiroIds), dataViagem: iso }, relations: relacoes }))
    .filter(c => !ehDesfechoDoAdmin(c.situacao));

  // Quem estava com as corridas antes (para avisar que saíram dele).
  const anteriores = new Map<number, { motorista: Motorista; nomes: string[] }>();
  for (const c of corridas) {
    const atual = await corridaService.motoristaDaCorrida(c);
    if (!atual || atual.motorista.id === motorista.id) continue;
    const item = anteriores.get(atual.motorista.id) ?? { motorista: atual.motorista, nomes: [] };
    if (!item.nomes.includes(c.passageiro.nome)) item.nomes.push(c.passageiro.nome);
    anteriores.set(atual.motorista.id, item);
  }

  let posicoes = new Map<number, number>();
  if (compilarNa) {
    const bloco = await blocoParaCompilar(motorista.id, compilarNa, pedido.dataViagem);
    const atuais = bloco.filter(i => !passageiroIds.includes(i.passageiroId));
    posicoes = posicoesNaOrdem(pedido.ordem, passageiroIds, atuais.length);
    // O arraste também reordena quem já tinha sido compilado antes.
    if (pedido.ordem) {
      for (const item of atuais.filter(i => i.compiladoDe)) {
        const indice = pedido.ordem.indexOf(item.passageiroId);
        if (indice >= 0) await repositorio.update({ passageiroId: item.passageiroId, dataViagem: iso, compiladaNaRotaId: compilarNa, motoristaId: motorista.id }, { posicaoNaRota: indice + 1 });
      }
    }
  }

  const ids = corridas.map(c => c.id);
  await AppDataSource.transaction(async manager => {
    await tirarDasViagens(ids, manager);
    for (const c of corridas) {
      await manager.update(SolicitacaoCorrida, { id: c.id }, {
        situacao: "ASSUMIDA", motoristaId: motorista.id, confirmadaPorId: motorista.id, confirmadaEm: new Date(), confirmacaoAvisadaEm: null,
        compiladaNaRotaId: compilarNa, posicaoNaRota: compilarNa ? posicoes.get(c.passageiroId) ?? null : null,
        atribuidaPeloAdmin: true,
      });
    }
  });
  const atribuidas = await repositorio.find({ where: { id: In(ids) }, relations: relacoes });
  await garantirViagens(motorista.id, atribuidas);

  // Grupo dos passageiros (ações do admin: fila de 20 s), push e o bloco no privado do motorista (5 s).
  const nosGrupos = avisosNosGrupos(false);
  for (const grupo of agruparParaOGrupo(atribuidas)) {
    nosGrupos.paraPassageirosNoGrupo(grupo[0].grupoWhatsApp, grupo.map(c => c.passageiro), textoDeNovoMotorista(grupo, motorista.nome));
  }
  const nomes = [...new Set(atribuidas.map(c => c.passageiro.nome))];
  const rotaDeOrigem = (atribuidas[0].passageiro.rota?.ordem || "").trim();
  // Compilada ou avulsa: nada no grupo dos motoristas; o motorista recebe o bloco no privado (abaixo).
  await push.paraMotorista(motorista.id, { titulo: plural(nomes.length, "Corrida atribuída a você", "Corridas atribuídas a você"), corpo: `${juntarNomes(nomes)} · ${diaMes(pedido.dataViagem)}`, tela: "dia" });
  for (const { motorista: antes, nomes: deles } of anteriores.values()) {
    await push.paraMotorista(antes.id, { titulo: plural(deles.length, "Corrida retirada de você", "Corridas retiradas de você"), corpo: `${juntarNomes(deles)} · com ${motorista.nome}`, tela: "dia" });
  }

  const mencoes: string[] = [];
  let bloco: string;
  if (compilarNa) {
    const rotaDele = await rotaComPassageiros(compilarNa);
    bloco = `*Olá ${motorista.nome}!*\n\nO administrador compilou ${juntarNomes(nomes.map(n => `*${n}*`))} (${rotaDeOrigem}) na sua *${(rotaDele.ordem || "").trim()}*. Bloco atualizado da ida:\n\n`
      + await textoDaRotaNoDia(motorista, compilarNa, pedido.dataViagem, "IDA", mencoes);
  } else {
    bloco = `*Olá ${motorista.nome}!*\n\nO administrador atribuiu a você ${plural(nomes.length, "esta corrida", "estas corridas")} (ida):\n\n`
      + await textoDasCorridasAvulsas(motorista, pedido.rotaId, pedido.dataViagem, "IDA", passageiroIds, mencoes);
  }
  avisos.paraPessoa(motorista, bloco, mencoes);
  console.log(`📋 [PASSAGEIROS ATRIBUÍDOS] ${juntarNomes(nomes)} → ${motorista.nome} (${compilarNa ? `compilado na rota ${compilarNa}` : "avulsa"})`);
  await eventBus.publicar(CanaisEventos.CORRIDA_ASSUMIDA, { corridas: ids, motoristaId: motorista.id });
  return atribuidas;
}
