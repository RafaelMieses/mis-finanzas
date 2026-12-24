require('dotenv').config();

const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
const { Pool } = require('pg');

const prisma = new PrismaClient({ adapter: new PrismaPg(new Pool({ connectionString: process.env.DATABASE_URL })) });

function addMonths(date, amount) {
  const result = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + amount, 1));
  result.setUTCDate(Math.min(date.getUTCDate(), new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate()));
  return result;
}

async function main() {
  const email = process.env.SEED_ADMIN_EMAIL;
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!email || !password || password.length < 12 || Buffer.byteLength(password, 'utf8') > 72) {
    throw new Error('Define SEED_ADMIN_EMAIL y SEED_ADMIN_PASSWORD (12 a 72 bytes) antes de ejecutar el seed.');
  }

  const normalizedEmail = email.trim().toLowerCase();
  const passwordHash = await bcrypt.hash(password, 12);
  const user = await prisma.user.upsert({
    where: { email: normalizedEmail },
    create: { email: normalizedEmail, passwordHash, fullName: 'Administracion de prueba', role: 'admin' },
    update: { passwordHash, role: 'admin', isActive: true, deletedAt: null },
  });
  await prisma.adminUser.upsert({
    where: { userId: user.id },
    create: { userId: user.id, isActive: true, mfaRequired: true },
    update: { isActive: true, mfaRequired: true },
  });
  const membership = await prisma.organizationMember.findFirst({
    where: { userId: user.id },
    include: { organization: true },
  });
  const organization = membership
    ? membership.organization
    : await prisma.organization.create({
      data: {
        name: 'Espacio de demostracion',
        members: { create: { userId: user.id, role: 'admin' } },
        settings: { create: { exchangeRate: 60 } },
      },
    });
  await prisma.organizationMember.update({
    where: { organizationId_userId: { organizationId: organization.id, userId: user.id } },
    data: { role: 'admin' },
  });
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const yesterday = new Date(today);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  const threeDaysAgo = new Date(today);
  threeDaysAgo.setUTCDate(threeDaysAgo.getUTCDate() - 3);
  const nextMonth = addMonths(today, 1);
  const targetDate = addMonths(today, 6);
  const rate = 60;

  await prisma.$transaction(async (tx) => {
    await tx.financialSettings.upsert({
      where: { organizationId: organization.id },
      create: { organizationId: organization.id, exchangeRate: rate },
      update: {},
    });
    await tx.movement.upsert({
      where: { id: 'seed-salary' },
      create: { id: 'seed-salary', organizationId: organization.id, type: 'ingreso', amount: 68000, currency: 'DOP', category: 'Salario', note: 'Ingreso de ejemplo', date: yesterday },
      update: { organizationId: organization.id, type: 'ingreso', amount: 68000, currency: 'DOP', category: 'Salario', note: 'Ingreso de ejemplo', date: yesterday, isDeleted: false, deletedAt: null },
    });
    await tx.movement.upsert({
      where: { id: 'seed-housing' },
      create: { id: 'seed-housing', organizationId: organization.id, type: 'gasto', amount: 9500, currency: 'DOP', category: 'Vivienda', note: 'Pago de vivienda', date: today },
      update: { organizationId: organization.id, type: 'gasto', amount: 9500, currency: 'DOP', category: 'Vivienda', note: 'Pago de vivienda', date: today, isDeleted: false, deletedAt: null },
    });
    await tx.movement.upsert({
      where: { id: 'seed-grocery' },
      create: { id: 'seed-grocery', organizationId: organization.id, type: 'gasto', amount: 3200, currency: 'DOP', category: 'Comida y supermercado', note: 'Compra semanal', date: threeDaysAgo },
      update: { organizationId: organization.id, type: 'gasto', amount: 3200, currency: 'DOP', category: 'Comida y supermercado', note: 'Compra semanal', date: threeDaysAgo, isDeleted: false, deletedAt: null },
    });
    await tx.financialGoal.upsert({
      where: { id: 'seed-emergency-fund' },
      create: {
        id: 'seed-emergency-fund', organizationId: organization.id, name: 'Fondo de emergencia', price: 60000,
        currency: 'DOP', priority: 1, startDate: today, targetDate, frequency: 'mes',
        contributions: { create: [{ id: 'seed-emergency-contribution', amount: 5000, date: threeDaysAgo }] },
      },
      update: {
        organizationId: organization.id, name: 'Fondo de emergencia', price: 60000,
        currency: 'DOP', priority: 1, startDate: today, targetDate, frequency: 'mes',
        isDeleted: false, deletedAt: null,
        contributions: {
          deleteMany: {},
          create: [{ id: 'seed-emergency-contribution', amount: 5000, date: threeDaysAgo }],
        },
      },
    });
    await tx.recurringExpense.upsert({
      where: { id: 'seed-mobile-internet' },
      create: {
        id: 'seed-mobile-internet', organizationId: organization.id, name: 'Internet del celular', amount: 1200,
        currency: 'DOP', category: 'Servicios (luz, agua, internet)', totalInstallments: 0,
        paidInstallments: 0, nextPayment: nextMonth, baseDate: nextMonth,
      },
      update: {
        organizationId: organization.id, name: 'Internet del celular', amount: 1200,
        currency: 'DOP', category: 'Servicios (luz, agua, internet)', totalInstallments: 0,
        paidInstallments: 0, nextPayment: nextMonth, baseDate: nextMonth,
        active: true, isDeleted: false, deletedAt: null,
      },
    });
    await tx.organization.update({ where: { id: organization.id }, data: { revision: { increment: 1 } } });
  });
  console.log(`Seed listo. Usuario administrador: ${normalizedEmail}`);
}

main()
  .catch((error) => {
    console.error('No se pudo completar el seed:', error.message);
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
