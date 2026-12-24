(() => {
  const appleCurve = 'cubic-bezier(0.22, 1, 0.36, 1)';
  const spring = { type: 'spring', stiffness: 380, damping: 32, mass: 0.8 };

  window.finanrdMotion = {
    appleCurve,
    spring,
    enter: { opacity: [0, 1], y: [10, 0], duration: 420, easing: appleCurve },
    stagger: { step: 40, from: 0 },
    tap: { scale: 0.97 },
  };

  window.finanrdMotion.reduce = () =>
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
})();
