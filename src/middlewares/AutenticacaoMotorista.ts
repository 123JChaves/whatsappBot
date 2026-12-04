import { NextFunction, Request, Response } from "express";
import { AppDataSource } from "../data-source";
import { Motorista } from "../models/Motorista";
import { lerToken } from "../service/appMotorista/AcessoDoMotorista";

/** Rotas do app dos motoristas: exige o token do motorista (não o do admin). */
export async function autenticarMotorista(req: Request, res: Response, next: NextFunction) {
  const [, token] = (req.headers.authorization || "").split(" ");
  if (!token) return res.status(401).json({ erro: "Faça login no app dos motoristas." });
  try {
    const { motoristaId } = lerToken(token);
    const motorista = await AppDataSource.getRepository(Motorista).findOneBy({ id: motoristaId });
    if (!motorista || !motorista.ativo) return res.status(401).json({ erro: "Motorista inativo ou não encontrado." });
    req.motorista = motorista;
    return next();
  } catch {
    return res.status(401).json({ erro: "Sessão expirada. Faça login de novo." });
  }
}
