import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, Unique } from "typeorm";

/**
 * Rota realizada pelo motorista num dia e turno. Normalmente a rota é uma viagem (número 1);
 * se os passageiros pedem horários diferentes, o motorista divide em mais viagens (2, 3...).
 * O valor é registrado por viagem (relatório do motorista).
 */
@Entity("viagem")
@Unique(["motoristaId", "rotaId", "dataViagem", "tipoTurno", "numero"])
@Index(["motoristaId", "dataViagem"])
export class Viagem {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column()
  motoristaId!: number;

  /** Rota dos passageiros (null quando os passageiros não têm rota). */
  @Column({ type: "int", nullable: true })
  rotaId!: number | null;

  @Column({ type: "date" })
  dataViagem!: string;

  @Column({ type: "enum", enum: ["IDA", "VOLTA"] })
  tipoTurno!: "IDA" | "VOLTA";

  @Column({ type: "int", default: 1 })
  numero!: number;

  /** Valor da viagem registrado pelo motorista (R$). */
  @Column({ type: "decimal", precision: 10, scale: 2, nullable: true })
  valor!: string | null;

  @CreateDateColumn()
  criadaEm!: Date;
}
