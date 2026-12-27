import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../dist/generated/prisma/client.js';
import { hashPassword, isPasswordInput } from '../dist/auth/password.js';

const profiles = {
  admin: ['Administración', []],
  compras: ['Compras', ['PURCHASES_READ', 'PURCHASES_MANAGE']],
  deposito: ['Depósito', ['INVENTORY_READ', 'INVENTORY_MANAGE', 'PURCHASES_READ', 'PURCHASES_RECEIVE']],
  oficina: ['Oficina técnica', ['WORK_ORDERS_READ', 'WORK_ORDERS_PLAN', 'MAINTENANCE_READ', 'MAINTENANCE_MANAGE', 'DOCUMENTS_READ', 'DOCUMENTS_MANAGE', 'PRODUCTION_READ', 'PRODUCTION_MANAGE']],
  control: ['Supervisión', ['PURCHASES_READ', 'PURCHASES_APPROVE', 'WORK_ORDERS_READ', 'WORK_ORDERS_SUPERVISE', 'MAINTENANCE_READ', 'DOCUMENTS_READ', 'DOCUMENTS_APPROVE', 'PRODUCTION_READ']],
  operario: ['Operario de línea', ['WORK_ORDERS_EXECUTE']],
  suplente: ['Operario de apoyo', ['WORK_ORDERS_EXECUTE']],
  sur: ['Administración sur', []],
};

export function localDatabase() {
  const url = URL.parse(process.env.MIGRATION_DATABASE_URL ?? '');
  const app = URL.parse(process.env.DATABASE_URL ?? '');
  if (process.env.NODE_ENV === 'production' || process.env.NEXUS_IDENTITY_TEST_DB !== 'disposable'
    || !url || !app || !['postgresql:', 'postgres:'].includes(url.protocol) || url.protocol !== app.protocol
    || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.host !== app.host || url.pathname !== app.pathname
    || url.username !== 'nexus_migrator' || app.username !== 'nexus_app' || url.search || app.search) {
    throw new Error('La demo requiere una base descartable local y los dos roles del proyecto.');
  }
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url.href, connectionTimeoutMillis: 5000 }) });
}

async function addProfile(tx, organizationId, userId, name, permissions) {
  const { id: customRoleId } = await tx.organizationRole.create({
    data: { organizationId, name, nameKey: name.toLowerCase(), permissions },
  });
  await tx.membership.create({ data: { organizationId, userId, customRoleId } });
}

export async function seedDemo(namespace, password) {
  if (!/^[a-z0-9-]{1,24}$/.test(namespace) || !isPasswordInput(password) || Array.from(password).length < 15) {
    throw new Error('Usá un identificador corto y una contraseña sintética de al menos 15 caracteres.');
  }
  const db = localDatabase();
  try {
    const accounts = [];
    for (const [key, [displayName]] of Object.entries(profiles)) {
      accounts.push({
        key, email: key + '.' + namespace + '@example.invalid', displayName, passwordHash: await hashPassword(password),
      });
    }
    // A collision aborts the whole fixture, including both organizations. Never replace existing accounts.
    return await db.$transaction(async (tx) => {
      const users = {};
      for (const { key, ...data } of accounts) {
        users[key] = await tx.user.create({ data, select: { id: true, email: true, displayName: true } });
      }
      const north = await tx.organization.create({ data: { name: 'Taller Norte · ' + namespace } });
      const south = await tx.organization.create({ data: { name: 'Taller Sur · ' + namespace } });
      await tx.membership.createMany({ data: [
        { organizationId: north.id, userId: users.admin.id, role: 'OWNER' },
        { organizationId: south.id, userId: users.sur.id, role: 'OWNER' },
      ] });
      for (const [key, [name, permissions]] of Object.entries(profiles)) {
        if (permissions.length) await addProfile(tx, north.id, users[key].id, name, permissions);
      }
      await addProfile(tx, south.id, users.oficina.id, 'Consulta de trabajos', ['WORK_ORDERS_READ', 'MAINTENANCE_READ', 'DOCUMENTS_READ', 'PRODUCTION_READ']);
      await tx.purchaseApprovalLimit.create({
        data: { organizationId: north.id, userId: users.control.id, changedByUserId: users.admin.id, maxAmount: '1000.00' },
      });
      const material = await tx.material.create({
        data: { organizationId: north.id, sku: 'ROD-001', name: 'Rodamiento', unit: 'unidad', isDivisible: false },
      });
      const warehouse = await tx.warehouse.create({
        data: { organizationId: north.id, code: 'CENTRAL', name: 'Depósito central' },
      });
      await tx.supplier.create({
        data: { organizationId: north.id, code: 'REP-01', name: 'Repuestos del Norte' },
      });
      return { users, north, south, material, warehouse };
    });
  } finally {
    await db.$disconnect();
  }
}

if (import.meta.main) {
  try {
    const { north, south, users } = await seedDemo(process.env.NEXUS_DEMO_ID ?? 'v06', process.env.NEXUS_DEMO_PASSWORD);
    console.log(north.name, '·', south.name);
    for (const user of Object.values(users)) console.log(user.displayName, '·', user.email);
  } catch (error) {
    console.error(error.code === 'P2002'
      ? 'La demo ya existe. Se conservaron sus datos. Elegí otro NEXUS_DEMO_ID para un recorrido nuevo.'
      : 'No se cargó la demo. Revisá la base local descartable, migraciones, identificador y contraseña de demo.');
    process.exitCode = 1;
  }
}
