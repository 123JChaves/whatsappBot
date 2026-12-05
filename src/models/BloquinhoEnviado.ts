import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

/** Cada envio do bloquinho de atendimento no privado do motorista (limite de envios por dia). */
@Entity("bloquinho_enviado")
@Index(["motoristaId", "diaDoEnvio"])
export class BloquinhoEnviado {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column()
  motoristaId!: number;

  /** Dia (São Paulo) em que o motorista pediu o envio: "AAAA-MM-DD". */
  @Column({ type: "date" })
  diaDoEnvio!: string;

  @Column()
  rotaId!: number;

  @Column({ type: "date" })
  dataViagem!: string;

  @Column({ type: "enum", enum: ["IDA", "VOLTA"] })
  tipoTurno!: "IDA" | "VOLTA";

  /** Viagem da rota (1 quando a rota não foi dividida). O limite de envios é por viagem. */
  @Column({ type: "int", default: 1 })
  numeroViagem!: number;

  @CreateDateColumn()
  enviadoEm!: Date;
}
