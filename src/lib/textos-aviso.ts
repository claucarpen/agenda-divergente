// Textos de los avisos (spec 003). Funciones puras: sin el nombre del hijo ni la nota, que no viajan
// en el aviso ni se ven en la pantalla bloqueada.
import { DIAS, lunesDe } from './fechas';

export type Aviso = { titulo: string; cuerpo: string; url: string };

const DIAS_AVISO = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'];
const diaDe = (iso: string) => ((new Date(`${iso}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
const ddmm = (iso: string) => `${Number(iso.slice(8, 10))}/${Number(iso.slice(5, 7))}`;
// "jue 26/11".
export const fechaAviso = (iso: string) => `${DIAS_AVISO[diaDe(iso) - 1]} ${ddmm(iso)}`;
// "los jueves", "los sábados".
const losDias = (dia: number) => `los ${DIAS[dia - 1].toLowerCase()}${dia <= 5 ? '' : 's'}`;
const semanaDe = (iso: string) => `/semana?desde=${lunesDe(iso)}`;
const TITULO = 'Cambio en la semana';
const firma = (quien: string, verbo = 'cambió') => `Lo ${verbo} ${quien}`;

export function avisoMoverUnaVez(tipo: string, fecha: string, hora: string, nuevaFecha: string, nuevaHora: string, quien: string): Aviso {
  return { titulo: TITULO, cuerpo: `${tipo}: ${fechaAviso(fecha)} ${hora} → ${fechaAviso(nuevaFecha)} ${nuevaHora}. ${firma(quien)}`, url: semanaDe(nuevaFecha) };
}

export function avisoCancelarUnaVez(tipo: string, fecha: string, hora: string, quien: string): Aviso {
  return { titulo: TITULO, cuerpo: `${tipo}: no hay el ${fechaAviso(fecha)} (${hora}). ${firma(quien)}`, url: semanaDe(fecha) };
}

export function avisoPeriodo(tipo: string, desde: string, hasta: string, dia: number, hora: string,
  nuevo: { dia: number; hora: string } | null, quien: string): Aviso {
  const rango = `del ${ddmm(desde)} al ${ddmm(hasta)}`;
  const cuerpo = nuevo
    ? `${tipo}: ${rango} pasa de ${losDias(dia)} ${hora} a ${losDias(nuevo.dia)} ${nuevo.hora}. ${firma(quien)}`
    : `${tipo}: no hay ${losDias(dia)} ${rango}. ${firma(quien)}`;
  return { titulo: TITULO, cuerpo, url: semanaDe(desde) };
}

export function avisoAnular(tipo: string, dia: number, hora: string, desde: string, quien: string): Aviso {
  return { titulo: TITULO, cuerpo: `${tipo}: se deshizo un cambio, vuelve a ${losDias(dia)} ${hora}. ${firma(quien)}`, url: semanaDe(desde) };
}

export function avisoHorario(tipo: string, dia: number, hora: string, agregado: boolean, desde: string, quien: string): Aviso {
  const cuerpo = agregado
    ? `${tipo}: nuevo horario ${losDias(dia)} ${hora}. ${firma(quien, 'cargó')}`
    : `${tipo}: ya no va ${losDias(dia)} ${hora}. ${firma(quien)}`;
  return { titulo: TITULO, cuerpo, url: semanaDe(desde) };
}

export function avisoTerminar(tipo: string, hasta: string, quien: string): Aviso {
  return { titulo: TITULO, cuerpo: `${tipo} termina el ${fechaAviso(hasta)}. ${firma(quien, 'cargó')}`, url: semanaDe(hasta) };
}

export function avisoEvento(titulo: string, dia: number, hora: string, agregado: boolean, hoy: string, quien: string): Aviso {
  const cuerpo = agregado
    ? `Nuevo evento: ${titulo}, ${losDias(dia)} ${hora}. ${firma(quien, 'cargó')}`
    : `Se quitó el evento ${titulo} (${losDias(dia)} ${hora}). ${firma(quien)}`;
  return { titulo: TITULO, cuerpo, url: semanaDe(hoy) };
}

export function avisoPrueba(): Aviso {
  return { titulo: 'Avisos activos', cuerpo: 'Así te van a llegar los cambios de la semana.', url: '/familia' };
}

// Eventos con fecha y recordatorios (spec 004). El título del evento lo escribe la familia y viaja;
// la nota nunca.
export type EventoFecha = { titulo: string; fecha: string; hora: string | null };
const cuandoEvento = (e: EventoFecha) => (e.hora ? `${fechaAviso(e.fecha)} ${e.hora}` : `${fechaAviso(e.fecha)}, todo el día`);

export function avisoEventoFechaNuevo(e: EventoFecha, quien: string): Aviso {
  return { titulo: 'Nuevo evento', cuerpo: `${e.titulo}: ${cuandoEvento(e)}. Lo agregó ${quien}`, url: semanaDe(e.fecha) };
}

export function avisoEventoFechaCambio(previo: EventoFecha, nuevo: EventoFecha, quien: string): Aviso {
  const cuando = cuandoEvento(previo) === cuandoEvento(nuevo) ? cuandoEvento(nuevo) : `${cuandoEvento(previo)} → ${cuandoEvento(nuevo)}`;
  return { titulo: TITULO, cuerpo: `${nuevo.titulo}: ${cuando}. ${firma(quien)}`, url: semanaDe(nuevo.fecha) };
}

export function avisoEventoFechaBorrado(e: EventoFecha, quien: string): Aviso {
  return { titulo: TITULO, cuerpo: `${e.titulo} (${cuandoEvento(e)}) se quitó. Lo quitó ${quien}`, url: semanaDe(e.fecha) };
}

// Papeles y vencimientos (spec 005). Un solo aviso diario agrupado a las 09:00 AR.
// Nunca viajan el nombre del hijo ni la nota.
export type ItemVencimiento = { papel: string; contexto: string | null; dias: number };

const diasTexto = (n: number) => `${n} ${n === 1 ? 'día' : 'días'}`;
const cuandoVenceCorto = (dias: number) =>
  dias < 0 ? `venció hace ${diasTexto(-dias)}` : dias === 0 ? 'vence hoy' : `en ${diasTexto(dias)}`;
const recortar = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);

export function avisoVencimientos(items: ItemVencimiento[]): Aviso {
  const ordenados = [...items].sort((a, b) => a.dias - b.dias || a.papel.localeCompare(b.papel, 'es-AR'));
  if (ordenados.length === 1) {
    const it = ordenados[0];
    const quien = it.contexto ? `${it.papel} (${it.contexto})` : it.papel;
    if (it.dias < 0) return { titulo: 'Papel vencido', cuerpo: `${quien} venció hace ${diasTexto(-it.dias)}`, url: '/papeles' };
    if (it.dias === 0) return { titulo: 'Vence hoy', cuerpo: `${quien} vence hoy`, url: '/papeles' };
    return { titulo: 'Papel por vencer', cuerpo: `${quien} vence en ${diasTexto(it.dias)}`, url: '/papeles' };
  }
  const [primero, segundo] = ordenados;
  const p1 = `${recortar(primero.papel, 32)} (${cuandoVenceCorto(primero.dias)})`;
  const p2 = `${recortar(segundo.papel, 32)} (${cuandoVenceCorto(segundo.dias)})`;
  const extra = ordenados.length - 2;
  const cuerpo = extra > 0
    ? `${ordenados.length} papeles para revisar: ${p1}, ${p2} y ${extra} más`
    : `2 papeles para revisar: ${p1} y ${p2}`;
  return { titulo: 'Papeles por vencer', cuerpo: recortar(cuerpo, 160), url: '/papeles' };
}

export type Recordatorio =
  | { tipo: 'diez' | 'manana'; titulo: string; fecha: string; hora: string | null; lugar: string | null }
  | { tipo: 'vencimientos'; fecha: string; items: ItemVencimiento[] };

export function avisoRecordatorio(r: Recordatorio): Aviso {
  if (r.tipo === 'vencimientos') return avisoVencimientos(r.items);
  const cuando = r.hora ?? 'todo el día';
  const lugar = r.tipo === 'diez' && r.lugar ? ` · ${r.lugar}` : '';
  return { titulo: r.tipo === 'diez' ? 'En 10 minutos' : 'Mañana', cuerpo: `${r.titulo}, ${cuando}${lugar}`, url: semanaDe(r.fecha) };
}
