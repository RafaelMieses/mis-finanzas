(() => {
  const screen = document.querySelector('#auth-screen');
  const shell = document.querySelector('#app-shell');
  const form = document.querySelector('#auth-form');
  const submit = document.querySelector('#auth-submit');
  const errorBox = document.querySelector('#auth-error');
  const message = document.querySelector('#auth-message');
  const modes = {
    login: { title: 'Inicia sesión', submit: 'Entrar', message: 'Accede a tu espacio financiero seguro.' },
    register: { title: 'Crea tu cuenta', submit: 'Crear cuenta', message: 'Tu espacio privado se prepara al registrarte.' },
    forgot: { title: 'Recuperar contraseña', submit: 'Enviar instrucciones', message: 'Si el correo está registrado, recibirás instrucciones.' },
    reset: { title: 'Nueva contraseña', submit: 'Actualizar contraseña', message: 'Elige una contraseña segura de al menos 12 caracteres.' },
    invite: { title: 'Únete a un espacio', submit: 'Aceptar invitación', message: 'Completa tu cuenta para acceder al espacio compartido.' },
  };
  const query = new URLSearchParams(location.search);
  let mode = query.has('reset') ? 'reset' : query.has('invite') ? 'invite' : 'login';
  const allowedRoutes = new Set(['resumen', 'movimientos', 'metas', 'calendario', 'ahorro', 'gastos-mensuales', 'pagos', 'ajustes']);
  const directRoute = location.pathname.match(/^\/app\/([a-z-]+)$/);
  let requestedRoute = directRoute && allowedRoutes.has(directRoute[1]) ? `/app/${directRoute[1]}` : '';

  async function request(url, options = {}) {
    const response = await fetch(url, {
      credentials: 'same-origin',
      ...options,
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' } : {}),
        ...(options.headers || {}),
      },
    });
    const body = response.status === 204 ? null : await response.json();
    if (!response.ok) {
      const error = new Error(body && body.error ? body.error : 'No se pudo completar la solicitud.');
      error.status = response.status;
      throw error;
    }
    return body;
  }

  function setMode(nextMode) {
    mode = nextMode;
    const config = modes[mode];
    form.reset();
    document.querySelector('#auth-title').textContent = config.title;
    document.querySelector('#auth-message').textContent = config.message;
    submit.textContent = config.submit;
    document.querySelector('#auth-name-label').hidden = mode !== 'register' && mode !== 'invite';
    document.querySelector('#auth-org-label').hidden = mode !== 'register';
    document.querySelector('#privacy-consent-label').hidden = mode === 'forgot' || mode === 'reset';
    document.querySelector('#auth-email-label').hidden = mode === 'invite' || mode === 'reset';
    form.elements.fullName.required = mode === 'register' || mode === 'invite';
    form.elements.privacyConsent.required = mode !== 'forgot' && mode !== 'reset';
    const passwordLabel = document.querySelector('#auth-password-label');
    passwordLabel.hidden = mode === 'forgot';
    const password = form.elements.password;
    password.required = mode !== 'forgot';
    password.autocomplete = mode === 'login' ? 'current-password' : 'new-password';
    form.elements.email.required = mode === 'login' || mode === 'register' || mode === 'forgot';
    form.elements.token.value = query.get('reset') || '';
    form.elements.inviteToken.value = query.get('invite') || '';
    document.querySelector('#auth-links').hidden = mode === 'reset' || mode === 'invite';
    errorBox.textContent = '';
  }

  async function openWorkspace(user) {
    const initialData = await request('/api/data');
    window.financeInitialData = initialData;
    window.financeRevision = initialData.revision;
    window.financeUserRole = user.role;
    document.querySelector('#user-name').textContent = user.fullName;
    document.querySelector('#viewer-badge').hidden = user.role !== 'viewer';
    document.querySelector('#skip-link').href = '#contenido';
    screen.hidden = true;
    shell.hidden = false;
    if (!document.querySelector('script[data-finance-app]')) {
      const script = document.createElement('script');
      script.src = '/js/app.js';
      script.dataset.financeApp = '';
      script.onerror = () => {
        shell.hidden = true;
        screen.hidden = false;
        errorBox.textContent = 'No se pudo cargar la aplicación. Recarga la página para volver a intentarlo.';
      };
      document.body.append(script);
    }
    history.replaceState(null, '', requestedRoute || '/app/resumen');
  }

  document.querySelector('#auth-links').addEventListener('click', (event) => {
    const button = event.target.closest('[data-auth-mode]');
    if (button) setMode(button.dataset.authMode);
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorBox.textContent = '';
    submit.disabled = true;
    submit.textContent = 'Procesando…';
    try {
      if (mode === 'login' || mode === 'register') {
        const path = mode === 'login' ? '/api/auth/login' : '/api/auth/register';
        const values = Object.fromEntries(new FormData(form));
        values.consentAccepted = form.elements.privacyConsent.checked;
        if (mode === 'login') {
          delete values.fullName;
          delete values.organizationName;
        } else {
          values.organizationName = values.organizationName.trim() || undefined;
        }
        delete values.inviteToken;
        delete values.privacyConsent;
        const { user } = await request(path, { method: 'POST', body: JSON.stringify(values) });
        await openWorkspace(user);
      } else if (mode === 'invite') {
        const values = Object.fromEntries(new FormData(form));
        const { user } = await request('/api/auth/invitations/accept', {
          method: 'POST',
          body: JSON.stringify({
            token: values.inviteToken,
            fullName: values.fullName,
            password: values.password,
            consentAccepted: form.elements.privacyConsent.checked,
          }),
        });
        await openWorkspace(user);
      } else if (mode === 'forgot') {
        const values = Object.fromEntries(new FormData(form));
        const result = await request('/api/auth/password/forgot', { method: 'POST', body: JSON.stringify({ email: values.email }) });
        message.textContent = result.message;
        setMode('login');
        message.textContent = result.message;
      } else {
        const values = Object.fromEntries(new FormData(form));
        const result = await request('/api/auth/password/reset', {
          method: 'POST',
          body: JSON.stringify({ token: values.token, password: values.password }),
        });
        history.replaceState(null, '', location.pathname);
        setMode('login');
        message.textContent = result.message;
      }
    } catch (error) {
      errorBox.textContent = error.message || 'No se pudo conectar con el servidor.';
    } finally {
      submit.disabled = false;
      submit.textContent = modes[mode].submit;
    }
  });

  document.querySelector('#logout').addEventListener('click', async () => {
    const button = document.querySelector('#logout');
    const status = document.querySelector('#session-error');
    button.disabled = true;
    status.hidden = true;
    try {
      await request('/api/auth/logout', { method: 'POST', body: '{}' });
      location.replace('/');
    } catch (error) {
      status.textContent = error.message;
      status.hidden = false;
    } finally {
      button.disabled = false;
    }
  });

  setMode(mode);
  if (mode !== 'reset' && mode !== 'invite') {
    request('/api/auth/me')
      .then(({ user }) => openWorkspace(user))
      .catch((error) => {
        if (error.status !== 401) errorBox.textContent = error.message || 'No se pudo conectar con el servidor.';
      });
  }
})();
