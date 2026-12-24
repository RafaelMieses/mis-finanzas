/* ===== CONFIGURACIÓN Y GUARDADO DE DATOS ===== */

// Agrega o quita categorías aquí. esencial: false = se puede recortar.
const CATEGORIAS_GASTO = [
  { nombre: 'Comida y supermercado', esencial: true },
  { nombre: 'Vivienda', esencial: true },
  { nombre: 'Servicios (luz, agua, internet)', esencial: true },
  { nombre: 'Transporte y gasolina', esencial: true },
  { nombre: 'Salud', esencial: true },
  { nombre: 'Educación', esencial: true },
  { nombre: 'Deudas y préstamos', esencial: true },
  { nombre: 'Comer fuera y delivery', esencial: false },
  { nombre: 'Entretenimiento', esencial: false },
  { nombre: 'Suscripciones', esencial: false },
  { nombre: 'Ropa y compras', esencial: false },
  { nombre: 'Otros', esencial: false },
];
const CATEGORIAS_INGRESO = ['Salario', 'Trabajo extra', 'Negocio', 'Otros'];
const PRIORIDADES = { 1: 'Imprescindible', 2: 'Importante', 3: 'Puede esperar' };

function datosVacios() {
  return {
    ajustes: { tasaUSD: 60, actualizacionTasaUSD: true, fechaTasaUSD: '', tema: 'sistema' },
    movimientos: [],  // {id, tipo:'ingreso'|'gasto', monto, moneda, categoria, nota, fecha}
    metas: [],        // {id, nombre, precio, moneda, prioridad, inicio, fecha, frecuencia, aportes:[{id, monto, fecha}]}
    pagos: [],        // {id, tipo:'pago'|'deuda'|'porcobrar', nombre, monto, moneda, fecha, repite, pagado}
    gastosMensuales: [], // {id, nombre, monto, moneda, categoria, cuotasTotales, cuotasPagadas, proximoPago, fechaBase, indicePago, activo}
    presupuestos: {}, // { categoria: límite mensual en RD$ }
  };
}

function esRegistro(valor) {
  return valor !== null && typeof valor === 'object' && !Array.isArray(valor);
}

function esFechaISO(valor) {
  return typeof valor === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(valor) &&
    !Number.isNaN(Date.parse(`${valor}T00:00:00Z`)) &&
    new Date(`${valor}T00:00:00Z`).toISOString().slice(0, 10) === valor;
}

function esTexto(valor, max = 10_000_000) {
  return typeof valor === 'string' && valor.length > 0 && valor.length <= max;
}

function esId(valor) {
  return typeof valor === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(valor);
}

function esMonto(valor) {
  return typeof valor === 'number' && Number.isFinite(valor) && valor > 0 && valor <= 999999999999.99 &&
    Math.abs(valor * 100 - Math.round(valor * 100)) < 1e-8;
}

function validarDatos(entrada) {
  if (!esRegistro(entrada) || !esRegistro(entrada.ajustes) ||
      !Array.isArray(entrada.movimientos) || !Array.isArray(entrada.metas) ||
      !Array.isArray(entrada.pagos) ||
      (entrada.gastosMensuales !== undefined && !Array.isArray(entrada.gastosMensuales)) ||
      (entrada.presupuestos !== undefined && !esRegistro(entrada.presupuestos))) return false;
  const listas = [entrada.movimientos, entrada.metas, entrada.pagos, entrada.gastosMensuales || []];
  if (listas[0].length > 50000 || listas.slice(1).some((lista) => lista.length > 10000)) return false;
  if (listas.some((lista) => {
    const ids = lista.map((x) => x && x.id);
    return ids.some((id) => !esId(id)) || new Set(ids).size !== ids.length;
  })) return false;
  const monedaValida = (x) => x === 'DOP' || x === 'USD';
  if (!Number.isFinite(entrada.ajustes.tasaUSD) || entrada.ajustes.tasaUSD <= 0 || entrada.ajustes.tasaUSD > 99999999.999999 ||
      (entrada.ajustes.actualizacionTasaUSD !== undefined && typeof entrada.ajustes.actualizacionTasaUSD !== 'boolean') ||
      (entrada.ajustes.fechaTasaUSD !== undefined && entrada.ajustes.fechaTasaUSD !== '' &&
        !esFechaISO(entrada.ajustes.fechaTasaUSD)) ||
      (entrada.ajustes.tema !== undefined && !['sistema', 'claro', 'oscuro'].includes(entrada.ajustes.tema))) return false;
  if (!entrada.movimientos.every((x) => esRegistro(x) && esId(x.id) &&
      ['ingreso', 'gasto'].includes(x.tipo) && esMonto(x.monto) && monedaValida(x.moneda) &&
      esTexto(x.categoria) && (x.nota === undefined || typeof x.nota === 'string') && esFechaISO(x.fecha))) return false;
  if (!entrada.metas.every((x) => esRegistro(x) && esId(x.id) && esTexto(x.nombre) && esMonto(x.precio) &&
      monedaValida(x.moneda) && [1, 2, 3].includes(x.prioridad) && esFechaISO(x.inicio) &&
      esFechaISO(x.fecha) && ['semana', 'mes'].includes(x.frecuencia) && Array.isArray(x.aportes) && x.aportes.length <= 10000 &&
      x.aportes.every((a) => esRegistro(a) && esId(a.id) && esMonto(a.monto) && esFechaISO(a.fecha)))) return false;
  if (!entrada.pagos.every((x) => esRegistro(x) && esId(x.id) &&
      ['pago', 'deuda', 'porcobrar'].includes(x.tipo) && esTexto(x.nombre) && esMonto(x.monto) &&
      monedaValida(x.moneda) && esFechaISO(x.fecha) && typeof x.repite === 'boolean' &&
      typeof x.pagado === 'boolean' && (x.base === undefined || esFechaISO(x.base)) &&
      (x.n === undefined || (Number.isInteger(x.n) && x.n >= 0)))) return false;
  if (!(entrada.gastosMensuales || []).every((x) => esRegistro(x) && esId(x.id) && esTexto(x.nombre) &&
      esMonto(x.monto) && monedaValida(x.moneda) && esTexto(x.categoria) &&
      Number.isInteger(x.cuotasTotales) && x.cuotasTotales >= 0 &&
      Number.isInteger(x.cuotasPagadas) && x.cuotasPagadas >= 0 &&
      x.cuotasTotales <= 10000 && x.cuotasPagadas <= 10000 &&
      (x.cuotasTotales === 0 || x.cuotasPagadas <= x.cuotasTotales) &&
      esFechaISO(x.proximoPago) && esFechaISO(x.fechaBase) &&
      Number.isInteger(x.indicePago) && x.indicePago >= 0 && typeof x.activo === 'boolean' &&
      !(x.cuotasTotales > 0 && x.cuotasPagadas === x.cuotasTotales && x.activo))) return false;
  return Object.entries(entrada.presupuestos || {}).every(([categoria, limite]) =>
    esTexto(categoria) && !['__proto__', 'prototype', 'constructor'].includes(categoria) && esMonto(limite));
}

function cargarDatos() {
  if (!window.financeInitialData || !validarDatos(window.financeInitialData)) {
    throw new Error('No se pudieron cargar los datos financieros autenticados.');
  }
  return window.financeInitialData;
}

async function guardarDatos(datos) {
  const respuesta = await fetch('/api/data', {
    method: 'PUT',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({ ...datos, revision: window.financeRevision }),
  });
  const resultado = await respuesta.json();
  if (!respuesta.ok) {
    const error = new Error(resultado.error || 'No se pudieron guardar los cambios.');
    error.status = respuesta.status;
    throw error;
  }
  window.financeRevision = resultado.revision;
  window.financeInitialData = { ...datos, revision: resultado.revision };
}

const nuevoId = () => crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
