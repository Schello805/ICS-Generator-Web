import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');

function worker(fetch) {
    const listeners = new Map();
    const cached = new Response('Offline-Footer');
    const writes = [];
    runInNewContext(source, {
        self: { addEventListener: (name, callback) => listeners.set(name, callback) },
        caches: {
            open: async () => ({ put: async (request, response) => writes.push(await response.text()) }),
            match: async () => cached
        },
        fetch, URL, Response, console
    });
    return { listeners, writes };
}

test('online footer revalidates HTTP cache and returns current version instead of offline copy', async () => {
    let cacheMode;
    const { listeners, writes } = worker(async (request, options) => {
        cacheMode = options.cache;
        return new Response('V2.16');
    });
    let response;
    listeners.get('fetch')({
        request: new Request('https://example.org/components/footer.html?v=2.9'),
        respondWith: promise => { response = promise; }
    });
    assert.equal(await (await response).text(), 'V2.16');
    assert.equal(cacheMode, 'no-cache');
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(writes, ['V2.16']);
});

test('offline footer remains available when network revalidation fails', async () => {
    const { listeners } = worker(async () => { throw new Error('Offline'); });
    let response;
    listeners.get('fetch')({
        request: new Request('https://example.org/components/footer.html?v=2.9'),
        respondWith: promise => { response = promise; }
    });
    assert.equal(await (await response).text(), 'Offline-Footer');
});
