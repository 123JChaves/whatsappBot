import { Request, Response, Router } from "express";
import { autenticar } from "../middlewares/Autenticacao";
import { autorizar } from "../middlewares/Autorizar.middleware";
import { PermissoesDoSistema } from "../utils/dicionario-rbac/DicionarioRbac";
import RequisicaoInvalidaErro from "../error/RequisicaoInvalida.400";
import { hojeEmSaoPaulo } from "../service/whatsapp/calendario/CalendarioOperacional";
import { responsavelDoDiaService } from "../service/whatsapp/responsavel/ResponsavelDoDiaService";
import { ErroDeCorrida } from "../service/corridas/CorridaService";
import { desfazerAtribuicoes, estadoDaRota, tirarPassageiro } from "../service/corridas/EstadoDaRota";
import { dispararBlocosDoDia } from "../service/appMotorista/AvisoDeRotaAtribuida";
import { atribuirPassageiros, blocoParaCompilar, passageirosParaAtribuir } from "../service/corridas/AtribuicaoDePassageiros";

/**
 * Motorista responsável por rota e dia de execução (troca manual > rotativa > joinha).
 * Exige login e a permissão de gerenciar a escala.
 */
const rotas = Router();
const somenteGestor = [autenticar, autorizar(PermissoesDoSistema.USUARIO_GERENCIAR_ESCALA)];

/** Dia de execução "AAAA-MM-DD" → data local; sem data → hoje. */
function diaDeExecucao(valor: unknown): Date {
  if (valor === undefined || valor === null || valor === "") return hojeEmSaoPaulo();
  const texto = String(valor);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) throw new RequisicaoInvalidaErro("Data inválida. Use AAAA-MM-DD.");
  const [ano, mes, dia] = texto.split("-").map(Number);
  return new Date(ano, mes - 1, dia);
}

function inteiro(valor: unknown, nome: string): number {
  const numero = Number(valor);
  if (!Number.isInteger(numero) || numero <= 0) throw new RequisicaoInvalidaErro(`Informe '${nome}' (número inteiro).`);
  return numero;
}

rotas.get("/responsaveis", ...somenteGestor, async (req: Request, res: Response) => {
  res.json(await responsavelDoDiaService.doDia(diaDeExecucao(req.query.data)));
});

/** Troca manual: { rotaId, motoristaId, data?, motivo? } */
rotas.put("/responsaveis", ...somenteGestor, async (req: Request, res: Response) => {
  const dia = diaDeExecucao(req.body?.data);
  try {
    await responsavelDoDiaService.definir(
      inteiro(req.body?.rotaId, "rotaId"), dia, inteiro(req.body?.motoristaId, "motoristaId"),
      req.body?.motivo ? String(req.body.motivo).slice(0, 255) : null, "app",
    );
  } catch (erro) {
    if (erro instanceof RequisicaoInvalidaErro) throw erro;
    throw new RequisicaoInvalidaErro((erro as Error).message);
  }
  res.json(await responsavelDoDiaService.doDia(dia));
});

/** Desfaz a troca: DELETE /responsaveis/:rotaId?data=AAAA-MM-DD */
rotas.delete("/responsaveis/:rotaId", ...somenteGestor, async (req: Request, res: Response) => {
  const dia = diaDeExecucao(req.query.data);
  await responsavelDoDiaService.remover(inteiro(req.params.rotaId, "rotaId"), dia, "app");
  res.json(await responsavelDoDiaService.doDia(dia));
});

/** Passageiros da rota no dia (o que pediram e com quem estão): GET /responsaveis/:rotaId/passageiros?data= */
rotas.get("/responsaveis/:rotaId/passageiros", ...somenteGestor, async (req: Request, res: Response) => {
  res.json(await comoRequisicaoInvalida(() => passageirosParaAtribuir(inteiro(req.params.rotaId, "rotaId"), diaDeExecucao(req.query.data))));
});

/** Bloco da ida da rota do motorista, para arrastar os compilados: GET /responsaveis/:rotaId/bloco?motoristaId=&data= */
rotas.get("/responsaveis/:rotaId/bloco", ...somenteGestor, async (req: Request, res: Response) => {
  res.json(await comoRequisicaoInvalida(() => blocoParaCompilar(inteiro(req.query.motoristaId, "motoristaId"), inteiro(req.params.rotaId, "rotaId"), diaDeExecucao(req.query.data))));
});

/**
 * Atribui passageiros destacados da rota a um motorista:
 * { data?, passageiroIds: number[], motoristaId, compilarNaRotaId?: number|null, ordem?: number[] }
 * Sem compilarNaRotaId = corrida avulsa; com ele, entra no bloco da rota do motorista na posição de "ordem".
 */
rotas.post("/responsaveis/:rotaId/passageiros", ...somenteGestor, async (req: Request, res: Response) => {
  const dia = diaDeExecucao(req.body?.data);
  const ids = (lista: unknown, nome: string) => {
    if (!Array.isArray(lista)) throw new RequisicaoInvalidaErro(`Informe '${nome}' (lista de ids).`);
    return lista.map(v => inteiro(v, nome));
  };
  const compilar = req.body?.compilarNaRotaId;
  await comoRequisicaoInvalida(() => atribuirPassageiros({
    rotaId: inteiro(req.params.rotaId, "rotaId"),
    dataViagem: dia,
    passageiroIds: ids(req.body?.passageiroIds, "passageiroIds"),
    motoristaId: inteiro(req.body?.motoristaId, "motoristaId"),
    compilarNaRotaId: compilar === undefined || compilar === null ? null : inteiro(compilar, "compilarNaRotaId"),
    ordem: req.body?.ordem === undefined ? undefined : ids(req.body.ordem, "ordem"),
  }));
  res.json(await responsavelDoDiaService.doDia(dia));
});

/**
 * Enviar blocos: cada responsável recebe no privado o bloco da ida das rotas dele no dia.
 * { data?, tipo?: "ROTA_TARDE" | "ROTA_MADRUGADA" } (sem tipo: tarde e madrugada).
 */
rotas.post("/responsaveis/disparar-blocos", ...somenteGestor, async (req: Request, res: Response) => {
  const tipo = req.body?.tipo;
  if (tipo !== undefined && tipo !== null && tipo !== "ROTA_TARDE" && tipo !== "ROTA_MADRUGADA") {
    throw new RequisicaoInvalidaErro("'tipo' deve ser ROTA_TARDE ou ROTA_MADRUGADA.");
  }
  res.json(await dispararBlocosDoDia(diaDeExecucao(req.body?.data), tipo ?? undefined));
});

/** Estado da rota no dia: com quem está cada passageiro e quem foi compilado nela. */
rotas.get("/responsaveis/:rotaId/estado", ...somenteGestor, async (req: Request, res: Response) => {
  res.json(await comoRequisicaoInvalida(() => estadoDaRota(inteiro(req.params.rotaId, "rotaId"), diaDeExecucao(req.query.data))));
});

/**
 * Desfaz atribuições do admin: { data?, passageiroIds?: number[] } — sem passageiroIds,
 * todas as da rota. Devolve o estado atualizado da rota.
 */
rotas.post("/responsaveis/:rotaId/desfazer-atribuicoes", ...somenteGestor, async (req: Request, res: Response) => {
  const rotaId = inteiro(req.params.rotaId, "rotaId");
  const dia = diaDeExecucao(req.body?.data);
  const lista = req.body?.passageiroIds;
  if (lista !== undefined && !Array.isArray(lista)) throw new RequisicaoInvalidaErro("'passageiroIds' deve ser uma lista.");
  await comoRequisicaoInvalida(() => desfazerAtribuicoes(rotaId, dia, lista?.map((v: unknown) => inteiro(v, "passageiroIds"))));
  res.json(await estadoDaRota(rotaId, dia));
});

/** Tira um passageiro do motorista (a corrida fica disponível): { data?, passageiroId } */
rotas.post("/responsaveis/:rotaId/tirar-passageiro", ...somenteGestor, async (req: Request, res: Response) => {
  const rotaId = inteiro(req.params.rotaId, "rotaId");
  const dia = diaDeExecucao(req.body?.data);
  await comoRequisicaoInvalida(() => tirarPassageiro(inteiro(req.body?.passageiroId, "passageiroId"), dia, res.locals?.usuario?.nome));
  res.json(await estadoDaRota(rotaId, dia));
});

async function comoRequisicaoInvalida<T>(acao: () => Promise<T>): Promise<T> {
  try { return await acao(); } catch (erro) {
    if (erro instanceof RequisicaoInvalidaErro) throw erro;
    if (erro instanceof ErroDeCorrida) throw new RequisicaoInvalidaErro((erro as Error).message);
    throw erro;
  }
}

export default rotas;
