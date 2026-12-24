(() => {
  const storageKey = 'mis-finanzas-cookie-preferences';
  const allowedChoices = new Set(['accepted', 'rejected']);
  let choice = null;
  const banner = document.querySelector('#cookie-banner');
  const bannerStatus = document.querySelector('#cookie-status');
  const settingsStatus = document.querySelector('#cookie-settings-status');

  try {
    const stored = JSON.parse(localStorage.getItem(storageKey) || 'null');
    if (stored && stored.version === 1 && allowedChoices.has(stored.choice)) choice = stored.choice;
  } catch (error) {
    console.error('No se pudieron leer las preferencias de cookies', error);
  }

  window.financeCookieConsent = choice;
  if (banner) banner.hidden = choice !== null;
  if (settingsStatus && choice) {
    settingsStatus.textContent = choice === 'accepted'
      ? 'Tu preferencia actual: funciones opcionales aceptadas.'
      : 'Tu preferencia actual: funciones opcionales rechazadas.';
  }

  function setChoice(nextChoice) {
    if (!allowedChoices.has(nextChoice)) throw new Error('La preferencia de cookies no es válida.');
    try {
      localStorage.setItem(storageKey, JSON.stringify({
        version: 1,
        choice: nextChoice,
        decidedAt: new Date().toISOString(),
      }));
    } catch (error) {
      console.error('No se pudo guardar la preferencia de cookies', error);
      const status = settingsStatus || bannerStatus;
      if (status) status.textContent = 'No se pudo guardar tu elección en este dispositivo. Revisa la configuración del navegador e inténtalo de nuevo.';
      return;
    }

    choice = nextChoice;
    window.financeCookieConsent = choice;
    if (banner) banner.hidden = true;
    const status = settingsStatus || bannerStatus;
    if (status) status.textContent = choice === 'accepted'
      ? 'Aceptaste las funciones opcionales.'
      : 'Rechazaste las funciones opcionales. Las funciones esenciales siguen activas.';
    window.dispatchEvent(new CustomEvent('finance:cookie-consent', { detail: { choice } }));
  }

  document.querySelector('#cookie-accept')?.addEventListener('click', () => setChoice('accepted'));
  document.querySelector('#cookie-reject')?.addEventListener('click', () => setChoice('rejected'));
  document.querySelector('#cookie-settings-accept')?.addEventListener('click', () => setChoice('accepted'));
  document.querySelector('#cookie-settings-reject')?.addEventListener('click', () => setChoice('rejected'));
  const year = document.querySelector('#footer-year');
  if (year) year.textContent = String(new Date().getFullYear());
})();
