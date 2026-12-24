(() => {
  const base = window.location.pathname.replace(/\/$/, '');
  const status = document.querySelector('#status');

  document.querySelector('#admin-theme-toggle')?.addEventListener('click', () => {
    const current = document.documentElement.dataset.tema === 'oscuro' ? 'claro' : 'oscuro';
    window.finanrdTheme?.applyTheme(current);
  });

  async function api(path, options = {}) {
    const response = await fetch(`${base}${path}`, {
      ...options,
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest', ...(options.headers || {}) },
      credentials: 'same-origin',
    });
    if (!response.ok) throw new Error(response.status === 404 ? 'No disponible.' : `Error ${response.status}`);
    return response.status === 204 ? null : response.json();
  }

  function setStatus(message) { if (status) status.textContent = message; }

  async function loadOverview() {
    setStatus('Cargando...');
    const data = await api('/api/overview');
    const labels = { totalUsers: 'Usuarios', active24h: 'Activos 24h', active7d: 'Activos 7d', active30d: 'Activos 30d', criticalErrors: 'Errores críticos' };
    document.querySelector('#overview-cards').innerHTML = Object.entries(data.metrics).map(([key, value]) =>
      `<div class="card"><span>${labels[key]}</span><strong>${value}</strong></div>`).join('');
    document.querySelector('#recent-activity').textContent = data.recentActivity.map((item) => `${item.createdAt} · ${item.eventType}`).join('\n');
    setStatus('Actualizado');
  }

  async function loadUsers() {
    setStatus('Cargando...');
    const params = new URLSearchParams();
    const search = document.querySelector('#user-search').value.trim();
    const role = document.querySelector('#user-role').value;
    const state = document.querySelector('#user-state').value;
    if (search) params.set('search', search);
    if (role) params.set('role', role);
    if (state) params.set('state', state);
    const data = await api(`/api/users?${params}`);
    document.querySelector('#users-body').innerHTML = data.users.map((user) => {
      const stateLabel = user.deletedAt ? 'Eliminado' : user.isActive ? 'Activo' : 'Suspendido';
      return `<tr><td>${escapeHtml(user.fullName)}<br><small>${escapeHtml(user.email)}</small></td><td>${user.role}</td><td>${stateLabel}</td><td>${user.consentAcceptedAt ? 'Aceptada' : 'Pendiente'}</td><td>${new Date(user.createdAt).toISOString()}</td><td><button type="button" data-action="revoke" data-id="${user.id}">Cerrar sesiones</button></td></tr>`;
    }).join('');
    setStatus(`${data.total} usuarios`);
  }

  async function loadAudit() {
    setStatus('Cargando...');
    const params = new URLSearchParams();
    const action = document.querySelector('#audit-action').value.trim();
    const severity = document.querySelector('#audit-severity').value;
    if (action) params.set('action', action);
    if (severity) params.set('severity', severity);
    const data = await api(`/api/audit?${params}`);
    document.querySelector('#audit-body').innerHTML = data.logs.map((log) =>
      `<tr><td>${new Date(log.createdAt).toISOString()}</td><td>${escapeHtml(log.actorId || '-')}</td><td>${escapeHtml(log.action)}</td><td>${escapeHtml(log.entity)}</td><td>${escapeHtml(log.severity)}</td></tr>`).join('');
    setStatus(`${data.total} eventos`);
  }

  async function loadSettings() {
    setStatus('Cargando...');
    const [settings, health] = await Promise.all([api('/api/settings'), api('/api/health')]);
    document.querySelector('#settings-output').textContent = JSON.stringify(settings.settings, null, 2);
    document.querySelector('#health-output').textContent =
      `Errores recientes: ${health.errors.length}\nWebhooks recientes: ${health.webhooks.length}`;
    setStatus('Actualizado');
  }

  function escapeHtml(value) {
    const div = document.createElement('div');
    div.textContent = String(value);
    return div.innerHTML;
  }

  document.querySelectorAll('[data-view]').forEach((button) => button.addEventListener('click', () => {
    document.querySelectorAll('[data-view]').forEach((item) => item.removeAttribute('aria-current'));
    button.setAttribute('aria-current', 'page');
    const view = button.dataset.view;
    document.querySelectorAll('main > section').forEach((section) => { section.hidden = true; });
    document.querySelector(`#${view}-view`).hidden = false;
    document.querySelector('#view-title').textContent = { overview: 'Resumen ejecutivo', users: 'Usuarios', audit: 'Auditoría', health: 'Configuración y salud' }[view];
    if (view === 'overview') loadOverview().catch((error) => setStatus(error.message));
    if (view === 'users') loadUsers().catch((error) => setStatus(error.message));
    if (view === 'audit') loadAudit().catch((error) => setStatus(error.message));
    if (view === 'health') loadSettings().catch((error) => setStatus(error.message));
  }));

  document.querySelector('#load-users').addEventListener('click', () => loadUsers().catch((error) => setStatus(error.message)));
  document.querySelector('#load-audit').addEventListener('click', () => loadAudit().catch((error) => setStatus(error.message)));
  document.querySelector('#users-body').addEventListener('click', async (event) => {
    const button = event.target.closest('[data-action="revoke"]');
    if (!button) return;
    if (!window.confirm('¿Cerrar todas las sesiones de este usuario?')) return;
    await api(`/api/users/${button.dataset.id}/sessions/revoke`, { method: 'POST' });
    await loadUsers();
  });
  document.querySelector('#save-setting').addEventListener('click', async () => {
    const key = document.querySelector('#setting-key').value.trim();
    let value;
    try { value = JSON.parse(document.querySelector('#setting-value').value); } catch { setStatus('JSON de configuración inválido'); return; }
    await api(`/api/settings/${encodeURIComponent(key)}`, { method: 'PUT', body: JSON.stringify({ value }) });
    await loadSettings();
  });

  loadOverview().catch((error) => setStatus(error.message));
})();
