function create(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
}

function makeButton(cls, text) {
    const el = create('button', cls, text);
    el.type = 'button';
    return el;
}

function normalize(value) {
    return String(value ?? '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();
}

function generationLabel(type) {
    const labels = {
        normal: '正常生成',
        regenerate: '重新生成',
        swipe: '滑动生成',
        continue: '继续生成',
        impersonate: '代替用户生成',
        quiet: '静默生成',
        group_chat: '群聊生成'
    };
    return Object.prototype.hasOwnProperty.call(labels, type) ? labels[type] : '类型未识别';
}

function extractText(content) {
    if (typeof content === 'string') return { text: content, unknown: false };
    if (content == null) return { text: '', unknown: true };
    if (!Array.isArray(content)) return { text: '', unknown: true };
    const parts = [];
    let unknown = false;
    for (const part of content) {
        if (typeof part === 'string') parts.push(part);
        else if (typeof part?.text === 'string') parts.push(part.text);
        else unknown = true;
    }
    return { text: parts.join('\n'), unknown };
}

export function createRollDiagnostic({ root, getFolioEnabled }) {
    let disposed = false;
    let running = false;
    let keyword = '';
    let serial = 0;
    let generation = null;
    let startedCount = 0;
    const subscriptions = [];
    const records = [];

    const note = create('div', 'fr-note', '粘贴上一版 AI 回复中特有的一段原文，再开始检测。建议选择 15～50 个字，不要使用常见句子。');
    const input = create('textarea');
    input.placeholder = '上一版回复中的独特剧情片段';
    input.maxLength = 2000;
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('aria-label', '需要检测的上一版回复片段');

    const actions = create('div', 'fr-actions');
    const start = makeButton('fr-primary', '开始检测');
    const stop = makeButton('', '停止');
    const clear = makeButton('', '清空');
    actions.append(start, stop, clear);

    const status = create('div', 'fr-status', '检测未开启');
    status.setAttribute('aria-live', 'polite');
    const list = create('div', 'fr-results');
    const privacy = create('div', 'fr-note', '只读检查酒馆提示词就绪事件中的消息正文。忽略空白、大小写及全半角差异，不识别改写和摘要。检测片段与结果仅保留在当前页面，刷新后清空。');
    root.replaceChildren(note, input, actions, status, list, privacy);

    function controls() {
        start.disabled = running;
        stop.disabled = !running;
        input.readOnly = running;
    }

    function unsubscribe() {
        running = false;
        for (const { source, event, handler } of subscriptions.splice(0)) {
            try {
                if (typeof source.off === 'function') source.off(event, handler);
                else source.removeListener(event, handler);
            } catch {}
        }
        generation = null;
        keyword = '';
        controls();
    }

    function render() {
        list.replaceChildren();
        for (const record of records) {
            const row = create('div', 'fr-result' + (record.hit ? ' fr-hit' : ''));
            row.append(
                create('strong', '', record.title),
                create('small', '', record.time + ' · ' + record.type + ' · Folio ' + (record.enabled ? '开启' : '关闭')),
                create('span', '', record.summary)
            );
            if (record.detail) row.appendChild(create('small', '', record.detail));
            list.appendChild(row);
        }
    }

    function record(data) {
        records.unshift({
            ...data,
            time: new Date().toLocaleTimeString(),
            enabled: Boolean(getFolioEnabled())
        });
        if (records.length > 8) records.length = 8;
        render();
    }

    function onStarted(type, options, dryRun) {
        if (!running || disposed) return;
        try {
            startedCount++;
            const value = typeof type === 'string' ? type : type?.type;
            generation = {
                number: startedCount,
                label: generationLabel(value),
                dry: dryRun === true || type?.dryRun === true || options?.dryRun === true,
                time: Date.now(),
                received: false
            };
            if (!generation.dry) status.textContent = '检测中 · 已收到生成开始事件，等待提示词组装';
        } catch {
            generation = null;
        }
    }

    function onReady(payload) {
        if (!running || disposed || !keyword) return;
        try {
            if (payload?.dryRun === true || payload?.dry_run === true) return;
            const current = generation && Date.now() - generation.time < 120000 ? generation : null;
            if (current?.dry && payload?.dryRun !== false) return;
            if (current) current.received = true;
            const type = current?.label || '类型未识别';
            const messages = Array.isArray(payload) ? payload : Array.isArray(payload?.chat) ? payload.chat : Array.isArray(payload?.messages) ? payload.messages : null;
            serial++;
            if (!messages || !messages.length) {
                record({ hit: false, title: `第 ${serial} 次 · 无法检查`, type, summary: '未识别有效消息数组，不能判断是否包含上一版回复。' });
                status.textContent = '检测中 · 当前事件数据格式未识别';
                return;
            }

            const hits = [];
            const roles = new Map();
            let unknown = 0;
            let readable = 0;

            messages.forEach((message, index) => {
                const role = ['system', 'assistant', 'user', 'tool', 'developer', 'function'].includes(message?.role) ? message.role : '其他';
                roles.set(role, (roles.get(role) || 0) + 1);
                const content = typeof message === 'string' ? message : message?.content;
                const result = extractText(content);
                if (result.unknown) unknown++;
                if (!result.text) return;
                readable++;
                if (normalize(result.text).includes(keyword)) {
                    hits.push(`第 ${index + 1} 条 · ${role}`);
                }
            });

            const hit = hits.length > 0;
            const title = hit ? '发现上一版原文' : !readable ? '没有可检查正文' : unknown ? '可读正文未命中' : '未发现指定片段';
            const counts = [...roles].map(([role, count]) => `${role} ${count}`).join(' · ');
            const detail = [`共 ${messages.length} 条消息`, counts];
            if (unknown) detail.push(`${unknown} 条含未检查字段或非文本内容`);
            if (!current) detail.push('未匹配生成类型');
            if (payload?.dryRun === undefined && !current) detail.push('无法确认是否为实际生成');

            record({
                hit,
                title: `第 ${serial} 次 · ${title}`,
                type,
                summary: hit ? `命中 ${hits.length} 条：${hits.slice(0, 8).join('；')}` : readable ? '本次检查的消息正文中没有匹配到指定片段。' : '无法判断是否包含上一版回复。',
                detail: detail.join(' · ')
            });
            status.textContent = `检测中 · 已检查 ${serial} 次提示词事件`;
        } catch {
            status.textContent = '本次检测异常，未修改生成数据，仍在等待下一次事件';
        }
    }

    function onEnded() {
        if (!running || disposed) return;
        if (generation && !generation.dry && !generation.received) {
            status.textContent = '本次生成未捕获到可检查的提示词事件，不能据此判断结果';
        }
        generation = null;
    }

    function subscribe(source, event, handler) {
        if (!event) return;
        source.on(event, handler);
        subscriptions.push({ source, event, handler });
    }

    start.addEventListener('click', () => {
        if (disposed || running) return;
        const value = normalize(input.value.trim());
        if (value.length < 6) {
            status.textContent = '请填写至少 6 个有效字符，建议使用更独特的剧情片段';
            return;
        }
        try {
            const context = window.SillyTavern?.getContext?.();
            const source = context?.eventSource;
            const types = context?.eventTypes || context?.event_types || {};
            if (typeof source?.on !== 'function' || (typeof source.off !== 'function' && typeof source.removeListener !== 'function')) {
                throw new Error('当前酒馆未提供可用的事件监听接口');
            }
            if (!types.CHAT_COMPLETION_PROMPT_READY) {
                throw new Error('当前酒馆未提供聊天补全提示词就绪事件');
            }
            unsubscribe();
            keyword = value;
            records.length = 0;
            serial = 0;
            startedCount = 0;
            generation = null;
            render();
            subscribe(source, types.GENERATION_STARTED, onStarted);
            subscribe(source, types.CHAT_COMPLETION_PROMPT_READY, onReady);
            subscribe(source, types.GENERATION_ENDED, onEnded);
            subscribe(source, types.GENERATION_STOPPED, onEnded);
            running = true;
            controls();
            input.blur();
            status.textContent = types.GENERATION_STARTED ? '检测中 · 请返回聊天页面重新 Roll' : '检测中 · 当前版本无法识别生成类型';
        } catch (error) {
            unsubscribe();
            status.textContent = '无法开启检测：' + error.message;
        }
    });

    stop.addEventListener('click', () => {
        unsubscribe();
        status.textContent = `已停止检测 · 共捕获 ${serial} 次提示词事件`;
    });

    clear.addEventListener('click', () => {
        unsubscribe();
        input.value = '';
        serial = 0;
        startedCount = 0;
        records.length = 0;
        render();
        status.textContent = '已停止检测并清空片段及结果';
    });

    controls();

    return {
        dispose() {
            disposed = true;
            unsubscribe();
            input.value = '';
            records.length = 0;
            root.replaceChildren();
        }
    };
}
