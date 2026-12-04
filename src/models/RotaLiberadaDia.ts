import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, Unique, UpdateDateColumn } from "typeorm";
import { Rota } from "./Rota";
import { Motorista } from "./Motorista";

/**
 * Rota que o motorista responsável liberou num dia e turno (split da rota toda).
 *  - LIBERADA: os pedidos ficam disponíveis e não vão para quem liberou;
 *  - ASSUMIDA: outro motorista assumiu; os pedidos (os que esperavam e os novos) vão para ele.
 */
@Entity("rota_liberada_dia")
@Unique(["rotaId", "dataViagem", "tipoTurno"])
export class RotaLiberadaDia {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column()
  rotaId!: number;

  @ManyToOne(() => Rota, { onDelete: "CASCADE" })
  @JoinColumn({ name: "rotaId" })
  rota!: Rota;

  @Column({ type: "date" })
  dataViagem!: string;

  @Column({ type: "enum", enum: ["IDA", "VOLTA"] })
  tipoTurno!: "IDA" | "VOLTA";

  @Column({ type: "enum", enum: ["LIBERADA", "ASSUMIDA"], default: "LIBERADA" })
  situacao!: "LIBERADA" | "ASSUMIDA";

  /** Quem liberou (null quando foi o admin). */
  @Column({ type: "int", nullable: true })
  liberadaPorId!: number | null;

  @Column({ type: "int", nullable: true })
  assumidaPorId!: number | null;

  @ManyToOne(() => Motorista, { nullable: true, onDelete: "SET NULL" })
  @JoinColumn({ name: "assumidaPorId" })
  assumidaPor!: Motorista | null;

  @CreateDateColumn()
  criadaEm!: Date;

  @UpdateDateColumn()
  atualizadaEm!: Date;
}
