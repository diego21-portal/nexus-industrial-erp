import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../dist/generated/prisma/client.js';
import { hashPassword, isPasswordInput } from '../dist/auth/password.js';

const password = process.env.NEXUS_SEED_PASSWORD ?? '';
const email = process.env.NEXUS_SEED_EMAIL?.trim().toLowerCase() ?? '';
const displayName = process.env.NEXUS_SEED_DISPLAY_NAME?.trim() ?? '';
const connectionString = process.env.MIGRATION_DATABASE_URL ?? '';
const url = URL.parse(connectionString);

if (
  process.env.NODE_ENV === 'production' ||
  !url ||
  !['postgres:', 'postgresql:'].includes(url.protocol) ||
  !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
  url.username !== 'nexus_migrator'
) {
  console.error('La provisión de usuarios de demo requiere el PostgreSQL local y el rol nexus_migrator.');
  process.exit(1);
}

if (
  email.length > 254 ||
  !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
  displayName.length < 1 ||
  displayName.length > 120 ||
  /\p{Cc}/u.test(displayName) ||
  Array.from(password).length < 15 ||
  !isPasswordInput(password)
) {
  console.error('Configurá NEXUS_SEED_EMAIL, NEXUS_SEED_DISPLAY_NAME y una contraseña de al menos 15 caracteres.');
  process.exit(1);
}

const database = new PrismaClient({
  adapter: new PrismaPg({ connectionString, connectionTimeoutMillis: 5_000 }),
});

try {
  const { count } = await database.user.createMany({
    data: { email, displayName, passwordHash: await hashPassword(password) },
    skipDuplicates: true,
  });
  if (count === 0) {
    console.error('La cuenta ya existe. La contraseña y los datos se conservaron.');
    process.exitCode = 1;
  } else {
    console.log('Cuenta local creada.');
  }
} catch {
  console.error('No se pudo crear la cuenta. Verificá PostgreSQL, el rol de migración y el esquema.');
  process.exitCode = 1;
} finally {
  await database.$disconnect();
}
