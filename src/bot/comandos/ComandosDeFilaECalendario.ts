import { ILike } from "typeorm";
import { AppDataSource } from "../../data-source";
import { Motorista } from "../../models/Motorista";
import { dataDoDiaDigitado, diaMes } from "../../service/whatsapp/calendario/CalendarioOperacional";
import { ComandoAdmin, diaNoFimDoComando } from "./ComandoAdmin";

// ---------------- calendário ----------------

/** @tipo_dia DD/MM/AAAA DIA_LIVRE|DIA_COMUM */
export async function definirTipoDoDia({ ctx, partes, parametro, responder }: ComandoAdmin): Promise<void> {
  const tipo = partes[2];
  if (!parametro || !tipo) {
    await responder("ERRO", "❌ Use: `@tipo_dia DD/MM/AAAA DIA_LIVRE`.");
    return;
  }
  try {
    await ctx.escalaService.definirTipoDiaManual(parametro, tipo as "DIA_LIVRE" | "DIA_COMUM");
    await responder("CONFIGURAÇÃO", `✅ Tipo_Dia configurado.`);
  } catch (erro: unknown) {
    await responder("ERRO", (erro as Error).message);
  }
}

/** @limpar_dia DD/MM/AAAA */
export async function limparTipoDoDia({ ctx, parametro, responder }: ComandoAdmin): Promise<void> {
  if (!parametro) {
    await responder("ERRO", "❌ Informe a data: `@limpar_dia DD/MM/AAAA`.");
    return;
  }
  await ctx.escalaService.removerTipoDiaManual(parametro);
  await responder("CONFIGURAÇÃO", `✅ Marcação removida.`);
}

/** @listar_feriados */
export async function listarDiasMarcados({ ctx, responder }: ComandoAdmin): Promise<void> {
  await responder("📅 FERIADOS", await ctx.escalaService.listarDiasManuais());
}

// ---------------- fila da escala ----------------

/** @add @Motorista [dia]  ou  @add Nome [dia] — coloca no fim da fila. */
export async function adicionarNaFila({ ctx, texto, lidMencionado, responder }: ComandoAdmin): Promise<void> {
  try {
    const dataDaLista = dataDoDiaDigitado(diaNoFimDoComando(texto));

    if (lidMencionado) {
      await ctx.registroService.adicionarMotoristaManualmente(lidMencionado, dataDaLista, ctx.socket()!);
      await responder("SUCESSO", `✅ Adicionado no fim da fila da escala por menção.`);
      return;
    }

    const nomeBuscado = texto.replace(/@add\s+/i, "").replace(/\s+\d+$/, "").trim();
    if (!nomeBuscado) {
      await responder("ERRO", `❌ Marque um usuário ou digite o nome: \`@add Nome [dia]\``);
      return;
    }

    const motorista = await AppDataSource.getRepository(Motorista).findOne({
      where: { nome: ILike(`%${nomeBuscado}%`), ativo: true },
    });
    if (!motorista) {
      await responder("AVISO", `❌ Motorista não encontrado por nome ou menção.`);
      return;
    }

    await ctx.registroService.adicionarMotoristaManualmente(motorista.whatsAppLid || "", dataDaLista, ctx.socket()!);
    await responder("SUCESSO", `✅ Adicionado motorista: *${motorista.nome}*.`);
  } catch (erro: any) {
    console.error(`[ERRO @add]:`, erro);
    await responder("ERRO", `❌ Falha ao adicionar: ${erro.message}`);
  }
}

/** @inserir @Motorista posição X [dia] */
export async function inserirNaPosicao({ ctx, texto, lidMencionado, responder }: ComandoAdmin): Promise<void> {
  const [, depoisDePosicao] = texto.split(" posição ");
  if (!lidMencionado || depoisDePosicao === undefined) {
    await responder("ERRO", "❌ Mencione o motorista. Uso: `@inserir @Contato posição X [dia]`");
    return;
  }

  const numeros = depoisDePosicao.trim().match(/^(\d+)(?:\s+(\d+))?$/);
  if (!numeros) {
    await responder("ERRO", "❌ Formato inválido. Use: `@inserir @Contato posição X [dia]`");
    return;
  }

  const posicao = parseInt(numeros[1], 10);
  const dia = numeros[2] ? parseInt(numeros[2], 10) : undefined;
  try {
    const dataDaLista = dataDoDiaDigitado(dia);
    await ctx.registroService.inserirEmPosicaoEspecifica(lidMencionado, dataDaLista, posicao);
    await responder("SUCESSO", `✅ Inserido na posição ${posicao} da lista do dia ${diaMes(dataDaLista)}.`);
  } catch (erro: any) {
    await responder("ERRO", `❌ ${erro.message}`);
  }
}

/** @remover @Motorista [dia] */
export async function removerDaFila({ ctx, texto, lidMencionado, responder }: ComandoAdmin): Promise<void> {
  if (!lidMencionado) {
    await responder("ERRO", "❌ Identificação ausente. Por favor, marque o motorista.");
    return;
  }
  try {
    const dataDaLista = dataDoDiaDigitado(diaNoFimDoComando(texto));
    await ctx.registroService.removerMotoristaDaLista(lidMencionado, dataDaLista);
    await responder("SUCESSO", `✅ Removido com sucesso da lista do dia ${diaMes(dataDaLista)}.`);
  } catch (erro: unknown) {
    await responder("ERRO", `❌ ${(erro as Error).message}`);
  }
}
