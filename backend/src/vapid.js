const fs = require('fs');
const path = require('path');
const webpush = require('web-push');

const VAPID_FILE = path.join(__dirname, '..', '.vapid.json');

function initVapid() {
  let publicKey = process.env.VAPID_PUBLIC_KEY;
  let privateKey = process.env.VAPID_PRIVATE_KEY;

  if (Boolean(publicKey) !== Boolean(privateKey)) {
    throw new Error('VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY must be configured together');
  }

  if (!publicKey || !privateKey) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('VAPID keys must be configured in the production environment');
    }
    if (fs.existsSync(VAPID_FILE)) {
      const saved = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8'));
      publicKey = saved.publicKey;
      privateKey = saved.privateKey;
    } else {
      const keys = webpush.generateVAPIDKeys();
      publicKey = keys.publicKey;
      privateKey = keys.privateKey;
      fs.writeFileSync(VAPID_FILE, JSON.stringify({ publicKey, privateKey }, null, 2), { mode: 0o600 });
    }
  }

  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || 'mailto:admin@rosahoiva.fi',
    publicKey,
    privateKey
  );

  return { publicKey, privateKey };
}

module.exports = { initVapid, webpush };
