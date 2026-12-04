import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from "typeorm";
import { Motorista } from "./Motorista";
import { Rota } from "./Rota";

export type CategoriaRotativa = "ROTA" | "BACKUP" | "BACKUP_PERMANENTE";

/**
 * Escala rotativa de um dia: posição de cada motorista e a rota que ele faz.
 * Cada dia guarda a sua "foto"; o dia seguinte é a mesma fila girada uma posição.
 */
@Entity("escala_rotativa_dia")
@Index(["data", "motoristaId"], { unique: true })
export class EscalaRotativaDia {
    @PrimaryGeneratedColumn()
    id!: number;

    /** Dia da escala, "AAAA-MM-DD". */
    @Column({ type: "date" })
    data!: string;

    @Column()
    posicao!: number;

    @Column({ type: "enum", enum: ["ROTA", "BACKUP", "BACKUP_PERMANENTE"] })
    categoria!: CategoriaRotativa;

    @Column()
    motoristaId!: number;

    @ManyToOne(() => Motorista, { onDelete: "CASCADE" })
    @JoinColumn({ name: "motoristaId" })
    motorista!: Motorista;

    @Column({ type: "int", nullable: true })
    rotaTardeId!: number | null;

    @ManyToOne(() => Rota, { nullable: true, onDelete: "SET NULL" })
    @JoinColumn({ name: "rotaTardeId" })
    rotaTarde!: Rota | null;

    @Column({ type: "int", nullable: true })
    rotaMadrugadaId!: number | null;

    @ManyToOne(() => Rota, { nullable: true, onDelete: "SET NULL" })
    @JoinColumn({ name: "rotaMadrugadaId" })
    rotaMadrugada!: Rota | null;
}
