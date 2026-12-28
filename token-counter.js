const EXCLUDED = new Set([
    'chatHistory',
    'worldInfoBefore',
    'worldInfoAfter',
    'personaDescription',
    'charDescription',
    'charPersonality',
    'scenario',
    'dialogueExamples',
    'agentTask',
    'agentResults'
]);

function eligible(source) {
    if (!source || source.marker) return false;
    if (EXCLUDED.has(source.identifier)) return false;
    return typeof source.content === 'string';
}

function numberOf(value) {
    const text = String(value ?? '').replace(/[,，\s]/g, '');
    if (!/^\d+$/.test(text)) return null;
    const number = Number(text);
    return Number.isSafeInteger(number) && number >= 0 ? number : null;
}

export function totalFor(prompts) {
    let amount = 0;
    let pending = false;
    let unknown = false;
    let included = 0;
    for (const prompt of prompts) {
        if (!prompt.enabled || prompt.folioCountable !== true) continue;
        included++;
        if (prompt.tokens === '…') {
            pending = true;
            continue;
        }
        const count = numberOf(prompt.tokens);
        if (count === null) unknown = true;
        else amount += count;
    }
    return {
        amount, included, pending, unknown,
        text: pending ? '…' : unknown ? '—' : String(amount)
    };
}

export function groupTotal(preset, group, groupEnabled) {
    try {
        if (!groupEnabled(preset, group)) return totalFor([]);
        return totalFor(group.children);
    } catch {
        return { amount: 0, included: 0, pending: false, unknown: true, text: '—' };
    }
}

export function presetTotal(model, groupEnabled) {
    if (!model) return '—';
    const prompts = [];
    try {
        for (const item of model.items) {
            if (item.type === 'prompt') prompts.push(item.prompt);
            else if (groupEnabled(model.preset, item.group)) prompts.push(...item.group.children);
        }
        return totalFor(prompts).text;
    } catch {
        return '—';
    }
}

export function summaryText(model, groupEnabled) {
    const total = presetTotal(model, groupEnabled);
    return `${model.promptCount} 条 · ${model.groups.length} 组 · ${total} T`;
}

function environment(pm) {
    const context = window.SillyTavern?.getContext?.();
    const settings = pm?.serviceSettings || {};
    const values = [
        context?.mainApi,
        settings.chat_completion_source,
        settings.openai_model,
        settings.claude_model,
        settings.google_model,
        settings.openrouter_model,
        settings.custom_model,
        settings.mistralai_model,
        settings.deepseek_model,
        settings.groq_model,
        settings.cohere_model,
        settings.xai_model,
        context?.powerUserSettings?.tokenizer,
        context?.power_user?.tokenizer
    ];
    for (const selector of ['#tokenizer', '#chat_completion_source', '#model_openai_select', '#model_openrouter_select', '#model_claude_select', '#model_google_select', '#custom_model', '#main_api']) {
        values.push(document.querySelector(selector)?.value ?? '');
    }
    return JSON.stringify(values.map(value => String(value ?? '')));
}

export function createTokenCounter(options) {
    const { getManager, getModel, getPreset, onUpdate, requestSync } = options;
    let disposed = false;
    let currentEnvironment = '';
    let epoch = 0;
    let serial = 0;
    let active = 0;
    let paintFrame = 0;
    let syncTimer = 0;
    let retryTimer = 0;
    let retryRound = 0;
    let modulePromise = null;
    let currentSession = null;
    let warned = false;
    const cache = new Map();
    const jobs = new Map();
    const queue = [];
    const subscriptions = [];
    const delayed = new Set();
    const MAX_CACHE = 600;
    const MAX_WORKERS = 2;
    let cacheSize = 0;
    const MAX_TEXT = 2500000;

    function remember(text, count) {
        if (text.length > MAX_TEXT) return;
        if (cache.has(text)) {
            cache.delete(text);
            cacheSize -= text.length;
        }
        cache.set(text, count);
        cacheSize += text.length;
        while (cache.size > MAX_CACHE || cacheSize > MAX_TEXT) {
            const first = cache.keys().next().value;
            cache.delete(first);
            cacheSize -= first.length;
        }
    }

    function cached(text) {
        if (!cache.has(text)) return undefined;
        const count = cache.get(text);
        cache.delete(text);
        cache.set(text, count);
        return count;
    }

    function invalidate() {
        epoch++;
        serial++;
        currentSession = null;
        queue.length = 0;
        jobs.clear();
        cache.clear();
        cacheSize = 0;
        retryRound = 0;
        window.clearTimeout(retryTimer);
        retryTimer = 0;
        warned = false;
    }

    async function countText(text) {
        if (text === '') return 0;
        const context = window.SillyTavern?.getContext?.();
        const candidates = [];
        if (typeof context?.getTokenCountAsync === 'function') {
            candidates.push(() => context.getTokenCountAsync(text, 0));
        }
        for (const fn of candidates) {
            try {
                const result = numberOf(await fn());
                if (result !== null && (result > 0 || !text.trim())) return result;
            } catch {}
        }
        if (!modulePromise) {
            modulePromise = import('../../../tokenizers.js').catch(() => null);
        }
        const module = await modulePromise;
        const fallback = [];
        if (typeof module?.getTokenCountAsync === 'function' && module.getTokenCountAsync !== context?.getTokenCountAsync) {
            fallback.push(() => module.getTokenCountAsync(text, 0));
        }
        if (typeof context?.getTokenCount === 'function') {
            fallback.push(() => context.getTokenCount(text, 0));
        }
        if (typeof module?.getTokenCount === 'function' && module.getTokenCount !== context?.getTokenCount) {
            fallback.push(() => module.getTokenCount(text, 0));
        }
        for (const fn of fallback) {
            try {
                const result = numberOf(await fn());
                if (result !== null && (result > 0 || !text.trim())) return result;
            } catch {}
        }
        throw new Error('酒馆分词接口未返回有效结果');
    }

    function valid(session) {
        return Boolean(!disposed && session && session === currentSession && session.serial === serial && session.epoch === epoch && getModel() === session.model && getPreset() === session.preset && getManager() === session.pm && session.pm.serviceSettings === session.settings && session.pm.activeCharacter === session.character);
    }

    function paint() {
        if (disposed || paintFrame) return;
        paintFrame = requestAnimationFrame(() => {
            paintFrame = 0;
            if (valid(currentSession)) onUpdate(currentSession.model);
        });
    }

    function schedule(delay = 160) {
        if (disposed) return;
        window.clearTimeout(syncTimer);
        syncTimer = window.setTimeout(() => {
            syncTimer = 0;
            if (!disposed) requestSync();
        }, delay);
    }

    function later(delay) {
        const timer = window.setTimeout(() => {
            delayed.delete(timer);
            schedule(30);
        }, delay);
        delayed.add(timer);
    }

    function retry() {
        if (disposed || retryTimer || retryRound >= 2) return;
        const times = [1800, 6000];
        retryTimer = window.setTimeout(() => {
            retryTimer = 0;
            if (!disposed) {
                modulePromise = null;
                schedule(50);
            }
        }, times[retryRound++]);
    }

    function complete(job, count) {
        if (disposed || job.epoch !== epoch || jobs.get(job.text) !== job) return;
        jobs.delete(job.text);
        const session = currentSession;
        if (!valid(session)) return;
        if (environment(session.pm) !== currentEnvironment) {
            invalidate();
            schedule(50);
            return;
        }
        if (count !== null) remember(job.text, count);
        const targets = session.waiting.get(job.text) || [];
        for (const prompt of targets) {
            let source;
            try { source = session.pm.getPromptById(prompt.id); } catch { continue; }
            if (!eligible(source) || String(source.content ?? '') !== job.text) {
                schedule(80);
                continue;
            }
            prompt.tokens = count === null ? '—' : String(count);
        }
        session.waiting.delete(job.text);
        if (count === null && targets.length) retry();
        paint();
    }

    function pump() {
        if (disposed) return;
        while (active < MAX_WORKERS && queue.length) {
            const job = queue.shift();
            if (job.epoch !== epoch || jobs.get(job.text) !== job) continue;
            if (!currentSession?.waiting.has(job.text)) {
                jobs.delete(job.text);
                continue;
            }
            active++;
            job.running = true;
            Promise.resolve().then(() => countText(job.text)).then(
                count => complete(job, count),
                error => {
                    if (!disposed && job.epoch === epoch && !warned) {
                        warned = true;
                        console.warn('[Folio] 正文 Token 统计暂不可用', error?.message || error);
                    }
                    complete(job, null);
                }
            ).finally(() => {
                active--;
                if (!disposed) pump();
            });
        }
    }

    function sync(model) {
        if (disposed || !model || model !== getModel()) return;
        const pm = getManager();
        if (!pm?.serviceSettings || pm.activeCharacter == null || model.preset !== getPreset()) return;
        const env = environment(pm);
        if (env !== currentEnvironment) {
            invalidate();
            currentEnvironment = env;
        }
        const session = {
            serial: ++serial, epoch, model, pm,
            preset: model.preset, settings: pm.serviceSettings,
            character: pm.activeCharacter, waiting: new Map()
        };
        currentSession = session;
        const prompts = model.items.flatMap(item => item.type === 'group' ? item.group.children : [item.prompt]);
        for (const prompt of prompts) {
            let source = null;
            try { source = pm.getPromptById(prompt.id); } catch {}
            prompt.folioCountable = eligible(source);
            if (!prompt.folioCountable) continue;
            const text = String(source.content ?? '');
            if (text === '') {
                prompt.tokens = '0';
                continue;
            }
            const count = cached(text);
            if (count !== undefined) {
                prompt.tokens = String(count);
                continue;
            }
            prompt.tokens = '…';
            if (!session.waiting.has(text)) session.waiting.set(text, []);
            session.waiting.get(text).push(prompt);
        }
        for (const [text, job] of jobs) {
            if (!job.running && !session.waiting.has(text)) jobs.delete(text);
        }
        for (const text of session.waiting.keys()) {
            if (jobs.has(text)) continue;
            const job = { text, epoch, running: false };
            jobs.set(text, job);
            queue.push(job);
        }
        if (!session.waiting.size) {
            retryRound = 0;
            window.clearTimeout(retryTimer);
            retryTimer = 0;
        }
        onUpdate(model);
        pump();
    }

    function onChange(event) {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (target.closest('#folio-preset-root')) return;
        if (target.closest('#completion_prompt_manager_popup')) {
            schedule(220);
            return;
        }
        if (target.matches('#tokenizer, #main_api, #chat_completion_source, #custom_model, select[id*="model"], select[id*="tokenizer"]')) {
            invalidate();
            schedule(350);
            later(1100);
        }
    }

    function onClick(event) {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (!target.closest('#completion_prompt_manager_popup')) return;
        if (!target.closest('button, .menu_button, [role="button"], [id*="save"], [id*="apply"]')) return;
        schedule(140);
        later(650);
        later(1500);
    }

    function subscribe() {
        const context = window.SillyTavern?.getContext?.();
        const source = context?.eventSource;
        const types = context?.eventTypes || context?.event_types || {};
        if (typeof source?.on !== 'function' || (typeof source.off !== 'function' && typeof source.removeListener !== 'function')) return;
        const seen = new Set();
        for (const key of ['MODEL_CHANGED', 'CHAT_COMPLETION_MODEL_CHANGED', 'CHAT_COMPLETION_SOURCE_CHANGED', 'TOKENIZER_CHANGED', 'OAI_PRESET_CHANGED_AFTER', 'PRESET_CHANGED', 'PRESET_RENAMED', 'SETTINGS_UPDATED', 'PROMPT_MANAGER_PROMPT_EDITED', 'PROMPT_MANAGER_PROMPT_ADDED', 'PROMPT_MANAGER_PROMPT_DELETED']) {
            const event = types[key];
            if (!event || seen.has(event)) continue;
            seen.add(event);
            const handler = () => {
                if (disposed) return;
                if (key.includes('MODEL') || key.includes('TOKENIZER') || key.includes('SOURCE')) invalidate();
                schedule(key === 'SETTINGS_UPDATED' ? 450 : 180);
            };
            try {
                source.on(event, handler);
                subscriptions.push({ source, event, handler });
            } catch {}
        }
    }

    function reset() {
        serial++;
        currentSession = null;
        queue.length = 0;
        for (const [text, job] of jobs) {
            if (!job.running) jobs.delete(text);
        }
        window.clearTimeout(syncTimer);
        window.clearTimeout(retryTimer);
        syncTimer = 0;
        retryTimer = 0;
        retryRound = 0;
        for (const timer of delayed) window.clearTimeout(timer);
        delayed.clear();
        cancelAnimationFrame(paintFrame);
        paintFrame = 0;
    }

    function dispose() {
        disposed = true;
        reset();
        invalidate();
        document.removeEventListener('change', onChange, true);
        document.removeEventListener('click', onClick, true);
        for (const { source, event, handler } of subscriptions.splice(0)) {
            try {
                if (typeof source.off === 'function') source.off(event, handler);
                else source.removeListener(event, handler);
            } catch {}
        }
    }

    document.addEventListener('change', onChange, true);
    document.addEventListener('click', onClick, true);
    subscribe();
    return {
        sync, reset, dispose,
        recalculate() {
            if (disposed) return;
            invalidate();
            modulePromise = null;
            schedule(0);
        }
    };
}
