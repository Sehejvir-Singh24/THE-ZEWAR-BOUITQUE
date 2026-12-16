const { randomUUID } = require('node:crypto');

function jpegUrl(url, cloud) {
    const parsed = new URL(url);
    const prefix = '/' + cloud + '/image/upload/';
    if (parsed.origin !== 'https://res.cloudinary.com' || !parsed.pathname.startsWith(prefix)) {
        throw new Error('Use product photos uploaded to Cloudinary.');
    }
    parsed.pathname = prefix + 'c_fill,g_auto,w_1080,h_1080,q_auto:good,f_jpg/' +
        parsed.pathname.slice(prefix.length).replace(/\.[a-z0-9]+$/i, '.jpg');
    return parsed.href;
}

function createJob(caption, photos, cloud) {
    try {
        if (!caption.trim() || [...caption].length > 2200) throw new Error('Enter a caption of 1–2,200 characters.');
        if (!photos.length || photos.length > 5) throw new Error('Upload 1–5 product photos.');
        return { state: 'pending', caption, photos: photos.map(url => jpegUrl(url, cloud)), next: new Date(), attempts: 0 };
    } catch (error) {
        return { state: 'failed', message: error.message, invalid: true };
    }
}

function metaClient({ version, token }, fetcher = fetch) {
    const host = token?.startsWith('IGA') ? 'graph.instagram.com' : 'graph.facebook.com';
    return async (path, params, method = 'GET') => {
        const url = new URL('https://' + host + '/' + version + '/' + path);
        const form = new URLSearchParams(params);
        if (method === 'GET') url.search = form;
        const response = await fetcher(url, {
            method, headers: { Authorization: 'Bearer ' + token },
            body: method === 'POST' ? form : undefined, signal: AbortSignal.timeout(10000)
        });
        const data = await response.json();
        if (!response.ok || data.error) {
            const code = data.error?.code;
            throw Object.assign(new Error('Instagram rejected the request.'), {
                auth: code === 190 || code === 10 || code === 200 || response.status === 401,
                transient: response.status >= 500 || response.status === 429
            });
        }
        return data;
    };
}

async function processJob(job, save, api, account) {
    const published = async mediaId => {
        await save({ state: 'published', mediaId: mediaId || null, message: null });
        if (!mediaId) return;
        try {
            const { permalink } = await api(mediaId, { fields: 'permalink' });
            if (/^https:\/\/(www\.)?instagram\.com\//.test(permalink)) await save({ permalink });
        } catch { /* Publishing already succeeded. */ }
    };
    if (job.publishStarted) {
        const { status_code } = await api(job.container, { fields: 'status_code' });
        if (status_code === 'PUBLISHED') return published();
        await save({ state: 'failed', message: 'Instagram did not confirm the outcome. Check the account before posting manually.' });
        return;
    }
    if (!job.container) {
        const create = params => api(account + '/media', params, 'POST');
        let container;
        if (job.photos.length === 1) {
            container = await create({ image_url: job.photos[0], caption: job.caption });
        } else {
            const children = [];
            for (const image_url of job.photos) {
                const child = await create({ image_url, is_carousel_item: 'true' });
                children.push(child.id);
            }
            container = await create({ media_type: 'CAROUSEL', children: children.join(','), caption: job.caption });
        }
        if (!container.id) throw new Error('Instagram did not return a container.');
        await save({ container: container.id });
    }
    const { status_code } = await api(job.container, { fields: 'status_code' });
    if (status_code === 'PUBLISHED') return published();
    if (status_code === 'IN_PROGRESS') {
        if ((job.polls || 0) >= 4) return save({ state: 'failed', message: 'Instagram took too long to prepare the photos.' });
        return save({ polls: (job.polls || 0) + 1, next: new Date(Date.now() + 60000) });
    }
    if (status_code !== 'FINISHED') return save({ state: 'failed', message: 'Instagram could not prepare the photos.' });
    await save({ publishStarted: true });
    const result = await api(account + '/media_publish', { creation_id: job.container }, 'POST');
    if (!result.id) throw new Error('Instagram did not return a post ID.');
    await published(result.id);
}

function startWorker(models, env = process.env) {
    if (env.INSTAGRAM_ENABLED !== 'true') return;
    const list = Array.isArray(models) ? models : [models];
    let busy = false;
    async function run() {
        if (busy) return;
        busy = true;
        try {
            const now = new Date();
            const claim = randomUUID();
            let Model, product;
            for (const candidate of list) {
                product = await candidate.findOneAndUpdate({
                    'instagram.state': 'pending', 'instagram.next': { $lte: now },
                    $or: [{ 'instagram.lease': { $exists: false } }, { 'instagram.lease': { $lte: now } }]
                }, { $set: { 'instagram.claim': claim, 'instagram.lease': new Date(+now + 180000) } },
                { returnDocument: 'after' }).select('+instagram');
                if (product) { Model = candidate; break; }
            }
            if (!product) return;
            const job = product.instagram.toObject();
            const filter = { _id: product._id, 'instagram.claim': claim };
            async function save(fields) {
                const result = await Model.updateOne(filter, {
                    $set: Object.fromEntries(Object.entries(fields).map(([key, value]) => ['instagram.' + key, value]))
                });
                if (!result.matchedCount) throw new Error('Publishing job changed.');
                Object.assign(job, fields);
            }
            const account = env.INSTAGRAM_ACCOUNT_ID;
            const token = env.INSTAGRAM_ACCESS_TOKEN;
            const version = env.INSTAGRAM_API_VERSION;
            try {
                if (!/^\d+$/.test(account) || !token || !/^v\d+\.\d+$/.test(version)) {
                    throw Object.assign(new Error('Instagram configuration missing.'), { auth: true });
                }
                if (job.account && job.account !== account) {
                    await save({ state: 'reconnect', message: 'Restore the original Instagram account before retrying.' });
                } else {
                    if (!job.account) await save({ account });
                    await processJob(job, save, metaClient({ version, token }), account);
                }
            } catch (error) {
                const attempts = (job.attempts || 0) + 1;
                if (job.state === 'published') return;
                if (error.auth) await save({ state: 'reconnect', message: 'Reconnect Instagram and retry.' });
                else if (attempts < 4 && (job.publishStarted || error.transient || error instanceof TypeError || error.name === 'TimeoutError')) {
                    await save({ attempts, next: new Date(Date.now() + 60000 * attempts) });
                } else {
                    await save({ state: 'failed', message: job.publishStarted
                        ? 'Instagram did not confirm the outcome. Check the account before posting manually.'
                        : 'Instagram could not prepare the post. Check the photos and caption, then retry.' });
                }
            } finally {
                await Model.updateOne(filter, { $unset: { 'instagram.lease': 1, 'instagram.claim': 1 } });
            }
        } catch {
            console.error('Instagram worker could not update the publishing queue.');
        } finally {
            busy = false;
        }
    }
    setInterval(run, 5000).unref();
    void run();
}

module.exports = { createJob, metaClient, processJob, startWorker };
