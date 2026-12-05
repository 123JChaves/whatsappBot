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
import { bloquinho, bloquinhoDaViagem, enviarBloquinho, enviarBloquinhoDaViagem } from "../service/appMotorista/Bloquinho";
import { lerValor, registrarValorDaViagem, relatorioDoMotorista } from "../service/appMotorista/RelatorioDoMotorista";
import { ErroDeViagem } from "../service/corridas/Viagens";
import { AppDataSource } from "../data-source";
import { Motorista } from "../models/Motorista";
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
    if (erro instanceof ErroDeCorrida || erro instanceof ErroDeAcesso || erro instanceof ErroDeViagem) throw new RequisicaoInvalidaErro(erro.message);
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
  const { id, nome, disponivelNoApp } = req.motorista!;
  res.json({ id, nome, disponivel: disponivelNoApp !== false });
});

/** { disponivel: true|false } — indisponível não recebe os push. */
rotas.put("/app-motorista/disponibilidade", autenticarMotorista, async (req: Request, res: Response) => {
  if (typeof req.body?.disponivel !== "boolean") throw new RequisicaoInvalidaErro("Informe { \"disponivel\": true|false }.");
  await AppDataSource.getRepository(Motorista).update({ id: req.motorista!.id }, { disponivelNoApp: req.body.disponivel });
  res.json({ disponivel: req.body.disponivel });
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

/**
 * Avisa no grupo dos passageiros as confirmações escolhidas, com os embarques:
 * { ids, embarques?: [{ corridaId, horario: "03:20" }] } (horário obrigatório na ida).
 */
rotas.post("/app-motorista/corridas/avisar", autenticarMotorista, async (req: Request, res: Response) => {
  const lista = Array.isArray(req.body?.embarques) ? req.body.embarques : [];
  const horarios = new Map<number, string>(lista.map((e: any) => [Number(e?.corridaId), String(e?.horario || "")]));
  const corridas = await regra(() => corridaService.avisarConfirmacao(ids(req.body?.ids), req.motorista!, horarios));
  await painel(req, res, ...daCorrida(corridas[0]));
});

/** Divide a própria rota: os escolhidos vão para uma nova viagem (horário diferente, valor à parte). */
rotas.post("/app-motorista/corridas/separar", autenticarMotorista, async (req: Request, res: Response) => {
  const corridas = await regra(() => corridaService.separarViagem(ids(req.body?.ids), req.motorista!));
  await painel(req, res, ...daCorrida(corridas[0]));
});

/** Compila: { ids, viagemId } — os escolhidos (até de outras rotas) vão para essa viagem (máx. 4 endereços). */
rotas.post("/app-motorista/corridas/mover", autenticarMotorista, async (req: Request, res: Response) => {
  const viagemId = Number(req.body?.viagemId);
  if (!Number.isInteger(viagemId) || viagemId <= 0) throw new RequisicaoInvalidaErro("Escolha a viagem.");
  const corridas = await regra(() => corridaService.moverParaViagem(ids(req.body?.ids), req.motorista!, viagemId));
  await painel(req, res, ...daCorrida(corridas[0]));
});

/** Os escolhidos voltam para a viagem 1 da rota. */
rotas.post("/app-motorista/corridas/juntar", autenticarMotorista, async (req: Request, res: Response) => {
  const corridas = await regra(() => corridaService.juntarViagem(ids(req.body?.ids), req.motorista!));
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

/** Número da viagem (1 quando a rota não foi dividida). */
const numeroDaViagem = (valor: unknown) => Math.max(1, Number(valor) || 1);

/** ?rotaId=&data=&turno=&viagem= — passageiros com ✅/❌ e os envios que restam hoje (por viagem). */
rotas.get("/app-motorista/bloquinho", autenticarMotorista, async (req: Request, res: Response) => {
  if (req.query.viagemId) {
    res.json(await regra(() => bloquinhoDaViagem(req.motorista!, Number(req.query.viagemId))));
    return;
  }
  const [rota, data, tipoTurno] = [rotaId(req.query.rotaId), dataDoPedido(req.query.data), turno(req.query.turno)];
  await garantirRotaDoMotorista(req, rota, data, tipoTurno);
  res.json(await regra(() => bloquinho(req.motorista!, rota, data, tipoTurno, numeroDaViagem(req.query.viagem))));
});

/** { compareceu: false } = pediu, mas não estava no local (✅ → ❌). */
rotas.patch("/app-motorista/corridas/:id/comparecimento", autenticarMotorista, async (req: Request, res: Response) => {
  const corrida = await regra(() => corridaService.marcarComparecimento(Number(req.params.id), req.motorista!, req.body?.compareceu !== false));
  if (corrida.viagemId) {
    res.json(await regra(() => bloquinhoDaViagem(req.motorista!, corrida.viagemId!)));
    return;
  }
  if (!corrida.passageiro.rota) throw new RequisicaoInvalidaErro("Passageiro sem rota.");
  res.json(await regra(() => bloquinho(req.motorista!, corrida.passageiro.rota!.id, dataDoPedido(String(corrida.dataViagem).slice(0, 10)), corrida.tipoTurno, corrida.viagem?.numero ?? 1)));
});

/** { rotaId, data, turno } — manda o bloquinho no privado do motorista (até 2 vezes por dia). */
rotas.post("/app-motorista/bloquinho/enviar", autenticarMotorista, async (req: Request, res: Response) => {
  if (req.body?.viagemId) {
    res.json(await regra(() => enviarBloquinhoDaViagem(req.motorista!, Number(req.body.viagemId))));
    return;
  }
  const [rota, data, tipoTurno] = [rotaId(req.body?.rotaId), dataDoPedido(req.body?.data), turno(req.body?.turno)];
  await garantirRotaDoMotorista(req, rota, data, tipoTurno);
  res.json(await regra(() => enviarBloquinho(req.motorista!, rota, data, tipoTurno, numeroDaViagem(req.body?.viagem))));
});

// ---------------- relatório e valores ----------------

/** Período "AAAA-MM-DD"; padrão: o mês de hoje. */
function periodo(de: unknown, ate: unknown): [string, string] {
  const hoje = dataIso(hojeEmSaoPaulo());
  const inicio = de ? dataIso(dataDoPedido(de)) : `${hoje.slice(0, 8)}01`;
  const fim = ate ? dataIso(dataDoPedido(ate)) : hoje.slice(0, 8) + String(new Date(Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7)), 0).getDate()).padStart(2, "0");
  return [inicio, fim];
}

rotas.get("/app-motorista/relatorio", autenticarMotorista, async (req: Request, res: Response) => {
  const [de, ate] = periodo(req.query.de, req.query.ate);
  res.json(await regra(() => relatorioDoMotorista(req.motorista!.id, de, ate)));
});

/** Valor da viagem (rota realizada): { valor: 25.5 | "25,50" | null } */
rotas.put("/app-motorista/viagens/:id/valor", autenticarMotorista, async (req: Request, res: Response) => {
  const valor = lerValor(req.body?.valor);
  await regra(() => registrarValorDaViagem(req.motorista!.id, Number(req.params.id), valor));
  res.status(204).end();
});

/** Gestão: relatório de um motorista (?motoristaId=&de=&ate=). */
rotas.get("/motoristas/:id/relatorio-corridas", autenticar, autorizar(PermissoesDoSistema.USUARIO_LISTAR), async (req: Request, res: Response) => {
  const [de, ate] = periodo(req.query.de, req.query.ate);
  res.json(await regra(() => relatorioDoMotorista(Number(req.params.id), de, ate)));
});

// ---------------- gestão: senha do app ----------------

rotas.put("/motoristas/:id/senha-app", autenticar, autorizar(PermissoesDoSistema.USUARIO_EDITAR), async (req: Request, res: Response) => {
  await regra(() => definirSenha(Number(req.params.id), String(req.body?.senha || "")));
  res.status(204).end();
});

export default rotas;
