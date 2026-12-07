
const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
const { Pool } = require('pg');
// Prisma 7 refuses to start without a driver adapter. This mirrors what
// src/lib/prisma does, which a plain-JS script cannot import.
const prisma = new PrismaClient({
  adapter: new PrismaPg(new Pool({ connectionString: process.env.DATABASE_URL })),
});

async function checkData() {
  try {
    const totalCount = await prisma.startupApplication.count();
    const withData = await prisma.startupApplication.count({
      where: {
        AND: [
          { NOT: { revenueModel: null } },
          { NOT: { revenueModel: '' } }
        ]
      }
    });
    
    console.log(`Total Applications: ${totalCount}`);
    console.log(`Applications with revenueModel data: ${withData}`);
    
    if (withData > 0) {
      const examples = await prisma.startupApplication.findMany({
        where: {
          AND: [
            { NOT: { revenueModel: null } },
            { NOT: { revenueModel: '' } }
          ]
        },
        select: { revenueModel: true },
        take: 3
      });
      console.log('Sample data:', examples.map(e => e.revenueModel));
    }
  } catch (error) {
    console.error('Error checking data:', error);
  } finally {
    await prisma.$disconnect();
  }
}

checkData();
