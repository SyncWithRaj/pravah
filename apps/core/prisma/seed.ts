import { PrismaClient, EdgeNodeStatus } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import * as fs from 'fs';
import * as path from 'path';

let dbUrl = process.env.DATABASE_URL;
if (!dbUrl) {
  try {
    const envContent = fs.readFileSync(
      path.resolve(__dirname, '../../../.env'),
      'utf-8',
    );
    const match = envContent.match(/^DATABASE_URL=["']?([^"'\r\n]+)["']?/m);
    if (match) dbUrl = match[1];
  } catch {}
}

const adapter = new PrismaPg({ connectionString: dbUrl });
const prisma = new PrismaClient({ adapter });

async function main() {
  if (process.env.NODE_ENV !== 'development') {
    throw new Error(
      'Demo accounts and localhost edges require NODE_ENV=development',
    );
  }

  const nodes = [
    {
      id: 'edge-node-01',
      name: 'Mumbai Edge',
      region: 'ap-south-1',
      latitude: 19.076,
      longitude: 72.8777,
      endpointUrl: 'http://localhost:3001',
      status: EdgeNodeStatus.HEALTHY,
    },
    {
      id: 'edge-node-02',
      name: 'Virginia Edge',
      region: 'us-east-1',
      latitude: 37.4316,
      longitude: -78.6569,
      endpointUrl: 'http://localhost:4001',
      status: EdgeNodeStatus.HEALTHY,
    },
    {
      id: 'edge-node-03',
      name: 'Frankfurt Edge',
      region: 'eu-central-1',
      latitude: 50.1109,
      longitude: 8.6821,
      endpointUrl: 'http://localhost:5001',
      status: EdgeNodeStatus.HEALTHY,
    },
  ];

  for (const node of nodes) {
    await prisma.edgeNode.upsert({
      where: { id: node.id },
      update: {},
      create: node,
    });
    console.log(`Ensured edge node: ${node.name} (${node.id})`);
  }

  console.log('Seeding Default RBAC Users...');
  const argon2 = await import('argon2');

  const defaultUsers = [
    {
      email: 'admin-rbac-test@pravah.io',
      username: 'admin',
      passwordHash: await argon2.hash('Admin123!@#'),
      role: 'ADMIN' as const,
    },
    {
      email: 'streamer-rbac-test@pravah.io',
      username: 'streamer',
      passwordHash: await argon2.hash('Stream123!@#'),
      role: 'STREAMER' as const,
    },
    {
      email: 'viewer-rbac-test@pravah.io',
      username: 'viewer',
      passwordHash: await argon2.hash('View123!@#'),
      role: 'VIEWER' as const,
    },
  ];

  for (const u of defaultUsers) {
    await prisma.user.upsert({
      where: { email: u.email },
      update: {},
      create: u,
    });
    console.log(`Seeded user: ${u.email} [${u.role}]`);
  }

  console.log('Seeding finished.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
