import { Request, Response, Router } from "express";
import { AppDataSource } from "../data-source";
import { Motorista } from "../models/Motorista";
import { autenticar } from "../middlewares/Autenticacao";
import { autorizar } from "../middlewares/Autorizar.middleware";
import { PermissoesDoSistema } from "../utils/dicionario-rbac/DicionarioRbac";
import { execucaoPadrao, listasGerais } from "../service/whatsapp/lista/ListaGeralDeRotas";
import { avisos } from "../service/corridas/AvisosDeCorrida";
import { lerGruposDoAmbiente } from "../bot/configuracao/GruposWhatsApp";
import RequisicaoInvalidaErro from "../error/RequisicaoInvalida.400";
import { definirSistema, estadoDosSistemas, sistemaPeloNome } from "../service/sistemas/SistemasDeEscala";
import { escalaRotativaService } from "../service/whatsapp/rotativa/EscalaRotativaService";
import { hojeEmSaoPaulo } from "../service/whatsapp/calendario/CalendarioOperacional";
import { botInstance } from "../index";

/**
 * Sistemas de escala (joinha × rotativa) e escala rotativa, para o app de gestão.
 * Todas as rotas exigem login e a permissão de gerenciar a escala.
 */
const rotas = Router();
const gruposDoBot = () => lerGruposDoAmbiente();
const somenteGestor = [autenticar, autorizar(PermissoesDoSistema.USUARIO_GERENCIAR_ESCALA)];

/** Dia de publicação "AAAA-MM-DD" → data local; sem data → hoje. */
function dataDoPedido(valor: unknown): Date {
  if (valor === undefined || valor === null || valor === "") return hojeEmSaoPaulo();
  const texto = String(valor);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) throw new RequisicaoInvalidaErro("Data inválida. Use AAAA-MM-DD.");
  const [ano, mes, dia] = texto.split("-").map(Number);
  return new Date(ano, mes - 1, dia);
}

rotas.get("/sistemas-escala", ...somenteGestor, async (_req: Request, res: Response) => {
  res.json(await estadoDosSistemas());
});

rotas.put("/sistemas-escala/:sistema", ...somenteGestor, async (req: Request, res: Response) => {
  const sistema = sistemaPeloNome(String(req.params.sistema));
  if (!sistema) throw new RequisicaoInvalidaErro("Sistema inválido. Use 'joinha' ou 'rotativa'.");
  if (typeof req.body?.ativo !== "boolean") throw new RequisicaoInvalidaErro("Informe { \"ativo\": true|false }.");
  res.json(await definirSistema(sistema, req.body.ativo, "app"));
});

rotas.get("/escala-rotativa", ...somenteGestor, async (req: Request, res: Response) => {
  res.json(await escalaRotativaService.obter(dataDoPedido(req.query.data)));
});

rotas.post("/escala-rotativa/refazer", ...somenteGestor, async (req: Request, res: Response) => {
  const data = dataDoPedido(req.body?.data);
  // Reatribuir rotas não dispara os blocos: o admin usa "Enviar blocos" em Responsáveis do dia.
  res.json(await escalaRotativaService.refazer(data));
});

/** Ordem permanente salva: { dataBase, motoristas } ou null. */
rotas.get("/escala-rotativa/ordem", ...somenteGestor, async (_req: Request, res: Response) => {
  res.json(await escalaRotativaService.ordemPermanente());
});

rotas.put("/escala-rotativa/ordem", ...somenteGestor, async (req: Request, res: Response) => {
  const ids = req.body?.motoristaIds;
  if (!Array.isArray(ids) || ids.some(id => !Number.isInteger(id))) {
    throw new RequisicaoInvalidaErro("Informe { \"motoristaIds\": [1, 2, ...] } na ordem desejada.");
  }
  res.json(await escalaRotativaService.definirOrdem(dataDoPedido(req.body?.data), ids));
});

/** Publica no grupo: { turno: "escala" } (padrão, a das 16h00) ou { turno: "madrugada" } (a das 16h02). */
rotas.post("/escala-rotativa/publicar", ...somenteGestor, async (req: Request, res: Response) => {
  if (!botInstance?.sock) throw new RequisicaoInvalidaErro("WhatsApp desconectado.");
  const data = dataDoPedido(req.body?.data);
  if (req.body?.turno === "madrugada" || req.body?.turno === "tarde") {
    // Listas gerais (ida e volta) da tarde de "data" ou da madrugada seguinte a "data".
    const periodo = req.body.turno === "tarde" ? "ROTA_TARDE" : "ROTA_MADRUGADA";
    const listas = await listasGerais(periodo, execucaoPadrao(periodo, data));
    if (listas.length === 0) throw new RequisicaoInvalidaErro(`Nenhuma rota da ${req.body.turno} cadastrada.`);
    for (const lista of listas) avisos.noChat(gruposDoBot().principal, lista.texto, lista.mencoes);
  } else {
    await botInstance.enviarTextoNoGrupo(await escalaRotativaService.texto(data));
  }
  res.json({ enviado: true });
});

rotas.patch("/motoristas/:id/backup-permanente", ...somenteGestor, async (req: Request, res: Response) => {
  if (typeof req.body?.backupPermanente !== "boolean") throw new RequisicaoInvalidaErro("Informe { \"backupPermanente\": true|false }.");
  const resultado = await AppDataSource.getRepository(Motorista).update({ id: Number(req.params.id) }, { backupPermanente: req.body.backupPermanente });
  if (!resultado.affected) throw new RequisicaoInvalidaErro("Motorista não encontrado.");
  res.json({ id: Number(req.params.id), backupPermanente: req.body.backupPermanente });
});

export default rotas;
