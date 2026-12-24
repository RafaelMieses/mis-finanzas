const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const express = require('express');
const nodemailer = require('nodemailer');
const { z } = require('zod');
const { prisma } = require('./db');

const router = express.Router();
const COOKIE = 'mf_session';
const SESSION_DAYS = Number(process.env.SESSION_DAYS || 14);
const ADMIN_SESSION_MINUTES = Number(process.env.ADMIN_SESSION_MINUTES || 15);
if (!Number.isInteger(SESSION_DAYS) || SESSION_DAYS < 1 || SESSION_DAYS > 90) {
  throw new Error('SESSION_DAYS debe ser un entero entre 1 y 90.');
}
if (!Number.isInteger(ADMIN_SESSION_MINUTES) || ADMIN_SESSION_MINUTES < 5 || ADMIN_SESSION_MINUTES > 60) {
  throw new Error('ADMIN_SESSION_MINUTES debe ser un entero entre 5 y 60.');
}
const SESSION_MS = SESSION_DAYS * 86400000;
const PRIVACY_POLICY_VERSION = '2026-12-24-v1';
const DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(24).toString('hex'), 12);
const PASSWORD = z.string().min(12).max(128)
  .refine((value) => Buffer.byteLength(value, 'utf8') <= 72, 'La contrasena excede el limite admitido por bcrypt.');
const emailSchema = z.string().trim().email().max(320).transform((value) => value.toLowerCase());
const nameSchema = z.string().trim().min(2).max(160);
const invitationInputSchema = z.object({ email: emailSchema, role: z.enum(['member', 'viewer']) });
const registrationInputSchema = z.object({
  email: emailSchema,
  password: PASSWORD,
  fullName: nameSchema,
  organizationName: nameSchema.optional(),
  consentAccepted: z.literal(true),
});
const loginInputSchema = z.object({
  email: emailSchema,
  password: PASSWORD,
  consentAccepted: z.literal(true),
});
const invitationAcceptanceInputSchema = z.object({
  token: z.string().min(32).max(128),
  fullName: nameSchema,
  password: PASSWORD,
  consentAccepted: z.literal(true),
});
const ipAttempts = new Map();

function randomToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function digest(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function approximateIp(req) {
  const raw = req.ip || '';
  if (raw.includes(':')) return raw.split(':').slice(0, 4).join(':') + '::';
  const parts = raw.split('.');
  return parts.length === 4 ? `${parts.slice(0, 3).join('.')}.0` : 'unknown';
}

async function logAdminAccessDenied(req, reason) {
  await prisma.activityEvent.create({
    data: {
      eventType: 'admin.access_denied',
      severity: 'warning',
      metadata: { reason, path: req.originalUrl || req.path },
      ipAddress: approximateIp(req),
      userAgent: String(req.get('user-agent') || '').slice(0, 512),
    },
  }).catch(() => {});
}

function setSessionCookie(res, token, maxAgeMs = SESSION_MS) {
  res.cookie(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/api',
    maxAge: maxAgeMs,
  });
}

function clearSessionCookie(res) {
  res.clearCookie(COOKIE, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/api',
  });
}

function limited(key, maximum, windowMs) {
  const now = Date.now();
  if (ipAttempts.size > 10000) {
    for (const [address, entry] of ipAttempts) {
      if (entry.until <= now) ipAttempts.delete(address);
    }
    if (ipAttempts.size > 10000 && !ipAttempts.has(key)) return true;
  }
  const current = ipAttempts.get(key);
  if (!current || current.until <= now) {
    ipAttempts.set(key, { count: 1, until: now + windowMs });
    return false;
  }
  current.count += 1;
  return current.count > maximum;
}

async function createSession(userId, res, membership, action, expectedPasswordHash = null, consent = null) {
  const token = randomToken();
  const adminUser = await prisma.adminUser.findUnique({ where: { userId } });
  const sessionMs = adminUser?.isActive ? ADMIN_SESSION_MINUTES * 60 * 1000 : SESSION_MS;
  const created = await prisma.$transaction(async (tx) => {
    if (expectedPasswordHash) {
      const current = await tx.user.updateMany({
        where: {
          id: userId,
          passwordHash: expectedPasswordHash,
          isActive: true,
          deletedAt: null,
          OR: [{ lockedUntil: null }, { lockedUntil: { lte: new Date() } }],
        },
        data: { failedLoginCount: 0, lockedUntil: null, ...(consent || {}) },
      });
      if (!current.count) return false;
    }
    await tx.userSession.create({
      data: { userId, tokenHash: digest(token), expiresAt: new Date(Date.now() + sessionMs) },
    });
    await tx.auditLog.create({
      data: { organizationId: membership.organizationId, actorId: userId, action, entity: 'user', entityId: userId },
    });
    return true;
  });
  if (!created) return false;
  setSessionCookie(res, token, sessionMs);
  return true;
}

function safeUser(user, membership) {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    role: membership.role,
    organizationId: membership.organizationId,
    organizationName: membership.organization.name,
  };
}

async function audit(membership, actorId, action, entity, entityId = null, metadata = undefined) {
  await prisma.auditLog.create({
    data: {
      organizationId: membership.organizationId,
      actorId,
      action,
      entity,
      entityId,
      metadata,
    },
  });
}

async function requireAuth(req, res, next) {
  try {
    const token = req.cookies[COOKIE];
    if (!token || token.length > 128) {
      if (req.adminHidden) {
        await logAdminAccessDenied(req, 'missing_session');
        return res.status(404).send('No encontrado.');
      }
      return res.status(401).json({ error: 'Autenticacion requerida.' });
    }
    const session = await prisma.userSession.findUnique({
      where: { tokenHash: digest(token) },
      include: { user: { include: { memberships: { where: { organization: { deletedAt: null }, user: { deletedAt: null } }, include: { organization: true } } } } },
    });
    if (!session || session.expiresAt <= new Date() || !session.user.isActive || !session.user.memberships.length) {
      if (session) await prisma.userSession.delete({ where: { id: session.id } });
      clearSessionCookie(res);
      if (req.adminHidden) {
        await logAdminAccessDenied(req, 'invalid_session');
        return res.status(404).send('No encontrado.');
      }
      return res.status(401).json({ error: 'La sesion expiro. Inicia sesion nuevamente.' });
    }

    const membership = session.user.memberships[0];
    await prisma.userSession.update({ where: { id: session.id }, data: { lastUsedAt: new Date() } });
    req.auth = { userId: session.userId, membership, user: session.user };
    next();
  } catch (error) {
    next(error);
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.auth.membership.role)) {
      return res.status(403).json({ error: 'No tienes permiso para realizar esta accion.' });
    }
    next();
  };
}

router.post('/register', async (req, res, next) => {
  try {
    if (limited(`register:${req.ip}`, 5, 60 * 60 * 1000)) return res.status(429).json({ error: 'Demasiados intentos. Espera antes de volver a intentarlo.' });
    const input = registrationInputSchema.parse(req.body);
    if (await prisma.user.findUnique({ where: { email: input.email } })) {
      return res.status(409).json({ error: 'No se pudo crear la cuenta con esos datos.' });
    }
    const passwordHash = await bcrypt.hash(input.password, 12);
    const created = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: input.email,
          passwordHash,
          fullName: input.fullName,
          role: 'admin',
          consentAcceptedAt: new Date(),
          privacyPolicyVersion: PRIVACY_POLICY_VERSION,
          memberships: {
            create: {
              role: 'admin',
              organization: {
                create: {
                  name: input.organizationName || `Finanzas de ${input.fullName}`,
                  settings: { create: { exchangeRate: 60 } },
                },
              },
            },
          },
        },
        include: { memberships: { include: { organization: true } } },
      });
      return user;
    });
    await createSession(created.id, res, created.memberships[0], 'auth.register');
    res.status(201).json({ user: safeUser(created, created.memberships[0]) });
  } catch (error) {
    if (error.code === 'P2002') return res.status(409).json({ error: 'No se pudo crear la cuenta con esos datos.' });
    next(error);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    if (limited(`login:${req.ip}`, 15, 15 * 60 * 1000)) return res.status(429).json({ error: 'Demasiados intentos. Espera 15 minutos.' });
    const input = loginInputSchema.parse(req.body);
    const user = await prisma.user.findUnique({
      where: { email: input.email },
      include: { memberships: { where: { organization: { deletedAt: null } }, include: { organization: true } } },
    });
    if (!user || !user.isActive || user.deletedAt || !user.memberships.length) {
      await bcrypt.compare(input.password, DUMMY_HASH);
      return res.status(401).json({ error: 'Correo o contrasena incorrectos.' });
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      return res.status(429).json({ error: `Cuenta bloqueada temporalmente hasta ${user.lockedUntil.toISOString()}.` });
    }
    const valid = await bcrypt.compare(input.password, user.passwordHash);
    if (!valid) {
      const now = new Date();
      const canAttempt = { OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }] };
      const blocked = await prisma.user.updateMany({
        where: { id: user.id, failedLoginCount: { gte: 4 }, ...canAttempt },
        data: { failedLoginCount: 0, lockedUntil: new Date(now.getTime() + 15 * 60 * 1000) },
      });
      if (!blocked.count) {
        await prisma.user.updateMany({
          where: { id: user.id, failedLoginCount: { lt: 4 }, ...canAttempt },
          data: { failedLoginCount: { increment: 1 }, lockedUntil: null },
        });
      }
      const latest = await prisma.user.findUnique({ where: { id: user.id }, select: { lockedUntil: true } });
      if (latest && latest.lockedUntil && latest.lockedUntil > new Date()) {
        return res.status(429).json({ error: 'Demasiados intentos fallidos. La cuenta se bloqueo por 15 minutos.' });
      }
      return res.status(401).json({ error: 'Correo o contrasena incorrectos.' });
    }
    const sessionCreated = await createSession(
      user.id,
      res,
      user.memberships[0],
      'auth.login',
      user.passwordHash,
      { consentAcceptedAt: new Date(), privacyPolicyVersion: PRIVACY_POLICY_VERSION },
    );
    if (!sessionCreated) return res.status(401).json({ error: 'Correo o contrasena incorrectos.' });
    res.json({ user: safeUser(user, user.memberships[0]) });
  } catch (error) {
    next(error);
  }
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: safeUser(req.auth.user, req.auth.membership) });
});

router.post('/invitations', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    if (limited(`invite:${req.auth.membership.organizationId}:${req.ip}`, 20, 60 * 60 * 1000)) {
      return res.status(429).json({ error: 'Se alcanzo el limite de invitaciones. Intenta mas tarde.' });
    }
    if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASSWORD || !process.env.SMTP_FROM) {
      return res.status(503).json({ error: 'Las invitaciones requieren configurar SMTP en el servidor.' });
    }
    const input = invitationInputSchema.parse(req.body);
    if (await prisma.user.findUnique({ where: { email: input.email }, select: { id: true } })) {
      return res.status(409).json({ error: 'Ese correo ya tiene una cuenta. Las invitaciones solo aceptan cuentas nuevas.' });
    }
    const token = randomToken();
    const invitation = await prisma.$transaction(async (tx) => {
      await tx.organizationInvitation.deleteMany({
        where: {
          organizationId: req.auth.membership.organizationId,
          email: input.email,
          acceptedAt: null,
        },
      });
      const created = await tx.organizationInvitation.create({
        data: {
          organizationId: req.auth.membership.organizationId,
          invitedById: req.auth.userId,
          email: input.email,
          role: input.role,
          tokenHash: digest(token),
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
        include: { organization: true },
      });
      await tx.auditLog.create({
        data: {
          organizationId: created.organizationId,
          actorId: req.auth.userId,
          action: 'workspace.invitation_create',
          entity: 'organization_invitation',
          entityId: created.id,
          metadata: { email: created.email, role: created.role },
        },
      });
      return created;
    });
    const link = `${process.env.APP_ORIGIN}/?invite=${encodeURIComponent(token)}`;
    try {
      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        secure: process.env.SMTP_SECURE === 'true',
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD },
      });
      await transporter.sendMail({
        from: process.env.SMTP_FROM,
        to: invitation.email,
        subject: `Invitacion a ${invitation.organization.name} - Mis Finanzas`,
        text: `Te invitaron al espacio "${invitation.organization.name}" con el rol "${invitation.role}". Crea tu cuenta en las proximas 24 horas: ${link}`,
      });
    } catch (error) {
      await prisma.organizationInvitation.deleteMany({
        where: { id: invitation.id, acceptedAt: null },
      });
      throw error;
    }
    res.status(201).json({ message: `Invitacion enviada a ${invitation.email}.` });
  } catch (error) {
    if (error.code === 'P2002') return res.status(409).json({ error: 'No se pudo crear la invitacion.' });
    next(error);
  }
});

router.post('/invitations/accept', async (req, res, next) => {
  try {
    const input = invitationAcceptanceInputSchema.parse(req.body);
    const invitation = await prisma.organizationInvitation.findUnique({
      where: { tokenHash: digest(input.token) },
      include: { organization: true },
    });
    const now = new Date();
    if (!invitation || invitation.acceptedAt || invitation.expiresAt <= now || invitation.organization.deletedAt) {
      return res.status(400).json({ error: 'La invitacion no es valida o vencio. Solicita otra.' });
    }
    if (await prisma.user.findUnique({ where: { email: invitation.email }, select: { id: true } })) {
      return res.status(409).json({ error: 'Ese correo ya tiene una cuenta. Inicia sesion con esa cuenta.' });
    }
    const passwordHash = await bcrypt.hash(input.password, 12);
    const created = await prisma.$transaction(async (tx) => {
      const claimed = await tx.organizationInvitation.updateMany({
        where: { id: invitation.id, acceptedAt: null, expiresAt: { gt: now } },
        data: { acceptedAt: now },
      });
      if (!claimed.count) return null;
      const organization = await tx.organization.findFirst({
        where: { id: invitation.organizationId, deletedAt: null },
        select: { id: true },
      });
      if (!organization) return null;
      const user = await tx.user.create({
        data: {
          email: invitation.email,
          passwordHash,
          fullName: input.fullName,
          role: invitation.role,
          consentAcceptedAt: new Date(),
          privacyPolicyVersion: PRIVACY_POLICY_VERSION,
          memberships: { create: { organizationId: invitation.organizationId, role: invitation.role } },
        },
        include: { memberships: { include: { organization: true } } },
      });
      await tx.auditLog.create({
        data: {
          organizationId: invitation.organizationId,
          actorId: user.id,
          action: 'workspace.invitation_accept',
          entity: 'organization_member',
          entityId: user.id,
          metadata: { role: invitation.role },
        },
      });
      return user;
    });
    if (!created) return res.status(400).json({ error: 'La invitacion no es valida o vencio. Solicita otra.' });
    await createSession(created.id, res, created.memberships[0], 'auth.invitation_accept');
    res.status(201).json({ user: safeUser(created, created.memberships[0]) });
  } catch (error) {
    if (error.code === 'P2002') return res.status(409).json({ error: 'La invitacion ya fue utilizada o la cuenta ya existe.' });
    next(error);
  }
});

router.post('/logout', requireAuth, async (req, res, next) => {
  try {
    await prisma.$transaction(async (tx) => {
      await tx.userSession.deleteMany({ where: { userId: req.auth.userId, tokenHash: digest(req.cookies[COOKIE]) } });
      await tx.auditLog.create({
        data: {
          organizationId: req.auth.membership.organizationId,
          actorId: req.auth.userId,
          action: 'auth.logout',
          entity: 'user',
          entityId: req.auth.userId,
        },
      });
    });
    clearSessionCookie(res);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

router.post('/password/forgot', async (req, res, next) => {
  try {
    if (limited(`forgot:${req.ip}`, 5, 60 * 60 * 1000)) return res.status(429).json({ error: 'Demasiadas solicitudes. Intenta mas tarde.' });
    if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASSWORD || !process.env.SMTP_FROM) {
      return res.status(503).json({ error: 'La recuperacion requiere configurar SMTP en el servidor.' });
    }
    const { email } = z.object({ email: emailSchema }).parse(req.body);
    const user = await prisma.user.findUnique({ where: { email }, include: { memberships: { include: { organization: true } } } });
    if (user && user.isActive && !user.deletedAt) {
      const token = randomToken();
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
      await prisma.passwordResetToken.deleteMany({ where: { userId: user.id, usedAt: null } });
      await prisma.passwordResetToken.create({ data: { userId: user.id, tokenHash: digest(token), expiresAt } });
      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        secure: process.env.SMTP_SECURE === 'true',
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD },
      });
      const link = `${process.env.APP_ORIGIN}/?reset=${encodeURIComponent(token)}`;
      await transporter.sendMail({
        from: process.env.SMTP_FROM,
        to: user.email,
        subject: 'Restablece tu contrasena de Mis Finanzas',
        text: `Usa este enlace en los proximos 30 minutos para establecer una nueva contrasena: ${link}\nSi no solicitaste el cambio, ignora este correo.`,
      });
    }
    res.json({ message: 'Si la cuenta existe, recibiras instrucciones de recuperacion.' });
  } catch (error) {
    next(error);
  }
});

router.post('/password/reset', async (req, res, next) => {
  try {
    const input = z.object({ token: z.string().min(32).max(128), password: PASSWORD }).parse(req.body);
    const reset = await prisma.passwordResetToken.findUnique({
      where: { tokenHash: digest(input.token) },
      include: { user: { include: { memberships: true } } },
    });
    if (!reset || reset.usedAt || reset.expiresAt <= new Date()) {
      return res.status(400).json({ error: 'El enlace no es valido o vencio. Solicita uno nuevo.' });
    }
    const passwordHash = await bcrypt.hash(input.password, 12);
    const membership = reset.user.memberships[0];
    const now = new Date();
    const resetCompleted = await prisma.$transaction(async (tx) => {
      const claimed = await tx.passwordResetToken.updateMany({
        where: { id: reset.id, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (!claimed.count) return false;
      await tx.user.update({ where: { id: reset.userId }, data: { passwordHash, failedLoginCount: 0, lockedUntil: null } });
      await tx.userSession.deleteMany({ where: { userId: reset.userId } });
      if (membership) {
        await tx.auditLog.create({
          data: {
            organizationId: membership.organizationId,
            actorId: reset.userId,
            action: 'auth.password_reset',
            entity: 'user',
            entityId: reset.userId,
          },
        });
      }
      return true;
    });
    if (!resetCompleted) {
      return res.status(400).json({ error: 'El enlace no es valido o vencio. Solicita uno nuevo.' });
    }
    clearSessionCookie(res);
    res.json({ message: 'Contrasena actualizada. Inicia sesion nuevamente.' });
  } catch (error) {
    next(error);
  }
});

module.exports = {
  router,
  requireAuth,
  requireRole,
  audit,
  safeUser,
  invitationInputSchema,
  loginInputSchema,
  registrationInputSchema,
  invitationAcceptanceInputSchema,
  PRIVACY_POLICY_VERSION,
};
