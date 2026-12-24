const crypto = require('node:crypto');
const express = require('express');
const { z } = require('zod');
const { prisma } = require('./db');
const { requireAuth } = require('./auth');

const router = express.Router();
const attemptLimits = new Map();

function ipApprox(req) {
  const raw = req.ip || '';
  if (raw.includes(':')) {
    const parts = raw.replace(/^.*:/, '').split(':').filter(Boolean);
    return parts.length ? `${parts.slice(0, 4).join(':')}::` : 'unknown';
  }
  const parts = raw.split('.');
  if (parts.length === 4) return `${parts.slice(0, 3).join('.')}.0`;
  return 'unknown';
}

function userAgent(req) {
  return String(req.get('user-agent') || '').slice(0, 512);
}

function limited(key, maximum, windowMs) {
  const now = Date.now();
  const current = attemptLimits.get(key);
  if (!current || current.until <= now) {
    attemptLimits.set(key, { count: 1, until: now + windowMs });
    return false;
  }
  current.count += 1;
  return current.count > maximum;
}

async function writeActivity(actorId, action, entityType, entityId, req, severity = 'info', metadata = {}, beforeData = null, afterData = null) {
  await prisma.$transaction([
    prisma.activityEvent.create({
      data: {
        userId: actorId,
        eventType: action,
        severity,
        metadata,
        ipAddress: ipApprox(req),
        userAgent: userAgent(req),
      },
    }),
    prisma.auditLog.create({
      data: {
        organizationId: await getActorOrganizationId(actorId),
        actorId,
        action,
        entity: entityType,
        entityId,
        metadata,
        ipAddress: ipApprox(req),
        userAgent: userAgent(req),
        severity,
        beforeData,
        afterData,
      },
    }),
  ]);
}

async function getActorOrganizationId(actorId) {
  const membership = await prisma.organizationMember.findFirst({
    where: { userId: actorId },
    select: { organizationId: true },
  });
  if (!membership) throw new Error('El administrador no pertenece a una organización.');
  return membership.organizationId;
}

async function requirePlatformAdmin(req, res, next) {
  try {
    const admin = await prisma.adminUser.findUnique({
      where: { userId: req.auth.userId },
    });
    const mfaRecentlyVerified = req.auth.user.mfaVerifiedAt &&
      req.auth.user.mfaVerifiedAt > new Date(Date.now() - 15 * 60 * 1000);
    if (!admin?.isActive || !req.auth.user.isActive || req.auth.user.deletedAt ||
      (admin.mfaRequired && !mfaRecentlyVerified)) {
      await writeActivity(
        req.auth.userId,
        'admin.access_denied',
        'admin_route',
        req.path,
        req,
        'warning',
        { reason: 'not_active_admin_or_mfa_missing' },
      ).catch(() => {});
      return res.status(404).send('No encontrado.');
    }
    req.platformAdmin = admin;
    next();
  } catch (error) {
    next(error);
  }
}

router.use((req, res, next) => {
  req.adminHidden = true;
  next();
});
router.use(requireAuth);

router.use((req, res, next) => {
  if (limited(`admin:${req.ip}:${req.path}`, 120, 60 * 1000)) {
    res.status(429).set('Retry-After', '60').send('No encontrado.');
    return;
  }
  requirePlatformAdmin(req, res, next);
});

router.use((req, res, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    if (req.get('origin') !== process.env.APP_ORIGIN || req.get('x-requested-with') !== 'XMLHttpRequest') {
      return res.status(403).json({ error: 'Solicitud de origen no permitida.' });
    }
  }
  next();
});

router.get('/', (req, res) => {
  res.set('X-Robots-Tag', 'noindex, nofollow');
  res.sendFile(require('node:path').resolve(__dirname, '..', 'admin.html'));
});

router.get('/admin.js', (req, res) => {
  res.set('Content-Type', 'application/javascript');
  res.set('X-Robots-Tag', 'noindex, nofollow');
  res.sendFile(require('node:path').resolve(__dirname, '..', 'js', 'admin.js'));
});

router.get('/api/overview', async (req, res, next) => {
  try {
    const now = new Date();
    const [totalUsers, active24h, active7d, active30d, criticalErrors, recentUsers, recentActivity] = await Promise.all([
      prisma.user.count({ where: { deletedAt: null } }),
      prisma.userSession.count({ where: { lastUsedAt: { gte: new Date(now.getTime() - 24 * 60 * 60 * 1000) } } }),
      prisma.userSession.count({ where: { lastUsedAt: { gte: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) } } }),
      prisma.userSession.count({ where: { lastUsedAt: { gte: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000) } } }),
      prisma.errorLog.count({ where: { level: 'critical', createdAt: { gte: new Date(now.getTime() - 24 * 60 * 60 * 1000) } } }),
      prisma.user.findMany({
        where: { deletedAt: null, createdAt: { gte: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000) } },
        select: { createdAt: true },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.activityEvent.findMany({ take: 10, orderBy: { createdAt: 'desc' } }),
    ]);
    res.json({
      metrics: { totalUsers, active24h, active7d, active30d, criticalErrors },
      registrationTrend: recentUsers.map((row) => ({ date: row.createdAt.toISOString().slice(0, 10) })),
      recentActivity,
    });
  } catch (error) {
    next(error);
  }
});

router.get('/api/users', async (req, res, next) => {
  try {
    const query = z.object({
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(25),
      search: z.string().trim().max(160).optional(),
      role: z.enum(['admin', 'member', 'viewer']).optional(),
      state: z.enum(['active', 'suspended', 'pending', 'deleted']).optional(),
      privacy: z.enum(['accepted', 'missing']).optional(),
    }).parse(req.query);
    const where = {
      ...(query.search ? { OR: [{ email: { contains: query.search, mode: 'insensitive' } }, { fullName: { contains: query.search, mode: 'insensitive' } }] } : {}),
      ...(query.role ? { role: query.role } : {}),
      ...(query.state === 'active' ? { isActive: true, deletedAt: null } : {}),
      ...(query.state === 'suspended' ? { isActive: false, deletedAt: null } : {}),
      ...(query.state === 'deleted' ? { deletedAt: { not: null } } : {}),
      ...(query.state === 'pending' ? { consentAcceptedAt: null, deletedAt: null } : {}),
      ...(query.privacy === 'accepted' ? { consentAcceptedAt: { not: null } } : {}),
      ...(query.privacy === 'missing' ? { consentAcceptedAt: null } : {}),
    };
    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true, email: true, fullName: true, role: true, isActive: true,
          consentAcceptedAt: true, privacyPolicyVersion: true, createdAt: true, deletedAt: true,
          memberships: { include: { organization: { select: { id: true, name: true } } } },
        },
      }),
      prisma.user.count({ where }),
    ]);
    res.json({ users, total, page: query.page, pageSize: query.pageSize });
  } catch (error) {
    next(error);
  }
});

router.get('/api/users/:id', async (req, res, next) => {
  try {
    const id = z.string().uuid().parse(req.params.id);
    const [user, activity, sessions] = await Promise.all([
      prisma.user.findUnique({
        where: { id },
        include: { memberships: { include: { organization: true } } },
      }),
      prisma.activityEvent.findMany({ where: { userId: id }, orderBy: { createdAt: 'desc' }, take: 100 }),
      prisma.userSession.findMany({ where: { userId: id, expiresAt: { gt: new Date() } }, orderBy: { lastUsedAt: 'desc' } }),
    ]);
    if (!user) return res.status(404).json({ error: 'Usuario no encontrado.' });
    res.json({ user, activity, activeSessions: sessions.length });
  } catch (error) {
    next(error);
  }
});

router.patch('/api/users/:id', async (req, res, next) => {
  try {
    const id = z.string().uuid().parse(req.params.id);
    const input = z.object({
      role: z.enum(['admin', 'member', 'viewer']).optional(),
      isActive: z.boolean().optional(),
      anonymize: z.boolean().optional(),
    }).refine((value) => Object.keys(value).length > 0).parse(req.body);
    const before = await prisma.user.findUnique({
      where: { id },
      include: { memberships: true },
    });
    if (!before) return res.status(404).json({ error: 'Usuario no encontrado.' });
    const after = await prisma.$transaction(async (tx) => {
      if (input.anonymize) {
        await tx.userSession.deleteMany({ where: { userId: id } });
        await tx.user.update({
          where: { id },
          data: {
            email: `deleted-${crypto.randomUUID()}@invalid.local`,
            fullName: 'Cuenta eliminada',
            isActive: false,
            deletedAt: new Date(),
            consentAcceptedAt: null,
            privacyPolicyVersion: null,
          },
        });
      } else {
        if (typeof input.isActive === 'boolean') {
          await tx.user.update({ where: { id }, data: { isActive: input.isActive } });
          if (!input.isActive) await tx.userSession.deleteMany({ where: { userId: id } });
        }
        if (input.role) {
          await tx.organizationMember.updateMany({
            where: { userId: id },
            data: { role: input.role },
          });
          await tx.user.update({ where: { id }, data: { role: input.role } });
        }
      }
      return tx.user.findUnique({ where: { id }, include: { memberships: true } });
    });
    await writeActivity(req.auth.userId, input.anonymize ? 'admin.user_anonymized' : 'admin.user_updated',
      'user', id, req, 'warning', { fields: Object.keys(input) },
      { role: before.role, isActive: before.isActive, deletedAt: before.deletedAt },
      { role: after.role, isActive: after.isActive, deletedAt: after.deletedAt });
    res.json({ user: after });
  } catch (error) {
    next(error);
  }
});

router.post('/api/users/:id/sessions/revoke', async (req, res, next) => {
  try {
    const id = z.string().uuid().parse(req.params.id);
    const count = await prisma.userSession.deleteMany({ where: { userId: id } });
    await writeActivity(req.auth.userId, 'admin.sessions_revoked', 'user', id, req, 'warning', { revoked: count.count });
    res.json({ revoked: count.count });
  } catch (error) {
    next(error);
  }
});

router.get('/api/audit', async (req, res, next) => {
  try {
    const query = z.object({
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(25),
      userId: z.string().uuid().optional(),
      action: z.string().trim().max(80).optional(),
      from: z.string().datetime().optional(),
      to: z.string().datetime().optional(),
      severity: z.enum(['info', 'warning', 'critical']).optional(),
    }).parse(req.query);
    const where = {
      ...(query.userId ? { actorId: query.userId } : {}),
      ...(query.action ? { action: { contains: query.action } } : {}),
      ...(query.severity ? { severity: query.severity } : {}),
      ...(query.from || query.to ? { createdAt: {
        ...(query.from ? { gte: new Date(query.from) } : {}),
        ...(query.to ? { lte: new Date(query.to) } : {}),
      } } : {}),
    };
    const [logs, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        orderBy: { createdAt: 'desc' },
      }),
      prisma.auditLog.count({ where }),
    ]);
    res.json({ logs, total, page: query.page, pageSize: query.pageSize });
  } catch (error) {
    next(error);
  }
});

router.get('/api/settings', async (_req, res, _next) => {
  const settings = await prisma.appSetting.findMany({ orderBy: { key: 'asc' } });
  res.json({ settings });
});

router.put('/api/settings/:key', async (req, res, next) => {
  try {
    const key = z.string().regex(/^[a-z][a-z0-9_.-]{1,79}$/).parse(req.params.key);
    const input = z.object({ value: z.unknown(), description: z.string().max(255).optional() }).parse(req.body);
    const before = await prisma.appSetting.findUnique({ where: { key } });
    const setting = await prisma.appSetting.upsert({
      where: { key },
      update: { value: input.value, description: input.description, updatedById: req.auth.userId },
      create: { key, value: input.value, description: input.description, updatedById: req.auth.userId },
    });
    await writeActivity(req.auth.userId, 'admin.setting_changed', 'app_setting', key, req, 'warning',
      { key }, before?.value, setting.value);
    res.json({ setting });
  } catch (error) {
    next(error);
  }
});

router.get('/api/health', async (req, res) => {
  const [errors, webhooks] = await Promise.all([
    prisma.errorLog.findMany({ take: 100, orderBy: { createdAt: 'desc' } }),
    prisma.webhookLog.findMany({ take: 100, orderBy: { createdAt: 'desc' } }),
  ]);
  res.json({ errors, webhooks });
});

module.exports = { router, requirePlatformAdmin, ipApprox, writeActivity };
