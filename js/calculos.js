/* ===== CÁLCULOS (no tocan la pantalla) ===== */

const DIA = 86400000;
const aISO = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const aFecha = (s) => { const [a, m, d] = s.split('-').map(Number); return new Date(a, m - 1, d); };
const hoyISO = () => aISO(new Date());
const diasEntre = (a, b) => Math.round((aFecha(b) - aFecha(a)) / DIA);

// Suma meses sin saltarse febrero: 31 ene + 1 mes = 28/29 feb
function sumarMeses(iso, n) {
  const f = aFecha(iso);
  const dia = f.getDate();
  const r = new Date(f.getFullYear(), f.getMonth() + n, 1);
  r.setDate(Math.min(dia, new Date(r.getFullYear(), r.getMonth() + 1, 0).getDate()));
  return aISO(r);
}
function sumarDias(iso, n) { const f = aFecha(iso); f.setDate(f.getDate() + n); return aISO(f); }

// Todo se totaliza en pesos
const enPesos = (monto, moneda, datos) => monto * (moneda === 'USD' ? datos.ajustes.tasaUSD : 1);

// Semana de lunes a domingo, o mes calendario. atras = cuántos periodos hacia atrás.
function rango(periodo, atras = 0) {
  const h = new Date();
  if (periodo === 'semana') {
    const lunes = sumarDias(hoyISO(), -((h.getDay() + 6) % 7) - 7 * atras);
    return [lunes, sumarDias(lunes, 6)];
  }
  return [aISO(new Date(h.getFullYear(), h.getMonth() - atras, 1)), aISO(new Date(h.getFullYear(), h.getMonth() - atras + 1, 0))];
}

function totales(datos, [desde, hasta]) {
  const r = { ingreso: 0, gasto: 0, ahorro: 0, porCategoria: {} };
  for (const m of datos.movimientos) {
    if (m.fecha < desde || m.fecha > hasta) continue;
    const v = enPesos(m.monto, m.moneda, datos);
    r[m.tipo] += v;
    if (m.tipo === 'gasto') r.porCategoria[m.categoria] = (r.porCategoria[m.categoria] || 0) + v;
  }
  for (const meta of datos.metas) {
    for (const a of meta.aportes) {
      if (a.fecha >= desde && a.fecha <= hasta) r.ahorro += enPesos(a.monto, meta.moneda, datos);
    }
  }
  r.disponible = r.ingreso - r.gasto - r.ahorro;
  return r;
}

// Fechas en las que toca aportar según el plan de la meta
function fechasPlan(meta) {
  const fechas = [];
  for (let i = 1; i <= 600; i++) {
    const f = meta.frecuencia === 'semana' ? sumarDias(meta.inicio, 7 * i) : sumarMeses(meta.inicio, i);
    if (f > meta.fecha) break;
    fechas.push(f);
  }
  if (fechas[fechas.length - 1] !== meta.fecha) fechas.push(meta.fecha);
  return fechas;
}

// Cuánto llevas, cuánto deberías llevar y cuánto aportar de ahora en adelante
function estadoMeta(meta, hoy = hoyISO()) {
  const llevas = meta.aportes.reduce((s, a) => s + a.monto, 0);
  const falta = Math.max(0, meta.precio - llevas);
  const plan = fechasPlan(meta);
  const vencidas = plan.filter((f) => f <= hoy).length;
  const esperado = meta.precio * (vencidas / plan.length);
  const restantes = plan.length - vencidas;
  const cuota = falta / Math.max(1, restantes);
  let estado = 'Vas al día';
  if (falta === 0) estado = '¡Meta cumplida!';
  else if (hoy >= meta.fecha) estado = 'Fecha vencida';
  else if (llevas < esperado - 0.5) estado = 'Vas atrasado';
  else if (llevas > esperado + meta.precio / plan.length - 0.5) estado = 'Vas adelantado';
  return { llevas, falta, esperado, cuota, estado, porcentaje: meta.precio ? (llevas / meta.precio) * 100 : 0, plan };
}

// Lo que hay que apartar al mes para cumplir cada meta, en pesos y por prioridad
function planMensual(datos) {
  return datos.metas
    .map((meta) => {
      const e = estadoMeta(meta);
      const meses = Math.max(1, diasEntre(hoyISO(), meta.fecha) / 30.44);
      return { meta, necesario: enPesos(e.falta / meses, meta.moneda, datos), falta: enPesos(e.falta, meta.moneda, datos) };
    })
    .filter((x) => x.falta > 0)
    .sort((a, b) => a.meta.prioridad - b.meta.prioridad || a.meta.fecha.localeCompare(b.meta.fecha));
}

// Promedio de los últimos 3 meses completos; si no hay historia, usa el mes actual
function promedioMensual(datos) {
  const meses = [1, 2, 3].map((n) => totales(datos, rango('mes', n))).filter((t) => t.ingreso || t.gasto);
  const lista = meses.length ? meses : [totales(datos, rango('mes'))];
  const media = (k) => lista.reduce((s, t) => s + t[k], 0) / lista.length;
  const porCategoria = {};
  lista.forEach((t) => Object.entries(t.porCategoria).forEach(([c, v]) => { porCategoria[c] = (porCategoria[c] || 0) + v / lista.length; }));
  return { ingreso: media('ingreso'), gasto: media('gasto'), porCategoria };
}
