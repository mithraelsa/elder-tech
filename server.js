const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const Database = require('better-sqlite3');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PORT = process.env.PORT || 3000;
const SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
const db = new Database(path.join(__dirname, 'elder-tech.sqlite'));
db.exec(`CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('elder','helper')));
CREATE TABLE IF NOT EXISTS help_requests (id TEXT PRIMARY KEY, elder_id TEXT NOT NULL, elder_name TEXT NOT NULL, message TEXT NOT NULL, status TEXT NOT NULL, helper_id TEXT, helper_name TEXT, created_at INTEGER NOT NULL);`);
app.use(express.json({ limit: '32kb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Demo users are created on first run. Set ELDER_EMAIL/ELDER_PASSWORD and
// HELPER_EMAIL/HELPER_PASSWORD before starting to replace these credentials.
const seedAccounts = [
  { id: 'elder-demo', name: 'Margaret Green', email: process.env.ELDER_EMAIL || 'margaret@example.com', password: process.env.ELDER_PASSWORD || 'Welcome123!', role: 'elder' },
  { id: 'helper-demo', name: 'Alex Morgan', email: process.env.HELPER_EMAIL || 'alex@example.com', password: process.env.HELPER_PASSWORD || 'Welcome123!', role: 'helper' }
];
const insertUser = db.prepare('INSERT OR IGNORE INTO users (id,name,email,password_hash,role) VALUES (@id,@name,@email,@passwordHash,@role)');
seedAccounts.forEach(a => insertUser.run({ ...a, passwordHash: bcrypt.hashSync(a.password, 10) }));
const accounts = db.prepare('SELECT id,name,email,password_hash AS passwordHash,role FROM users').all();
const requestRow = db.prepare('SELECT id,elder_id AS elderId,elder_name AS elderName,message,status,helper_id AS helperId,helper_name AS helperName,created_at AS createdAt FROM help_requests');
const requests = new Map(requestRow.all().map(r => [r.id, r]));
const online = new Map();
const publicUser = a => ({ id: a.id, name: a.name, email: a.email, role: a.role });
const saveRequest = db.prepare(`INSERT INTO help_requests (id,elder_id,elder_name,message,status,helper_id,helper_name,created_at)
VALUES (@id,@elderId,@elderName,@message,@status,@helperId,@helperName,@createdAt)
ON CONFLICT(id) DO UPDATE SET status=excluded.status,helper_id=excluded.helper_id,helper_name=excluded.helper_name`);
function auth(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  try { req.user = jwt.verify(token, SECRET); next(); }
  catch { res.status(401).json({ error: 'Please sign in again.' }); }
}
app.post('/api/login', (req, res) => {
  const { email = '', password = '', role } = req.body || {};
  const account = accounts.find(a => a.email.toLowerCase() === String(email).trim().toLowerCase() && a.role === role);
  if (!account || !bcrypt.compareSync(String(password), account.passwordHash)) return res.status(401).json({ error: 'Email or password is not correct.' });
  const user = publicUser(account);
  res.json({ token: jwt.sign(user, SECRET, { expiresIn: '12h' }), user });
});
app.get('/api/users', auth, (req, res) => {
  if (req.user.role !== 'helper') return res.status(403).json({ error: 'Helpers only.' });
  res.json(accounts.filter(a => a.role === 'elder').map(a => ({ ...publicUser(a), online: online.has(a.id) })));
});
app.get('/api/requests', auth, (req, res) => {
  res.json([...requests.values()].filter(r => r.status === 'pending' || r.helperId === req.user.id || r.elderId === req.user.id));
});
app.post('/api/requests', auth, (req, res) => {
  if (req.user.role !== 'elder') return res.status(403).json({ error: 'Elder account required.' });
  const item = { id: crypto.randomUUID(), elderId: req.user.id, elderName: req.user.name, message: String(req.body?.message || 'I need help using my phone.').slice(0, 240), status: 'pending', helperId: null, helperName: null, createdAt: Date.now() };
  requests.set(item.id, item); saveRequest.run(item); io.to('helpers').emit('help:new', item); res.status(201).json(item);
});
app.post('/api/requests/:id/:action', auth, (req, res) => {
  const item = requests.get(req.params.id);
  if (!item) return res.status(404).json({ error: 'Request not found.' });
  if (!['accept', 'reject', 'end'].includes(req.params.action)) return res.status(400).json({ error: 'Unknown action.' });
  if (req.params.action === 'end') {
    if (!((req.user.role === 'elder' && item.elderId === req.user.id) || (req.user.role === 'helper' && item.helperId === req.user.id))) return res.status(403).json({ error: 'You are not part of this session.' });
  } else if (req.user.role !== 'helper') return res.status(403).json({ error: 'Helpers only.' });
  item.status = { accept: 'active', reject: 'rejected', end: 'ended' }[req.params.action];
  if (req.user.role === 'helper') { item.helperId = req.user.id; item.helperName = req.user.name; }
  saveRequest.run(item);
  io.to(`user:${item.elderId}`).emit('help:updated', item); io.to('helpers').emit('help:updated', item);
  if (item.status === 'active') { io.to(`user:${item.elderId}`).emit('session:ready', item); }
  res.json(item);
});

io.use((socket, next) => {
  try { socket.user = jwt.verify(socket.handshake.auth?.token, SECRET); next(); }
  catch { next(new Error('Unauthorized')); }
});
io.on('connection', socket => {
  const user = socket.user; online.set(user.id, socket.id);
  socket.join(`user:${user.id}`); if (user.role === 'helper') socket.join('helpers');
  socket.broadcast.emit('presence', { id: user.id, online: true });
  socket.on('session:join', ({ requestId }) => {
    const r = requests.get(requestId); if (!r || r.status !== 'active' || ![r.elderId, r.helperId].includes(user.id)) return;
    socket.join(`session:${requestId}`); socket.to(`session:${requestId}`).emit('session:peer-joined', { user: publicUser(accounts.find(a => a.id === user.id)) });
  });
  for (const event of ['webrtc:offer', 'webrtc:answer', 'webrtc:ice', 'guide:pointer', 'session:media']) {
    socket.on(event, payload => {
      const r = requests.get(payload?.requestId);
      if (!r || r.status !== 'active' || ![r.elderId, r.helperId].includes(user.id)) return;
      socket.to(`session:${r.id}`).emit(event, { ...payload, from: user.id });
    });
  }
  socket.on('disconnect', () => { if (online.get(user.id) === socket.id) online.delete(user.id); socket.broadcast.emit('presence', { id: user.id, online: false }); });
});

app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
server.listen(PORT, () => console.log(`Elder-Tech ready at http://localhost:${PORT}`));
