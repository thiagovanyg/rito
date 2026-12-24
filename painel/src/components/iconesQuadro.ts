// O desenho de cada ícone de quadro (a regra de qual vai em qual quadro está em lib/icones-quadro.ts).
import {
  AlarmClock, BadgeDollarSign, Calculator, FilePen, Flag, Filter, FolderOpen, Gavel, HeartHandshake, Inbox, Megaphone, PenLine,
  Radar, Rocket, Send, SquareKanban, Star, Tag, Target, UserPlus, type LucideIcon,
} from 'lucide-react';
import type { IconeQuadro } from '../lib/icones-quadro';

export const DESENHO_DO_QUADRO: Record<IconeQuadro, LucideIcon> = {
  alvo: Target, foguete: Rocket, caneta: PenLine, enviar: Send, radar: Radar, peticao: FilePen, martelo: Gavel, pasta: FolderOpen,
  moeda: BadgeDollarSign, relogio: AlarmClock, bandeira: Flag, funil: Filter, caixa: Inbox, megafone: Megaphone, pessoa: UserPlus,
  estrela: Star, coracao: HeartHandshake, etiqueta: Tag, calculadora: Calculator, quadro: SquareKanban,
};
