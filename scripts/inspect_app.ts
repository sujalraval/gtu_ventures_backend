// The shared client, not `new PrismaClient()`. Prisma 7 requires a driver
// adapter, which src/lib/prisma configures; a bare constructor throws
// PrismaClientInitializationError before the script does anything.
import prisma from '../src/lib/prisma';
async function main() {
  const id = '264087f7-b26d-4684-a294-665d4b7a43a5';
  const app = await prisma.startupApplication.findUnique({
    where: { id },
    include: { reviews: true }
  });
  console.log(JSON.stringify(app, null, 2));
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
