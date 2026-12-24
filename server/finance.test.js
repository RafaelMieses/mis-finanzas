const test = require('node:test');
const assert = require('node:assert/strict');
const { dataSchema, dateSchema, movementSchema } = require('./finance');

const emptySnapshot = () => ({
  revision: 0,
  ajustes: { tasaUSD: 60 },
  movimientos: [],
  metas: [],
  pagos: [],
  gastosMensuales: [],
  presupuestos: {},
});

test('date validation rejects calendar dates that do not exist', () => {
  assert.equal(dateSchema.safeParse('2024-02-29').success, true);
  assert.equal(dateSchema.safeParse('2025-02-29').success, false);
  assert.equal(dateSchema.safeParse('2025-13-01').success, false);
});

test('movement validation enforces storage precision and category boundaries', () => {
  const valid = { tipo: 'gasto', monto: 120.5, moneda: 'DOP', categoria: 'Vivienda', fecha: '2025-06-01' };
  assert.equal(movementSchema.safeParse(valid).success, true);
  assert.equal(movementSchema.safeParse({ ...valid, monto: 1000000000000 }).success, false);
  assert.equal(movementSchema.safeParse({ ...valid, monto: 1.999 }).success, false);
  assert.equal(movementSchema.safeParse({ ...valid, fecha: '2025-06-31' }).success, false);
});

test('snapshot rejects invalid installment states before database writes', () => {
  const snapshot = emptySnapshot();
  snapshot.gastosMensuales = [{
    id: 'rent-1', nombre: 'Servicio', monto: 1000, moneda: 'DOP', categoria: 'Vivienda',
    cuotasTotales: 3, cuotasPagadas: 3, proximoPago: '2025-06-01', fechaBase: '2025-06-01',
    indicePago: 3, activo: true,
  }];
  assert.equal(dataSchema.safeParse(snapshot).success, false);
});

test('snapshot rejects duplicate records and unsafe budget keys', () => {
  const duplicate = emptySnapshot();
  const movement = { id: 'same-id', tipo: 'gasto', monto: 100, moneda: 'DOP', categoria: 'Vivienda', fecha: '2025-06-01' };
  duplicate.movimientos = [movement, movement];
  assert.equal(dataSchema.safeParse(duplicate).success, false);

  const unsafe = emptySnapshot();
  unsafe.presupuestos = JSON.parse('{"__proto__":100}');
  assert.equal(dataSchema.safeParse(unsafe).success, false);
});
