require('dotenv').config();
const express = require('express');
const http = require('http');
const path = require('path');
const cors = require('cors');
const helmet = require('helmet');
const { Server } = require('socket.io');

const { initVapid } = require('./src/vapid');
const { setupSocket } = require('./src/socket');
const createAuthRouter = require('./src/routes/auth');
const createShiftsRouter = require('./src/routes/shifts');
const createAbsencesRouter = require('./src/routes/absences');
const createInstructionsRouter = require('./src/routes/instructions');
const createChatRouter = require('./src/routes/chat');
const createUsersRouter = require('./src/routes/users');
const createPushRouter = require('./src/routes/push');
const { parseClientOrigins, parseTrustProxyHops, createOriginCallback } = require('./src/security/cors');

const clientOrigins = parseClientOrigins();
const originAllowed = createOriginCallback(clientOrigins);

const trustProxyHops = parseTrustProxyHops();

const { publicKey: vapidPublicKey } = initVapid();

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
	transports: ['polling'],
  cors: {
    origin: originAllowed,
    methods: ['GET', 'POST', 'PATCH', 'DELETE']
  }
});

const socketTracker = setupSocket(io);

app.set('trust proxy', trustProxyHops);
app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
  // OSM requires web tile requests to include an accurate Referer. This policy
  // sends the site's origin on cross-origin HTTPS requests without leaking paths.
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' }
}));
app.use(cors({ origin: originAllowed, methods: ['GET', 'POST', 'PATCH', 'DELETE'], allowedHeaders: ['Authorization', 'Content-Type'] }));
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (req, res) => {
  res.json({ ok: true, service: 'RosaHoiva API', timestamp: new Date().toISOString() });
});

app.use('/api/auth', createAuthRouter());
app.use('/api/shifts', createShiftsRouter(io, socketTracker));
app.use('/api/absences', createAbsencesRouter(io));
app.use('/api/instructions', createInstructionsRouter(io));
app.use('/api/chat', createChatRouter());
app.use('/api/users', createUsersRouter(socketTracker));
app.use('/api/push', createPushRouter(vapidPublicKey));

app.use('/api', (_req, res) => res.status(404).json({ error: 'API-reittiÃ¤ ei lÃ¶ytynyt' }));

// Serve React production frontend
const frontendPath = path.join(__dirname, '../frontend/dist');

app.use(express.static(frontendPath));

// React SPA fallback
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) {
    return next();
  }

  res.sendFile(path.join(frontendPath, 'index.html'));
});

// Virheenkäsittelijä (esim. multer-tiedostovirheet)
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const isJsonError = err?.type === 'entity.parse.failed' || err?.type === 'entity.too.large';
  if (isJsonError) return res.status(err.status || 400).json({ error: 'Virheellinen pyyntÃ¶' });
  console.error('Request failed:', req.method, req.path, err.code || err.name || 'unknown');
  return res.status(500).json({ error: 'Palvelinvirhe' });
});

const PORT = Number(process.env.PORT) || 4000;
server.listen(PORT, () => {
  console.log(`RosaHoiva backend kuuntelee osoitteessa http://localhost:${PORT}`);
});
