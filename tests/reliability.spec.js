// One failure must not stop other tags, and a tag must not run twice.
const { test, expect, logs, run } = require('./helpers');

const tag = (props) => ({ id: 'a', trigger: 'pageLoad', location: 'head', content: logs('a'), ...props });

test.describe('cache failures fall back to fetching', () => {
    test.beforeEach(({ site }) => { site.config = { tags: [tag()] }; });

    test('localStorage is blocked', async ({ page, site }) => {
        await page.addInitScript(() => Object.defineProperty(window, 'localStorage', {
            get() { throw new DOMException('denied', 'SecurityError'); },
        }));
        await site.open();
        await site.init('/config.json', 60);
        await expect.poll(site.log).toEqual(['a']);
    });

    test('localStorage is full', async ({ page, site }) => {
        await page.addInitScript(() => {
            Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); };
        });
        await site.open();
        await site.init('/config.json', 60);
        await expect.poll(site.log).toEqual(['a']);
        expect(site.messages('error')).toEqual([]);
    });

    for (const [name, value] of [
        ['null', 'null'],
        ['a number', '5'],
        ['an array', '[]'],
        ['an entry without tags', JSON.stringify({ '/config.json': { config: {}, timestamp: Date.now() } })],
        ['an entry without a timestamp', '{"/config.json":{"config":{"tags":[]}}}'],
        ['an entry from the future', '{"/config.json":{"config":{"tags":[]},"timestamp":9999999999999}}'],
    ]) {
        test(`the cache holds ${name}`, async ({ page, site }) => {
            await site.open();
            await page.evaluate((v) => localStorage.setItem('LILTAG_CACHE', v), value);
            await site.init('/config.json', 60);
            await expect.poll(site.log).toEqual(['a']);
            expect((await site.cache())['/config.json'].config).toEqual(site.config);
        });
    }
});

test('a TTL that is not a number disables caching', async ({ page, site }) => {
    site.config = { tags: [tag()] };
    await site.open();
    await site.init('/config.json', 'soon');
    await expect.poll(site.log).toEqual(['a']);
    expect(site.messages('warning')).toEqual(['LilTag cache TTL must be a positive number (soon provided). Disabling cache.']);
    expect(await page.evaluate(() => localStorage.length)).toBe(0);
});

test('a fetched config without tags is reported and not cached', async ({ site }) => {
    site.config = {};
    await site.open();
    await site.init('/config.json', 60);
    await expect.poll(() => site.messages('error')).toEqual([expect.stringContaining('Error loading configuration:')]);
    expect(await site.cache()).toBeNull();
});

test.describe('a tag is not lost when LilTag starts in the head', () => {
    test('elementVisible finds an element that is parsed later', async ({ site }) => {
        await site.open('<p id="target">x</p>', {
            head: run([tag({ trigger: 'elementVisible', selector: '#target' })]),
        });
        await expect.poll(site.log).toEqual(['a']);
    });

    test('elementVisible finds a later element when an earlier one is hidden', async ({ site }) => {
        await site.open(`<p hidden>1</p>${run([tag({ trigger: 'elementVisible', selector: 'p' })])}<p>2</p>`);
        await expect.poll(site.log).toEqual(['a']);
    });

    for (const location of ['bodyTop', 'bodyBottom']) {
        test(`${location} waits for the body`, async ({ page, site }) => {
            await site.open('<p>existing</p>', {
                head: run([tag({ trigger: 'customEvent', eventName: 'go', location })])
                    + '<script>document.dispatchEvent(new Event("go"))</script>',
            });
            expect(await site.log()).toEqual(['a']);
            expect(await page.evaluate(() => document.querySelector('[data-tag-id]').parentNode.nodeName)).toBe('BODY');
            expect(site.messages('error')).toEqual([]);
        });
    }
});

test.describe('a broken tag does not stop later tags', () => {
    for (const [name, broken] of [
        ['invalid selector', tag({ id: 'bad', trigger: 'elementVisible', selector: '##' })],
        ['null tag', null],
    ]) {
        test(name, async ({ site }) => {
            await site.open();
            await site.init({ tags: [broken, tag()] });
            expect(await site.log()).toEqual(['a']);
            expect(site.messages('error')).toHaveLength(1);
        });
    }
});

test.describe('a tag runs once', () => {
    test('several matching elements are visible at the same time', async ({ page, site }) => {
        await site.open('<p>1</p><p>2</p><p>3</p>');
        await site.init({ tags: [tag({ trigger: 'elementVisible', selector: 'p' })] });
        await expect.poll(async () => (await site.log()).length).toBeGreaterThan(0);
        await page.waitForTimeout(100);
        expect(await site.log()).toEqual(['a']);
    });

    test('an element is visible before the page is parsed, and more follow', async ({ page, site }) => {
        let release;
        site.slowGate = new Promise((r) => { release = r; });
        await site.open(`<p>1</p>${run([tag({ trigger: 'elementVisible', selector: 'p' })])}
            <script src="/slow.js"></script><p>2</p>`, { waitUntil: 'commit' });
        // The first element fires the tag while the slow script still blocks the parser
        await expect.poll(site.log).toEqual(['a']);
        expect(await page.evaluate(() => document.readyState)).toBe('loading');
        release();
        await page.waitForLoadState('load');
        await page.waitForTimeout(100);
        expect(await site.log()).toEqual(['a']);
    });

    test('the page dispatches load and DOMContentLoaded again', async ({ page, site }) => {
        await site.open(run([
            tag({ trigger: 'domReady', content: logs('dom') }),
            tag({ trigger: 'pageLoad', content: logs('load') }),
        ]));
        await page.evaluate(() => {
            document.dispatchEvent(new Event('DOMContentLoaded'));
            window.dispatchEvent(new Event('load'));
        });
        expect(await site.log()).toEqual(['dom', 'load']);
    });

    test('the tag dispatches the event that triggered it', async ({ page, site }) => {
        await site.open();
        await site.init({
            tags: [tag({
                trigger: 'customEvent',
                eventName: 'go',
                content: '<script>log.push("a"); if (log.length < 5) document.dispatchEvent(new Event("go"))</script>',
            })],
        });
        await page.evaluate(() => document.dispatchEvent(new Event('go')));
        expect(await site.log()).toEqual(['a']);
    });

    for (const [event, src] of [['load', '/pixel.png'], ['error', '/missing.png']]) {
        test(`image on${event} handler`, async ({ page, site }) => {
            await site.open();
            await site.init({
                tags: [tag({ location: 'bodyBottom', content: `<img src="${src}" on${event}="log.push('${event}')">` })],
            });
            await expect.poll(async () => (await site.log()).length).toBeGreaterThan(0);
            await page.waitForTimeout(100);
            expect(await site.log()).toEqual([event]);
            expect(site.requests).toEqual([src]);
        });
    }
});
