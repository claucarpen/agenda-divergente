// Spec 004, C0 (paso 0, punto 3), C4 y C5: el reloj rechaza sin secreto y los textos dicen lo correcto.
import { describe, expect, test, vi } from 'vitest';
import { correrReloj, secretoValido, type RecordatorioConDestino } from './recordatorios';
import { avisoEventoFechaBorrado, avisoEventoFechaCambio, avisoEventoFechaNuevo, avisoRecordatorio, avisoVencimientos } from './textos-aviso';

const s = (n: number) => ({ endpoint: `https://push.ejemplo.test/${n}`, p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) });
const rec = (extra: Partial<Extract<RecordatorioConDestino, { tipo: 'diez' | 'manana' }>> = {}): RecordatorioConDestino => ({
  tipo: 'diez', titulo: 'Terapia ocupacional', fecha: '2026-11-26', hora: '15:00', lugar: 'Consultorio Rivadavia', suscripciones: [s(1), s(2)], ...extra,
});

describe('el reloj se defiende', () => {
  test('sin header, con uno equivocado o sin CRON_SECRET → 401 y no llama a la base', async () => {
    for (const [header, secreto] of [[null, 'abc'], ['Bearer otro', 'abc'], ['abc', 'abc'], ['Bearer abc', undefined], ['Bearer ', '']] as const) {
      const tomar = vi.fn();
      const r = await correrReloj(header, { secreto, tomar, enviar: vi.fn() });
      expect(r.estado).toBe(401);
      expect(tomar).not.toHaveBeenCalled();
    }
  });

  test('con el secreto correcto pide los recordatorios y manda a cada suscripción', async () => {
    const enviar = vi.fn().mockResolvedValue(undefined);
    const tomar = vi.fn().mockResolvedValue([rec(), rec({ tipo: 'manana', titulo: 'Cumple de Sofi', hora: null, suscripciones: [s(3)] })]);
    const r = await correrReloj('Bearer abc', { secreto: 'abc', tomar, enviar });
    expect(tomar).toHaveBeenCalledWith('abc');
    expect(r).toEqual({ estado: 200, recordatorios: 2, enviados: 3, vencidos: 0 });
    expect(JSON.parse(enviar.mock.calls[0][1])).toEqual({ titulo: 'En 10 minutos', cuerpo: 'Terapia ocupacional, 15:00 · Consultorio Rivadavia', url: '/semana?desde=2026-11-23' });
  });

  test('un error del servicio de push no frena a los demás; 410 cuenta como vencida', async () => {
    const enviar = vi.fn().mockRejectedValueOnce(Object.assign(new Error('gone'), { statusCode: 410 })).mockResolvedValue(undefined);
    const r = await correrReloj('Bearer abc', { secreto: 'abc', tomar: async () => [rec()], enviar });
    expect(r).toEqual({ estado: 200, recordatorios: 1, enviados: 1, vencidos: 1 });
  });

  test('si la base falla → 500, sin lanzar', async () => {
    const r = await correrReloj('Bearer abc', { secreto: 'abc', tomar: async () => { throw new Error('x'); }, enviar: vi.fn() });
    expect(r.estado).toBe(500);
  });

  test('secretoValido compara en tiempo constante y exige el prefijo Bearer', () => {
    expect(secretoValido('Bearer abc', 'abc')).toBe(true);
    expect(secretoValido('Bearer abcd', 'abc')).toBe(false);
  });
});

describe('textos de eventos y recordatorios', () => {
  const cumple = { titulo: 'Cumple de Sofi', fecha: '2026-12-05', hora: '17:00' };
  const acto = { titulo: 'Acto de fin de año', fecha: '2026-12-11', hora: null };

  test('evento nuevo, con hora y de todo el día', () => {
    expect(avisoEventoFechaNuevo(cumple, 'Laura')).toEqual({ titulo: 'Nuevo evento', cuerpo: 'Cumple de Sofi: sáb 5/12 17:00. Lo agregó Laura', url: '/semana?desde=2026-11-30' });
    expect(avisoEventoFechaNuevo(acto, 'Laura').cuerpo).toBe('Acto de fin de año: vie 11/12, todo el día. Lo agregó Laura');
  });

  test('evento cambiado y borrado', () => {
    const a = avisoEventoFechaCambio(cumple, { ...cumple, fecha: '2026-12-06', hora: '16:00' }, 'Claudio');
    expect(a).toEqual({ titulo: 'Cambio en la semana', cuerpo: 'Cumple de Sofi: sáb 5/12 17:00 → dom 6/12 16:00. Lo cambió Claudio', url: '/semana?desde=2026-11-30' });
    expect(avisoEventoFechaCambio(cumple, { ...cumple, titulo: 'Cumple de Sofi (5 años)' }, 'Claudio').cuerpo).toBe('Cumple de Sofi (5 años): sáb 5/12 17:00. Lo cambió Claudio');
    expect(avisoEventoFechaBorrado(cumple, 'Claudio').cuerpo).toBe('Cumple de Sofi (sáb 5/12 17:00) se quitó. Lo quitó Claudio');
  });

  test('recordatorios: 10 minutos antes y el día anterior', () => {
    expect(avisoRecordatorio({ tipo: 'diez', titulo: 'Cumple de Sofi', fecha: '2026-12-05', hora: '17:00', lugar: null }).cuerpo).toBe('Cumple de Sofi, 17:00');
    expect(avisoRecordatorio({ tipo: 'manana', titulo: 'Cumple de Sofi', fecha: '2026-12-05', hora: '17:00', lugar: 'Consultorio' })).toEqual({ titulo: 'Mañana', cuerpo: 'Cumple de Sofi, 17:00', url: '/semana?desde=2026-11-30' });
    expect(avisoRecordatorio({ tipo: 'manana', titulo: 'Acto de fin de año', fecha: '2026-12-11', hora: null, lugar: null }).cuerpo).toBe('Acto de fin de año, todo el día');
  });
});

describe('vencimientos (spec 005, C4)', () => {
  test('1 papel por vencer en N días (con contexto de terapia o sin contexto si es del hijo)', () => {
    expect(avisoVencimientos([{ papel: 'Autorización de obra social', contexto: 'Terapia ocupacional', dias: 30 }])).toEqual({
      titulo: 'Papel por vencer',
      cuerpo: 'Autorización de obra social (Terapia ocupacional) vence en 30 días',
      url: '/papeles',
    });
    expect(avisoVencimientos([{ papel: 'CUD', contexto: null, dias: 90 }])).toEqual({
      titulo: 'Papel por vencer',
      cuerpo: 'CUD vence en 90 días',
      url: '/papeles',
    });
  });

  test('1 papel que vence hoy', () => {
    expect(avisoVencimientos([{ papel: 'Matrícula profesional', contexto: 'Ana Ruiz', dias: 0 }])).toEqual({
      titulo: 'Vence hoy',
      cuerpo: 'Matrícula profesional (Ana Ruiz) vence hoy',
      url: '/papeles',
    });
    expect(avisoVencimientos([{ papel: 'CUD', contexto: null, dias: 0 }])).toEqual({
      titulo: 'Vence hoy',
      cuerpo: 'CUD vence hoy',
      url: '/papeles',
    });
  });

  test('1 papel vencido (dias = -7 y -14): sin contexto del hijo y con nombre del profesional', () => {
    expect(avisoVencimientos([{ papel: 'CUD', contexto: null, dias: -7 }])).toEqual({
      titulo: 'Papel vencido',
      cuerpo: 'CUD venció hace 7 días',
      url: '/papeles',
    });
    expect(avisoVencimientos([{ papel: 'Póliza de mala praxis', contexto: 'Ana Ruiz', dias: -14 }])).toEqual({
      titulo: 'Papel vencido',
      cuerpo: 'Póliza de mala praxis (Ana Ruiz) venció hace 14 días',
      url: '/papeles',
    });
  });

  test('2 y 3+ papeles agrupados: vencidos primero, un solo aviso y URL /papeles', () => {
    const dos = avisoVencimientos([
      { papel: 'CUD', contexto: null, dias: 30 },
      { papel: 'Autorización', contexto: 'Terapia ocupacional', dias: -7 },
    ]);
    expect(dos).toEqual({
      titulo: 'Papeles por vencer',
      cuerpo: '2 papeles para revisar: Autorización (venció hace 7 días) y CUD (en 30 días)',
      url: '/papeles',
    });

    const tres = avisoVencimientos([
      { papel: 'CUD', contexto: null, dias: 30 },
      { papel: 'Matrícula', contexto: 'Ana Ruiz', dias: 0 },
      { papel: 'Autorización', contexto: 'Terapia ocupacional', dias: -14 },
    ]);
    expect(tres).toEqual({
      titulo: 'Papeles por vencer',
      cuerpo: '3 papeles para revisar: Autorización (venció hace 14 días), Matrícula (vence hoy) y 1 más',
      url: '/papeles',
    });
    expect(tres.cuerpo.length).toBeLessThanOrEqual(160);
  });

  test('nombres muy largos se recortan para no pasar de 160 caracteres', () => {
    const a = avisoVencimientos([
      { papel: 'A'.repeat(50), contexto: 'X', dias: -21 },
      { papel: 'B'.repeat(50), contexto: 'Y', dias: 7 },
      { papel: 'C'.repeat(50), contexto: null, dias: 30 },
      { papel: 'D'.repeat(50), contexto: null, dias: 60 },
    ]);
    expect(a.cuerpo.length).toBeLessThanOrEqual(160);
    expect(a.url).toBe('/papeles');
  });

  test('correrReloj despacha tipo vencimientos con un solo push por suscripción', async () => {
    const enviar = vi.fn().mockResolvedValue(undefined);
    const tomar = vi.fn().mockResolvedValue([{
      tipo: 'vencimientos' as const,
      fecha: '2026-12-21',
      items: [
        { papel: 'CUD', contexto: null, dias: 30 },
        { papel: 'Autorización', contexto: 'Terapia ocupacional', dias: -7 },
      ],
      suscripciones: [s(1), s(2)],
    }]);
    const r = await correrReloj('Bearer abc', { secreto: 'abc', tomar, enviar });
    expect(r).toEqual({ estado: 200, recordatorios: 1, enviados: 2, vencidos: 0 });
    expect(JSON.parse(enviar.mock.calls[0][1])).toEqual({
      titulo: 'Papeles por vencer',
      cuerpo: '2 papeles para revisar: Autorización (venció hace 7 días) y CUD (en 30 días)',
      url: '/papeles',
    });
  });
});
