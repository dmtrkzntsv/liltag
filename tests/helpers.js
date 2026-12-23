const fs = require('fs');
const path = require('path');
const { test: base, expect } = require('@playwright/test');

const ORIGIN = 'http://liltag.test';
const LIB = fs.readFileSync(path.join(__dirname, '../dist/liltag.min.js'), 'utf8');
const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
);

// Inline script content that records that it ran.
const logs = (value) => `<script>log.push(${JSON.stringify(value)})</script>`;

// Embeds a value in an inline script without closing it early.
const embed = (value) => JSON.stringify(value).replace(/</g, '\\u003c');

// Initialises LilTag from an inline script while the page is being parsed.
const run = (tags) => `<script>new LilTag(${embed({ tags })}).init()</script>`;

/**
 * `site` serves the shipped bundle from a fake origin. No real network is used.
 *  - site.config / site.configStatus: what /config.json returns
 *  - site.requests: paths requested, except the page and the library
 *  - site.console / site.errors: console output and uncaught page errors
 *  - site.open(body, { head }): loads a page with LilTag available and window.log = []
 * An uncaught page error fails the test.
 */
const test = base.extend({
    site: async ({ page }, use) => {
        const site = { config: { tags: [] }, configStatus: 200, requests: [], console: [], errors: [] };
        let html = '';

        page.on('console', (m) => site.console.push({ type: m.type(), text: m.text() }));
        page.on('pageerror', (e) => site.errors.push(e.message));

        await page.route('**/*', async (route) => {
            const { pathname } = new URL(route.request().url());
            if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: html });
            if (pathname === '/liltag.js') return route.fulfill({ contentType: 'text/javascript', body: LIB });
            site.requests.push(pathname);
            if (pathname === '/config.json') {
                return route.fulfill({ status: site.configStatus, json: site.config });
            }
            if (pathname === '/pixel.png') return route.fulfill({ contentType: 'image/png', body: PNG });
            if (pathname === '/slow.png') {
                await site.slowGate;
                return route.fulfill({ contentType: 'image/png', body: PNG });
            }
            if (pathname === '/slow.js') {
                await site.slowGate;
                return route.fulfill({ contentType: 'text/javascript', body: '' });
            }
            if (pathname === '/external.js') {
                return route.fulfill({ contentType: 'text/javascript', body: 'log.push("external")' });
            }
            return route.fulfill({ status: 404 });
        });

        site.open = (body = '', { head = '', ...options } = {}) => {
            html = `<!doctype html><html><head><script>window.log = []</script>
                <script src="/liltag.js"></script>${head}</head><body>${body}</body></html>`;
            return page.goto(`${ORIGIN}/`, options);
        };
        site.log = () => page.evaluate(() => window.log);
        site.init = (config, ttl) => page.evaluate(([c, t]) => {
            const lilTag = new window.LilTag(c);
            if (t !== undefined) lilTag.enableCache(t);
            lilTag.init();
        }, [config, ttl]);
        site.cache = () => page.evaluate(() => JSON.parse(localStorage.getItem('LILTAG_CACHE')));
        site.messages = (type) => site.console.filter((m) => m.type === type).map((m) => m.text);

        await use(site);
        expect(site.errors).toEqual([]);
    },
});

module.exports = { test, expect, logs, run };
