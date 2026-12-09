/**
 * Testes de caracterização das regras do bot e da escala.
 * Os valores esperados foram conferidos contra a versão anterior à refatoração
 * (mesmas entradas, mesmas saídas). Se um teste quebrar, o comportamento mudou.
 */
import { montarRelatorioEscala } from "../service/whatsapp/escala/RelatorioEscala";
import { categoriaNaEscalaMae, compararRotasParaEscala, moverApoioParaFimDasRotas } from "../service/whatsapp/escala/RegrasEscala";
import { renumerarPreservandoApoio, SEM_APOIO_FIXO } from "../service/whatsapp/fila/RenumeracaoFila";
import { anoMesDoDiaFuturo, anoMesDoDiaPassado, dataDoDiaDigitado } from "../service/whatsapp/calendario/CalendarioOperacional";
import { linhasDosPassageiros } from "../service/whatsapp/escala/EspelhoTurno";
import { lerPedido } from "../service/corridas/LeituraDoPedido";
import { interpretarMensagem } from "../bot/mensagens/MensagemRecebida";
import { jidDoLid, lidPuro, semCaracteresInvisiveis } from "../utils/whatsapp/IdentificadoresWhatsApp";

const naFila = (nome: string, podeFazerRota = true) => ({ motorista: { nome, podeFazerRota } }) as any;
const filaDeExemplo = () => ["A", "B", "C", "D", "E", "F", "G", "H"].map(n => naFila(n)).concat([naFila("I", false)]);

describe("Relatório da escala publicado no grupo", () => {
  it("dia comum: plantão, apoio, rota e backup", () => {
    const texto = montarRelatorioEscala(filaDeExemplo(),
      { tipoDia: "DIA_COMUM", ehSegundaComum: false, qtdMaxRotas: 6, dataReferencia: new Date(2026, 11, 5) },
      new Date(2026, 11, 3), { qtdTarde: 5, qtdMadrugada: 5 });
    expect(texto).toBe("*Escala do dia 04/12* (DIA COMUM)\n*Execução:* Dia 05/12\n\n*Plantão*\n1 A\n2 B\n3 C\n4 D\n F (Apoio/Plantão)\n\n*Rota*\n5 E\n\n*Backup*\nG\nH\n\n*Escala gerada dia: 03/12*\n");
  });

  it("dia livre: plantão estendido, plantão da madrugada e livres", () => {
    const texto = montarRelatorioEscala(filaDeExemplo(),
      { tipoDia: "DIA_LIVRE", ehSegundaComum: false, qtdMaxRotas: 7, dataReferencia: new Date(2026, 11, 6) },
      new Date(2026, 11, 4), { qtdTarde: 5, qtdMadrugada: 7 });
    expect(texto).toBe("*Escala do dia 05/12* (DIA LIVRE)\n*Execução:* Dia 06/12\n\n*Plantão até o fim das rotas*\n1 A\n2 B\n3 C\n4 D\n5 E\n\n*Plantão das 04h00 às 06h00*\n6 F\n7 G\n\n*Livre*\n8 H\n9 I\n\n*Escala gerada dia: 04/12*\n");
  });
});

describe("Regras da escala", () => {
  it("move quem caiu na vaga do apoio para o fim das rotas", () => {
    expect(moverApoioParaFimDasRotas([1, 2, 3, 4, 5, 6], 2, 4)).toEqual([1, 2, 4, 5, 3, 6]);
    expect(moverApoioParaFimDasRotas([1, 2], 5, 4)).toEqual([1, 2]);
  });

  it("classifica as posições da escala mãe", () => {
    const meta = { tipoDia: "DIA_COMUM" as const, limitePlantao: 4, posicaoDoApoio: 6, qtdMaxRotasValidas: 8 };
    expect([1, 4, 5, 6, 8, 9].map(p => categoriaNaEscalaMae(p, meta))).toEqual(["PLANTAO", "PLANTAO", "ROTA", "APOIO", "ROTA", "BACKUP"]);
    expect(categoriaNaEscalaMae(5, { ...meta, tipoDia: "DIA_LIVRE" })).toBe("LIVRE");
  });

  it("ordena rotas pelo número e deixa as sem número por último", () => {
    const rotas = ["Rota 10", "Extra", "Rota 2", "Apoio", "Rota 1"].map(ordem => ({ ordem }) as any);
    expect(rotas.sort(compararRotasParaEscala).map((r: any) => r.ordem)).toEqual(["Rota 1", "Rota 2", "Rota 10", "Apoio", "Extra"]);
  });
});

describe("Renumeração da fila", () => {
  const fila = () => [1, 2, 3, 4, 5].map(p => ({ posicao: p, posicaoEfetiva: p }));

  it("mantém o apoio congelado ao reordenar", () => {
    const resultado = renumerarPreservandoApoio([fila()[0], fila()[3], fila()[1], fila()[4], fila()[2]], 3);
    expect(resultado.map(i => i.posicaoEfetiva)).toEqual([1, 2, 4, 5, 3]);
  });

  it("sem apoio fixo, numera em sequência", () => {
    expect(renumerarPreservandoApoio(fila().reverse(), SEM_APOIO_FIXO).map(i => i.posicao)).toEqual([1, 2, 3, 4, 5]);
  });
});

describe("Calendário dos comandos", () => {
  const agora = new Date(2026, 11, 3, 10, 0);

  it("consulta: dia futuro pertence ao mês anterior", () => {
    expect(anoMesDoDiaPassado(25, agora)).toEqual({ ano: 2026, mes: 10 });
    expect(anoMesDoDiaPassado(2, agora)).toEqual({ ano: 2026, mes: 11 });
    expect(anoMesDoDiaPassado(5, new Date(2027, 0, 3))).toEqual({ ano: 2026, mes: 11 });
  });

  it("passageiro: dia que já passou pertence ao mês seguinte", () => {
    expect(anoMesDoDiaFuturo(1, agora)).toEqual({ ano: 2027, mes: 0 });
    expect(anoMesDoDiaFuturo(25, agora)).toEqual({ ano: 2026, mes: 11 });
  });

  it("sem dia informado, usa hoje à meia-noite", () => {
    expect(dataDoDiaDigitado(undefined, agora)).toEqual(new Date(2026, 11, 3));
  });
});

describe("Mensagens do WhatsApp", () => {
  it("lê o pedido do passageiro (turno corrigido: SCRUM-72)", () => {
    expect(lerPedido("@solicitacao ida 25")).toEqual({ tipo: "pedido", pedido: { operacao: "CONFIRMAR", dia: 25, tipoTurno: "IDA", horario: null } });
    expect(lerPedido("@cancelar 7")).toMatchObject({ tipo: "formatoInvalido", comando: "@cancelar" });
    expect(lerPedido("bom dia")).toBeNull();
  });

  it("monta as linhas dos passageiros na ordem de embarque", () => {
    const passageiros = [
      { id: 2, nome: "Dayse", ordem_na_rota: 2, endereco: { nome: "Rua B", numero: "809" } },
      { id: 1, nome: "Douglas", ordem_na_rota: 1, endereco: { nome: "Rua A" } },
    ] as any;
    expect(linhasDosPassageiros(passageiros, new Set([2]))).toBe("1️⃣ Douglas - Rua A❌\n2️⃣ Dayse - Rua B, 809✅\n");
  });

  it("descarta mensagens antigas e as respostas do próprio bot", () => {
    const agoraMs = Date.UTC(2026, 11, 3, 13, 0);
    const base = (extra: any) => ({ key: { remoteJid: "g@g.us", participant: "123:4@lid", fromMe: false }, message: { conversation: "@ajuda" }, ...extra });
    expect(interpretarMensagem(base({ messageTimestamp: agoraMs / 1000 - 3600 }), undefined, agoraMs)).toBeNull();
    expect(interpretarMensagem(base({ key: { remoteJid: "g@g.us", fromMe: true }, message: { conversation: "*SOLICITAÇÃO* ok" } }), { id: "1@s.whatsapp.net" }, agoraMs)).toBeNull();
    const ok = interpretarMensagem(base({ messageTimestamp: agoraMs / 1000 }), undefined, agoraMs);
    expect(ok?.autorLid).toBe("123");
    expect(ok?.texto).toBe("@ajuda");
  });

  it("lê o comando em mensagem temporária, editada ou de visualização única", () => {
    const agoraMs = Date.UTC(2026, 11, 5, 23, 0);
    const comTexto = (message: any) => interpretarMensagem({ key: { remoteJid: "g@g.us", participant: "123@lid", fromMe: false }, messageTimestamp: agoraMs / 1000, message } as any, undefined, agoraMs);
    expect(comTexto({ ephemeralMessage: { message: { extendedTextMessage: { text: "@corridas" } } } })?.texto).toBe("@corridas");
    expect(comTexto({ viewOnceMessageV2: { message: { conversation: "@lista_tarde" } } })?.texto).toBe("@lista_tarde");
    expect(comTexto({ ephemeralMessage: { message: { extendedTextMessage: { text: "@x", contextInfo: { mentionedJid: ["9@lid"] } } } } })?.mencoes).toEqual(["9@lid"]);
  });

  it("normaliza identificadores", () => {
    expect(lidPuro("203998179098859:12@lid")).toBe("203998179098859");
    expect(jidDoLid("123")).toBe("123@lid");
    expect(semCaracteresInvisiveis("​@tarde 4﻿")).toBe("@tarde 4");
  });
});

describe("Menção ao próprio número do bot", () => {
  const { definirIdentidadeDoBot } = require("../utils/whatsapp/IdentidadeDoBot");
  const { identificacaoDoMotorista } = require("../service/whatsapp/escala/EspelhoTurno");

  it("o próprio bot é mencionado pelo telefone; os outros, pelo LID", () => {
    definirIdentidadeDoBot({ id: "5544999990000:3@s.whatsapp.net", lid: "224132985807089:3@lid" });
    const mencoes: string[] = [];
    expect(identificacaoDoMotorista({ nome: "Juliano Chaves Baptista", whatsAppLid: "224132985807089" }, mencoes)).toBe("@5544999990000");
    expect(identificacaoDoMotorista({ nome: "Carlos", whatsAppLid: "111" }, mencoes)).toBe("@111");
    expect(mencoes).toEqual(["5544999990000@s.whatsapp.net", "111@lid"]);
    definirIdentidadeDoBot(null);
  });
});

describe("Menção de passageiro e motorista nas respostas", () => {
  const { mencionar } = require("../utils/whatsapp/Mencoes");
  it("LID vira menção; sem LID, menção pelo telefone; sem nenhum, nome em negrito sem @", () => {
    const mencoes: string[] = [];
    expect(mencionar({ nome: "Felipe Pacheco", whatsAppLid: "555" }, mencoes)).toBe("@555");
    expect(mencionar({ nome: "Bia", whatsAppLid: null, telefoneWhatsApp: "44988887777" }, mencoes)).toBe("@5544988887777");
    expect(mencionar({ nome: "Ana Lima", whatsAppLid: null }, mencoes)).toBe("*Ana Lima*");
    expect(mencoes).toEqual(["555@lid", "5544988887777@s.whatsapp.net"]);
  });
});
