const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
const { Pool } = require('pg');
// Prisma 7 refuses to start without a driver adapter. This mirrors what
// src/lib/prisma does, which a plain-JS script cannot import.
const prisma = new PrismaClient({
  adapter: new PrismaPg(new Pool({ connectionString: process.env.DATABASE_URL })),
});

async function checkApp() {
  try {
    const appId = '264087f7-b26d-4684-a294-665d4b7a43a5';
    const app = await prisma.startupApplication.findUnique({
      where: { id: appId },
      select: { currentLevel: true, status: true }
    });
    console.log(JSON.stringify(app));
  } catch (e) {
    console.error(e);
  } finally {
    await prisma.$disconnect();
  }
}

checkApp();
