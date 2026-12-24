/* ===== PANTALLA: una función por sección ===== */

let datos = cargarDatos();
const vistaSolicitada = location.pathname.startsWith('/app/') ? location.pathname.slice('/app/'.length) : '';
let vista = vistaSolicitada || 'resumen';
let periodo = 'mes';
let mesCalendario = hoyISO().slice(0, 7);
let diaElegido = hoyISO();
let recorte = 15;
let filtroPrioridad = 0;
let paginaMovimientos = 1;
const tamanoPaginaMovimientos = 25;
let filtroMovimientos = { tipo: '', categoria: '', buscar: '', desde: '', hasta: '' };
let solicitudMovimientos = 0;
let estadoActualizacionTasaUSD = '';
let ultimaConsultaTasaUSD = 0;
let controladorTasaUSDActivo = null;
let colaGuardado = Promise.resolve();

const $ = (s) => document.querySelector(s);
// Protege la página si escribes símbolos como < > en un nombre o nota
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dinero = (n, moneda = 'DOP') => `${n < 0 ? '-' : ''}${moneda === 'USD' ? 'US$' : 'RD$'} ${Math.abs(n).toLocaleString('es-DO', { maximumFractionDigits: 0 })}`;
const fechaBonita = (iso) => aFecha(iso).toLocaleDateString('es-DO', { day: 'numeric', month: 'short', year: 'numeric' });
const cifra = (n, clase = '') => `<div class="cifra ${clase}" data-contar="${n}">${dinero(n)}</div>`;
const progreso = (pct, color = 'azul', marca = null) =>
  `<div class="barra-progreso"><span data-ancho="${Math.min(100, pct)}" style="background:var(--${color})"></span>${marca === null ? '' : `<b style="left:${Math.min(100, marca)}%" title="Donde deberías ir"></b>`}</div>`;
const vacio = (texto) => `<p class="sutil">${texto}</p>`;
const cabecera = (titulo, extra = '') =>
  `<div class="cabecera"><h1>${titulo}</h1>${extra}</div>`;

function avisar(texto) {
  const a = $('#aviso');
  a.textContent = texto;
  a.classList.add('visible');
  clearTimeout(avisar.t);
  avisar.t = setTimeout(() => a.classList.remove('visible'), 2400);
}

function guardar(mensaje) {
  colaGuardado = colaGuardado.then(async () => {
    try {
      await guardarDatos(datos);
      dibujar(false);
      avisar(mensaje);
    } catch (error) {
      console.error('No se pudieron guardar los cambios financieros', error);
      avisar(error.message || 'No se pudieron guardar los cambios.');
      if (error.status === 409) setTimeout(() => location.reload(), 1600);
    }
  });
  return colaGuardado;
}

function aplicarTema() {
  const preferencia = datos.ajustes.tema || 'sistema';
  const oscuro = preferencia === 'oscuro' ||
    (preferencia === 'sistema' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.tema = oscuro ? 'oscuro' : 'claro';
  document.documentElement.dataset.temaPreferido = preferencia;
  document.querySelector('meta[name="theme-color"]').content = oscuro ? '#09090B' : '#FFFFFF';
  try { localStorage.setItem('finanrd-theme', preferencia); } catch {}
  const themeToggle = document.querySelector('#theme-toggle');
  if (themeToggle) {
    themeToggle.setAttribute('aria-label', `Tema actual: ${preferencia}. Cambiar tema`);
  }
}

async function consultarTasaUSD() {
  const fuentes = [
    'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json',
    'https://latest.currency-api.pages.dev/v1/currencies/usd.json',
  ];
  let ultimoError;
  for (const url of fuentes) {
    if (window.financeCookieConsent !== 'accepted') throw new Error('La consulta de tasa opcional fue desactivada.');
    const controlador = new AbortController();
    controladorTasaUSDActivo = controlador;
    const limite = setTimeout(() => controlador.abort(), 8000);
    try {
      const respuesta = await fetch(url, { cache: 'no-store', signal: controlador.signal });
      if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`);
      const cotizacion = await respuesta.json();
      if (window.financeCookieConsent !== 'accepted') throw new Error('La consulta de tasa opcional fue desactivada.');
      if (!cotizacion || !esFechaISO(cotizacion.date) ||
          !Number.isFinite(cotizacion.usd?.dop) || cotizacion.usd.dop <= 0 || cotizacion.usd.dop > 99999999.999999) {
        throw new Error('Respuesta de tasa inválida');
      }
      return { tasa: cotizacion.usd.dop, fecha: cotizacion.date };
    } catch (error) {
      ultimoError = error;
    } finally {
      clearTimeout(limite);
      if (controladorTasaUSDActivo === controlador) controladorTasaUSDActivo = null;
    }
  }
  throw ultimoError || new Error('No hay fuentes de tasa disponibles');
}

async function actualizarTasaUSD() {
  if (window.financeUserRole === 'viewer') return;
  if (window.financeCookieConsent !== 'accepted') {
    estadoActualizacionTasaUSD = 'La actualización automática requiere aceptar las funciones opcionales en Preferencias de cookies.';
    if (vista === 'ajustes') dibujar(false);
    return;
  }
  if (datos.ajustes.actualizacionTasaUSD === false || !location.protocol.startsWith('http')) return;
  ultimaConsultaTasaUSD = Date.now();
  estadoActualizacionTasaUSD = 'Consultando la tasa de referencia…';
  if (vista === 'ajustes') dibujar(false);
  try {
    const cotizacion = await consultarTasaUSD();
    if (window.financeCookieConsent !== 'accepted' || datos.ajustes.actualizacionTasaUSD === false) return;
    datos.ajustes.tasaUSD = cotizacion.tasa;
    datos.ajustes.fechaTasaUSD = cotizacion.fecha;
    estadoActualizacionTasaUSD = `Referencia actualizada al ${fechaBonita(cotizacion.fecha)} · actualización diaria`;
    try {
      await guardarDatos(datos);
    } catch (error) {
      console.error('No se pudo guardar la tasa USD/DOP', error);
      estadoActualizacionTasaUSD = 'Tasa recibida, pero no se pudo guardar en este navegador.';
    }
  } catch (error) {
    if (window.financeCookieConsent !== 'accepted') return;
    console.error('No se pudo actualizar la tasa USD/DOP', error);
    estadoActualizacionTasaUSD = 'No se pudo actualizar; se conserva la última tasa guardada.';
  }
  if (vista === 'ajustes') dibujar(false);
}

/* ---------- Secciones ---------- */
const vistas = {
  resumen() {
    const t = totales(datos, rango(periodo));
    const n = periodo === 'mes' ? 6 : 8;
    const serie = [...Array(n).keys()].reverse().map((i) => {
      const r = rango(periodo, i);
      return { r, t: totales(datos, r) };
    });
    const max = Math.max(1, ...serie.flatMap((s) => [s.t.ingreso, s.t.gasto]));
    const cats = Object.entries(t.porCategoria).sort((a, b) => b[1] - a[1]);
    const proximos = pendientes().slice(0, 4);
    const fijosActivos = datos.gastosMensuales.filter((g) => g.activo);
    const totalFijo = fijosActivos.reduce((s, g) => s + enPesos(g.monto, g.moneda, datos), 0);
    const sel = `<div class="selector">${['semana', 'mes'].map((p) => `<button data-periodo="${p}" class="${p === periodo ? 'activa' : ''}">${p === 'mes' ? 'Mensual' : 'Semanal'}</button>`).join('')}</div>`;
    const sinDatos = !datos.movimientos.length && !datos.metas.length && !datos.gastosMensuales.length && !datos.pagos.length;
    return cabecera('Resumen', sel) + `
      ${sinDatos ? `<div class="tarjeta"><h2>Empieza aquí</h2><p class="sutil">Toca + para registrar tu primer ingreso o gasto, o carga datos de ejemplo para ver cómo funciona.</p><div class="acciones"><button class="boton suave" data-accion="ejemplo">Ver con datos de ejemplo</button></div></div>` : ''}
      <div class="rejilla">
        <div class="tarjeta"><p class="sutil">Ingresos</p>${cifra(t.ingreso, 'bien')}</div>
        <div class="tarjeta"><p class="sutil">Gastos</p>${cifra(t.gasto, 'mal')}</div>
        <div class="tarjeta"><p class="sutil">Ahorrado en metas</p>${cifra(t.ahorro)}</div>
        <div class="tarjeta"><p class="sutil">Disponible</p>${cifra(t.disponible, t.disponible < 0 ? 'mal' : '')}</div>
        <div class="tarjeta"><p class="sutil">Compromisos mensuales activos</p>${cifra(totalFijo)}<span class="sutil">${fijosActivos.length} gasto${fijosActivos.length === 1 ? '' : 's'} fijo${fijosActivos.length === 1 ? '' : 's'} · no incluido en gastos reales hasta marcar pagado</span></div>
      </div>
      <div class="rejilla ancha">
        <div class="tarjeta"><h2>Ingresos y gastos</h2><div class="grafica">${serie.map((s) => `
          <div class="columna" title="Ingresos ${dinero(s.t.ingreso)} · Gastos ${dinero(s.t.gasto)}">
            <div class="par"><span style="height:${(s.t.ingreso / max) * 100}%"></span><span style="height:${(s.t.gasto / max) * 100}%"></span></div>
            ${periodo === 'mes' ? aFecha(s.r[0]).toLocaleDateString('es-DO', { month: 'short' }) : s.r[0].slice(8) + '/' + s.r[0].slice(5, 7)}
          </div>`).join('')}</div><p class="sutil"><span class="bien">■</span> Ingresos &nbsp; <span class="mal">■</span> Gastos</p></div>
        <div class="tarjeta"><h2>¿En qué se va el dinero?</h2>${cats.length ? cats.map(([c, v]) => `
          <div class="fila"><div style="flex:1">${esc(c)}${progreso((v / t.gasto) * 100)}</div><div class="derecha">${dinero(v)}</div></div>`).join('') : vacio('Sin gastos en este periodo.')}</div>
        <div class="tarjeta"><h2>Próximos pagos</h2>${proximos.length ? proximos.map(filaPago).join('') : vacio('No tienes pagos pendientes.')}</div>
      </div>`;
  },

  movimientos() {
    const categorias = [...new Set(datos.movimientos.map((movimiento) => movimiento.categoria))].sort((a, b) => a.localeCompare(b, 'es'));
    return cabecera('Movimientos', '<button class="boton" data-accion="nuevo-mov">Registrar</button>') + `
      <div class="tarjeta">
        <div class="rejilla filtros-movimientos">
          <label>Tipo<select id="filtro-mov-tipo"><option value="">Todos</option><option value="ingreso">Ingresos</option><option value="gasto">Gastos</option></select></label>
          <label>Categoría<select id="filtro-mov-categoria"><option value="">Todas</option>${categorias.map((categoria) => `<option value="${esc(categoria)}">${esc(categoria)}</option>`).join('')}</select></label>
          <label>Buscar<input id="filtro-mov-buscar" type="search" maxlength="120" placeholder="Nota o categoría"></label>
          <label>Desde<input id="filtro-mov-desde" type="date"></label>
          <label>Hasta<input id="filtro-mov-hasta" type="date"></label>
        </div>
        <div class="acciones"><button class="boton suave chico" data-accion="filtrar-movimientos">Aplicar filtros</button></div>
      </div>
      <div id="movimientos-lista" class="tarjeta" aria-live="polite"><p class="sutil">Cargando movimientos…</p></div>`;
  },

  metas() {
    const lista = datos.metas.filter((m) => !filtroPrioridad || m.prioridad === filtroPrioridad)
      .sort((a, b) => a.prioridad - b.prioridad || a.fecha.localeCompare(b.fecha));
    const filtros = `<div class="selector">${[0, 1, 2, 3].map((p) => `<button data-filtro="${p}" class="${p === filtroPrioridad ? 'activa' : ''}">${p ? PRIORIDADES[p] : 'Todas'}</button>`).join('')}</div>`;
    return cabecera('Metas', '<button class="boton" data-accion="nueva-meta">Nueva meta</button>') + `<div style="margin-bottom:14px;overflow-x:auto">${filtros}</div>
      <div class="rejilla ancha">${lista.length ? lista.map((m) => {
        const e = estadoMeta(m);
        const color = e.falta === 0 ? 'verde' : /atrasado|vencida/.test(e.estado) ? 'rojo' : 'azul';
        return `<div class="tarjeta">
          <span class="etiqueta p${m.prioridad}">${PRIORIDADES[m.prioridad]}</span>
          <h2 style="margin:10px 0 0">${esc(m.nombre)}</h2>
          <p class="sutil">Para el ${fechaBonita(m.fecha)}</p>
          <div class="cifra">${dinero(e.llevas, m.moneda)} <span class="sutil">de ${dinero(m.precio, m.moneda)}</span></div>
          ${progreso(e.porcentaje, color, (e.esperado / m.precio) * 100)}
          <p><strong style="color:var(--${color})">${e.estado}</strong> · ${Math.floor(e.porcentaje)}%</p>
          <p class="sutil">Deberías llevar ${dinero(e.esperado, m.moneda)}.${e.falta ? ` Aporta ${dinero(e.cuota, m.moneda)} por ${m.frecuencia}.` : ''}</p>
          <div class="acciones">
            <button class="boton chico" data-accion="aportar" data-id="${esc(m.id)}">Aportar</button>
            <button class="boton chico suave" data-accion="editar-meta" data-id="${esc(m.id)}">Editar</button>
            <button class="boton chico suave" data-borrar="metas" data-id="${esc(m.id)}">Borrar</button>
          </div></div>`;
      }).join('') : `<div class="tarjeta">${vacio('No hay metas aquí. Crea una: una laptop, un viaje, un fondo de emergencia…')}</div>`}</div>`;
  },

  calendario() {
    const [a, m] = mesCalendario.split('-').map(Number);
    const primero = new Date(a, m - 1, 1);
    const eventos = {};
    const agregar = (f, tipo, texto, metaId, aporteId, gastoMensualId) =>
      (eventos[f] ||= []).push({ tipo, texto, metaId, aporteId, gastoMensualId });
    for (const meta of datos.metas) {
      const e = estadoMeta(meta);
      // La cuota de hoy en adelante se recalcula con lo que falta
      if (e.falta) e.plan.filter((f) => f >= hoyISO()).forEach((f) => agregar(f, '', `Toca aportar ${dinero(e.cuota, meta.moneda)} a ${meta.nombre}`, meta.id));
      meta.aportes.forEach((x) => agregar(x.fecha, 'hecho', `Aportaste ${dinero(x.monto, meta.moneda)} a ${meta.nombre}`, meta.id, x.id));
    }
    datos.pagos.filter((p) => !p.pagado).forEach((p) => agregar(p.fecha, 'pago', `${p.tipo === 'porcobrar' ? 'Cobrar' : 'Pagar'} ${p.nombre}: ${dinero(p.monto, p.moneda)}`));
    datos.gastosMensuales.filter((g) => g.activo && (!g.cuotasTotales || g.cuotasPagadas < g.cuotasTotales))
      .forEach((g) => agregar(g.proximoPago, 'pago', `Pagar ${g.nombre}: ${dinero(g.monto, g.moneda)}`, undefined, undefined, g.id));
    const dias = new Date(a, m, 0).getDate();
    let celdas = 'LMMJVSD'.split('').map((d) => `<small>${d}</small>`).join('') + '<span></span>'.repeat((primero.getDay() + 6) % 7);
    for (let d = 1; d <= dias; d++) {
      const f = `${mesCalendario}-${String(d).padStart(2, '0')}`;
      celdas += `<button class="dia ${f === hoyISO() ? 'hoy' : ''} ${f === diaElegido ? 'elegido' : ''}" data-dia="${f}">${d}<span class="puntos">${(eventos[f] || []).slice(0, 6).map((e) => `<i class="punto ${e.tipo}"></i>`).join('')}</span></button>`;
    }
    const delDia = eventos[diaElegido] || [];
    return cabecera(primero.toLocaleDateString('es-DO', { month: 'long', year: 'numeric' }).replace(/^./, (c) => c.toUpperCase()),
      '<div><button class="boton suave" data-mes="-1" aria-label="Mes anterior">‹</button> <button class="boton suave" data-mes="1" aria-label="Mes siguiente">›</button></div>') + `
      <div class="tarjeta"><div class="calendario">${celdas}</div>
        <p class="sutil" style="margin-top:12px"><i class="punto" style="display:inline-block"></i> Aporte planeado &nbsp; <i class="punto hecho" style="display:inline-block"></i> Aporte hecho &nbsp; <i class="punto pago" style="display:inline-block"></i> Pago o cobro</p></div>
      <div class="tarjeta"><h2>${fechaBonita(diaElegido)}</h2>${delDia.length ? delDia.map((e) => `
        <div class="fila"><div>${esc(e.texto)}</div>${e.aporteId ? `<button class="enlace" data-aporte="${esc(e.aporteId)}" data-id="${esc(e.metaId)}" aria-label="Borrar aporte">×</button>` : e.metaId ? `<button class="boton chico" data-accion="aportar" data-id="${esc(e.metaId)}">Aportar</button>` : e.gastoMensualId ? `<button class="boton chico" data-accion="pagar-gasto-mensual" data-id="${esc(e.gastoMensualId)}">Marcar pagado</button>` : ''}</div>`).join('') : vacio('Nada programado este día.')}</div>
      <div class="tarjeta"><h2>Cómo vas</h2>${datos.metas.length ? datos.metas.map((meta) => {
        const e = estadoMeta(meta);
        return `<div class="fila"><div style="flex:1">${esc(meta.nombre)}${progreso(e.porcentaje, 'azul', (e.esperado / meta.precio) * 100)}<span class="sutil">${e.estado}</span></div><div class="derecha">${dinero(e.llevas, meta.moneda)}<br><span class="sutil">de ${dinero(meta.precio, meta.moneda)}</span></div></div>`;
      }).join('') : vacio('Crea una meta para ver su plan aquí.')}</div>`;
  },

  ahorro() {
    const p = promedioMensual(datos);
    const sobra = p.ingreso - p.gasto;
    const recortables = CATEGORIAS_GASTO.filter((c) => !c.esencial && p.porCategoria[c.nombre])
      .map((c) => [c.nombre, p.porCategoria[c.nombre]]).sort((a, b) => b[1] - a[1]);
    const extra = recortables.reduce((s, [, v]) => s + v, 0) * (recorte / 100);
    const plan = planMensual(datos);
    let bolsa = Math.max(0, sobra); // se reparte primero a lo imprescindible

    const ideas = [];
    if (!p.ingreso && !p.gasto) ideas.push('Registra tus ingresos y gastos; las ideas salen de tus propios números.');
    if (p.ingreso && sobra < 0) ideas.push(`Estás gastando ${dinero(-sobra)} más de lo que ganas al mes. Antes de crear metas nuevas, cierra esa diferencia.`);
    if (p.ingreso && sobra >= 0 && sobra < p.ingreso * 0.2) ideas.push(`Te queda ${Math.round((sobra / p.ingreso) * 100)}% de tus ingresos. Una referencia común es apartar 20%: ${dinero(p.ingreso * 0.2)} al mes.`);
    if (recortables[0]) ideas.push(`Tu mayor gasto recortable es "${recortables[0][0]}". Bajarlo 20% libera ${dinero(recortables[0][1] * 0.2)} al mes.`);
    for (const [c, lim] of Object.entries(datos.presupuestos)) {
      const usado = totales(datos, rango('mes')).porCategoria[c] || 0;
      if (usado > lim) ideas.push(`Te pasaste ${dinero(usado - lim)} del presupuesto de "${c}" este mes.`);
    }
    if (datos.pagos.some((x) => x.tipo === 'deuda' && !x.pagado)) ideas.push('Tienes deudas pendientes: paga primero la de mayor interés y el mínimo en las demás.');
    if (p.ingreso) ideas.push('Aparta el ahorro el mismo día que cobras, antes de gastar.');

    const mes = totales(datos, rango('mes'));
    return cabecera('Ahorrar más') + `
      <div class="tarjeta"><h2>Ideas para ti</h2>${ideas.map((i) => `<div class="fila"><div>${esc(i)}</div></div>`).join('')}</div>
      <div class="rejilla ancha">
        <div class="tarjeta"><h2>Simulador</h2>
          <label>Recortar <strong id="recorte-pct">${recorte}%</strong> de los gastos no esenciales<input type="range" id="recorte" min="0" max="60" step="5" value="${recorte}"></label>
          <p class="sutil">Ahorrarías al mes</p><div class="cifra bien" id="extra-mes">${dinero(extra)}</div>
          <p class="sutil">En un año: <strong id="extra-ano">${dinero(extra * 12)}</strong></p></div>
        <div class="tarjeta"><h2>Tu plan de ahorro del mes</h2><p class="sutil">Te sobran en promedio ${dinero(sobra)}. Se reparte por prioridad.</p>
          ${plan.length ? plan.map((x) => {
            const asignado = Math.min(bolsa, x.necesario); bolsa -= asignado;
            return `<div class="fila"><div><span class="etiqueta p${x.meta.prioridad}">${PRIORIDADES[x.meta.prioridad]}</span><br>${esc(x.meta.nombre)}</div><div class="derecha"><strong>${dinero(asignado)}</strong><br><span class="${asignado < x.necesario - 1 ? 'mal' : 'sutil'}">necesita ${dinero(x.necesario)}</span></div></div>`;
          }).join('') : vacio('Crea una meta para armar el plan.')}
          ${plan.length && bolsa > 1 ? `<p class="bien">Te quedan ${dinero(bolsa)} libres.</p>` : ''}</div>
        <div class="tarjeta"><h2>Presupuestos</h2>${Object.keys(datos.presupuestos).length ? Object.entries(datos.presupuestos).map(([c, lim]) => {
          const usado = mes.porCategoria[c] || 0;
          return `<div class="fila"><div style="flex:1">${esc(c)}${progreso((usado / lim) * 100, usado > lim ? 'rojo' : 'verde')}<span class="sutil">${dinero(usado)} de ${dinero(lim)}</span></div><button class="enlace" data-quitar="${esc(c)}" aria-label="Quitar">×</button></div>`;
        }).join('') : vacio('Ponle un límite mensual a cada categoría.')}<div class="acciones"><button class="boton chico" data-accion="presupuesto">Agregar límite</button></div></div>
      </div>`;
  },

  'gastos-mensuales'() {
    const activos = datos.gastosMensuales.filter((g) => g.activo);
    const cerrados = datos.gastosMensuales.filter((g) => !g.activo);
    const totalMensual = activos.reduce((s, g) => s + enPesos(g.monto, g.moneda, datos), 0);
    const tarjetaGasto = (g) => {
      const tienePlazo = g.cuotasTotales > 0;
      const restantes = tienePlazo ? Math.max(0, g.cuotasTotales - g.cuotasPagadas) : null;
      const completo = tienePlazo && restantes === 0;
      const estado = completo ? 'Completado' : g.activo ? 'Activo' : 'Cancelado';
      return `<div class="tarjeta">
        <div class="fila" style="border:0;padding-top:0"><div><h2>${esc(g.nombre)}</h2><span class="etiqueta ${completo ? 'p3' : g.activo ? 'p2' : 'p3'}">${estado}</span></div>
          <div class="derecha"><strong>${dinero(g.monto, g.moneda)}</strong><br><span class="sutil">por mes</span></div></div>
        <p class="sutil">${esc(g.categoria)} · Próximo pago: ${g.activo && !completo ? fechaBonita(g.proximoPago) : '—'}</p>
        ${tienePlazo
          ? `<p>${g.cuotasPagadas} de ${g.cuotasTotales} cuotas pagadas · ${restantes} pendiente${restantes === 1 ? '' : 's'}</p>
             <p class="cifra">${dinero(g.monto * restantes, g.moneda)} <span class="sutil">restante</span></p>`
          : `<p>${g.cuotasPagadas} mensualidad${g.cuotasPagadas === 1 ? '' : 'es'} pagada${g.cuotasPagadas === 1 ? '' : 's'} · Sin fecha de fin</p>`}
        <div class="acciones">
          ${g.activo && !completo ? `<button class="boton chico" data-accion="pagar-gasto-mensual" data-id="${esc(g.id)}">Marcar pagado</button><button class="boton chico suave" data-accion="cancelar-gasto-mensual" data-id="${esc(g.id)}">Cancelar</button>` : ''}
          <button class="boton chico suave" data-borrar="gastosMensuales" data-id="${esc(g.id)}">Borrar</button>
        </div></div>`;
    };
    return cabecera('Gastos fijos', '<button class="boton" data-accion="nuevo-gasto-mensual">Agregar gasto</button>') + `
      <div class="rejilla">
        <div class="tarjeta"><p class="sutil">Compromiso mensual activo</p>${cifra(totalMensual)}</div>
        <div class="tarjeta"><p class="sutil">Gastos activos</p><div class="cifra">${activos.length}</div><span class="sutil">Se registran en los totales al marcarlos pagados.</span></div>
      </div>
      <div class="rejilla ancha">${activos.length ? activos.map(tarjetaGasto).join('') : `<div class="tarjeta">${vacio('Aún no tienes gastos fijos. Agrega una cuota o un servicio mensual.')}</div>`}</div>
      ${cerrados.length ? `<h2>Cancelados y completados</h2><div class="rejilla ancha">${cerrados.map(tarjetaGasto).join('')}</div>` : ''}`;
  },

  pagos() {
    const bloque = (tipo, titulo) => {
      const l = datos.pagos.filter((p) => p.tipo === tipo).sort((a, b) => a.pagado - b.pagado || a.fecha.localeCompare(b.fecha));
      const total = l.filter((p) => !p.pagado).reduce((s, p) => s + enPesos(p.monto, p.moneda, datos), 0);
      return `<div class="tarjeta"><h2>${titulo}</h2><p class="sutil">Pendiente: ${dinero(total)}</p>${l.length ? l.map(filaPago).join('') : vacio('Nada anotado.')}</div>`;
    };
    return cabecera('Pagos y deudas', '<button class="boton" data-accion="nuevo-pago">Agregar</button>') +
      `<div class="rejilla ancha">${bloque('pago', 'Pagos')}${bloque('deuda', 'Deudas y tarjetas')}${bloque('porcobrar', 'Me deben')}</div>`;
  },

  ajustes() {
    const automatica = datos.ajustes.actualizacionTasaUSD !== false;
    const tema = datos.ajustes.tema || 'sistema';
    const estadoTasa = estadoActualizacionTasaUSD || (automatica
      ? datos.ajustes.fechaTasaUSD
        ? `Referencia al ${fechaBonita(datos.ajustes.fechaTasaUSD)} · actualización diaria`
        : 'La tasa se consulta al abrir la aplicación.'
      : 'Tasa manual · la actualización automática está desactivada.');
    return cabecera('Ajustes') + `
      <div class="rejilla ancha">
        <div class="tarjeta"><h2>Apariencia</h2>${lista('Tema de la aplicación', 'tema',
          [['sistema', 'Automático (según el dispositivo)'], ['claro', 'Claro'], ['oscuro', 'Oscuro']], tema)}</div>
        <div class="tarjeta"><h2>Dólar</h2><label>RD$ por cada US$ 1<input id="tasa" type="number" min="1" max="99999999.999999" step="0.01" value="${datos.ajustes.tasaUSD}"></label>
          <p id="estado-tasa" class="sutil" aria-live="polite">${esc(estadoTasa)}</p>
          <div class="acciones"><button class="boton chico ${automatica ? 'suave' : ''}" data-accion="${automatica ? 'actualizar-tasa' : 'activar-tasa-auto'}">${automatica ? 'Actualizar ahora' : 'Activar actualización automática'}</button></div>
          <p class="sutil">Tasa de referencia USD/DOP de <a href="https://github.com/fawazahmed0/exchange-api" target="_blank" rel="noopener noreferrer">Currency API</a>. Se actualiza diariamente; la tasa de tu espacio se conserva.</p></div>
        <div class="tarjeta"><h2>Respaldo</h2><p class="sutil">Tus datos se guardan en tu espacio financiero. Exporta un archivo para conservar una copia o importarlo en otro espacio.</p>
          <div class="acciones"><button class="boton" data-accion="exportar">Exportar</button>
          <label class="boton suave" style="margin:0;color:var(--texto)">Importar<input id="importar" type="file" accept=".json" hidden></label>
          <button class="boton peligro" data-accion="borrar-todo">Borrar todo</button></div></div>
        ${window.financeUserRole === 'admin' ? `<div class="tarjeta"><h2>Equipo</h2>
          <p class="sutil">Invita a una persona con acceso de miembro o solo lectura. El enlace vence en 24 horas.</p>
          <form id="invitar-form">
            <label>Correo electrónico<input name="email" type="email" maxlength="320" required></label>
            ${lista('Permisos', 'role', [['member', 'Miembro · puede editar'], ['viewer', 'Espectador · solo lectura']], 'member')}
            <div class="acciones"><button class="boton" type="submit">Enviar invitación</button></div>
          </form>
          <p id="invitar-status" class="sutil" role="status" aria-live="polite"></p>
          <div id="miembros-lista"><p class="sutil">Cargando miembros…</p></div>
        </div>` : ''}
      </div>`;
  },
};

const ordenVistas = Object.keys(vistas);
if (!ordenVistas.includes(vista)) vista = 'resumen';

function irAVista(nombre) {
  if (!vistas[nombre]) return;
  vista = nombre;
  const route = `/app/${nombre}`;
  if (location.pathname !== route) history.pushState({ vista: nombre }, '', route);
  const hub = $('#hub-dialog');
  if (hub.open) hub.close();
  $('#hub-open').setAttribute('aria-expanded', 'false');
  window.scrollTo(0, 0);
  dibujar();
}

/* ---------- Pagos ---------- */
const pendientes = () => datos.pagos.filter((p) => !p.pagado).sort((a, b) => a.fecha.localeCompare(b.fecha));

function filaPago(p) {
  const d = diasEntre(hoyISO(), p.fecha);
  const cuando = p.pagado ? 'Saldado' : d < 0 ? `Vencido hace ${-d} d` : d === 0 ? 'Es hoy' : `En ${d} d`;
  return `<div class="fila"><div><h3>${esc(p.nombre)}</h3><span class="${!p.pagado && d <= 3 ? 'mal' : 'sutil'}">${cuando} · ${fechaBonita(p.fecha)}</span></div>
    <div class="derecha">${dinero(p.monto, p.moneda)}<br>${p.pagado ? '' : `<button class="boton chico" data-accion="saldar" data-id="${esc(p.id)}">${p.tipo === 'porcobrar' ? 'Cobrado' : 'Pagado'}</button>`}
    <button class="enlace" data-borrar="pagos" data-id="${esc(p.id)}" aria-label="Borrar">×</button></div></div>`;
}

function saldar(id) {
  const p = datos.pagos.find((x) => x.id === id);
  if (!p) return;
  const esCobro = p.tipo === 'porcobrar';
  datos.movimientos.push({ id: nuevoId(), tipo: esCobro ? 'ingreso' : 'gasto', monto: p.monto, moneda: p.moneda,
    categoria: esCobro ? 'Otros' : p.tipo === 'deuda' ? 'Deudas y préstamos' : 'Otros', nota: p.nombre, fecha: hoyISO() });
  p.pagado = true;
  // Si se repite cada mes, crea el del mes siguiente (conservando el día original)
  if (p.repite) {
    const n = (p.n || 0) + 1;
    const base = p.base || p.fecha;
    datos.pagos.push({ ...p, id: nuevoId(), pagado: false, base, n, fecha: sumarMeses(base, n) });
  }
  guardar('Registrado en tus movimientos');
}

function pagarGastoMensual(id) {
  const gasto = datos.gastosMensuales.find((x) => x.id === id);
  if (!gasto || !gasto.activo || (gasto.cuotasTotales > 0 && gasto.cuotasPagadas >= gasto.cuotasTotales)) return;
  datos.movimientos.push({
    id: nuevoId(), tipo: 'gasto', monto: gasto.monto, moneda: gasto.moneda,
    categoria: gasto.categoria, nota: `Cuota mensual: ${gasto.nombre}`, fecha: hoyISO(),
  });
  gasto.cuotasPagadas += 1;
  gasto.indicePago = (gasto.indicePago || 0) + 1;
  gasto.proximoPago = sumarMeses(gasto.fechaBase || gasto.proximoPago, gasto.indicePago);
  if (gasto.cuotasTotales > 0 && gasto.cuotasPagadas >= gasto.cuotasTotales) gasto.activo = false;
  guardar(gasto.activo ? 'Pago registrado y próximo vencimiento actualizado' : 'Última cuota registrada');
}

/* ---------- Formularios ---------- */
const campo = (etq, nombre, tipo = 'text', valor = '', extra = 'required') =>
  `<label>${etq}<input name="${nombre}" type="${tipo}" value="${esc(valor)}" ${tipo === 'number' ? 'min="0.01" max="999999999999.99" step="0.01" inputmode="decimal"' : tipo === 'text' ? 'maxlength="120"' : ''} ${extra}></label>`;
const campoConteo = (etq, nombre, valor = 0, extra = 'required') =>
  `<label>${etq}<input name="${nombre}" type="number" min="0" max="10000" step="1" inputmode="numeric" value="${esc(valor)}" ${extra}></label>`;
const lista = (etq, nombre, opciones, valor) =>
  `<label>${etq}<select name="${nombre}">${opciones.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(valor) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
const monedas = (v) => lista('Moneda', 'moneda', [['DOP', 'Pesos (RD$)'], ['USD', 'Dólares (US$)']], v);

function abrirFormulario(titulo, campos, alGuardar) {
  const f = $('#modal-form');
  f.innerHTML = `<h2>${titulo}</h2>${campos}<div class="acciones"><button type="button" class="boton suave" id="cancelar">Cancelar</button><button class="boton">Guardar</button></div>`;
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const valores = Object.fromEntries(new FormData(f));
    if (await alGuardar(valores) === false) return;
    $('#modal').close();
  };
  $('#cancelar').onclick = () => $('#modal').close();
  $('#modal').showModal();
}

function formMovimiento(tipo = 'gasto') {
  const cats = (t) => (t === 'gasto' ? CATEGORIAS_GASTO.map((c) => c.nombre) : CATEGORIAS_INGRESO).map((c) => [c, c]);
  abrirFormulario('Nuevo movimiento',
    lista('Tipo', 'tipo', [['gasto', 'Gasto'], ['ingreso', 'Ingreso']], tipo) + campo('Monto', 'monto', 'number') + monedas('DOP') +
    lista('Categoría', 'categoria', cats(tipo)) + campo('Fecha', 'fecha', 'date', hoyISO()) + campo('Nota (opcional)', 'nota', 'text', '', ''),
    (v) => { datos.movimientos.push({ ...v, id: nuevoId(), monto: Number(v.monto) }); guardar('Movimiento guardado'); });
  const f = $('#modal-form');
  f.tipo.onchange = () => {
    f.categoria.replaceChildren(...cats(f.tipo.value).map(([categoria]) => {
      const opcion = document.createElement('option');
      opcion.value = categoria;
      opcion.textContent = categoria;
      return opcion;
    }));
  };
}

function formMeta(meta) {
  abrirFormulario(meta ? 'Editar meta' : 'Nueva meta',
    campo('¿Qué quieres comprar o lograr?', 'nombre', 'text', meta?.nombre) + campo('Precio', 'precio', 'number', meta?.precio) + monedas(meta?.moneda) +
    lista('Prioridad', 'prioridad', Object.entries(PRIORIDADES), meta?.prioridad || 2) +
    campo('Fecha límite', 'fecha', 'date', meta?.fecha || sumarMeses(hoyISO(), 6)) +
    lista('Voy a aportar cada', 'frecuencia', [['semana', 'Semana'], ['mes', 'Mes']], meta?.frecuencia || 'mes'),
    (v) => {
      const inicio = meta?.inicio || hoyISO();
      if (v.fecha <= inicio) { avisar('La fecha límite debe ser posterior al inicio'); return false; }
      const nueva = { ...v, precio: Number(v.precio), prioridad: Number(v.prioridad) };
      if (meta) Object.assign(meta, nueva);
      else datos.metas.push({ ...nueva, id: nuevoId(), inicio, aportes: [] });
      guardar('Meta guardada');
    });
}

const acciones = {
  'filtrar-movimientos': () => {
    filtroMovimientos = {
      tipo: $('#filtro-mov-tipo').value,
      categoria: $('#filtro-mov-categoria').value,
      buscar: $('#filtro-mov-buscar').value.trim(),
      desde: $('#filtro-mov-desde').value,
      hasta: $('#filtro-mov-hasta').value,
    };
    paginaMovimientos = 1;
    cargarPaginaMovimientos();
  },
  'actualizar-tasa': actualizarTasaUSD,
  'activar-tasa-auto': () => {
    datos.ajustes.actualizacionTasaUSD = true;
    estadoActualizacionTasaUSD = '';
    guardar('Actualización automática activada');
    actualizarTasaUSD();
  },
  'nuevo-mov': () => formMovimiento(),
  'nueva-meta': () => formMeta(),
  'editar-meta': (id) => formMeta(datos.metas.find((m) => m.id === id)),
  aportar(id) {
    const meta = datos.metas.find((m) => m.id === id);
    abrirFormulario(`Aportar a ${esc(meta.nombre)}`,
      campo(`Monto en ${meta.moneda === 'USD' ? 'US$' : 'RD$'}`, 'monto', 'number', Math.ceil(estadoMeta(meta).cuota) || '') + campo('Fecha', 'fecha', 'date', hoyISO()),
      (v) => { meta.aportes.push({ id: nuevoId(), monto: Number(v.monto), fecha: v.fecha }); guardar('¡Aporte registrado!'); });
  },
  'nuevo-pago': () => abrirFormulario('Agregar pago o deuda',
    lista('Tipo', 'tipo', [['pago', 'Pago (luz, internet…)'], ['deuda', 'Cuota de deuda o tarjeta'], ['porcobrar', 'Me deben']], 'pago') +
    campo('Nombre', 'nombre') + campo('Monto', 'monto', 'number') + monedas('DOP') + campo('Fecha límite', 'fecha', 'date', hoyISO()) +
    lista('¿Se repite cada mes?', 'repite', [['', 'No'], ['si', 'Sí']], ''),
    (v) => { datos.pagos.push({ ...v, id: nuevoId(), monto: Number(v.monto), repite: !!v.repite, pagado: false }); guardar('Guardado'); }),
  'nuevo-gasto-mensual': () => abrirFormulario('Nuevo gasto mensual',
    campo('Nombre (pasola, internet…)', 'nombre') +
    campo('Monto de cada mes', 'monto', 'number') + monedas('DOP') +
    lista('Categoría', 'categoria', CATEGORIAS_GASTO.map((c) => [c.nombre, c.nombre]), 'Suscripciones') +
    campo('Próxima fecha de pago', 'proximoPago', 'date', hoyISO()) +
    campoConteo('Número total de cuotas (vacío = hasta cancelar)', 'cuotasTotales', '', '') +
    campoConteo('Cuotas que ya pagaste', 'cuotasPagadas', 0),
    (v) => {
      const nombre = String(v.nombre || '').trim();
      const monto = Number(v.monto);
      const cuotasTotales = v.cuotasTotales === '' ? 0 : Number(v.cuotasTotales);
      const cuotasPagadas = Number(v.cuotasPagadas);
      if (!nombre || nombre.length > 120 || !Number.isFinite(monto) || monto <= 0 || monto > 999999999999.99 ||
          !esFechaISO(v.proximoPago) ||
          !Number.isInteger(cuotasTotales) || cuotasTotales < 0 || cuotasTotales > 10000 ||
          !Number.isInteger(cuotasPagadas) || cuotasPagadas < 0 || cuotasPagadas > 10000 ||
          (cuotasTotales > 0 && cuotasPagadas > cuotasTotales)) {
        avisar('Revisa el nombre, monto, fecha y número de cuotas');
        return false;
      }
      const fechaBase = v.proximoPago;
      datos.gastosMensuales.push({
        id: nuevoId(), nombre, monto, moneda: v.moneda, categoria: v.categoria,
        cuotasTotales, cuotasPagadas, proximoPago: fechaBase, fechaBase, indicePago: 0,
        activo: cuotasTotales === 0 || cuotasPagadas < cuotasTotales,
      });
      guardar('Gasto mensual agregado');
    }),
  'pagar-gasto-mensual': pagarGastoMensual,
  'cancelar-gasto-mensual': (id) => {
    const gasto = datos.gastosMensuales.find((x) => x.id === id);
    if (!gasto || !gasto.activo || !confirm(`¿Cancelar "${gasto.nombre}"?`)) return;
    gasto.activo = false;
    guardar('Gasto mensual cancelado');
  },
  saldar,
  presupuesto: () => abrirFormulario('Límite mensual',
    lista('Categoría', 'categoria', CATEGORIAS_GASTO.map((c) => [c.nombre, c.nombre])) + campo('Límite en RD$', 'limite', 'number'),
    (v) => { datos.presupuestos[v.categoria] = Number(v.limite); guardar('Presupuesto guardado'); }),
  exportar() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(datos, null, 2)], { type: 'application/json' }));
    a.download = `mis-finanzas-${hoyISO()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  },
  'borrar-todo': () => { if (confirm('¿Borrar todos tus datos? No se puede deshacer.')) { datos = datosVacios(); guardar('Datos borrados'); } },
  ejemplo() {
    const h = hoyISO();
    const mov = (tipo, monto, categoria, dias) => ({ id: nuevoId(), tipo, monto, categoria, moneda: 'DOP', nota: 'Ejemplo', fecha: sumarDias(h, -dias) });
    for (let i = 0; i < 4; i++) {
      const b = i * 30;
      datos.movimientos.push(mov('ingreso', 45000, 'Salario', b), mov('ingreso', 4000, 'Trabajo extra', b + 7),
        mov('gasto', 12000, 'Vivienda', b + 1), mov('gasto', 9000 + i * 500, 'Comida y supermercado', b + 2),
        mov('gasto', 4500, 'Transporte y gasolina', b + 4), mov('gasto', 5200, 'Comer fuera y delivery', b), mov('gasto', 1800, 'Suscripciones', b + 3));
    }
    const meta = (nombre, precio, prioridad, meses, llevas) => ({ id: nuevoId(), nombre, precio, prioridad, moneda: 'DOP', frecuencia: 'mes',
      inicio: sumarMeses(h, -2), fecha: sumarMeses(h, meses), aportes: [[llevas - 2000, -40], [2000, -20]].map(([monto, d]) => ({ id: nuevoId(), monto, fecha: sumarDias(h, d) })) });
    datos.metas.push(meta('Fondo de emergencia', 60000, 1, 10, 12000), meta('Laptop nueva', 55000, 2, 6, 8000), meta('Viaje a Samaná', 25000, 3, 8, 6000));
    datos.pagos.push({ id: nuevoId(), tipo: 'pago', nombre: 'Internet', monto: 2200, moneda: 'DOP', fecha: sumarDias(h, 3), repite: true, pagado: false });
    const proximo = sumarMeses(h, 1);
    datos.gastosMensuales.push(
      { id: nuevoId(), nombre: 'Cuota de pasola', monto: 7000, moneda: 'DOP', categoria: 'Deudas y préstamos', cuotasTotales: 11, cuotasPagadas: 3, proximoPago: proximo, fechaBase: proximo, indicePago: 0, activo: true },
      { id: nuevoId(), nombre: 'Internet del celular', monto: 1200, moneda: 'DOP', categoria: 'Servicios (luz, agua, internet)', cuotasTotales: 0, cuotasPagadas: 0, proximoPago: proximo, fechaBase: proximo, indicePago: 0, activo: true },
    );
    guardar('Ejemplo cargado. Bórralo en Ajustes');
  },
};

/* ---------- Dibujo y eventos ---------- */
function animarNumeros() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.querySelectorAll('[data-contar]').forEach((el) => {
    const fin = Number(el.dataset.contar);
    const t0 = performance.now();
    const paso = (t) => {
      const p = Math.min(1, Math.max(0, (t - t0) / 800));
      el.textContent = dinero(fin * (1 - (1 - p) ** 3));
      if (p < 1) requestAnimationFrame(paso);
    };
    requestAnimationFrame(paso);
  });
}

function dibujar(animar = true) {
  const main = $('#contenido');
  main.classList.toggle('entrar', animar);
  main.innerHTML = vistas[vista]();
  if (window.financeUserRole === 'viewer') {
    $('#boton-nuevo').hidden = true;
    main.querySelectorAll('[data-accion], [data-borrar]').forEach((control) => {
      if (control.dataset.accion !== 'exportar') control.hidden = true;
    });
    main.querySelectorAll('select[name="tema"], #tasa').forEach((control) => { control.disabled = true; });
    const importLabel = $('#importar')?.closest('label');
    if (importLabel) importLabel.hidden = true;
  }
  const posicion = ordenVistas.indexOf(vista) + 1;
  $('#anuncio-vista').textContent = `${main.querySelector('h1')?.textContent || ''}, sección ${posicion} de ${ordenVistas.length}`;
  document.querySelectorAll('[data-vista]').forEach((b) => {
    const activa = b.dataset.vista === vista;
    b.classList.toggle('activa', activa);
    if (activa) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  requestAnimationFrame(() => requestAnimationFrame(() =>
    document.querySelectorAll('[data-ancho]').forEach((el) => { el.style.width = el.dataset.ancho + '%'; })));
  if (vista === 'movimientos') {
    $('#filtro-mov-tipo').value = filtroMovimientos.tipo;
    $('#filtro-mov-categoria').value = filtroMovimientos.categoria;
    $('#filtro-mov-buscar').value = filtroMovimientos.buscar;
    $('#filtro-mov-desde').value = filtroMovimientos.desde;
    $('#filtro-mov-hasta').value = filtroMovimientos.hasta;
    cargarPaginaMovimientos();
  }
  if (vista === 'ajustes' && window.financeUserRole === 'admin') cargarMiembros();
  if (animar) animarNumeros();
}

async function cargarMiembros() {
  const listaMiembros = $('#miembros-lista');
  if (!listaMiembros) return;
  try {
    const respuesta = await fetch('/api/members', { credentials: 'same-origin' });
    const resultado = await respuesta.json();
    if (!respuesta.ok) throw new Error(resultado.error || 'No se pudieron cargar los miembros.');
    if (vista !== 'ajustes' || $('#miembros-lista') !== listaMiembros) return;
    listaMiembros.innerHTML = resultado.items.length
      ? resultado.items.map((miembro) => `<div class="fila"><div><h3>${esc(miembro.fullName)}</h3><span class="sutil">${esc(miembro.email)} · ${miembro.isActive ? 'Activo' : 'Desactivado'}</span></div>
        <span class="etiqueta">${miembro.role === 'viewer' ? 'Solo lectura' : miembro.role === 'admin' ? 'Administrador' : 'Miembro'}</span></div>`).join('')
      : vacio('No hay miembros en este espacio.');
  } catch (error) {
    console.error('No se pudo consultar el equipo', error);
    if (vista === 'ajustes' && $('#miembros-lista') === listaMiembros) {
      listaMiembros.textContent = error.message || 'No se pudo cargar el equipo.';
      listaMiembros.classList.add('mal');
    }
  }
}

async function cargarPaginaMovimientos() {
  const contenedor = $('#movimientos-lista');
  if (!contenedor) return;
  const solicitud = ++solicitudMovimientos;
  const parametros = new URLSearchParams({ page: String(paginaMovimientos), pageSize: String(tamanoPaginaMovimientos) });
  Object.entries(filtroMovimientos).forEach(([clave, valor]) => {
    if (valor) parametros.set(clave, valor);
  });
  contenedor.innerHTML = '<p class="sutil">Cargando movimientos…</p>';
  try {
    const respuesta = await fetch(`/api/movements?${parametros}`, { credentials: 'same-origin' });
    const resultado = await respuesta.json();
    if (!respuesta.ok) throw new Error(resultado.error || 'No se pudieron cargar los movimientos.');
    if (solicitud !== solicitudMovimientos || vista !== 'movimientos') return;
    contenedor.classList.remove('mal');
    const paginaMaxima = Math.max(1, resultado.pages);
    const elementos = resultado.items.map((movimiento) => `
      <div class="fila">
        <div><h3>${esc(movimiento.categoria)}</h3><span class="sutil">${fechaBonita(movimiento.fecha)}${movimiento.nota ? ' · ' + esc(movimiento.nota) : ''}</span></div>
        <div class="derecha"><span class="${movimiento.tipo === 'ingreso' ? 'bien' : 'mal'}">${movimiento.tipo === 'ingreso' ? '+' : '−'} ${dinero(movimiento.monto, movimiento.moneda)}</span>
          <button class="enlace" data-borrar="movimientos" data-id="${esc(movimiento.id)}" aria-label="Borrar movimiento">×</button></div>
      </div>`).join('');
    contenedor.innerHTML = `${elementos || vacio('No hay movimientos con esos filtros.')}
      <div class="paginacion"><span class="sutil">${resultado.total} movimiento${resultado.total === 1 ? '' : 's'} · Página ${paginaMovimientos} de ${paginaMaxima}</span>
        <div class="acciones"><button class="boton suave chico" data-pagina="${Math.max(1, paginaMovimientos - 1)}" ${paginaMovimientos <= 1 ? 'disabled' : ''}>Anterior</button>
        <button class="boton suave chico" data-pagina="${Math.min(paginaMaxima, paginaMovimientos + 1)}" ${paginaMovimientos >= paginaMaxima ? 'disabled' : ''}>Siguiente</button></div></div>`;
  } catch (error) {
    if (solicitud !== solicitudMovimientos || vista !== 'movimientos') return;
    console.error('No se pudieron consultar los movimientos', error);
    contenedor.textContent = error.message || 'No se pudieron cargar los movimientos.';
    contenedor.classList.add('mal');
  }
}

window.addEventListener('popstate', () => {
  const destino = location.pathname.startsWith('/app/') ? location.pathname.slice('/app/'.length) : 'resumen';
  if (!vistas[destino]) return;
  vista = destino;
  $('#hub-dialog').close();
  $('#hub-open').setAttribute('aria-expanded', 'false');
  dibujar(false);
  window.scrollTo(0, 0);
});

document.addEventListener('submit', async (ev) => {
  if (ev.target.id !== 'invitar-form') return;
  ev.preventDefault();
  const form = ev.target;
  const button = form.querySelector('button[type="submit"]');
  const status = $('#invitar-status');
  button.disabled = true;
  status.classList.remove('mal');
  status.textContent = 'Enviando invitación…';
  try {
    const respuesta = await fetch('/api/auth/invitations', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify(Object.fromEntries(new FormData(form))),
    });
    const resultado = await respuesta.json();
    if (!respuesta.ok) throw new Error(resultado.error || 'No se pudo enviar la invitación.');
    form.reset();
    status.textContent = resultado.message;
  } catch (error) {
    status.classList.add('mal');
    status.textContent = error.message || 'No se pudo enviar la invitación.';
  } finally {
    button.disabled = false;
  }
});

document.addEventListener('click', (ev) => {
  const b = ev.target.closest('button');
  if (!b) return;
  const d = b.dataset;
  if (d.vista) irAVista(d.vista, Math.sign(ordenVistas.indexOf(d.vista) - ordenVistas.indexOf(vista)));
  else if (d.pagina) { paginaMovimientos = Number(d.pagina); cargarPaginaMovimientos(); }
  else if (d.periodo) { periodo = d.periodo; dibujar(); }
  else if (d.filtro) { filtroPrioridad = Number(d.filtro); dibujar(); }
  else if (d.dia) { diaElegido = d.dia; dibujar(false); }
  else if (d.mes) { mesCalendario = sumarMeses(mesCalendario + '-01', Number(d.mes)).slice(0, 7); diaElegido = mesCalendario + '-01'; dibujar(); }
  else if (d.quitar) { delete datos.presupuestos[d.quitar]; guardar('Límite quitado'); }
  else if (d.aporte) {
    if (!confirm('¿Borrar este aporte?')) return;
    const meta = datos.metas.find((m) => m.id === d.id);
    meta.aportes = meta.aportes.filter((a) => a.id !== d.aporte);
    guardar('Aporte borrado');
  } else if (d.borrar) {
    if (!confirm('¿Borrar este registro?')) return;
    datos[d.borrar] = datos[d.borrar].filter((x) => x.id !== d.id);
    guardar('Borrado');
  } else if (d.accion) acciones[d.accion](d.id);
  else if (b.id === 'hub-open') {
    $('#hub-dialog').showModal();
    b.setAttribute('aria-expanded', 'true');
  } else if (b.id === 'hub-close') {
    $('#hub-dialog').close();
    $('#hub-open').setAttribute('aria-expanded', 'false');
  }
  else if (b.id === 'boton-nuevo') formMovimiento();
});

$('#hub-dialog').addEventListener('click', (ev) => {
  if (ev.target === ev.currentTarget) {
    ev.currentTarget.close();
    $('#hub-open').setAttribute('aria-expanded', 'false');
  }
});
$('#hub-dialog').addEventListener('close', () => $('#hub-open').setAttribute('aria-expanded', 'false'));

document.addEventListener('input', (ev) => {
  if (ev.target.id !== 'recorte') return;
  recorte = Number(ev.target.value);
  const p = promedioMensual(datos);
  const extra = CATEGORIAS_GASTO.filter((c) => !c.esencial).reduce((s, c) => s + (p.porCategoria[c.nombre] || 0), 0) * (recorte / 100);
  $('#recorte-pct').textContent = recorte + '%';
  $('#extra-mes').textContent = dinero(extra);
  $('#extra-ano').textContent = dinero(extra * 12);
});

document.addEventListener('change', async (ev) => {
  if (ev.target.name === 'tema') {
    if (!['sistema', 'claro', 'oscuro'].includes(ev.target.value)) return;
    datos.ajustes.tema = ev.target.value;
    aplicarTema();
    document.querySelector('#theme-toggle')?.addEventListener('click', () => {
      const actual = datos.ajustes.tema || 'sistema';
      const siguiente = actual === 'sistema' ? 'claro' : actual === 'claro' ? 'oscuro' : 'sistema';
      datos.ajustes.tema = siguiente;
      aplicarTema();
      guardar('Tema actualizado');
    });
    guardar('Apariencia actualizada');
    return;
  }
  if (ev.target.id === 'tasa') {
    const tasa = Number(ev.target.value);
    if (Number.isFinite(tasa) && tasa >= 1 && tasa <= 99999999.999999) {
      datos.ajustes.tasaUSD = tasa;
      datos.ajustes.actualizacionTasaUSD = false;
      datos.ajustes.fechaTasaUSD = '';
      estadoActualizacionTasaUSD = '';
      guardar('Tasa manual guardada');
    } else {
      ev.target.value = datos.ajustes.tasaUSD;
      avisar('La tasa no es válida para el espacio de trabajo');
    }
    return;
  }
  if (ev.target.id !== 'importar' || !ev.target.files[0]) return;
  try {
    if (ev.target.files[0].size > 10 * 1024 * 1024) throw new Error('Backup exceeds the size limit');
    const archivo = JSON.parse(await ev.target.files[0].text());
    if (!archivo || typeof archivo !== 'object' || Array.isArray(archivo)) throw new Error('Invalid backup root');
    const base = datosVacios();
    const nuevo = {
      ...base,
      ...archivo,
      ajustes: { ...base.ajustes, ...(archivo.ajustes || {}) },
      gastosMensuales: archivo.gastosMensuales || [],
    };
    if (!validarDatos(nuevo)) throw new Error('Invalid backup structure');
    if (!confirm('Esto reemplaza los datos actuales. ¿Continuar?')) return;
    datos = nuevo;
    guardar('Datos importados');
  } catch {
    avisar('Ese archivo no es un respaldo válido');
  }
});

aplicarTema();
window.financeRefreshCurrencyRate = actualizarTasaUSD;
window.addEventListener('finance:cookie-consent', (event) => {
  if (event.detail.choice === 'accepted') actualizarTasaUSD();
  else if (controladorTasaUSDActivo) controladorTasaUSDActivo.abort();
});
const preferenciaColor = matchMedia('(prefers-color-scheme: dark)');
if (preferenciaColor.addEventListener) preferenciaColor.addEventListener('change', () => {
  if (!datos.ajustes.tema || datos.ajustes.tema === 'sistema') aplicarTema();
});
else if (preferenciaColor.addListener) preferenciaColor.addListener(() => {
  if (!datos.ajustes.tema || datos.ajustes.tema === 'sistema') aplicarTema();
});
dibujar();
actualizarTasaUSD();
setInterval(() => {
  if (document.visibilityState === 'visible' &&
      Date.now() - ultimaConsultaTasaUSD >= 12 * 60 * 60 * 1000) actualizarTasaUSD();
}, 12 * 60 * 60 * 1000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' &&
      Date.now() - ultimaConsultaTasaUSD >= 12 * 60 * 60 * 1000) actualizarTasaUSD();
});
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('/sw.js').catch(() => avisar('No se pudo activar el modo sin conexión.'));
}
