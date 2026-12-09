import { diasEntre, distribuirNasRotas, girarFila, reconciliarFila, separarMotoristas, textoDaEscalaRotativa } from "../service/whatsapp/rotativa/RegrasRotativa";
import { ligadoPeloTexto, sistemaPeloNome, textoDoEstado } from "../service/sistemas/SistemasDeEscala";

describe("Escala rotativa — rodízio", () => {
  it("gira uma posição por dia: o 1º vira 2º e o último vira 1º", () => {
    expect(girarFila([1, 2, 3, 4, 5], 1)).toEqual([5, 1, 2, 3, 4]);
    expect(girarFila([1, 2, 3, 4, 5], 2)).toEqual([4, 5, 1, 2, 3]);
  });

  it("volta à ordem original depois de N dias e aceita fila vazia", () => {
    expect(girarFila([1, 2, 3], 3)).toEqual([1, 2, 3]);
    expect(girarFila([1, 2, 3], 7)).toEqual(girarFila([1, 2, 3], 1));
    expect(girarFila([], 4)).toEqual([]);
  });

  it("mantém a ordem de quem continua, tira quem saiu e põe quem entrou no fim", () => {
    expect(reconciliarFila([3, 1, 2], [1, 2, 3, 9])).toEqual([3, 1, 2, 9]);
    expect(reconciliarFila([3, 1, 2], [1, 3])).toEqual([3, 1]);
  });

  it("conta os dias corridos, inclusive na virada do ano", () => {
    expect(diasEntre("2026-12-30", "2027-01-02")).toBe(3);
    expect(diasEntre("2026-12-03", "2026-12-03")).toBe(0);
  });
});

describe("Escala rotativa — distribuição", () => {
  it("as primeiras posições fazem rota, o resto é backup e os permanentes vêm no fim", () => {
    const escala = distribuirNasRotas([10, 11, 12, 13], [99], [101, 102], [201, 202, 203]);
    expect(escala.map(p => [p.posicao, p.motoristaId, p.categoria, p.rotaTardeId, p.rotaMadrugadaId])).toEqual([
      [1, 10, "ROTA", 101, 201],
      [2, 11, "ROTA", 102, 202],
      [3, 12, "ROTA", null, 203],
      [4, 13, "BACKUP", null, null],
      [5, 99, "BACKUP_PERMANENTE", null, null],
    ]);
  });

  it("só entram ativos que podem fazer rota; quem não pode fica fora até do backup permanente", () => {
    const { doRodizio, permanentes } = separarMotoristas([
      { id: 1, ativo: true, podeFazerRota: true },
      { id: 2, ativo: true, podeFazerRota: false },
      { id: 3, ativo: true, podeFazerRota: true, backupPermanente: true },
      { id: 4, ativo: true, podeFazerRota: false, backupPermanente: true },
      { id: 5, ativo: false, podeFazerRota: true },
      { id: 6, ativo: true, podeFazerRota: null },
    ]);
    expect(doRodizio).toEqual([1]);
    expect(permanentes).toEqual([3]);
  });
});

describe("Escala rotativa — texto das 16h00", () => {
  const publicacao = { diaMes: "03/12", diaSemana: "Quinta-feira" };
  const amanha = { diaMes: "04/12", diaSemana: "Sexta-feira" };
  const linhas = [
    { posicao: 1, nome: "Ana", categoria: "ROTA" as const, rotaTarde: "ROTA 1 18h00", rotaMadrugada: "ROTA 8 04h00" },
    { posicao: 2, nome: "Bia", categoria: "BACKUP" as const },
    { posicao: 3, nome: "Caio", categoria: "BACKUP_PERMANENTE" as const },
  ];

  it("tarde e madrugada: mostra as duas execuções e as duas rotas", () => {
    const texto = textoDaEscalaRotativa({ publicacao, execucaoTarde: publicacao, execucaoMadrugada: amanha }, linhas);
    expect(texto).toContain("📅 *Escala rotativa do dia 03/12*\n🌅 *Execução:* Tarde de Quinta-feira (03/12)\n🌌 *Execução:* Madrugada de Sexta-feira (04/12)");
    expect(texto).toContain("*Rota*\n1 Ana\n");
    expect(texto).not.toContain("ROTA 8");
    expect(texto).toContain("*Backup*\n2 Bia");
    expect(texto).toContain("*Backup permanente*\n• Caio");
  });

  it("só madrugada: mostra só a execução da madrugada", () => {
    const texto = textoDaEscalaRotativa({ publicacao, execucaoTarde: null, execucaoMadrugada: amanha }, linhas);
    expect(texto).not.toContain("Tarde de");
    expect(texto).toContain("🌌 *Execução:* Madrugada de Sexta-feira (04/12)");
    expect(texto).toContain("*Rota*\n1 Ana");
  });

  it("só tarde: mostra só a execução da tarde", () => {
    const texto = textoDaEscalaRotativa({ publicacao, execucaoTarde: publicacao, execucaoMadrugada: null }, linhas);
    expect(texto).not.toContain("Madrugada de");
    expect(texto).toContain("🌅 *Execução:* Tarde de Quinta-feira (03/12)");
    expect(texto).toContain("*Rota*\n1 Ana");
  });

  it("sem rotas: não mostra nenhuma execução", () => {
    const texto = textoDaEscalaRotativa({ publicacao, execucaoTarde: null, execucaoMadrugada: null },
      [{ posicao: 1, nome: "Bia", categoria: "BACKUP" }]);
    expect(texto).toBe("📅 *Escala rotativa do dia 03/12*\n\n*Backup*\n1 Bia");
  });
});

describe("Ordem permanente", () => {
  const { filaPelaBase, encaixarNovos } = require("../service/whatsapp/rotativa/RegrasRotativa");
  const base = { dataBase: "2026-12-04", fila: [5, 3, 9, 1] };

  it("no dia base a ordem é exatamente a salva", () => {
    expect(filaPelaBase(base, [1, 3, 5, 9], "2026-12-04").fila).toEqual([5, 3, 9, 1]);
  });

  it("gira uma posição por dia: o 1º vira 2º e o último vira 1º", () => {
    expect(filaPelaBase(base, [1, 3, 5, 9], "2026-12-05").fila).toEqual([1, 5, 3, 9]);
    expect(filaPelaBase(base, [1, 3, 5, 9], "2026-12-08").fila).toEqual([5, 3, 9, 1]);
  });

  it("motorista novo começa no início do backup; quem saiu sai", () => {
    // 2 rotas: posições 1 e 2 fazem rota; o novo (12) vira o 3º, o 1º do backup.
    expect(filaPelaBase(base, [1, 3, 5, 9, 12], "2026-12-04", 2)).toEqual({ fila: [5, 3, 12, 9, 1], novos: [12] });
    expect(filaPelaBase(base, [1, 5, 9], "2026-12-04", 2)).toEqual({ fila: [5, 9, 1], novos: [] });
  });

  it("sem rotas, o novo vai para o começo; com mais rotas que motoristas, vai para o fim", () => {
    expect(encaixarNovos([4, 6], [4, 6, 8], 0).fila).toEqual([8, 4, 6]);
    expect(encaixarNovos([4, 6], [4, 6, 8], 5).fila).toEqual([4, 6, 8]);
  });
});

describe("Liga/desliga dos sistemas", () => {
  it("entende os nomes e os comandos", () => {
    expect(sistemaPeloNome("Joinha")).toBe("JOINHA");
    expect(sistemaPeloNome("rotativa")).toBe("ROTATIVA");
    expect(sistemaPeloNome("outro")).toBeNull();
    expect(ligadoPeloTexto("ligar")).toBe(true);
    expect(ligadoPeloTexto("OFF")).toBe(false);
    expect(ligadoPeloTexto("talvez")).toBeNull();
  });

  it("descreve o estado", () => {
    expect(textoDoEstado({ JOINHA: true, ROTATIVA: false })).toContain("🟢 *Escala por joinhas:* LIGADA\n🔴 *Escala rotativa:* DESLIGADA");
  });
});

describe("Lista geral das rotas", () => {
  const { textoDaLista, execucaoPadrao } = require("../service/whatsapp/lista/ListaGeralDeRotas");
  const passageiros = [
    { id: 1, nome: "Lorena", ordem_na_rota: 1, endereco: { nome: "Rua da Soja", numero: "201" } },
    { id: 2, nome: "Rayssa", ordem_na_rota: 2, endereco: { nome: "Rua Santa Cruz", numero: "1959" } },
  ];
  const rota = { id: 11, ordem: "ROTA 11", nome: "Aeroporto", horario: "04h00", empresas: [{ nome: "Employer" }], passageiros };

  it("uma lista só, sem 'ida' no título, com 🔸/🔹 no lugar do 📌; quem pediu fica ✅", () => {
    const mencoes: string[] = [];
    const marcas = new Map([[2, { pediu: true, observacao: "🔁 Carlos" }]]);
    const texto = textoDaLista("ROTA_MADRUGADA", new Date(2026, 11, 5),
      [{ rota, motorista: { nome: "Juliano", whatsAppLid: "999" }, liberada: false }], marcas, mencoes);
    expect(texto.split("\n")).toEqual([
      "🌌 *Atendimento do turno da madrugada:*",
      "📅 *Execução:* Sábado (05/12/2026)",
      "",
      "🔸EMPLOYER - ROTA 11 - Aeroporto: 04h00/@999",
      "",
      "1️⃣ Lorena - Rua da Soja, 201❌",
      "2️⃣ Rayssa - Rua Santa Cruz, 1959✅ 🔁 Carlos",
    ]);
    expect(mencoes).toEqual(["999@lid"]);
  });

  it("🔸 e 🔹 alternam por empresa; a mesma empresa mantém o ícone; ícone cadastrado vale", () => {
    const comEmpresa = (id: number, ordem: string, empresa: any) => ({ rota: { ...rota, id, ordem, empresas: [empresa] }, motorista: null, liberada: false });
    const gi = { id: 1, nome: "Gi Group" }, employer = { id: 2, nome: "Employer" }, outra = { id: 3, nome: "Outra", icone: "⭐" };
    const linhas = textoDaLista("ROTA_MADRUGADA", new Date(2026, 11, 5),
      [comEmpresa(1, "ROTA 2", gi), comEmpresa(2, "ROTA 3", employer), comEmpresa(3, "ROTA 4", gi), comEmpresa(4, "ROTA 5", outra)], new Map(), [])
      .split("\n").filter((l: string) => l.includes(" - ROTA "));
    expect(linhas.map((l: string) => l.split(" - ")[0])).toEqual(["🔸GI GROUP", "🔹EMPLOYER", "🔸GI GROUP", "⭐OUTRA"]);
  });

  it("desfechos do admin na lista: Central fica ✅ com 🏢, não atendida fica ❌ com 🚫", () => {
    const marcas = new Map([[1, { pediu: true, observacao: "🏢 Central" }], [2, { pediu: false, observacao: "🚫 não atendida" }]]);
    const texto = textoDaLista("ROTA_MADRUGADA", new Date(2026, 11, 5), [{ rota, motorista: null, liberada: false }], marcas, []);
    expect(texto).toContain("1️⃣ Lorena - Rua da Soja, 201✅ 🏢 Central");
    expect(texto).toContain("2️⃣ Rayssa - Rua Santa Cruz, 1959❌ 🚫 não atendida");
  });

  it("rota liberada aparece sem motorista", () => {
    const texto = textoDaLista("ROTA_TARDE", new Date(2026, 11, 4), [{ rota, motorista: null, liberada: true }], new Map(), []);
    expect(texto).toContain("🌅 *Atendimento do turno da tarde:*");
    expect(texto).toContain("04h00/🆓 _(rota liberada)_");
  });

  it("tarde executa hoje; madrugada, amanhã", () => {
    const hoje = new Date(2026, 11, 4);
    expect(execucaoPadrao("ROTA_TARDE", hoje)).toEqual(new Date(2026, 11, 4));
    expect(execucaoPadrao("ROTA_MADRUGADA", hoje)).toEqual(new Date(2026, 11, 5));
  });
});

