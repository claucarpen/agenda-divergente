// Formas que devuelven las funciones de `005_papeles.sql` y helpers de la interfaz.
export type TitularTipo = 'hijo' | 'terapia' | 'profesional';
export type TitularRegla = TitularTipo | 'cualquiera';
export type RitmoPapel = 'unica_vez' | 'anual' | 'semestral' | 'variable';
export type EstadoGestion = 'pendiente' | 'presentado' | 'aprobado';
export type EstadoVencimiento = 'vencido' | 'por_vencer' | 'vigente' | 'sin_vencimiento';

export type TipoPapel = {
  id: string;
  nombre: string;
  titular: TitularRegla;
  ritmo: RitmoPapel;
  dias_aviso: number[];
  orden: number;
};

export type Papel = {
  id: string;
  tipo_id: string;
  tipo: string;
  nombre: string;
  nombre_otro: string | null;
  ritmo: RitmoPapel;
  dias_aviso: number[];
  titular_tipo: TitularTipo;
  hijo_id: string | null;
  terapia_id: string | null;
  profesional_id: string | null;
  titular: string;
  titular_detalle: string | null;
  terapia_estado: 'activa' | 'terminada' | null;
  estado: EstadoGestion;
  vence_en: string | null;
  estado_vencimiento: EstadoVencimiento;
  dias_restantes: number | null;
  nota: string | null;
  actualizado_por: string | null;
  actualizado_en: string;
};

export const ESTADOS_GESTION: { id: EstadoGestion; nombre: string }[] = [
  { id: 'pendiente', nombre: 'Pendiente' },
  { id: 'presentado', nombre: 'Presentado' },
  { id: 'aprobado', nombre: 'Aprobado' },
];

export const nombreEstadoGestion = (e: EstadoGestion) =>
  ESTADOS_GESTION.find((x) => x.id === e)?.nombre ?? e;

export const requiereVenceAlAprobar = (ritmo: RitmoPapel) =>
  ritmo === 'anual' || ritmo === 'semestral';

export const FILTROS_TITULAR: { id: 'todos' | TitularTipo; nombre: string }[] = [
  { id: 'todos', nombre: 'Todos' },
  { id: 'hijo', nombre: 'Hijo' },
  { id: 'terapia', nombre: 'Terapias' },
  { id: 'profesional', nombre: 'Profesionales' },
];

export function filtroTitularValido(raw: string | null): 'todos' | TitularTipo {
  if (raw === 'hijo' || raw === 'terapia' || raw === 'profesional') return raw;
  return 'todos';
}

export function filtrarPapeles(papeles: Papel[], filtro: 'todos' | TitularTipo): Papel[] {
  return filtro === 'todos' ? papeles : papeles.filter((p) => p.titular_tipo === filtro);
}

export function faltaFecha(p: Pick<Papel, 'estado_vencimiento' | 'ritmo' | 'estado'>): boolean {
  return (
    p.estado_vencimiento === 'sin_vencimiento' &&
    requiereVenceAlAprobar(p.ritmo) &&
    (p.estado === 'pendiente' || p.estado === 'presentado')
  );
}

export function textoVencimiento(p: Pick<Papel, 'estado_vencimiento' | 'dias_restantes' | 'ritmo' | 'estado'>): string {
  if (p.estado_vencimiento === 'sin_vencimiento') return faltaFecha(p) ? 'Falta la fecha' : 'Sin vencimiento';
  if (p.estado_vencimiento === 'vigente') return 'Vigente';
  if (p.estado_vencimiento === 'vencido') {
    if (p.dias_restantes === null) return 'Vencido';
    const dias = Math.abs(p.dias_restantes);
    return dias === 1 ? 'Vencido · hace 1 día' : `Vencido · hace ${dias} días`;
  }
  if (p.dias_restantes === 0) return 'Vence hoy';
  if (p.dias_restantes === 1) return 'Por vencer · en 1 día';
  if (p.dias_restantes !== null) return `Por vencer · en ${p.dias_restantes} días`;
  return 'Por vencer';
}

export function textoTitularLinea(p: Pick<Papel, 'titular_tipo' | 'titular' | 'titular_detalle' | 'terapia_estado'>): string {
  const base = p.titular_detalle ? `${p.titular} · ${p.titular_detalle}` : p.titular;
  if (p.titular_tipo === 'terapia' && p.terapia_estado === 'terminada') return `${base} · Terapia terminada`;
  return base;
}

export function textoTitularTipo(t: TitularRegla): string {
  if (t === 'hijo') return 'Del hijo';
  if (t === 'terapia') return 'De una terapia';
  if (t === 'profesional') return 'De un profesional';
  return 'Hijo, terapia o profesional';
}
