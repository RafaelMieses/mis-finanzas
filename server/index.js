require('dotenv').config();

const path = require('node:path');
const express = require('express');
const cookieParser = require('cookie-parser');
const helmet = require('helmet');
const { z } = require('zod');
const { prisma } = require('./db');
const { router: authRouter } = require('./auth');
const { router: financeRouter } = require('./finance');

const app = express();
const port = Number(process.env.PORT || 3000);
const appOrigin = process.env.APP_ORIGIN;
const isProduction = process.env.NODE_ENV === 'production';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL es obligatorio.');
if (!appOrigin) throw new Error('APP_ORIGIN es obligatorio para validar solicitudes de navegador.');
let publicOrigin;
try {
  publicOrigin = new URL(appOrigin);
} catch {
  throw new Error('APP_ORIGIN debe ser un origen URL valido.');
}
if (publicOrigin.origin !== appOrigin || (isProduction && publicOrigin.protocol !== 'https:')) {
  throw new Error('APP_ORIGIN debe ser un origen exacto y usar HTTPS en produccion.');
}

app.disable('x-powered-by');
if (isProduction) app.set('trust proxy', 1);
app.use((req, res, next) => {
  if (isProduction && !req.secure) {
    return res.redirect(308, `${appOrigin}${req.originalUrl.startsWith('/') ? req.originalUrl : `/${req.originalUrl}`}`);
  }
  next();
});
app.use(helmet({
  hsts: { maxAge: 31536000, includeSubDomains: true, preload: true },
  xContentTypeOptions: true,
  xFrameOptions: { action: 'deny' },
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      baseUri: ["'none'"],
      objectSrc: ["'none'"],
      formAction: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:'],
      connectSrc: ["'self'", 'https://cdn.jsdelivr.net', 'https://latest.currency-api.pages.dev'],
      workerSrc: ["'self'"],
      frameAncestors: ["'none'"],
    },
  },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
}));
app.use(express.json({ limit: '5mb', strict: true }));
app.use(cookieParser());

app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

app.use('/api', (req, res, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    if (req.get('origin') !== appOrigin || req.get('x-requested-with') !== 'XMLHttpRequest') {
      return res.status(403).json({ error: 'Solicitud de origen no permitida.' });
    }
    if (!req.is('application/json')) return res.status(415).json({ error: 'Se requiere application/json.' });
  }
  next();
});

app.get('/api/health', async (req, res, next) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: 'ok' });
  } catch (error) {
    next(error);
  }
});

app.use('/api/auth', authRouter);
app.use('/api', financeRouter);
app.use('/api', (req, res) => res.status(404).json({ error: 'Endpoint no encontrado.' }));

const adminBasePath = process.env.ADMIN_BASE_PATH || '/__control-privado';
if (!/^\/[A-Za-z0-9/_-]+$/.test(adminBasePath) || adminBasePath === '/' || adminBasePath === '/admin') {
  throw new Error('ADMIN_BASE_PATH debe ser una ruta privada absoluta y no puede ser /admin.');
}
app.use(adminBasePath, require('./admin').router);

const publicDirectory = path.resolve(__dirname, '..');
const staticAsset = /^\/(?:css\/[^/]+\.css|js\/[^/]+\.js|img\/[^/]+|manifest\.webmanifest|sw\.js)$/;
const appRoute = /^\/app\/(?:resumen|movimientos|metas|calendario|ahorro|gastos-mensuales|pagos|ajustes)$/;
const legalPages = new Map([
  ['/privacidad', 'privacidad.html'],
  ['/terminos', 'terminos.html'],
  ['/cookies', 'cookies.html'],
]);
app.use((req, res, next) => {
  if (staticAsset.test(req.path)) return next();
  if (req.method === 'GET' && legalPages.has(req.path) && req.accepts('html')) {
    return res.sendFile(path.join(publicDirectory, legalPages.get(req.path)));
  }
  if (req.method === 'GET' && req.path === '/robots.txt') {
    res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /app/\nDisallow: ${adminBasePath}/\nSitemap: ${appOrigin}/sitemap.xml\n`);
    return;
  }
  if (req.method === 'GET' && req.path === '/sitemap.xml') {
    const urls = ['/privacidad', '/terminos', '/cookies']
      .map((route) => `<url><loc>${appOrigin}${route}</loc></url>`)
      .join('');
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`);
    return;
  }
  if (req.method === 'GET' && (req.path === '/' || req.path === '/index.html' || appRoute.test(req.path)) && req.accepts('html')) {
    if (appRoute.test(req.path)) res.set('X-Robots-Tag', 'noindex, nofollow');
    return res.sendFile(path.join(publicDirectory, 'index.html'));
  }
  res.status(404).send('No encontrado.');
});
app.use(express.static(publicDirectory, { index: false, dotfiles: 'deny', maxAge: 0 }));
app.use((req, res) => res.status(404).send('No encontrado.'));

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof z.ZodError) {
    return res.status(400).json({ error: 'Los datos enviados no son validos.', fields: error.issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message })) });
  }
  if (error.status && error.status < 500) return res.status(error.status).json({ error: error.message });
  if (error.code === 'P2002') return res.status(409).json({ error: 'El registro ya existe.' });
  console.error('Error de solicitud', {
    method: req.method,
    path: req.path,
    code: error.code,
  });
  res.status(500).json({ error: 'Ocurrio un error interno. Intenta nuevamente.' });
});

const server = app.listen(port, () => {
  console.log(`Mis Finanzas disponible en ${appOrigin}`);
});

async function shutdown() {
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
