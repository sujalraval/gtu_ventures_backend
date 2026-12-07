// The shared client, not `new PrismaClient()`. Prisma 7 requires a driver
// adapter, which src/lib/prisma configures; a bare constructor throws
// PrismaClientInitializationError before the script does anything.
import prisma from '../src/lib/prisma';
async function main() {
  const schemes = await prisma.scheme.findMany({
    select: { id: true, name: true, sectors: true }
  });
  console.log(JSON.stringify(schemes, null, 2));
}
main().finally(() => prisma.$disconnect());
