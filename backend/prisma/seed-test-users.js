require('dotenv').config();

const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

const testUserDefinitions = [
  {
    username: 'test-admin',
    name: 'RosaHoiva Test Administrator',
    title: 'Test Administrator',
    role: 'ADMIN',
    pinEnvironmentVariable: 'ROSAHOIVA_TEST_ADMIN_PIN'
  },
  {
    username: 'test-care-1',
    name: 'RosaHoiva Test Care Worker One',
    title: 'Test Care Worker',
    role: 'HOITAJA',
    pinEnvironmentVariable: 'ROSAHOIVA_TEST_CARE_1_PIN'
  },
  {
    username: 'test-care-2',
    name: 'RosaHoiva Test Care Worker Two',
    title: 'Test Care Worker',
    role: 'HOITAJA',
    pinEnvironmentVariable: 'ROSAHOIVA_TEST_CARE_2_PIN'
  }
];

function getTestUsers() {
  return testUserDefinitions.map((definition) => {
    const rawPin = process.env[definition.pinEnvironmentVariable];
    const pinCode = typeof rawPin === 'string' ? rawPin.trim() : '';

    if (!/^\d{4,8}$/.test(pinCode)) {
      throw new Error(
        `${definition.pinEnvironmentVariable} must be configured as a 4–8 digit PIN`
      );
    }

    return { ...definition, pinCode };
  });
}

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Test-user seeding is disabled in production');
  }

  // Validate all PINs before making any database changes.
  const users = getTestUsers();

  for (const user of users) {
    try {
      await prisma.user.create({
        data: {
          username: user.username,
          pinCode: bcrypt.hashSync(user.pinCode, 12),
          name: user.name,
          title: user.title,
          role: user.role,
          mustChangePin: false,
          authVersion: 0
        }
      });
      console.log(`Created test account: ${user.username}`);
    } catch (err) {
      if (err?.code !== 'P2002') throw err;
      console.log(`Test account already exists; left unchanged: ${user.username}`);
    }
  }
}

main()
  .catch((err) => {
    if (err instanceof Error && err.message.startsWith('ROSAHOIVA_TEST_')) {
      console.error(err.message);
    } else {
      console.error(
        'Test-user seeding failed. Check database connectivity and that the PostgreSQL migrations are deployed.'
      );
    }
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
