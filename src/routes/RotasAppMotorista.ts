import { Request, Response, Router } from "express";
import { autenticar } from "../middlewares/Autenticacao";
import { autorizar } from "../middlewares/Autorizar.middleware";
import { autenticarMotorista } from "../middlewares/AutenticacaoMotorista";
import { PermissoesDoSistema } from "../utils/dicionario-rbac/DicionarioRbac";
import RequisicaoInvalidaErro from "../error/RequisicaoInvalida.400";
import { adicionarDias, dataIso, hojeEmSaoPaulo } from "../service/whatsapp/calendario/CalendarioOperacional";
import { corridaService, ErroDeCorrida } from "../service/corridas/CorridaService";
import { definirSenha, entrar, ErroDeAcesso, registrarPush } from "../service/appMotorista/AcessoDoMotorista";
import { disponiveis, meuDia } from "../service/appMotorista/PainelDoMotorista";
import { informarEmbarques } from "../service/appMotorista/Embarques";
import { bloquinho, enviarBloquinho } from "../service/appMotorista/Bloquinho";
import { Turno } from "../service/corridas/CorridaService";

/**
 * API do app dos motoristas (prefixo /app-motorista, token do motorista; ida e volta separadas).
 * "data" do painel = dia da ESCALA (tarde em D, madrugada em D+1); nas ações de rota e no bloquinho,
 * "data" = dia em que a rota roda.
 * e a senha do app, que o admin define no app de gestão.
 */
const rotas = Router();

function dataDoPedido(valor: unknown): Date {
  if (valor === undefined || valor === null || valor === "") return hojeEmSaoPaulo();
  const texto = String(valor);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) throw new RequisicaoInvalidaErro("Data inválida. Use AAAA-MM-DD.");
  const [ano, mes, dia] = texto.split("-").map(Number);
  return new Date(ano, mes - 1, dia);
}

function ids(valor: unknown): number[] {
  const lista = Array.isArray(valor) ? valor.map(Number) : [];
  if (lista.length === 0 || lista.some(n => !Number.isInteger(n) || n <= 0)) throw new RequisicaoInvalidaErro("Informe as corridas (ids).");
  return lista;
}

/** Erros de regra viram 400 com a mensagem para o app. */
async function regra<T>(acao: () => Promise<T>): Promise<T> {
  try {
    return await acao();
  } catch (erro) {
    if (erro instanceof ErroDeCorrida || erro instanceof ErroDeAcesso) throw new RequisicaoInvalidaErro(erro.message);
    throw erro;
  }
}

function rotaId(valor: unknown): number {
  const id = Number(valor);
  if (!Number.isInteger(id) || id <= 0) throw new RequisicaoInvalidaErro("Rota inválida.");
  return id;
}

function turno(valor: unknown): Turno {
  const texto = String(valor || "IDA").toUpperCase();
  if (texto !== "IDA" && texto !== "VOLTA") throw new RequisicaoInvalidaErro("Turno inválido. Use IDA ou VOLTA.");
  return texto;
}

async function painel(req: Request, res: Response, data: Date, tipoTurno: Turno): Promise<void> {
  res.json(await meuDia(req.motorista!, data, dataIso(data), tipoTurno));
}

/** Escala (dia D) e turno da corrida, para devolver o painel certo: madrugada pertence à escala da véspera. */
const daCorrida = (c: { dataViagem: string; tipoTurno: Turno; passageiro?: { rota?: { tipo_rota?: string } | null } }) => {
  const viagem = dataDoPedido(String(c.dataViagem).slice(0, 10));
  const escala = c.passageiro?.rota?.tipo_rota === "ROTA_MADRUGADA" ? adicionarDias(viagem, -1) : viagem;
  return [escala, c.tipoTurno] as const;
};

// ---------------- acesso ----------------

rotas.post("/app-motorista/login", async (req: Request, res: Response) => {
  try {
    res.json(await entrar(String(req.body?.telefone || ""), String(req.body?.senha || "")));
  } catch (erro) {
    if (erro instanceof ErroDeAcesso) return res.status(401).json({ erro: erro.message });
    throw erro;
  }
});

rotas.get("/app-motorista/eu", autenticarMotorista, (req: Request, res: Response) => {
  const { id, nome } = req.motorista!;
  res.json({ id, nome });
});

rotas.put("/app-motorista/push-token", autenticarMotorista, async (req: Request, res: Response) => {
  const token = req.body?.token ? String(req.body.token) : null;
  await regra(() => registrarPush(req.motorista!.id, token));
  res.status(204).end();
});

// ---------------- dia e disponíveis ----------------

rotas.get("/app-motorista/dia", autenticarMotorista, async (req: Request, res: Response) => {
  await painel(req, res, dataDoPedido(req.query.data), turno(req.query.turno));
});

rotas.get("/app-motorista/disponiveis", autenticarMotorista, async (req: Request, res: Response) => {
  res.json(await disponiveis(req.motorista!, dataDoPedido(req.query.data), turno(req.query.turno)));
});

// ---------------- ações (todas devolvem o "meu dia" atualizado) ----------------

rotas.post("/app-motorista/corridas/confirmar", autenticarMotorista, async (req: Request, res: Response) => {
  const corridas = await regra(() => corridaService.confirmar(ids(req.body?.ids), req.motorista!));
  await painel(req, res, ...daCorrida(corridas[0]));
});

/** Avisa no grupo dos passageiros as confirmações escolhidas (uma, várias ou todas). */
rotas.post("/app-motorista/corridas/avisar", autenticarMotorista, async (req: Request, res: Response) => {
  const corridas = await regra(() => corridaService.avisarConfirmacao(ids(req.body?.ids), req.motorista!));
  await painel(req, res, ...daCorrida(corridas[0]));
});

rotas.post("/app-motorista/corridas/liberar", autenticarMotorista, async (req: Request, res: Response) => {
  const corridas = await regra(() => corridaService.liberar(ids(req.body?.ids), { tipo: "MOTORISTA", motorista: req.motorista! }));
  await painel(req, res, ...daCorrida(corridas[0]));
});

rotas.post("/app-motorista/corridas/assumir", autenticarMotorista, async (req: Request, res: Response) => {
  const corridas = await regra(() => corridaService.assumir(ids(req.body?.ids), req.motorista!));
  await painel(req, res, ...daCorrida(corridas[0]));
});

rotas.post("/app-motorista/rotas/liberar", autenticarMotorista, async (req: Request, res: Response) => {
  const data = dataDoPedido(req.body?.data); // dia em que a rota roda
  const tipoTurno = turno(req.body?.turno);
  await regra(() => corridaService.liberarRota(rotaId(req.body?.rotaId), data, tipoTurno, { tipo: "MOTORISTA", motorista: req.motorista! }));
  await painel(req, res, dataDoPedido(req.body?.escala ?? req.body?.data), tipoTurno);
});

rotas.post("/app-motorista/rotas/assumir", autenticarMotorista, async (req: Request, res: Response) => {
  const data = dataDoPedido(req.body?.data); // dia em que a rota roda
  const tipoTurno = turno(req.body?.turno);
  await regra(() => corridaService.assumirRota(rotaId(req.body?.rotaId), data, tipoTurno, req.motorista!));
  await painel(req, res, dataDoPedido(req.body?.escala ?? req.body?.data), tipoTurno);
});

/** { embarques: [{ corridaId, horario: "03:10" }] } — o bot publica no grupo dos passageiros. */
rotas.post("/app-motorista/embarques", autenticarMotorista, async (req: Request, res: Response) => {
  const corridas = await regra(() => informarEmbarques(req.motorista!, req.body?.embarques));
  await painel(req, res, ...daCorrida(corridas[0]));
});

// ---------------- bloquinho de atendimento ----------------

/** Só o motorista que atende a rota no dia e turno (pela escala, troca ou rota assumida). */
async function garantirRotaDoMotorista(req: Request, rota: number, dataViagem: Date, tipoTurno: Turno): Promise<void> {
  // A rota roda em dataViagem: pertence à escala do mesmo dia (tarde) ou da véspera (madrugada).
  let ehDele = false;
  for (const escala of [dataViagem, adicionarDias(dataViagem, -1)]) {
    const dia = await meuDia(req.motorista!, escala, dataIso(escala), tipoTurno);
    if (dia.rotas.some(r => r.rota.id === rota && r.dataViagem === dataIso(dataViagem) && r.situacao !== "LIBERADA")) ehDele = true;
  }
  if (!ehDele) {
    throw new RequisicaoInvalidaErro("Essa rota não é sua neste dia.");
  }
}

/** ?rotaId=&data=&turno= — passageiros da rota com ✅/❌ e os envios que restam hoje. */
rotas.get("/app-motorista/bloquinho", autenticarMotorista, async (req: Request, res: Response) => {
  const [rota, data, tipoTurno] = [rotaId(req.query.rotaId), dataDoPedido(req.query.data), turno(req.query.turno)];
  await garantirRotaDoMotorista(req, rota, data, tipoTurno);
  res.json(await regra(() => bloquinho(req.motorista!, rota, data, tipoTurno)));
});

/** { compareceu: false } = pediu, mas não estava no local (✅ → ❌). */
rotas.patch("/app-motorista/corridas/:id/comparecimento", autenticarMotorista, async (req: Request, res: Response) => {
  const corrida = await regra(() => corridaService.marcarComparecimento(Number(req.params.id), req.motorista!, req.body?.compareceu !== false));
  if (!corrida.passageiro.rota) throw new RequisicaoInvalidaErro("Passageiro sem rota.");
  res.json(await regra(() => bloquinho(req.motorista!, corrida.passageiro.rota!.id, dataDoPedido(String(corrida.dataViagem).slice(0, 10)), corrida.tipoTurno)));
});

/** { rotaId, data, turno } — manda o bloquinho no privado do motorista (até 2 vezes por dia). */
rotas.post("/app-motorista/bloquinho/enviar", autenticarMotorista, async (req: Request, res: Response) => {
  const [rota, data, tipoTurno] = [rotaId(req.body?.rotaId), dataDoPedido(req.body?.data), turno(req.body?.turno)];
  await garantirRotaDoMotorista(req, rota, data, tipoTurno);
  res.json(await regra(() => enviarBloquinho(req.motorista!, rota, data, tipoTurno)));
});

// ---------------- gestão: senha do app ----------------

rotas.put("/motoristas/:id/senha-app", autenticar, autorizar(PermissoesDoSistema.USUARIO_EDITAR), async (req: Request, res: Response) => {
  await regra(() => definirSenha(Number(req.params.id), String(req.body?.senha || "")));
  res.status(204).end();
});

export default rotas;
