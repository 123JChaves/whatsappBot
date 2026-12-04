import { Request, Response, Router } from "express";
import { autenticar } from "../middlewares/Autenticacao";
import { autorizar } from "../middlewares/Autorizar.middleware";
import { PermissoesDoSistema } from "../utils/dicionario-rbac/DicionarioRbac";
import RequisicaoInvalidaErro from "../error/RequisicaoInvalida.400";
import { hojeEmSaoPaulo } from "../service/whatsapp/calendario/CalendarioOperacional";
import { responsavelDoDiaService } from "../service/whatsapp/responsavel/ResponsavelDoDiaService";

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

export default rotas;
