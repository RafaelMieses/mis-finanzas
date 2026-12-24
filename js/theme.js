(() => {
  const storageKey = 'finanrd-theme';
  const allowed = new Set(['sistema', 'claro', 'oscuro']);

  function getPreference() {
    try {
      const saved = localStorage.getItem(storageKey);
      return allowed.has(saved) ? saved : 'sistema';
    } catch {
      return 'sistema';
    }
  }

  function resolveTheme(preference = getPreference()) {
    return preference === 'sistema'
      ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'oscuro' : 'claro')
      : preference;
  }

  function applyTheme(preference = getPreference(), persist = true) {
    const theme = resolveTheme(preference);
    document.documentElement.dataset.tema = theme;
    document.documentElement.dataset.temaPreferido = preference;
    document.querySelector('meta[name="theme-color"]')?.setAttribute(
      'content',
      theme === 'oscuro' ? '#09090B' : '#FFFFFF',
    );
    if (persist) {
      try { localStorage.setItem(storageKey, preference); } catch {}
    }
  }

  window.finanrdTheme = { getPreference, resolveTheme, applyTheme };
  applyTheme(getPreference(), false);

  window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
    if (getPreference() === 'sistema') applyTheme('sistema', false);
  });
})();
