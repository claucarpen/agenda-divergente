// Spec 005, C3: reglas de negocio, renovación, aprobación, recordatorios diarios agrupados y seguridad.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { admin, anon, startDb, user, type Db } from './pg';

let db: Db;
const SECRETO = 'secreto-papeles-' + randomUUID();
beforeAll(async () => {
  db = await startDb([
    '001_familias.sql',
    '002_terapias.sql',
    '003_cambios.sql',
    '004_eventos_recordatorios_avatares.sql',
    '005_papeles.sql',
  ]);
  await db.q(admin, "insert into public.config_privada (clave, valor) values ('cron_secret', $1)", [SECRETO]);
});
afterAll(async () => { await db?.stop(); });

const hoyAr = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const masDias = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const en = (fecha: string, hora: string) => `${fecha}T${hora}:00-03:00`;

let n = 0;
async function nuevoUsuario() {
  const id = randomUUID();
  await db.q(admin, 'insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)', [
    id, `p${++n}-${id.slice(0, 8)}@ejemplo.test`, { full_name: `Adulto ${n}` },
  ]);
  return id;
}
const uno = async <T = any>(u: string, sql: string, params: unknown[] = []) =>
  (await db.q(user(u), sql, params)).rows[0] as T;
const p256dh = 'B'.repeat(87);
const authKey = 'a'.repeat(22);

async function familia(nombreHijo = 'MoraSecreta') {
  const adulto = await nuevoUsuario();
  const { fam } = await uno(adulto, "select public.crear_familia('Familia Papeles') as fam");
  const { hijo } = await uno(adulto, 'select public.agregar_hijo($1, $2, null) as hijo', [nombreHijo, 'osde']);
  const { prof } = await uno(adulto, "select public.agregar_profesional('Ana Ruiz', 'terapia_ocupacional', null, true) as prof");
  const { prof: profSinTerapia } = await uno(adulto, "select public.agregar_profesional('Luis Gómez', 'psicopedagogia', null, true) as prof");
  const { t } = await uno(adulto, "select public.agregar_terapia($1, $2, 'terapia_ocupacional', 'consultorio', 'Consultorio', $3) as t", [hijo, prof, hoyAr()]);
  const endpoint = `https://push.ejemplo.test/${randomUUID()}`;
  await uno(adulto, 'select public.guardar_suscripcion($1, $2, $3)', [endpoint, p256dh, authKey]);
  return {
    adulto,
    fam: fam as string,
    hijo: hijo as string,
    prof: prof as string,
    profSinTerapia: profSinTerapia as string,
    terapia: t as string,
    endpoint,
  };
}

const agregarPapel = (
  u: string,
  tipoId: string,
  {
    hijo = null,
    terapia = null,
    profesional = null,
    estado = 'pendiente',
    venceEn = null,
    nombreOtro = null,
    nota = null,
  }: {
    hijo?: string | null;
    terapia?: string | null;
    profesional?: string | null;
    estado?: string;
    venceEn?: string | null;
    nombreOtro?: string | null;
    nota?: string | null;
  },
) =>
  uno(u, 'select public.agregar_papel($1, $2, $3, $4, $5, $6, $7, $8) as p', [
    tipoId, hijo, terapia, profesional, estado, venceEn, nombreOtro, nota,
  ]).then((r) => r.p);

const tomar = async (ahora: string, secreto = SECRETO) =>
  (await db.q(anon, 'select public.tomar_recordatorios($1, $2) as r', [secreto, ahora])).rows[0].r as any[];

const vencDeFamilia = (r: any[], endpoint: string) =>
  r.filter((x) => x.tipo === 'vencimientos' && x.suscripciones.some((s: any) => s.endpoint === endpoint));

describe('catálogo y aislamiento (005·C3)', () => {
  test('tipos_papel devuelve el catálogo completo ordenado con dias_aviso', async () => {
    const f = await familia();
    const { t } = await uno(f.adulto, 'select public.tipos_papel() as t');
    expect(t).toHaveLength(14);
    expect(t.find((x: any) => x.id === 'cud').dias_aviso).toEqual([90, 30, 7, 0]);
    expect(t.find((x: any) => x.id === 'autorizacion').dias_aviso).toEqual([60, 30, 7, 0]);
    expect(t.find((x: any) => x.id === 'otro').dias_aviso).toEqual([30, 7, 0]);
  });

  test('papel y titular de otra familia → ajeno', async () => {
    const a = await familia();
    const b = await familia();
    const p = await agregarPapel(a.adulto, 'cud', { hijo: a.hijo, estado: 'aprobado', venceEn: masDias(hoyAr(), 120) });

    await expect(uno(b.adulto, 'select public.papel($1)', [p.id])).rejects.toThrow('ajeno');
    await expect(uno(b.adulto, "select public.editar_papel($1, 'pendiente', null, null, null)", [p.id])).rejects.toThrow('ajeno');
    await expect(uno(b.adulto, "select public.renovar_papel($1, 'pendiente')", [p.id])).rejects.toThrow('ajeno');
    await expect(uno(b.adulto, 'select public.aprobar_papel($1, $2)', [p.id, masDias(hoyAr(), 180)])).rejects.toThrow('ajeno');
    await expect(uno(b.adulto, 'select public.quitar_papel($1)', [p.id])).rejects.toThrow('ajeno');

    await expect(agregarPapel(b.adulto, 'cud', { hijo: a.hijo })).rejects.toThrow('ajeno');
    await expect(agregarPapel(b.adulto, 'autorizacion', { terapia: a.terapia })).rejects.toThrow('ajeno');
    await expect(agregarPapel(b.adulto, 'matricula', { profesional: a.prof })).rejects.toThrow('ajeno');
  });

  test('titular incompatible con tipo_id, cero o dos titulares → rechazo', async () => {
    const f = await familia();
    await expect(agregarPapel(f.adulto, 'cud', { terapia: f.terapia })).rejects.toThrow('titular_invalido');
    await expect(agregarPapel(f.adulto, 'autorizacion', { hijo: f.hijo })).rejects.toThrow('titular_invalido');
    await expect(agregarPapel(f.adulto, 'matricula', { terapia: f.terapia })).rejects.toThrow('titular_invalido');
    await expect(agregarPapel(f.adulto, 'otro', {})).rejects.toThrow('titular_invalido');
    await expect(agregarPapel(f.adulto, 'otro', { hijo: f.hijo, terapia: f.terapia, nombreOtro: 'X' })).rejects.toThrow('titular_invalido');
  });

  test('otro sin nombre_otro o >50 → rechazo; nota >80 → rechazo', async () => {
    const f = await familia();
    await expect(agregarPapel(f.adulto, 'otro', { hijo: f.hijo, nombreOtro: null })).rejects.toThrow('nombre_otro_invalido');
    await expect(agregarPapel(f.adulto, 'otro', { hijo: f.hijo, nombreOtro: '   ' })).rejects.toThrow('nombre_otro_invalido');
    await expect(agregarPapel(f.adulto, 'otro', { hijo: f.hijo, nombreOtro: 'a'.repeat(51) })).rejects.toThrow('nombre_otro_invalido');
    await expect(agregarPapel(f.adulto, 'cud', { hijo: f.hijo, nota: 'x'.repeat(81) })).rejects.toThrow('nota_invalida');

    const ok = await agregarPapel(f.adulto, 'otro', { hijo: f.hijo, nombreOtro: 'Constancia escolar', nota: 'n'.repeat(80) });
    expect(ok.nombre).toBe('Constancia escolar');
    expect(ok.nota).toHaveLength(80);
  });

  test('agregar_papel y editar_papel exigen vence_en si aprobado + anual/semestral, y permiten fechas pasadas', async () => {
    const f = await familia();
    const hoy = hoyAr();
    const ayer = masDias(hoy, -1);
    const pasado = masDias(hoy, -15);
    const futuro = masDias(hoy, 120);

    // agregar_papel: aprobado + anual/semestral sin fecha → vence_en_requerida
    await expect(agregarPapel(f.adulto, 'autorizacion', { terapia: f.terapia, estado: 'aprobado', venceEn: null })).rejects.toThrow('vence_en_requerida');
    await expect(agregarPapel(f.adulto, 'informe_evolutivo', { terapia: f.terapia, estado: 'aprobado', venceEn: null })).rejects.toThrow('vence_en_requerida');

    // agregar_papel: aprobado + anual con fecha pasada → permitido (estado_vencimiento = 'vencido')
    const anualVencido = await agregarPapel(f.adulto, 'autorizacion', { terapia: f.terapia, estado: 'aprobado', venceEn: ayer });
    expect(anualVencido).toMatchObject({ estado: 'aprobado', vence_en: ayer, estado_vencimiento: 'vencido' });

    // agregar_papel: aprobado + variable/unica_vez sin fecha → permitido
    const varAprob = await agregarPapel(f.adulto, 'cud', { hijo: f.hijo, estado: 'aprobado', venceEn: null });
    expect(varAprob).toMatchObject({ estado: 'aprobado', vence_en: null, estado_vencimiento: 'sin_vencimiento' });
    const unicaAprob = await agregarPapel(f.adulto, 'titulo', { profesional: f.prof, estado: 'aprobado', venceEn: null });
    expect(unicaAprob).toMatchObject({ estado: 'aprobado', vence_en: null, estado_vencimiento: 'sin_vencimiento' });

    // agregar_papel: pendiente/presentado + anual sin fecha → permitido
    const anualPend = await agregarPapel(f.adulto, 'autorizacion', { terapia: f.terapia, estado: 'pendiente', venceEn: null });
    expect(anualPend).toMatchObject({ estado: 'pendiente', vence_en: null, estado_vencimiento: 'sin_vencimiento' });
    const anualPres = await agregarPapel(f.adulto, 'autorizacion', { terapia: f.terapia, estado: 'presentado', venceEn: null });
    expect(anualPres).toMatchObject({ estado: 'presentado', vence_en: null, estado_vencimiento: 'sin_vencimiento' });

    // editar_papel: aprobado + anual/semestral borrando fecha → vence_en_requerida
    const semAprob = await agregarPapel(f.adulto, 'informe_evolutivo', { terapia: f.terapia, estado: 'aprobado', venceEn: futuro });
    await expect(uno(f.adulto, "select public.editar_papel($1, 'aprobado', null, null, null)", [anualVencido.id])).rejects.toThrow('vence_en_requerida');
    await expect(uno(f.adulto, "select public.editar_papel($1, 'aprobado', null, null, null)", [semAprob.id])).rejects.toThrow('vence_en_requerida');

    // editar_papel: aprobado + anual poniendo fecha pasada → permitido (estado_vencimiento = 'vencido')
    const editadoPasado = (await uno(f.adulto, "select public.editar_papel($1, 'aprobado', $2, null, null) as p", [anualVencido.id, pasado])).p;
    expect(editadoPasado).toMatchObject({ estado: 'aprobado', vence_en: pasado, estado_vencimiento: 'vencido' });

    // editar_papel: aprobado + variable/unica_vez borrando fecha → permitido
    const varSinFecha = (await uno(f.adulto, "select public.editar_papel($1, 'aprobado', null, null, null) as p", [varAprob.id])).p;
    expect(varSinFecha).toMatchObject({ estado: 'aprobado', vence_en: null, estado_vencimiento: 'sin_vencimiento' });
    const unicaSinFecha = (await uno(f.adulto, "select public.editar_papel($1, 'aprobado', null, null, null) as p", [unicaAprob.id])).p;
    expect(unicaSinFecha).toMatchObject({ estado: 'aprobado', vence_en: null, estado_vencimiento: 'sin_vencimiento' });
  });
});

describe('renovación, edición y aprobación (005·C3)', () => {
  test('renovar_papel rechaza aprobado y conserva vence_en intacta', async () => {
    const f = await familia();
    const vence = masDias(hoyAr(), 15);
    const p = await agregarPapel(f.adulto, 'autorizacion', { terapia: f.terapia, estado: 'aprobado', venceEn: vence });

    await expect(uno(f.adulto, "select public.renovar_papel($1, 'aprobado')", [p.id])).rejects.toThrow('estado_invalido');

    const r1 = (await uno(f.adulto, "select public.renovar_papel($1, 'pendiente') as p", [p.id])).p;
    expect(r1.estado).toBe('pendiente');
    expect(r1.vence_en).toBe(vence);

    const r2 = (await uno(f.adulto, "select public.renovar_papel($1, 'presentado') as p", [p.id])).p;
    expect(r2.estado).toBe('presentado');
    expect(r2.vence_en).toBe(vence);
  });

  test('editar_papel no salta de pendiente/presentado a aprobado y mantiene aprobado si ya lo está', async () => {
    const f = await familia();
    const pend = await agregarPapel(f.adulto, 'cud', { hijo: f.hijo, estado: 'pendiente' });
    await expect(uno(f.adulto, "select public.editar_papel($1, 'aprobado', null, null, null)", [pend.id])).rejects.toThrow('estado_invalido');

    const pres = (await uno(f.adulto, "select public.editar_papel($1, 'presentado', null, null, 'En trámite') as p", [pend.id])).p;
    expect(pres.estado).toBe('presentado');
    await expect(uno(f.adulto, "select public.editar_papel($1, 'aprobado', null, null, null)", [pres.id])).rejects.toThrow('estado_invalido');

    const aprob = (await uno(f.adulto, 'select public.aprobar_papel($1, $2) as p', [pres.id, masDias(hoyAr(), 100)])).p;
    expect(aprob.estado).toBe('aprobado');

    const editado = (await uno(f.adulto, "select public.editar_papel($1, 'pendiente', $2, null, 'Nota corregida') as p", [aprob.id, masDias(hoyAr(), 100)])).p;
    expect(editado.estado).toBe('aprobado');
    expect(editado.nota).toBe('Nota corregida');
  });

  test('aprobar_papel: fecha obligatoria en anual/semestral, opcional en variable/unica_vez y siempre > hoy', async () => {
    const f = await familia();
    const hoy = hoyAr();
    const manana = masDias(hoy, 1);

    const anual = await agregarPapel(f.adulto, 'autorizacion', { terapia: f.terapia, estado: 'presentado' });
    await expect(uno(f.adulto, 'select public.aprobar_papel($1, null)', [anual.id])).rejects.toThrow('vence_en_requerida');
    await expect(uno(f.adulto, 'select public.aprobar_papel($1, $2)', [anual.id, hoy])).rejects.toThrow('fecha_no_futura');
    await expect(uno(f.adulto, 'select public.aprobar_papel($1, $2)', [anual.id, masDias(hoy, -1)])).rejects.toThrow('fecha_no_futura');
    const anualOk = (await uno(f.adulto, 'select public.aprobar_papel($1, $2) as p', [anual.id, manana])).p;
    expect(anualOk).toMatchObject({ estado: 'aprobado', vence_en: manana });

    const semestral = await agregarPapel(f.adulto, 'informe_evolutivo', { terapia: f.terapia, estado: 'pendiente' });
    await expect(uno(f.adulto, 'select public.aprobar_papel($1, null)', [semestral.id])).rejects.toThrow('vence_en_requerida');
    const semOk = (await uno(f.adulto, 'select public.aprobar_papel($1, $2) as p', [semestral.id, masDias(hoy, 180)])).p;
    expect(semOk.estado).toBe('aprobado');

    const variable = await agregarPapel(f.adulto, 'cud', { hijo: f.hijo, estado: 'presentado', venceEn: hoy });
    await expect(uno(f.adulto, 'select public.aprobar_papel($1, $2)', [variable.id, hoy])).rejects.toThrow('fecha_no_futura');
    const varOk = (await uno(f.adulto, 'select public.aprobar_papel($1, null) as p', [variable.id])).p;
    expect(varOk).toMatchObject({ estado: 'aprobado', vence_en: null, estado_vencimiento: 'sin_vencimiento' });

    const unica = await agregarPapel(f.adulto, 'titulo', { profesional: f.prof, estado: 'pendiente' });
    const unicaOk = (await uno(f.adulto, 'select public.aprobar_papel($1, null) as p', [unica.id])).p;
    expect(unicaOk).toMatchObject({ estado: 'aprobado', vence_en: null, estado_vencimiento: 'sin_vencimiento' });
  });

  test('mis_papeles ordena por urgencia', async () => {
    const f = await familia();
    const hoy = hoyAr();
    await agregarPapel(f.adulto, 'titulo', { profesional: f.prof, estado: 'aprobado' }); // sin_vencimiento aprobado (4)
    await agregarPapel(f.adulto, 'matricula', { profesional: f.prof, estado: 'aprobado', venceEn: masDias(hoy, 200) }); // vigente (3)
    await agregarPapel(f.adulto, 'otro', { hijo: f.hijo, estado: 'pendiente', nombreOtro: 'Pendiente sin fecha' }); // sin_vencimiento pendiente (2)
    await agregarPapel(f.adulto, 'cud', { hijo: f.hijo, estado: 'aprobado', venceEn: masDias(hoy, 10) }); // por_vencer (1)
    await agregarPapel(f.adulto, 'autorizacion', { terapia: f.terapia, estado: 'presentado', venceEn: masDias(hoy, -3) }); // vencido (0)

    const { lista } = await uno(f.adulto, 'select public.mis_papeles() as lista');
    expect(lista.map((x: any) => `${x.tipo_id}:${x.estado_vencimiento}:${x.estado}`)).toEqual([
      'autorizacion:vencido:presentado',
      'cud:por_vencer:aprobado',
      'otro:sin_vencimiento:pendiente',
      'matricula:vigente:aprobado',
      'titulo:sin_vencimiento:aprobado',
    ]);
  });
});

describe('recordatorios diarios de vencimientos (005·C3)', () => {
  test('08:59 AR sin vencimientos; 09:00 AR un solo aviso agrupado; segunda llamada el mismo día vacía', async () => {
    const f = await familia('SofiOculta');
    const dia = masDias(hoyAr(), 20);
    // CUD a 90, autorización a 60, matrícula a 30 respecto de `dia`.
    await agregarPapel(f.adulto, 'cud', { hijo: f.hijo, estado: 'aprobado', venceEn: masDias(dia, 90), nota: 'NotaPrivada1' });
    await agregarPapel(f.adulto, 'autorizacion', { terapia: f.terapia, estado: 'aprobado', venceEn: masDias(dia, 60), nota: 'NotaPrivada2' });
    await agregarPapel(f.adulto, 'matricula', { profesional: f.prof, estado: 'aprobado', venceEn: masDias(dia, 30), nota: 'NotaPrivada3' });

    expect(vencDeFamilia(await tomar(en(dia, '08:59')), f.endpoint)).toHaveLength(0);

    const r = vencDeFamilia(await tomar(en(dia, '09:00')), f.endpoint);
    expect(r).toHaveLength(1);
    expect(r[0].items).toHaveLength(3);
    expect(r[0].items).toEqual([
      { papel: 'Matrícula profesional', contexto: 'Ana Ruiz', dias: 30 },
      { papel: 'Autorización de obra social', contexto: 'Terapia ocupacional', dias: 60 },
      { papel: 'CUD', contexto: null, dias: 90 },
    ]);
    const crudo = JSON.stringify(r);
    expect(crudo).not.toMatch(/SofiOculta|NotaPrivada/);

    // Segunda llamada el mismo día → vacío.
    expect(vencDeFamilia(await tomar(en(dia, '09:01')), f.endpoint)).toHaveLength(0);
    expect(vencDeFamilia(await tomar(en(dia, '18:00')), f.endpoint)).toHaveLength(0);
  });

  test('dispara en los días exactos: CUD 90/30/7/0, autorización 60/30/7/0 y otro 30/7/0', async () => {
    const f = await familia();
    const base = masDias(hoyAr(), 100);
    await agregarPapel(f.adulto, 'cud', { hijo: f.hijo, estado: 'aprobado', venceEn: base });
    await agregarPapel(f.adulto, 'autorizacion', { terapia: f.terapia, estado: 'aprobado', venceEn: base });
    await agregarPapel(f.adulto, 'otro', { hijo: f.hijo, nombreOtro: 'Certificado', estado: 'aprobado', venceEn: base });

    const papelesEn = async (diasAntes: number) => {
      const dia = masDias(base, -diasAntes);
      const r = vencDeFamilia(await tomar(en(dia, '09:00')), f.endpoint);
      return r.length ? r[0].items.map((i: any) => i.papel) : [];
    };

    expect(await papelesEn(91)).toEqual([]);
    expect(await papelesEn(90)).toEqual(['CUD']);
    expect(await papelesEn(61)).toEqual([]);
    expect(await papelesEn(60)).toEqual(['Autorización de obra social']);
    expect(await papelesEn(31)).toEqual([]);
    expect(await papelesEn(30)).toEqual(['Autorización de obra social', 'CUD', 'Certificado']);
    expect(await papelesEn(7)).toEqual(['Autorización de obra social', 'CUD', 'Certificado']);
    expect(await papelesEn(0)).toEqual(['Autorización de obra social', 'CUD', 'Certificado']);
  });

  test('vencido sigue disparando a los 7, 14 y 21 días (no 6 ni 8), incluido en renovación, y deja de disparar al aprobar', async () => {
    const f = await familia();
    const vence = masDias(hoyAr(), 10);
    const p = await agregarPapel(f.adulto, 'cud', { hijo: f.hijo, estado: 'aprobado', venceEn: vence });
    // Inicia renovación (conserva vence_en anterior).
    await uno(f.adulto, "select public.renovar_papel($1, 'presentado')", [p.id]);

    const diasEn = async (offset: number) => {
      const r = vencDeFamilia(await tomar(en(masDias(vence, offset), '09:00')), f.endpoint);
      return r.length ? r[0].items.map((i: any) => i.dias) : [];
    };

    expect(await diasEn(6)).toEqual([]);
    expect(await diasEn(7)).toEqual([-7]);
    expect(await diasEn(8)).toEqual([]);
    expect(await diasEn(14)).toEqual([-14]);
    expect(await diasEn(21)).toEqual([-21]);

    // Aprobar sin fecha (variable) → deja de disparar.
    await uno(f.adulto, 'select public.aprobar_papel($1, null)', [p.id]);
    expect(await diasEn(28)).toEqual([]);

    // Otro papel aprobado con fecha nueva lejana tampoco dispara.
    const aut = await agregarPapel(f.adulto, 'autorizacion', { terapia: f.terapia, estado: 'presentado', venceEn: vence });
    await uno(f.adulto, 'select public.aprobar_papel($1, $2)', [aut.id, masDias(hoyAr(), 300)]);
    expect(await diasEn(35)).toEqual([]);
  });

  test('cambiar dias_aviso en tipos_papel modifica el disparo sin tocar código', async () => {
    const f = await familia();
    const vence = masDias(hoyAr(), 100);
    await db.q(admin, "update public.tipos_papel set dias_aviso = array[45, 7, 0] where id = 'presupuesto'");
    try {
      await agregarPapel(f.adulto, 'presupuesto', { terapia: f.terapia, estado: 'aprobado', venceEn: vence });
      expect(vencDeFamilia(await tomar(en(masDias(vence, -30), '09:00')), f.endpoint)).toHaveLength(0);
      const r = vencDeFamilia(await tomar(en(masDias(vence, -45), '09:00')), f.endpoint);
      expect(r).toHaveLength(1);
      expect(r[0].items).toEqual([{ papel: 'Presupuesto', contexto: 'Terapia ocupacional', dias: 45 }]);
    } finally {
      await db.q(admin, "update public.tipos_papel set dias_aviso = array[30, 7, 0] where id = 'presupuesto'");
    }
  });

  test('terapia terminada no avisa; profesional avisa solo si tiene al menos una terapia activa', async () => {
    const f = await familia();
    const hoy = hoyAr();
    const vence = masDias(hoy, 30);

    // Profesional sin terapias → no avisa.
    await agregarPapel(f.adulto, 'matricula', { profesional: f.profSinTerapia, estado: 'aprobado', venceEn: vence });
    expect(vencDeFamilia(await tomar(en(hoy, '09:00')), f.endpoint)).toHaveLength(0);

    // Papel de terapia activa → avisa; papel de profesional con terapia activa → avisa.
    await agregarPapel(f.adulto, 'autorizacion', { terapia: f.terapia, estado: 'aprobado', venceEn: vence });
    await agregarPapel(f.adulto, 'habilitacion', { profesional: f.prof, estado: 'aprobado', venceEn: vence });

    const rActivo = vencDeFamilia(await tomar(en(hoy, '09:00')), f.endpoint);
    expect(rActivo).toHaveLength(1);
    expect(rActivo[0].items.map((i: any) => i.papel)).toEqual(['Autorización de obra social', 'Habilitación']);

    // Al terminar la única terapia de `prof`, dejan de avisar ambos en el día siguiente (29 -> probamos 7 días antes).
    await uno(f.adulto, 'select public.terminar_terapia($1, $2)', [f.terapia, hoy]);
    expect(vencDeFamilia(await tomar(en(masDias(vence, -7), '09:00')), f.endpoint)).toHaveLength(0);
  });
});

describe('seguridad y movimientos (005·C3)', () => {
  test('anon no lee tipos_papel ni papeles ni ejecuta funciones de familia', async () => {
    await expect(db.q(anon, 'select * from public.tipos_papel')).rejects.toThrow(/permission denied/);
    await expect(db.q(anon, 'select * from public.papeles')).rejects.toThrow(/permission denied/);
    await expect(db.q(anon, 'select public.tipos_papel()')).rejects.toThrow(/permission denied/);
    await expect(db.q(anon, 'select public.mis_papeles()')).rejects.toThrow(/permission denied/);
  });

  test('authenticated no lee tablas ni ejecuta tomar_recordatorios', async () => {
    const f = await familia();
    await expect(db.q(user(f.adulto), 'select * from public.tipos_papel')).rejects.toThrow(/permission denied/);
    await expect(db.q(user(f.adulto), 'select * from public.papeles')).rejects.toThrow(/permission denied/);
    await expect(db.q(user(f.adulto), 'select public.tomar_recordatorios($1)', [SECRETO])).rejects.toThrow(/permission denied/);
  });

  test('movimientos registra los 5 tipos nuevos', async () => {
    const f = await familia();
    const p = await agregarPapel(f.adulto, 'autorizacion', { terapia: f.terapia, estado: 'pendiente', venceEn: masDias(hoyAr(), 10) });
    await uno(f.adulto, "select public.editar_papel($1, 'presentado', $2, null, 'Nota')", [p.id, masDias(hoyAr(), 10)]);
    await uno(f.adulto, "select public.renovar_papel($1, 'pendiente')", [p.id]);
    await uno(f.adulto, 'select public.aprobar_papel($1, $2)', [p.id, masDias(hoyAr(), 365)]);
    await uno(f.adulto, 'select public.quitar_papel($1)', [p.id]);

    const r = await db.q(admin, 'select tipo from public.movimientos where familia_id = $1', [f.fam]);
    const tipos = r.rows.map((x) => x.tipo);
    for (const t of ['agrego_papel', 'edito_papel', 'renovo_papel', 'aprobo_papel', 'quito_papel']) {
      expect(tipos).toContain(t);
    }
  });
});
