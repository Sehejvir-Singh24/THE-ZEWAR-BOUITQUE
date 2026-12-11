const { createHmac, createHash, timingSafeEqual, randomBytes } = require('node:crypto');

function installAdminAuth(app, env = process.env) {
    const password = env.ADMIN_PASSWORD;
    const secret = env.ADMIN_SESSION_SECRET;
    const configured = password?.length >= 16 && secret?.length >= 32;
    const lifetime = 8 * 60 * 60;
    const cookie = 'zewar_admin';
    const mac = payload => createHmac('sha256', secret).update(payload).digest('hex');
    const hash = value => createHash('sha256').update(value).digest();
    const attempts = new Map();
    const prune = setInterval(() => {
        for (const [ip, attempt] of attempts) if (attempt.until <= Date.now()) attempts.delete(ip);
    }, 60000);
    prune.unref();
    const options = { httpOnly: true, sameSite: 'strict', secure: env.NODE_ENV === 'production', path: '/api' };
    function requireAdmin(req, res, next) {
        res.set('Cache-Control', 'no-store');
        const raw = req.headers.cookie?.split(/;\s*/).find(item => item.startsWith(cookie + '='))?.slice(cookie.length + 1);
        const match = raw?.match(/^(\d+\.[a-f0-9]{32})\.([a-f0-9]{64})$/);
        if (!configured || !match || Number(match[1].split('.')[0]) <= Date.now() ||
            !timingSafeEqual(Buffer.from(match[2]), Buffer.from(mac(match[1])))) {
            return res.status(401).json({ message: 'Sign in to the admin panel.' });
        }
        if (req.method !== 'GET' && req.get('X-Zewar-Admin') !== '1') return res.sendStatus(403);
        next();
    }
    app.post('/api/admin/session', (req, res) => {
        res.set('Cache-Control', 'no-store');
        if (!configured) return res.status(503).json({ message: 'Admin login is not configured.' });
        if (req.get('X-Zewar-Admin') !== '1') return res.sendStatus(403);
        const ip = req.ip;
        const now = Date.now();
        let attempt = attempts.get(ip);
        if (!attempt || attempt.until <= now) {
            attempt = { count: 0, until: now + 600000 };
            attempts.set(ip, attempt);
        }
        if (attempt.count >= 10) return res.status(429).json({ message: 'Try again in a few minutes.' });
        const supplied = req.body?.password;
        if (typeof supplied !== 'string' || !timingSafeEqual(hash(supplied), hash(password))) {
            attempt.count++;
            return res.status(401).json({ message: 'Incorrect password.' });
        }
        attempts.delete(ip);
        const payload = (now + lifetime * 1000) + '.' + randomBytes(16).toString('hex');
        res.cookie(cookie, payload + '.' + mac(payload), { ...options, maxAge: lifetime * 1000 }).json({ ok: true });
    });
    app.get('/api/admin/session', requireAdmin, (req, res) => res.json({ ok: true }));
    app.delete('/api/admin/session', requireAdmin, (req, res) => res.clearCookie(cookie, options).sendStatus(204));
    return requireAdmin;
}

module.exports = { installAdminAuth };
