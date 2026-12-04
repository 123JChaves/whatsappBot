import IUsuario from "../interfaces/IUsuario";
import { Motorista } from "../../models/Motorista";

declare global {
    namespace Express {
        interface Request {
            usuario?: Omit<IUsuario, 'senha'>;
            /** Motorista logado no app dos motoristas. */
            motorista?: Motorista;
        }
    }
}