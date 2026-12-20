const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { installAdminAuth } = require('./admin-auth');
const { createJob, processJob, metaClient, fetchLatestReel, createLatestReelCache } = require('./instagram');

const caption = 'Peacock earrings 🦚\nHandcrafted';
const photo = name => 'https://res.cloudinary.com/zewar/image/upload/v12/' + name + '.png';

for (const count of [1, 3]) {
    test('publishes ' + count + ' photos in order with the exact caption', async () => {
        const job = createJob(caption, ['a', 'b', 'c'].slice(0, count).map(photo), 'zewar');
        const calls = [];
        const api = async (path, params) => {
            calls.push({ path, params });
            if (path === '123/media') return { id: String(calls.length) };
            if (path === '123/media_publish') {
                assert.equal(job.publishStarted, true);
                return { id: '999' };
            }
            if (path === '999') return { permalink: 'https://www.instagram.com/p/example/' };
            return { status_code: 'FINISHED' };
        };
        await processJob(job, async fields => Object.assign(job, fields), api, '123');
        assert.equal(job.state, 'published');
        assert.equal(job.mediaId, '999');
        assert.match(job.permalink, /\/p\/example/);
        const media = calls.filter(call => call.path === '123/media').map(call => call.params);
        const images = media.filter(params => params.image_url).map(params => params.image_url);
        assert.deepEqual(images, job.photos);
        assert.ok(images.every(url => url.includes('f_jpg/') && url.endsWith('.jpg')));
        assert.equal(media.at(-1).caption, caption);
        if (count > 1) assert.equal(media.at(-1).children, '1,2,3');
    });
}

test('restart checks the original container and never sends a second publish request', async () => {
    for (const status_code of ['PUBLISHED', 'FINISHED']) {
        const job = { publishStarted: true, container: '302' };
        await processJob(job, async fields => Object.assign(job, fields), async (path, params, method) => {
            assert.equal(path, '302');
            assert.equal(method, undefined);
            return { status_code };
        }, '123');
        assert.equal(job.state, status_code === 'PUBLISHED' ? 'published' : 'failed');
    }
});

test('invalid caption or missing images create a visible failure without a publishable job', () => {
    for (const job of [createJob('', [photo('a')], 'zewar'), createJob(caption, [], 'zewar')]) {
        assert.equal(job.state, 'failed');
        assert.equal(job.invalid, true);
    }
});

test('expired Instagram token is classified for reconnection', async () => {
    const call = metaClient({ version: 'v25.0', token: 'mock' },
        async () => new Response(JSON.stringify({ error: { code: 190 } }), { status: 400 }));
    await assert.rejects(call('123/media', {}, 'POST'), { auth: true });
});

test('admin writes require a signed session and admin request header', async t => {
    const app = express();
    app.use(express.json());
    const password = 'test-password-123456';
    const auth = installAdminAuth(app, { ADMIN_PASSWORD: password, ADMIN_SESSION_SECRET: 'x'.repeat(32), NODE_ENV: 'production' });
    app.post('/api/products', auth, (req, res) => res.sendStatus(201));
    const server = await new Promise(resolve => {
        const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    t.after(() => server.close());
    const base = 'http://127.0.0.1:' + server.address().port;
    const headers = { 'X-Zewar-Admin': '1', 'Content-Type': 'application/json' };
    const post = (path, options = {}) => fetch(base + path, { method: 'POST', ...options });
    assert.equal((await post('/api/products', { headers })).status, 401);
    const login = await post('/api/admin/session', { headers, body: JSON.stringify({ password }) });
    const setCookie = login.headers.get('set-cookie');
    assert.match(setCookie, /HttpOnly; Secure; SameSite=Strict/);
    const cookie = setCookie.split(';')[0];
    assert.equal((await post('/api/products', { headers: { cookie } })).status, 403);
    assert.equal((await post('/api/products', { headers: { ...headers, cookie } })).status, 201);
    assert.equal((await post('/api/products', { headers: { ...headers, cookie: cookie + 'a' } })).status, 401);
});

test('product routes save with Instagram disabled, honor opt-out, and never queue edits', async t => {
    const mongoose = require('mongoose');
    t.mock.method(require('dotenv'), 'config', () => ({}));
    t.mock.method(mongoose, 'connect', async () => mongoose);
    const env = {
        PORT: '0', ADMIN_PASSWORD: 'integration-test-password', ADMIN_SESSION_SECRET: 's'.repeat(32),
        INSTAGRAM_ENABLED: 'false', CLOUDINARY_CLOUD_NAME: 'zewar'
    };
    for (const [key, value] of Object.entries(env)) {
        const old = process.env[key];
        process.env[key] = value;
        t.after(() => old === undefined ? delete process.env[key] : (process.env[key] = old));
    }
    const server = require('./server');
    t.after(() => server.close());
    const products = [];
    const Product = mongoose.model('Product');
    t.mock.method(Product.prototype, 'save', async function () {
        if (!products.includes(this)) products.push(this);
        return this;
    });
    t.mock.method(Product, 'findOne', async () => products[1]);
    const base = 'http://127.0.0.1:' + server.address().port;
    const headers = { 'X-Zewar-Admin': '1', 'Content-Type': 'application/json' };
    const payload = { title: 'Earrings', price: 400, desc: caption, imageUrl: photo('a') };
    const request = (path, method, body) => fetch(base + path, { method, headers, body: JSON.stringify(body) });
    assert.equal((await request('/api/products', 'POST', payload)).status, 401);
    assert.equal(products.length, 0);
    const session = await request('/api/admin/session', 'POST', { password: env.ADMIN_PASSWORD });
    headers.cookie = session.headers.get('set-cookie').split(';')[0];
    const saved = await request('/api/products', 'POST', { ...payload, postToInstagram: 'true' });
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).instagram, undefined);
    assert.equal(products[0].instagram.state, 'reconnect');
    assert.equal(products[0].instagram.caption, caption);
    assert.equal((await request('/api/products', 'POST', { ...payload, postToInstagram: 'false' })).status, 200);
    assert.equal(products[1].instagram, undefined);
    assert.equal((await request('/api/products/' + products[1].id, 'PUT', { stock: 4, postToInstagram: 'true' })).status, 200);
    assert.equal(products[1].stock, 4);
    assert.equal(products[1].instagram, undefined);
    const reelRes = await fetch(base + '/api/instagram/latest-reel');
    assert.equal(reelRes.status, 200);
    assert.deepEqual(await reelRes.json(), { configured: false, reel: null });
});

test('fetchLatestReel selects newest REEL and sanitizes URLs and optional counts', async () => {
    let seen = null;
    const api = async (path, params) => {
        seen = { path, params };
        return {
            data: [
                {
                    id: 'post_1', media_type: 'IMAGE', media_product_type: 'FEED',
                    media_url: 'https://cdn.example.com/photo.jpg', timestamp: '2026-12-20T12:00:00+0000'
                },
                {
                    id: 'reel_old', media_type: 'VIDEO', media_product_type: 'REELS',
                    media_url: 'https://cdn.example.com/old.mp4', permalink: 'https://www.instagram.com/reel/old/',
                    timestamp: '2026-12-18T10:00:00+0000'
                },
                {
                    id: 'reel_new', media_type: 'VIDEO', media_product_type: 'REELS',
                    caption: 'Royal Emerald Edit',
                    media_url: 'https://cdn.example.com/new.mp4',
                    thumbnail_url: 'http://insecure.example.com/thumb.jpg',
                    permalink: 'https://evil.example.com/reel/new/',
                    timestamp: '2026-12-19T15:30:00+0000',
                    username: 'the_zewar_boutique',
                    like_count: 142
                }
            ]
        };
    };
    const reel = await fetchLatestReel(api, '123456');
    assert.equal(seen.path, '123456/media');
    assert.match(seen.params.fields, /media_product_type/);
    assert.deepEqual(reel, {
        id: 'reel_new',
        caption: 'Royal Emerald Edit',
        mediaUrl: 'https://cdn.example.com/new.mp4',
        thumbnailUrl: null,
        permalink: null,
        timestamp: '2026-12-19T15:30:00+0000',
        username: 'the_zewar_boutique',
        likeCount: 142,
        commentsCount: null
    });
});

test('createLatestReelCache handles missing config, caching, stale fallback, and error backoff', async () => {
    const unconfigured = createLatestReelCache({});
    assert.deepEqual(await unconfigured(), { configured: false, reel: null });

    let calls = 0;
    let shouldFail = false;
    const env = {
        INSTAGRAM_ACCOUNT_ID: '123456',
        INSTAGRAM_ACCESS_TOKEN: 'IGA_test_token',
        INSTAGRAM_API_VERSION: 'v25.0'
    };
    const fetcher = async () => {
        calls += 1;
        if (shouldFail) return new Response(JSON.stringify({ error: { code: 500 } }), { status: 500 });
        return new Response(JSON.stringify({
            data: [{
                id: 'reel_1', media_type: 'VIDEO', media_product_type: 'REELS',
                media_url: 'https://cdn.example.com/reel.mp4',
                thumbnail_url: 'https://cdn.example.com/thumb.jpg',
                permalink: 'https://www.instagram.com/reel/abc/',
                timestamp: '2026-12-20T10:00:00+0000',
                username: 'the_zewar_boutique',
                like_count: 55,
                comments_count: 4
            }]
        }), { status: 200 });
    };
    const getReel = createLatestReelCache(env, fetcher, { ttlMs: 10, errorTtlMs: 5000 });
    const first = await getReel();
    const second = await getReel();
    assert.equal(calls, 1);
    assert.equal(first.configured, true);
    assert.equal(second.reel.id, 'reel_1');

    await new Promise(r => setTimeout(r, 20));
    shouldFail = true;
    const stale = await getReel();
    assert.equal(calls, 2);
    assert.equal(stale.reel.id, 'reel_1');

    let failCalls = 0;
    const failing = createLatestReelCache(env, async () => {
        failCalls += 1;
        return new Response(JSON.stringify({ error: { code: 500 } }), { status: 500 });
    }, { ttlMs: 10, errorTtlMs: 5000 });
    await assert.rejects(() => failing());
    await assert.rejects(() => failing());
    assert.equal(failCalls, 1);
});
