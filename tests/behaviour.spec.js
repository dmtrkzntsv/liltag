// Locks in the public behaviour: the API, JSON format, triggers, locations and cache.
const { test, expect, logs, run } = require('./helpers');

const tag = (props) => ({ id: 'a', trigger: 'pageLoad', location: 'head', content: logs('a'), ...props });

test.describe('API', () => {
    test('exposes a global class with enableCache and init', async ({ page, site }) => {
        await site.open();
        expect(await page.evaluate(() => {
            const t = new LilTag({ tags: [] });
            return [typeof LilTag, typeof t.enableCache, typeof t.init, t.enableCache(), t.init()];
        })).toEqual(['function', 'function', 'function', undefined, undefined]);
    });

    test('the unminified bundle can be required', () => {
        expect(typeof require('../dist/liltag.js')).toBe('function');
    });

    test('skips an empty string config', async ({ site }) => {
        await site.open();
        await site.init('');
        expect(site.messages('warning')).toEqual(['LilTag initialization skipped: empty string provided.']);
        expect(site.requests).toEqual([]);
    });
});

test.describe('triggers', () => {
    test('pageLoad waits for the load event', async ({ page, site }) => {
        let release;
        site.slowGate = new Promise((r) => { release = r; });
        await site.open(`<img src="/slow.png">${run([tag()])}`, { waitUntil: 'domcontentloaded' });
        expect(await site.log()).toEqual([]);
        release();
        await page.waitForLoadState('load');
        await expect.poll(site.log).toEqual(['a']);
    });

    test('domReady runs before load, after parsing', async ({ page, site }) => {
        let release;
        site.slowGate = new Promise((r) => { release = r; });
        const body = `<img src="/slow.png">${run([tag({ trigger: 'domReady' })])}<script>log.push("parsing")</script>`;
        await site.open(body, { waitUntil: 'domcontentloaded' });
        await expect.poll(site.log).toEqual(['parsing', 'a']);
        expect(await page.evaluate(() => document.readyState)).toBe('interactive');
        release();
    });

    for (const trigger of ['pageLoad', 'domReady']) {
        test(`${trigger} runs immediately on a loaded page`, async ({ site }) => {
            await site.open();
            await site.init({ tags: [tag({ trigger })] });
            expect(await site.log()).toEqual(['a']);
        });
    }

    test('timeDelay waits for the delay', async ({ page, site }) => {
        // Paused, so that real time spent between the steps does not count
        await page.clock.install({ time: 0 });
        await site.open();
        await page.clock.pauseAt(60000);
        await site.init({ tags: [tag({ trigger: 'timeDelay', delay: 5000 })] });
        await page.clock.runFor(4999);
        expect(await site.log()).toEqual([]);
        await page.clock.runFor(1);
        expect(await site.log()).toEqual(['a']);
    });

    test('timeDelay rejects missing and invalid delays', async ({ site }) => {
        await site.open();
        await site.init({ tags: [undefined, -1, 'soon'].map((delay) => tag({ trigger: 'timeDelay', delay })) });
        expect(site.messages('warning')).toEqual([
            'No delay specified for TimeDelay trigger in tag "a". Skipping execution.',
            'Invalid delay value for tag "a". Skipping execution.',
            'Invalid delay value for tag "a". Skipping execution.',
        ]);
    });

    test('elementVisible waits until the element is scrolled into view, then fires once', async ({ page, site }) => {
        await site.open('<div style="height:5000px"></div><div id="target">x</div>');
        await site.init({ tags: [tag({ trigger: 'elementVisible', selector: '#target' })] });
        await page.waitForTimeout(100);
        expect(await site.log()).toEqual([]);
        await page.evaluate(() => document.querySelector('#target').scrollIntoView());
        await expect.poll(site.log).toEqual(['a']);
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.waitForTimeout(100);
        await page.evaluate(() => document.querySelector('#target').scrollIntoView());
        await page.waitForTimeout(100);
        expect(await site.log()).toEqual(['a']);
    });

    test('customEvent fires once', async ({ page, site }) => {
        await site.open();
        await site.init({ tags: [tag({ trigger: 'customEvent', eventName: 'go' })] });
        expect(await site.log()).toEqual([]);
        await page.evaluate(() => {
            document.dispatchEvent(new Event('go'));
            document.dispatchEvent(new Event('go'));
        });
        expect(await site.log()).toEqual(['a']);
    });

    test('warns about missing options and unknown triggers', async ({ site }) => {
        await site.open();
        await site.init({ tags: ['elementVisible', 'customEvent', 'nope'].map((trigger) => tag({ trigger })) });
        expect(site.messages('warning')).toEqual([
            'No selector specified for ElementVisible trigger in tag "a".',
            'No eventName specified for CustomEvent trigger in tag "a".',
            'Unknown trigger type: nope',
        ]);
        expect(await site.log()).toEqual([]);
    });
});

test.describe('injection', () => {
    for (const [location, parent, edge] of [
        ['head', 'head', 'lastChild'],
        ['bodyTop', 'body', 'firstChild'],
        ['bodyBottom', 'body', 'lastChild'],
        ['unknown', 'body', 'lastChild'],
    ]) {
        test(`location "${location}"`, async ({ page, site }) => {
            await site.open('<p>existing</p>');
            await site.init({ tags: [tag({ location, content: '<meta name="injected">' })] });
            expect(await page.evaluate(([p, e]) => document[p][e].outerHTML, [parent, edge]))
                .toBe('<meta name="injected" data-tag-id="a">');
            expect(site.messages('warning')).toEqual(location === 'unknown'
                ? ['Unknown location "unknown" - defaulting to body bottom.'] : []);
        });
    }

    test('keeps node order, text, comments and attributes; marks only top-level elements', async ({ page, site }) => {
        await site.open('<main></main>');
        await site.init({
            tags: [tag({
                location: 'bodyBottom',
                content: '  text<!--note--><div class="x"><b>bold</b></div><script type="text/plain" data-x="1">raw</script>  ',
            })],
        });
        expect(await page.evaluate(() => document.body.innerHTML)).toBe(
            '<main></main>text<!--note--><div class="x" data-tag-id="a"><b>bold</b></div>'
            + '<script type="text/plain" data-x="1" data-tag-id="a">raw</script>'
        );
    });

    test('runs external scripts', async ({ site }) => {
        await site.open();
        await site.init({ tags: [tag({ content: '<script src="/external.js"></script>' })] });
        await expect.poll(site.log).toEqual(['external']);
        expect(site.requests).toEqual(['/external.js']);
    });

    test('runs tags in config order', async ({ site }) => {
        await site.open();
        await site.init({ tags: ['1', '2', '3'].map((id) => tag({ id, content: logs(id) })) });
        expect(await site.log()).toEqual(['1', '2', '3']);
    });

    test('does not load images inside noscript', async ({ page, site }) => {
        await site.open();
        await site.init({ tags: [tag({ location: 'bodyBottom', content: '<noscript><img src="/pixel.png"></noscript>' })] });
        await page.waitForTimeout(100);
        expect(site.requests).toEqual([]);
        expect(await page.evaluate(() => document.querySelector('noscript').textContent)).toBe('<img src="/pixel.png">');
    });

    test('does not run scripts nested in other elements', async ({ site }) => {
        await site.open();
        await site.init({ tags: [tag({ location: 'bodyBottom', content: `<div>${logs('nested')}</div>` })] });
        expect(await site.log()).toEqual([]);
    });

    test('warns about empty content', async ({ site }) => {
        await site.open();
        await site.init({ tags: [tag({ content: '' })] });
        expect(site.messages('warning')).toEqual(['Tag with ID "a" has no content to inject.']);
    });
});

test.describe('config from a URL', () => {
    test.beforeEach(({ site }) => { site.config = { tags: [tag()] }; });

    test('fetches every time without caching', async ({ page, site }) => {
        await site.open();
        await site.init('/config.json');
        await site.init('/config.json');
        await expect.poll(site.log).toEqual(['a', 'a']);
        expect(site.requests).toEqual(['/config.json', '/config.json']);
        expect(await page.evaluate(() => localStorage.length)).toBe(0);
    });

    test('reports HTTP errors', async ({ site }) => {
        site.configStatus = 500;
        await site.open();
        await site.init('/config.json');
        await expect.poll(() => site.messages('error').some((m) => m.startsWith('Error loading configuration:'))).toBe(true);
        expect(await site.log()).toEqual([]);
    });

    test('caches the config and reuses it', async ({ site }) => {
        await site.open();
        await site.init('/config.json', 60);
        await expect.poll(site.log).toEqual(['a']);
        expect(await site.cache()).toEqual({ '/config.json': { config: site.config, timestamp: expect.any(Number) } });
        await site.init('/config.json', 60);
        expect(await site.log()).toEqual(['a', 'a']);
        expect(site.requests).toEqual(['/config.json']);
        expect(site.messages('log')).toEqual(['Using cached configuration.']);
    });

    test('refetches after the TTL and keeps other entries', async ({ page, site }) => {
        await site.open();
        await page.evaluate((config) => localStorage.setItem('LILTAG_CACHE', JSON.stringify({
            '/config.json': { config, timestamp: Date.now() - 61000 },
            '/other.json': { config, timestamp: 1 },
        })), site.config);
        await site.init('/config.json', 60);
        await expect.poll(site.log).toEqual(['a']);
        expect(site.requests).toEqual(['/config.json']);
        const cache = await site.cache();
        expect(Object.keys(cache).sort()).toEqual(['/config.json', '/other.json']);
        expect(cache['/config.json'].timestamp).toBeGreaterThan(Date.now() - 30000);
    });

    test('recovers from cache data that is not JSON', async ({ page, site }) => {
        await site.open();
        await page.evaluate(() => localStorage.setItem('LILTAG_CACHE', '{broken'));
        await site.init('/config.json', 60);
        await expect.poll(site.log).toEqual(['a']);
    });

    test('a non-positive TTL disables caching', async ({ page, site }) => {
        await site.open();
        await site.init('/config.json', 0);
        await expect.poll(site.log).toEqual(['a']);
        expect(site.messages('warning')).toEqual(['LilTag cache TTL must be a positive number (0 provided). Disabling cache.']);
        expect(await page.evaluate(() => localStorage.length)).toBe(0);
    });
});
