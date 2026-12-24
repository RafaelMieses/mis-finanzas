const crypto = require('node:crypto');
const express = require('express');
const { z } = require('zod');
const { prisma } = require('./db');
const { requireAuth, requireRole } = require('./auth');

const router = express.Router();
const idSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
});
const amountSchema = z.number().finite().positive().max(999999999999.99)
  .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-8, 'El importe admite hasta dos decimales.');
const currencySchema = z.enum(['DOP', 'USD']);
const movementSchema = z.object({
  id: idSchema.optional(),
  tipo: z.enum(['ingreso', 'gasto']),
  monto: amountSchema,
  moneda: currencySchema,
  categoria: z.string().trim().min(1).max(120),
  nota: z.string().max(1000).optional(),
  fecha: dateSchema,
});
const budgetsSchema = z.preprocess((value, context) => {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const category of Object.keys(value)) {
      if (['__proto__', 'prototype', 'constructor'].includes(category)) {
        context.addIssue({ code: 'custom', path: [category], message: 'La categoria no es valida.' });
      }
    }
  }
  return value;
}, z.record(z.string().min(1).max(120), amountSchema));
const dataSchema = z.object({
  revision: z.number().int().nonnegative(),
  ajustes: z.object({
    tasaUSD: z.number().finite().positive().max(99999999.999999),
    actualizacionTasaUSD: z.boolean().optional(),
    fechaTasaUSD: z.union([dateSchema, z.literal('')]).optional(),
    tema: z.enum(['sistema', 'claro', 'oscuro']).optional(),
  }),
  movimientos: z.array(movementSchema).max(50000),
  metas: z.array(z.object({
    id: idSchema, nombre: z.string().min(1).max(160), precio: amountSchema, moneda: currencySchema,
    prioridad: z.number().int().min(1).max(3), inicio: dateSchema, fecha: dateSchema,
    frecuencia: z.enum(['semana', 'mes']),
    aportes: z.array(z.object({ id: idSchema, monto: amountSchema, fecha: dateSchema })).max(10000),
  })).max(10000),
  pagos: z.array(z.object({
    id: idSchema, tipo: z.enum(['pago', 'deuda', 'porcobrar']), nombre: z.string().min(1).max(160),
    monto: amountSchema, moneda: currencySchema, fecha: dateSchema, repite: z.boolean(),
    pagado: z.boolean(), base: dateSchema.optional(), n: z.number().int().nonnegative().optional(),
  })).max(10000),
  gastosMensuales: z.array(z.object({
    id: idSchema, nombre: z.string().min(1).max(160), monto: amountSchema, moneda: currencySchema,
    categoria: z.string().min(1).max(120), cuotasTotales: z.number().int().min(0).max(10000),
    cuotasPagadas: z.number().int().min(0).max(10000), proximoPago: dateSchema, fechaBase: dateSchema,
    indicePago: z.number().int().nonnegative(), activo: z.boolean(),
  })).max(10000).optional(),
  presupuestos: budgetsSchema.optional(),
}).superRefine((data, context) => {
  const checkIds = (records, path) => {
    if (new Set(records.map((record) => record.id)).size !== records.length) {
      context.addIssue({ code: 'custom', path, message: 'Los identificadores deben ser unicos.' });
    }
  };
  checkIds(data.movimientos, ['movimientos']);
  checkIds(data.metas, ['metas']);
  checkIds(data.pagos, ['pagos']);
  checkIds(data.gastosMensuales || [], ['gastosMensuales']);
  const contributionIds = data.metas.flatMap((goal) => goal.aportes.map((contribution) => contribution.id));
  if (new Set(contributionIds).size !== contributionIds.length) {
    context.addIssue({ code: 'custom', path: ['metas'], message: 'Los identificadores de aportes deben ser unicos.' });
  }
  data.metas.forEach((goal, index) => {
    if (goal.fecha < goal.inicio) context.addIssue({ code: 'custom', path: ['metas', index, 'fecha'], message: 'La fecha objetivo no puede ser anterior al inicio.' });
  });
  (data.gastosMensuales || []).forEach((expense, index) => {
    if ((expense.cuotasTotales > 0 && expense.cuotasPagadas > expense.cuotasTotales) ||
        (expense.cuotasTotales > 0 && expense.cuotasPagadas === expense.cuotasTotales && expense.activo)) {
      context.addIssue({ code: 'custom', path: ['gastosMensuales', index], message: 'El total de cuotas y el estado activo no son compatibles.' });
    }
  });
});

function dbDate(value) {
  return new Date(`${value}T00:00:00.000Z`);
}

function isoDate(value) {
  return value.toISOString().slice(0, 10);
}

function amount(value) {
  return Number(value);
}

function notFound(res) {
  return res.status(404).json({ error: 'Movimiento no encontrado.' });
}

router.get('/members', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const members = await prisma.organizationMember.findMany({
      where: { organizationId: req.auth.membership.organizationId },
      include: { user: { select: { id: true, email: true, fullName: true, isActive: true } } },
      orderBy: { createdAt: 'asc' },
    });
    res.json({
      items: members.map((member) => ({
        id: member.user.id,
        email: member.user.email,
        fullName: member.user.fullName,
        role: member.role,
        isActive: member.user.isActive,
        createdAt: member.createdAt,
      })),
    });
  } catch (error) {
    next(error);
  }
});

router.get('/data', requireAuth, async (req, res, next) => {
  try {
    const orgId = req.auth.membership.organizationId;
    const [organization, settings, movements, goals, payments, recurring, budgets] = await Promise.all([
      prisma.organization.findFirst({ where: { id: orgId, deletedAt: null }, select: { revision: true } }),
      prisma.financialSettings.findUnique({ where: { organizationId: orgId } }),
      prisma.movement.findMany({ where: { organizationId: orgId, isDeleted: false }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] }),
      prisma.financialGoal.findMany({
        where: { organizationId: orgId, isDeleted: false },
        include: { contributions: { orderBy: { date: 'asc' } } },
        orderBy: { targetDate: 'asc' },
      }),
      prisma.scheduledPayment.findMany({ where: { organizationId: orgId, isDeleted: false }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] }),
      prisma.recurringExpense.findMany({ where: { organizationId: orgId, isDeleted: false }, orderBy: { nextPayment: 'asc' } }),
      prisma.budget.findMany({ where: { organizationId: orgId }, orderBy: { category: 'asc' } }),
    ]);
    if (!organization) return res.status(404).json({ error: 'Espacio de trabajo no disponible.' });
    res.set('ETag', `"${organization.revision}"`);
    res.json({
      revision: organization.revision,
      ajustes: {
        tasaUSD: settings ? amount(settings.exchangeRate) : 60,
        actualizacionTasaUSD: settings ? settings.autoUpdateRate : true,
        fechaTasaUSD: settings && settings.exchangeDate ? isoDate(settings.exchangeDate) : '',
        tema: settings ? settings.theme : 'sistema',
      },
      movimientos: movements.map((item) => ({
        id: item.id, tipo: item.type, monto: amount(item.amount), moneda: item.currency,
        categoria: item.category, nota: item.note || '', fecha: isoDate(item.date),
      })),
      metas: goals.map((item) => ({
        id: item.id, nombre: item.name, precio: amount(item.price), moneda: item.currency,
        prioridad: item.priority, inicio: isoDate(item.startDate), fecha: isoDate(item.targetDate),
        frecuencia: item.frequency,
        aportes: item.contributions.map((contribution) => ({
          id: contribution.id, monto: amount(contribution.amount), fecha: isoDate(contribution.date),
        })),
      })),
      pagos: payments.map((item) => ({
        id: item.id, tipo: item.type, nombre: item.name, monto: amount(item.amount), moneda: item.currency,
        fecha: isoDate(item.date), repite: item.repeats, pagado: item.paid,
        base: item.baseDate ? isoDate(item.baseDate) : undefined, n: item.occurrence,
      })),
      gastosMensuales: recurring.map((item) => ({
        id: item.id, nombre: item.name, monto: amount(item.amount), moneda: item.currency,
        categoria: item.category, cuotasTotales: item.totalInstallments, cuotasPagadas: item.paidInstallments,
        proximoPago: isoDate(item.nextPayment), fechaBase: isoDate(item.baseDate),
        indicePago: item.paymentIndex, activo: item.active,
      })),
      presupuestos: Object.fromEntries(budgets.map((item) => [item.category, amount(item.limitAmount)])),
    });
  } catch (error) {
    next(error);
  }
});

async function upsertRows(tx, delegate, organizationId, records, map) {
  for (const record of records) {
    const data = map(record);
    await tx[delegate].upsert({
      where: { organizationId_id: { organizationId, id: record.id } },
      create: { organizationId, ...data, id: record.id },
      update: { ...data, isDeleted: false, deletedAt: null },
    });
  }
  const ids = records.map((record) => record.id);
  await tx[delegate].updateMany({
    where: { organizationId, ...(ids.length ? { id: { notIn: ids } } : {}), isDeleted: false },
    data: { isDeleted: true, deletedAt: new Date() },
  });
}

router.put('/data', requireAuth, requireRole('admin', 'member'), async (req, res, next) => {
  try {
    const input = dataSchema.parse(req.body);
    const organizationId = req.auth.membership.organizationId;
    const nextRevision = input.revision + 1;
    await prisma.$transaction(async (tx) => {
      const changed = await tx.organization.updateMany({
        where: { id: organizationId, revision: input.revision, deletedAt: null },
        data: { revision: { increment: 1 } },
      });
      if (!changed.count) {
        const conflict = new Error('Los datos cambiaron en otra sesion. Recarga antes de guardar.');
        conflict.status = 409;
        throw conflict;
      }

      const settings = input.ajustes;
      await tx.financialSettings.upsert({
        where: { organizationId },
        create: {
          organizationId, exchangeRate: settings.tasaUSD, autoUpdateRate: settings.actualizacionTasaUSD !== false,
          exchangeDate: settings.fechaTasaUSD ? dbDate(settings.fechaTasaUSD) : null,
          theme: settings.tema || 'sistema',
        },
        update: {
          exchangeRate: settings.tasaUSD, autoUpdateRate: settings.actualizacionTasaUSD !== false,
          exchangeDate: settings.fechaTasaUSD ? dbDate(settings.fechaTasaUSD) : null,
          theme: settings.tema || 'sistema',
        },
      });

      await upsertRows(tx, 'movement', organizationId, input.movimientos, (item) => ({
        type: item.tipo, amount: item.monto, currency: item.moneda, category: item.categoria,
        note: item.nota || null, date: dbDate(item.fecha),
      }));
      const goals = input.metas;
      await upsertRows(tx, 'financialGoal', organizationId, goals, (item) => ({
        name: item.nombre, price: item.precio, currency: item.moneda, priority: item.prioridad,
        startDate: dbDate(item.inicio), targetDate: dbDate(item.fecha), frequency: item.frecuencia,
      }));
      await tx.goalContribution.deleteMany({ where: { organizationId } });
      for (const goal of goals) {
        for (const contribution of goal.aportes) {
          await tx.goalContribution.create({
            data: {
              id: contribution.id, organizationId, goalId: goal.id,
              amount: contribution.monto, date: dbDate(contribution.fecha),
            },
          });
        }
      }
      await upsertRows(tx, 'scheduledPayment', organizationId, input.pagos, (item) => ({
        type: item.tipo, name: item.nombre, amount: item.monto, currency: item.moneda, date: dbDate(item.fecha),
        repeats: item.repite, paid: item.pagado, baseDate: item.base ? dbDate(item.base) : null,
        occurrence: item.n || 0,
      }));
      await upsertRows(tx, 'recurringExpense', organizationId, input.gastosMensuales || [], (item) => ({
        name: item.nombre, amount: item.monto, currency: item.moneda, category: item.categoria,
        totalInstallments: item.cuotasTotales, paidInstallments: item.cuotasPagadas,
        nextPayment: dbDate(item.proximoPago), baseDate: dbDate(item.fechaBase), paymentIndex: item.indicePago,
        active: item.activo,
      }));
      const budgetEntries = Object.entries(input.presupuestos || {});
      for (const [category, limitAmount] of budgetEntries) {
        await tx.budget.upsert({
          where: { organizationId_category: { organizationId, category } },
          create: { organizationId, category, limitAmount },
          update: { limitAmount },
        });
      }
      await tx.budget.deleteMany({
        where: { organizationId, ...(budgetEntries.length ? { category: { notIn: budgetEntries.map(([category]) => category) } } : {}) },
      });
      await tx.auditLog.create({
        data: {
          organizationId, actorId: req.auth.userId, action: 'finance.sync',
          entity: 'finance_snapshot', metadata: { revision: nextRevision },
        },
      });
    }, { maxWait: 10000, timeout: 30000 });
    res.set('ETag', `"${nextRevision}"`).json({ revision: nextRevision });
  } catch (error) {
    next(error);
  }
});

router.get('/movements', requireAuth, async (req, res, next) => {
  try {
    const query = z.object({
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(25),
      type: z.enum(['ingreso', 'gasto']).optional(),
      category: z.string().trim().min(1).max(120).optional(),
      from: dateSchema.optional(),
      to: dateSchema.optional(),
      search: z.string().trim().max(120).optional(),
    }).parse(req.query);
    if (query.from && query.to && query.from > query.to) return res.status(400).json({ error: 'El rango de fechas no es valido.' });
    const where = {
      organizationId: req.auth.membership.organizationId,
      isDeleted: false,
      ...(query.type ? { type: query.type } : {}),
      ...(query.category ? { category: query.category } : {}),
      ...(query.from || query.to ? { date: { ...(query.from ? { gte: dbDate(query.from) } : {}), ...(query.to ? { lte: dbDate(query.to) } : {}) } } : {}),
      ...(query.search ? { OR: [{ category: { contains: query.search, mode: 'insensitive' } }, { note: { contains: query.search, mode: 'insensitive' } }] } : {}),
    };
    const [total, items] = await Promise.all([
      prisma.movement.count({ where }),
      prisma.movement.findMany({
        where, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        skip: (query.page - 1) * query.pageSize, take: query.pageSize,
      }),
    ]);
    res.json({
      items: items.map((item) => ({
        id: item.id, tipo: item.type, monto: amount(item.amount), moneda: item.currency,
        categoria: item.category, nota: item.note || '', fecha: isoDate(item.date),
      })),
      page: query.page, pageSize: query.pageSize, total, pages: Math.ceil(total / query.pageSize),
    });
  } catch (error) {
    next(error);
  }
});

router.post('/movements', requireAuth, requireRole('admin', 'member'), async (req, res, next) => {
  try {
    const input = movementSchema.parse(req.body);
    const organizationId = req.auth.membership.organizationId;
    const item = await prisma.$transaction(async (tx) => {
      const created = await tx.movement.create({
        data: {
          id: input.id || crypto.randomUUID(), organizationId, type: input.tipo, amount: input.monto,
          currency: input.moneda, category: input.categoria, note: input.nota || null, date: dbDate(input.fecha),
        },
      });
      await tx.organization.update({ where: { id: organizationId }, data: { revision: { increment: 1 } } });
      await tx.auditLog.create({
        data: { organizationId, actorId: req.auth.userId, action: 'movement.create', entity: 'movement', entityId: created.id, metadata: { type: created.type } },
      });
      return created;
    });
    res.status(201).json({ id: item.id });
  } catch (error) {
    next(error);
  }
});

router.patch('/movements/:id', requireAuth, requireRole('admin', 'member'), async (req, res, next) => {
  try {
    const input = movementSchema.omit({ id: true }).partial().refine((value) => Object.keys(value).length > 0).parse(req.body);
    const organizationId = req.auth.membership.organizationId;
    const fields = {
      ...(input.tipo ? { type: input.tipo } : {}),
      ...(input.monto !== undefined ? { amount: input.monto } : {}),
      ...(input.moneda ? { currency: input.moneda } : {}),
      ...(input.categoria ? { category: input.categoria } : {}),
      ...(input.nota !== undefined ? { note: input.nota || null } : {}),
      ...(input.fecha ? { date: dbDate(input.fecha) } : {}),
    };
    const current = await prisma.$transaction(async (tx) => {
      const found = await tx.movement.findFirst({ where: { id: req.params.id, organizationId, isDeleted: false } });
      if (!found) return null;
      await tx.movement.update({ where: { id: found.id }, data: fields });
      await tx.organization.update({ where: { id: organizationId }, data: { revision: { increment: 1 } } });
      await tx.auditLog.create({
        data: { organizationId, actorId: req.auth.userId, action: 'movement.update', entity: 'movement', entityId: found.id, metadata: { fields: Object.keys(fields) } },
      });
      return found;
    });
    if (!current) return notFound(res);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

router.delete('/movements/:id', requireAuth, requireRole('admin', 'member'), async (req, res, next) => {
  try {
    const organizationId = req.auth.membership.organizationId;
    const changed = await prisma.$transaction(async (tx) => {
      const removed = await tx.movement.updateMany({
        where: { id: req.params.id, organizationId, isDeleted: false },
        data: { isDeleted: true, deletedAt: new Date() },
      });
      if (!removed.count) return 0;
      await tx.organization.update({ where: { id: organizationId }, data: { revision: { increment: 1 } } });
      await tx.auditLog.create({
        data: { organizationId, actorId: req.auth.userId, action: 'movement.delete', entity: 'movement', entityId: req.params.id },
      });
      return removed.count;
    });
    if (!changed) return notFound(res);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

module.exports = { router, dateSchema, movementSchema, dataSchema };
