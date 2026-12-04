import { Column, Entity, PrimaryColumn, UpdateDateColumn } from "typeorm";

/**
 * Ordem permanente da escala rotativa, organizada pelo administrador.
 * A partir de dataBase, cada dia gira a fila uma posição em cima desta ordem.
 * Linha única (id = 1).
 */
@Entity("escala_rotativa_base")
export class EscalaRotativaBase {
  @PrimaryColumn()
  id!: number;

  /** Dia de publicação em que a ordem vale exatamente como foi salva ("AAAA-MM-DD"). */
  @Column({ type: "date" })
  dataBase!: string;

  /** Ids dos motoristas do rodízio, na ordem (sem os de backup permanente). */
  @Column({ type: "simple-json" })
  fila!: number[];

  @UpdateDateColumn({ type: "timestamp" })
  atualizadaEm!: Date;
}
