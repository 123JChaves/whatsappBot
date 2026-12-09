import { Request, Response, Router } from "express";
import { AppDataSource } from "../data-source";
import { Motorista } from "../models/Motorista";
import { ehDesfechoDoAdmin, SolicitacaoCorrida } from "../models/SolicitaçãoCorrida";
import { autenticar } from "../middlewares/Autenticacao";
import { autorizar } from "../middlewares/Autorizar.middleware";
import { PermissoesDoSistema } from "../utils/dicionario-rbac/DicionarioRbac";
import RequisicaoInvalidaErro from "../error/RequisicaoInvalida.400";
import { hojeEmSaoPaulo } from "../service/whatsapp/calendario/CalendarioOperacional";
import { corridaService, ErroDeCorrida } from "../service/corridas/CorridaService";

/**
 * Corridas pedidas pelos passageiros e o split (app de gestão).
 * Exige login e a permissão de gerenciar a escala.
 */
const rotas = Router();
const somenteGestor = [autenticar, autorizar(PermissoesDoSistema.USUARIO_GERENCIAR_ESCALA)];

function dataDoPedido(valor: unknown): Date {
  if (valor === undefined || valor === null || valor === "") return hojeEmSaoPaulo();
  const texto = String(valor);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) throw new RequisicaoInvalidaErro("Data inválida. Use AAAA-MM-DD.");
  const [ano, mes, dia] = texto.split("-").map(Number);
  return new Date(ano, mes - 1, dia);
}

function idDaCorrida(req: Request): number {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw new RequisicaoInvalidaErro("Corrida inválida.");
  return id;
}

/** Converte erros de regra do split em 400 com a mensagem para o app. */
async function executar(res: Response, acao: () => Promise<SolicitacaoCorrida | SolicitacaoCorrida[]>): Promise<void> {
  try {
    const resultado = await acao();
    const corridas = Array.isArray(resultado) ? resultado : [resultado];
    const resumos = [];
    for (const corrida of corridas) resumos.push(await corridaService.resumir(corrida));
    res.json(Array.isArray(resultado) ? resumos : resumos[0]);
  } catch (erro) {
    if (erro instanceof ErroDeCorrida) throw new RequisicaoInvalidaErro(erro.message);
    throw erro;
  }
}

rotas.get("/corridas", ...somenteGestor, async (req: Request, res: Response) => {
  res.json(await corridaService.doDia(dataDoPedido(req.query.data)));
});

rotas.post("/corridas/:id/liberar", ...somenteGestor, async (req: Request, res: Response) => {
  const nome = (req as any).usuario?.nome as string | undefined;
  await executar(res, async () => (await corridaService.liberar([idDaCorrida(req)], { tipo: "ADMIN", nome }))[0]);
});

/** O admin entrega a corrida disponível a um motorista: { motoristaId }. */
rotas.post("/corridas/:id/assumir", ...somenteGestor, async (req: Request, res: Response) => {
  const motorista = await AppDataSource.getRepository(Motorista).findOneBy({ id: Number(req.body?.motoristaId) });
  if (!motorista) throw new RequisicaoInvalidaErro("Motorista não encontrado.");
  await executar(res, async () => (await corridaService.assumir([idDaCorrida(req)], motorista, { atribuidaPeloAdmin: true }))[0]);
});

rotas.post("/corridas/:id/bloquear-aceite", ...somenteGestor, async (req: Request, res: Response) => {
  await executar(res, () => corridaService.bloquearAceite(idDaCorrida(req)));
});

/**
 * Desfecho marcado pelo admin: { desfecho: "ATENDIDA_CENTRAL" } (a Central atendeu, nenhum
 * motorista cadastrado) ou { desfecho: "NAO_ATENDIDA" } (o passageiro desistiu).
 * Para reabrir a corrida, use POST /corridas/:id/liberar.
 */
rotas.post("/corridas/:id/desfecho", ...somenteGestor, async (req: Request, res: Response) => {
  const desfecho = String(req.body?.desfecho || "").toUpperCase();
  if (!ehDesfechoDoAdmin(desfecho)) throw new RequisicaoInvalidaErro("Informe { \"desfecho\": \"ATENDIDA_CENTRAL\" } ou { \"desfecho\": \"NAO_ATENDIDA\" }.");
  const admin = (req as any).usuario?.nome as string | undefined;
  await executar(res, () => corridaService.marcarDesfecho(idDaCorrida(req), desfecho, admin));
});

function rotaDoPedido(req: Request): { rotaId: number; data: Date; tipoTurno: "IDA" | "VOLTA" } {
  const rotaId = Number(req.body?.rotaId);
  const tipoTurno = String(req.body?.tipoTurno || "IDA").toUpperCase();
  if (!Number.isInteger(rotaId) || rotaId <= 0) throw new RequisicaoInvalidaErro("Rota inválida.");
  if (tipoTurno !== "IDA" && tipoTurno !== "VOLTA") throw new RequisicaoInvalidaErro("Turno inválido. Use IDA ou VOLTA.");
  return { rotaId, data: dataDoPedido(req.body?.data), tipoTurno };
}

async function regra<T>(acao: () => Promise<T>): Promise<T> {
  try {
    return await acao();
  } catch (erro) {
    if (erro instanceof ErroDeCorrida) throw new RequisicaoInvalidaErro(erro.message);
    throw erro;
  }
}

/** Rotas liberadas no dia: { rota, tipoTurno, situacao, assumidaPor, pedidosEsperando }. */
rotas.get("/corridas/rotas-liberadas", ...somenteGestor, async (req: Request, res: Response) => {
  res.json(await corridaService.rotasLiberadasDoDia(dataDoPedido(req.query.data)));
});

/** O admin libera a rota toda no dia: { rotaId, data, tipoTurno }. */
rotas.post("/corridas/rotas/liberar", ...somenteGestor, async (req: Request, res: Response) => {
  const { rotaId, data, tipoTurno } = rotaDoPedido(req);
  const nome = (req as any).usuario?.nome as string | undefined;
  await regra(() => corridaService.liberarRota(rotaId, data, tipoTurno, { tipo: "ADMIN", nome }));
  res.json(await corridaService.rotasLiberadasDoDia(data));
});

/** O admin entrega a rota liberada a um motorista: { rotaId, data, tipoTurno, motoristaId }. */
rotas.post("/corridas/rotas/assumir", ...somenteGestor, async (req: Request, res: Response) => {
  const { rotaId, data, tipoTurno } = rotaDoPedido(req);
  const motorista = await AppDataSource.getRepository(Motorista).findOneBy({ id: Number(req.body?.motoristaId) });
  if (!motorista) throw new RequisicaoInvalidaErro("Motorista não encontrado.");
  await regra(() => corridaService.assumirRota(rotaId, data, tipoTurno, motorista, { atribuidaPeloAdmin: true }));
  res.json(await corridaService.rotasLiberadasDoDia(data));
});

export default rotas;
