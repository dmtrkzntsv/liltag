(function webpackUniversalModuleDefinition(root, factory) {
	if(typeof exports === 'object' && typeof module === 'object')
		module.exports = factory();
	else if(typeof define === 'function' && define.amd)
		define([], factory);
	else if(typeof exports === 'object')
		exports["LilTag"] = factory();
	else
		root["LilTag"] = factory();
})(this, () => {
return /******/ (() => { // webpackBootstrap
/******/ 	"use strict";
let __webpack_exports__ = {};
// This entry needs to be wrapped in an IIFE because it uses a non-standard name for the exports (exports).
(() => {
let exports = __webpack_exports__;
/*!***********************!*\
  !*** ./src/liltag.ts ***!
  \***********************/

Object.defineProperty(exports, "__esModule", ({ value: true }));
class LilTag {
    constructor(config) {
        this.config = config;
        this.cacheEnabled = false;
        this.cacheTTL = LilTag.CACHE_DEFAULT_TTL;
    }
    enableCache(ttl = LilTag.CACHE_DEFAULT_TTL) {
        // Not "ttl <= 0": that lets NaN through, and the cache would never expire
        if (!(ttl > 0)) {
            console.warn(`LilTag cache TTL must be a positive number (${ttl} provided). Disabling cache.`);
            this.cacheEnabled = false;
            return;
        }
        this.cacheEnabled = true;
        this.cacheTTL = ttl;
    }
    init() {
        if (this.config === "") {
            console.warn("LilTag initialization skipped: empty string provided.");
            return;
        }
        if (typeof this.config === "string") {
            if (this.cacheEnabled) {
                const cachedConfig = this.getCachedConfig(this.config);
                if (cachedConfig) {
                    console.log("Using cached configuration.");
                    this.processConfig(cachedConfig);
                    return;
                }
            }
            this.fetchAndCacheConfig(this.config);
        }
        else {
            this.processConfig(this.config);
        }
    }
    fetchAndCacheConfig(url) {
        fetch(url)
            .then(response => {
            if (!response.ok) {
                throw new Error(`Network response was not ok (${response.statusText})`);
            }
            return response.json();
        })
            .then((config) => {
            if (!LilTag.isUsable(config)) {
                throw new Error("The configuration has no list of tags");
            }
            if (this.cacheEnabled) {
                this.cacheConfig(url, config);
            }
            this.processConfig(config);
        })
            .catch(error => console.error("Error loading configuration:", error));
    }
    cacheConfig(url, config) {
        const cacheData = this.getCacheData();
        cacheData[url] = {
            config: config,
            timestamp: Date.now()
        };
        this.saveCacheData(cacheData);
    }
    getCachedConfig(url) {
        const cacheData = this.getCacheData();
        const cachedEntry = cacheData[url];
        if (!cachedEntry)
            return null;
        // A missing or future timestamp counts as expired, otherwise the entry could stay forever
        const age = Date.now() - cachedEntry.timestamp;
        if (!(age >= 0 && age <= this.cacheTTL * 1000)) {
            delete cacheData[url];
            this.saveCacheData(cacheData);
            return null;
        }
        // Ignore unusable entries, so that the config is fetched again
        return LilTag.isUsable(cachedEntry.config) ? cachedEntry.config : null;
    }
    static isUsable(config) {
        return Array.isArray(config === null || config === void 0 ? void 0 : config.tags);
    }
    // The cache is best-effort: storage can be blocked or full, and tags must still run
    saveCacheData(cacheData) {
        try {
            localStorage.setItem(LilTag.CACHE_KEY, JSON.stringify(cacheData));
        }
        catch (error) {
            console.warn("LilTag could not write to the cache:", error);
        }
    }
    getCacheData() {
        try {
            const cacheData = JSON.parse(localStorage.getItem(LilTag.CACHE_KEY) || "{}");
            // Valid JSON is not always a plain object, for example "null" or "[]"
            return cacheData && typeof cacheData === "object" && !Array.isArray(cacheData) ? cacheData : {};
        }
        catch (error) {
            console.warn("LilTag could not read the cache:", error);
            return {};
        }
    }
    processConfig(config) {
        config.tags.forEach(tag => {
            try {
                this.registerTag(tag);
            }
            catch (error) {
                console.error(`Error registering tag "${tag === null || tag === void 0 ? void 0 : tag.id}":`, error);
            }
        });
    }
    whenDomReady(callback) {
        if (document.readyState === "loading") {
            document.addEventListener("DOMContentLoaded", callback, { once: true });
        }
        else {
            callback();
        }
    }
    registerTag(tag) {
        switch (tag.trigger) {
            case "pageLoad" /* Trigger.PageLoad */:
                if (document.readyState === "complete") {
                    this.executeTag(tag);
                }
                else {
                    window.addEventListener("load", () => this.executeTag(tag), { once: true });
                }
                break;
            case "domReady" /* Trigger.DomReady */:
                this.whenDomReady(() => this.executeTag(tag));
                break;
            case "timeDelay" /* Trigger.TimeDelay */:
                if (tag.delay !== undefined) {
                    const delay = Number(tag.delay);
                    if (isNaN(delay) || delay < 0) {
                        console.warn(`Invalid delay value for tag "${tag.id}". Skipping execution.`);
                    }
                    else {
                        setTimeout(() => this.executeTag(tag), delay);
                    }
                }
                else {
                    console.warn(`No delay specified for TimeDelay trigger in tag "${tag.id}". Skipping execution.`);
                }
                break;
            case "elementVisible" /* Trigger.ElementVisible */:
                if (tag.selector) {
                    const selector = tag.selector;
                    let fired = false;
                    const observer = new IntersectionObserver((entries, observer) => {
                        if (entries.some(entry => entry.isIntersecting)) {
                            fired = true;
                            observer.disconnect();
                            this.executeTag(tag);
                        }
                    });
                    const observeMatches = () => {
                        if (!fired) {
                            document.querySelectorAll(selector).forEach(element => observer.observe(element));
                        }
                    };
                    observeMatches();
                    if (document.readyState === "loading") {
                        // More matching elements may still be parsed
                        this.whenDomReady(observeMatches);
                    }
                }
                else {
                    console.warn(`No selector specified for ElementVisible trigger in tag "${tag.id}".`);
                }
                break;
            case "customEvent" /* Trigger.CustomEvent */:
                if (tag.eventName) {
                    document.addEventListener(tag.eventName, () => this.executeTag(tag), { once: true });
                }
                else {
                    console.warn(`No eventName specified for CustomEvent trigger in tag "${tag.id}".`);
                }
                break;
            default:
                console.warn(`Unknown trigger type: ${tag.trigger}`);
        }
    }
    executeTag(tag) {
        if (!document.body && document.readyState === "loading" && tag.location !== "head" /* ContentLocation.Head */) {
            // The trigger fired while the head is still being parsed: wait for the body
            this.whenDomReady(() => this.executeTag(tag));
            return;
        }
        try {
            this.injectContent(tag.content, tag.location, tag.id);
        }
        catch (error) {
            console.error(`Error executing tag "${tag.id}":`, error);
        }
    }
    injectContent(content, location, tagId) {
        if (!content) {
            console.warn(`Tag with ID "${tagId}" has no content to inject.`);
            return;
        }
        const tempDiv = document.createElement("div");
        tempDiv.innerHTML = content.trim();
        const fragment = document.createDocumentFragment();
        // Move the parsed nodes instead of cloning them: an image starts loading as soon as it
        // is parsed, so a clone would fire its load and error handlers a second time.
        Array.from(tempDiv.childNodes).forEach(node => {
            if (node.nodeType === Node.ELEMENT_NODE) {
                const element = node;
                element.setAttribute(LilTag.DATA_ATTRIBUTE, tagId);
                if (element.tagName.toLowerCase() === 'script') {
                    const script = document.createElement('script');
                    // Copy attributes
                    Array.from(element.attributes).forEach(attr => {
                        script.setAttribute(attr.name, attr.value);
                    });
                    // Copy inline script content
                    script.text = element.textContent || '';
                    fragment.appendChild(script);
                }
                else {
                    fragment.appendChild(element);
                }
            }
            else {
                fragment.appendChild(node);
            }
        });
        switch (location) {
            case "head" /* ContentLocation.Head */:
                document.head.appendChild(fragment);
                break;
            case "bodyTop" /* ContentLocation.BodyTop */:
                document.body.insertBefore(fragment, document.body.firstChild);
                break;
            case "bodyBottom" /* ContentLocation.BodyBottom */:
                document.body.appendChild(fragment);
                break;
            default:
                console.warn(`Unknown location "${location}" - defaulting to body bottom.`);
                document.body.appendChild(fragment);
        }
    }
}
LilTag.DATA_ATTRIBUTE = "data-tag-id";
LilTag.CACHE_KEY = "LILTAG_CACHE";
LilTag.CACHE_DEFAULT_TTL = 3600;
exports["default"] = LilTag;

})();

__webpack_exports__ = __webpack_exports__["default"];
/******/ 	return __webpack_exports__;
/******/ })()
;
});