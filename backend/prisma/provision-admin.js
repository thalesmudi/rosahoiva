require('dotenv').config();

const bcrypt = require('bcryptjs');
const { isValidPin, normalizePin } = require('../src/security/pin-policy');

const INITIAL_ADMIN_USERNAME = 'admin';
const BCRYPT_ROUNDS = 12;

function getInitialAdminPin(value = process.env.ROSAHOIVA_INITIAL_ADMIN_PIN) {
  const pin = normalizePin(value);
  if (!isValidPin(pin)) {
    throw new Error('ROSAHOIVA_INITIAL_ADMIN_PIN must be configured as a 4–8 digit PIN');
  }
  return pin;
}

async function provisionInitialAdmin({ db, pin, hashPin = bcrypt.hash } = {}) {
  const cleanPin = getInitialAdminPin(pin);
  if (!db || typeof db.$transaction !== 'function') {
    throw new Error('Provisioning database client is unavailable');
  }

  const pinHash = await hashPin(cleanPin, BCRYPT_ROUNDS);
  try {
    return await db.$transaction(async (tx) => {
      const existingAdmin = await tx.user.findFirst({ where: { role: 'ADMIN' }, select: { id: true } });
      if (existingAdmin) return { created: false, reason: 'administrator-exists' };

      const usernameTaken = await tx.user.findUnique({
        where: { username: INITIAL_ADMIN_USERNAME },
        select: { id: true }
      });
      if (usernameTaken) return { created: false, reason: 'username-exists' };

      await tx.user.create({
        data: {
          username: INITIAL_ADMIN_USERNAME,
          pinCode: pinHash,
          name: 'RosaHoiva Administrator',
          title: 'Administrator',
          role: 'ADMIN',
          mustChangePin: true,
          authVersion: 0
        },
        select: { id: true }
      });
      return { created: true, username: INITIAL_ADMIN_USERNAME };
    }, { isolationLevel: 'Serializable' });
  } catch (err) {
    if (err?.code === 'P2002' || err?.code === 'P2034') {
      return { created: false, reason: 'provisioning-conflict' };
    }
    throw err;
  }
}

async function main() {
  let prisma;
  try {
    const pin = getInitialAdminPin();
    const { PrismaClient } = require('@prisma/client');
    prisma = new PrismaClient();
    const result = await provisionInitialAdmin({ db: prisma, pin });
    if (result.created) {
      console.log('Initial administrator "admin" was provisioned. Sign in and immediately choose a new PIN.');
    } else {
      console.log('An administrator or the reserved username already exists; no changes were made.');
    }
  } catch (err) {
    console.error(err?.message?.startsWith('ROSAHOIVA_INITIAL_ADMIN_PIN')
      ? err.message
      : 'Administrator provisioning failed; no secret values were logged.');
    process.exitCode = 1;
  } finally {
    if (prisma) await prisma.$disconnect();
  }
}

if (require.main === module) main();

module.exports = { getInitialAdminPin, provisionInitialAdmin, INITIAL_ADMIN_USERNAME, BCRYPT_ROUNDS };
