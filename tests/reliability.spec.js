// One failure must not stop other tags, and a tag must not run twice.
const { test, expect, logs } = require('./helpers');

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
        ['an entry without tags', '{"/config.json":{"config":{},"timestamp":9999999999999}}'],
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
