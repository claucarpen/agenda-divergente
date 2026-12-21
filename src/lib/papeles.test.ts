// Spec 005: helpers de vencimiento y falta de fecha en papeles.
import { describe, expect, test } from 'vitest';
import { faltaFecha, textoVencimiento } from './papeles';

describe('faltaFecha y textoVencimiento', () => {
  test('anual y semestral pendientes/presentados sin fecha marcan "Falta la fecha"', () => {
    for (const ritmo of ['anual', 'semestral'] as const) {
      for (const estado of ['pendiente', 'presentado'] as const) {
        const p = { estado_vencimiento: 'sin_vencimiento' as const, dias_restantes: null, ritmo, estado };
        expect(faltaFecha(p)).toBe(true);
        expect(textoVencimiento(p)).toBe('Falta la fecha');
      }
    }
  });

  test('variable y unica_vez sin fecha (o aprobado sin fecha) muestran "Sin vencimiento"', () => {
    for (const ritmo of ['variable', 'unica_vez'] as const) {
      for (const estado of ['pendiente', 'presentado', 'aprobado'] as const) {
        const p = { estado_vencimiento: 'sin_vencimiento' as const, dias_restantes: null, ritmo, estado };
        expect(faltaFecha(p)).toBe(false);
        expect(textoVencimiento(p)).toBe('Sin vencimiento');
      }
    }
    const aprobadoAnualSinFecha = { estado_vencimiento: 'sin_vencimiento' as const, dias_restantes: null, ritmo: 'anual' as const, estado: 'aprobado' as const };
    expect(faltaFecha(aprobadoAnualSinFecha)).toBe(false);
    expect(textoVencimiento(aprobadoAnualSinFecha)).toBe('Sin vencimiento');
  });

  test('vencido, por vencer, vence hoy y vigente', () => {
    expect(textoVencimiento({ estado_vencimiento: 'vencido', dias_restantes: -1, ritmo: 'anual', estado: 'aprobado' })).toBe('Vencido · hace 1 día');
    expect(textoVencimiento({ estado_vencimiento: 'vencido', dias_restantes: -7, ritmo: 'anual', estado: 'presentado' })).toBe('Vencido · hace 7 días');
    expect(textoVencimiento({ estado_vencimiento: 'por_vencer', dias_restantes: 0, ritmo: 'variable', estado: 'aprobado' })).toBe('Vence hoy');
    expect(textoVencimiento({ estado_vencimiento: 'por_vencer', dias_restantes: 1, ritmo: 'anual', estado: 'aprobado' })).toBe('Por vencer · en 1 día');
    expect(textoVencimiento({ estado_vencimiento: 'por_vencer', dias_restantes: 18, ritmo: 'variable', estado: 'aprobado' })).toBe('Por vencer · en 18 días');
    expect(textoVencimiento({ estado_vencimiento: 'vigente', dias_restantes: 180, ritmo: 'anual', estado: 'aprobado' })).toBe('Vigente');
  });
});
