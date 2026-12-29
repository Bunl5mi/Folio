import { readEmbedded, readOriginal } from './groups.js?compat=dual-1&empty=1';

const PERSONAL = 'ruru_folio_personal_v2';
const SWITCHES = 'ruru_folio_group_switches_v1';
const LIMIT = 30 * 1024 * 1024;

function object(value) {
    return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function clone(value) {
    return JSON.parse(JSON.stringify(value));
}

function node(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
}

function check(value, message) {
    if (!value) throw new Error(message);
}

function same(a, b) {
    return a.length === b.length && a.every((value, index) => value === b[index]);
}

function canonical(value) {
    if (Array.isArray(value)) return value.map(canonical);
    if (!object(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}

function signature(value) {
    return JSON.stringify(canonical(value));
}

function readStorage(key) {
    const value = JSON.parse(localStorage.getItem(key) || '{}');
    check(object(value), '浏览器本地记录异常');
    return value;
}

function validatePrompts(prompts) {
    check(Array.isArray(prompts) && prompts.length, '文件没有有效的提示词原件');
    const map = new Map();
    for (const item of prompts) {
        check(object(item) && typeof item.identifier === 'string' && item.identifier.trim(), '存在无效提示词标识');
        check(!map.has(item.identifier), '存在重复的提示词标识');
        map.set(item.identifier, item);
    }
    return map;
}

function validateOrders(orders, prompts, strict = true) {
    check(Array.isArray(orders) && orders.length, '没有有效的提示词排列');
    const slots = new Set();
    const referenced = new Set();
    const missing = new Set();

    for (const slot of orders) {
        check(object(slot) && (typeof slot.character_id === 'string' || Number.isSafeInteger(slot.character_id)) && String(slot.character_id).trim() && Array.isArray(slot.order), '存在无法识别的排列记录');
        const key = String(slot.character_id);
        check(!slots.has(key), '存在重复的角色排列');
        slots.add(key);
        const seen = new Set();
        for (const entry of slot.order) {
            check(object(entry) && typeof entry.identifier === 'string' && entry.identifier.trim(), '排列中存在无效标识');
            check(!seen.has(entry.identifier), '同一套排列中存在重复条目');
            seen.add(entry.identifier);
            referenced.add(entry.identifier);
            if (!prompts.has(entry.identifier)) missing.add(entry.identifier);
        }
    }

    if (strict) check(!missing.size, `有 ${missing.size} 条排列引用找不到原件，已停止导出`);
    return { referenced, missing, slots };
}

function validateTemplate(data) {
    check(object(data) && typeof data.name === 'string' && data.name.trim(), '请选择酒馆导出的完整命名预设');
    check(Object.prototype.hasOwnProperty.call(data, 'temperature') && Object.prototype.hasOwnProperty.call(data, 'openai_max_tokens'), '文件不是当前支持的完整聊天补全预设');
    check(data.extensions == null || object(data.extensions), '预设扩展数据异常');
    const prompts = validatePrompts(data.prompts);
    const orders = validateOrders(data.prompt_order, prompts, false);
    return { prompts, ...orders };
}

function download(data, name) {
    const text = JSON.stringify(data, null, 4);
    const blob = new Blob([text], { type: 'application/json' });
    check(blob.size <= LIMIT, '生成的文件超过 30MB');
    const url = URL.createObjectURL(blob);
    const a = node('a');
    a.href = url;
    a.download = name.replace(/[\\/:*?"<>|]/g, '_') + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function diff(source, live) {
    const added = [];
    const removed = [];
    const changed = [];
    for (const [id, item] of live) {
        if (!source.has(id)) added.push(item);
        else if (signature(source.get(id)) !== signature(item)) changed.push(item);
    }
    for (const [id, item] of source) {
        if (!live.has(id)) removed.push(item);
    }
    return { added, removed, changed };
}

function embeddedGroups(data) {
    const pack = data.extensions?.ruruFolio;
    if (!pack) return null;
    check(pack.schema === 1 && Array.isArray(pack.groups), '不支持的 Folio 分组格式');
    const ids = data.prompts.map(item => item.identifier);
    const groups = readEmbedded(data, ids);
    check(groups !== null && groups.length === pack.groups.length, '文件内嵌分组数据无效');
    const known = new Set(ids);
    for (const group of pack.groups) {
        check((group.members.length > 0 || group.keepEmpty === true) && group.members.every(id => known.has(id)), '分组中存在找不到的提示词或无效空分组');
    }
    return groups;
}

function compatibleId() {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

function makeCompatibleGroups(live) {
    const ids = new Set(live.ids);
    const assigned = new Set();
    const used = new Set();
    const prompts = Object.create(null);
    const groups = [];
    const allGroups = live.model.items.filter(item => item.type === 'group').map(item => item.group);
    const ordered = allGroups.filter(group => group.children.length > 0);
    const saved = new Map(live.model.groups.map((group, index) => [group.id, live.groups[index]]));
    check(allGroups.length === live.groups.length && saved.size === live.groups.length, '兼容分组数量不一致');
    for (const group of allGroups) {
        const source = saved.get(group.id);
        check(source && source.name === group.name && same(source.members, group.children.map(item => item.id)), '分组成员记录尚未同步');
        if (!source.members.length) check(source.keepEmpty === true && group.keepEmpty === true, '检测到未标记的空分组');
    }
    for (const [index, group] of ordered.entries()) {
        const source = saved.get(group.id);
        check(source && source.name === group.name && source.members.length, '分组数据尚未同步');
        let id = group.id.startsWith('original:') ? group.id.slice(9) : '';
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) || used.has(id)) {
            do { id = compatibleId(); } while (used.has(id));
        }
        used.add(id);
        groups.push({
            id,
            name: source.name,
            order: index,
            collapsed: source.collapsed,
            enabled: source.enabled
        });
        for (const member of source.members) {
            check(ids.has(member) && !assigned.has(member), '兼容分组成员重复或不存在');
            assigned.add(member);
            prompts[member] = { groupId: id };
        }
    }
    const pack = { version: 1, groups, prompts };
    const decoded = readOriginal({ extensions: { baibaiToolkit: { presetPromptGroups: pack } } }, live.ids);
    check(decoded.length === ordered.length, '兼容分组回读数量校验失败');
    for (const [index, group] of decoded.entries()) {
        const source = saved.get(ordered[index].id);
        check(group.name === source.name && group.enabled === source.enabled && group.collapsed === source.collapsed && same(group.ids, source.members), '兼容分组回读校验失败');
    }
    check(assigned.size === live.groups.reduce((sum, group) => sum + group.members.length, 0), '兼容分组成员数量异常');
    return pack;
}

function inspectCompatibleGroups(data) {
    const ids = data.prompts.map(item => item.identifier);
    const extensions = data.extensions || {};
    const source = extensions.baibaiToolkit?.presetPromptGroups || extensions.presetPromptGroups || data.baibaiToolkit?.presetPromptGroups;
    if (!source) return null;
    const groups = readOriginal({ extensions: { baibaiToolkit: { presetPromptGroups: source } } }, ids);
    return {
        groups,
        declared: Array.isArray(source.groups) ? source.groups.length : 0,
        members: groups.reduce((sum, group) => sum + group.ids.length, 0)
    };
}

const EXPORT_FIELDS = {
    temperature: ['temp_openai', 'temperature'],
    frequency_penalty: ['freq_pen_openai', 'frequency_penalty'],
    presence_penalty: ['pres_pen_openai', 'presence_penalty'],
    top_p: ['top_p_openai', 'top_p'],
    top_k: ['top_k_openai', 'top_k'],
    top_a: ['top_a_openai', 'top_a'],
    min_p: ['min_p_openai', 'min_p'],
    repetition_penalty: ['repetition_penalty_openai', 'repetition_penalty'],
    openai_max_context: ['openai_max_context'],
    openai_max_tokens: ['openai_max_tokens'],
    max_context_unlocked: ['max_context_unlocked'],
    stream_openai: ['stream_openai'],
    names_behavior: ['names_behavior'],
    new_chat_prompt: ['new_chat_prompt'],
    new_example_chat_prompt: ['new_example_chat_prompt'],
    new_group_chat_prompt: ['new_group_chat_prompt'],
    group_nudge_prompt: ['group_nudge_prompt'],
    continue_nudge_prompt: ['continue_nudge_prompt'],
    continue_postfix: ['continue_postfix'],
    continue_prefill: ['continue_prefill'],
    impersonation_prompt: ['impersonation_prompt'],
    assistant_impersonation: ['assistant_impersonation'],
    assistant_prefill: ['assistant_prefill'],
    personality_format: ['personality_format'],
    scenario_format: ['scenario_format'],
    wi_format: ['wi_format'],
    send_if_empty: ['send_if_empty'],
    squash_system_messages: ['squash_system_messages'],
    use_sysprompt: ['use_sysprompt'],
    bias_preset_selected: ['bias_preset_selected'],
    reasoning_effort: ['reasoning_effort'],
    show_thoughts: ['show_thoughts'],
    verbosity: ['verbosity'],
    seed: ['seed'],
    n: ['n'],
    function_calling: ['function_calling'],
    enable_web_search: ['enable_web_search'],
    media_inlining: ['media_inlining'],
    inline_image_quality: ['inline_image_quality'],
    request_images: ['request_images'],
    request_image_aspect_ratio: ['request_image_aspect_ratio'],
    request_image_resolution: ['request_image_resolution'],
    strip_old_tool_calls: ['strip_old_tool_calls'],
    tool_call_recurse_limit: ['tool_call_recurse_limit'],
    tool_reasoning_mode: ['tool_reasoning_mode'],
    claude_fast_mode: ['claude_fast_mode']
};

const NUMBER_FIELDS = new Set([
    'temperature', 'frequency_penalty', 'presence_penalty',
    'top_p', 'top_k', 'top_a', 'min_p', 'repetition_penalty',
    'openai_max_context', 'openai_max_tokens', 'names_behavior',
    'seed', 'n', 'strip_old_tool_calls', 'tool_call_recurse_limit'
]);

function automaticParameters(settings) {
    const values = {};
    const missing = [];

    for (const [field, aliases] of Object.entries(EXPORT_FIELDS)) {
        let found = false;
        for (const key of aliases) {
            if (!Object.prototype.hasOwnProperty.call(settings, key)) continue;
            const value = settings[key];
            if (value === undefined || value === null) continue;

            if (NUMBER_FIELDS.has(field)) {
                if (typeof value !== 'number' && typeof value !== 'string') continue;
                if (typeof value === 'string' && !value.trim()) continue;
                const number = Number(value);
                if (!Number.isFinite(number)) continue;
                values[field] = number;
            } else {
                if (!['string', 'number', 'boolean'].includes(typeof value)) continue;
                if (typeof value === 'number' && !Number.isFinite(value)) continue;
                values[field] = value;
            }
            found = true;
            break;
        }
        if (!found) missing.push(field);
    }

    const required = ['temperature', 'openai_max_context', 'openai_max_tokens', 'top_p', 'frequency_penalty', 'presence_penalty'];
    const unavailable = required.filter(key => !Object.prototype.hasOwnProperty.call(values, key));
    if (!(values.openai_max_context > 0) && !unavailable.includes('openai_max_context')) unavailable.push('openai_max_context');
    if (!(values.openai_max_tokens > 0) && !unavailable.includes('openai_max_tokens')) unavailable.push('openai_max_tokens');

    return { values, missing, unavailable };
}

function compactCandidate(item, referenced) {
    return !referenced.has(item.identifier) && item.system_prompt === false && !item.marker && !item.readOnly;
}

function suggestedName(preset, compact) {
    const suffix = compact ? '-分享版' : '-备份版';
    return preset.replace(/[\\/:*?"<>|]/g, '_').slice(0, 150 - suffix.length) + suffix;
}

export function createPresetTransfer(options) {
    const {
        getManager, getModel, getPreset, isBusy, getFolded,
        groupEnabled, buildInsertionModel, clearPresetFolds,
        closeMenu, refresh, notify
    } = options;

    let disposed = false;
    let serial = 0;

    function snapshot() {
        const model = getModel();
        const pm = getManager();
        const preset = getPreset();
        check(!disposed && !isBusy() && model && model.preset === preset && pm?.serviceSettings && pm.activeCharacter != null, '请等待预设同步完成');

        const settings = pm.serviceSettings;
        const character = pm.activeCharacter;
        const source = settings.prompts;
        const slots = settings.prompt_order;
        const live = validatePrompts(source);
        const { referenced } = validateOrders(slots, live);
        const current = pm.getPromptOrderForCharacter(character);
        const slot = slots.find(item => String(item.character_id) === String(character.id));
        check(slot && slot.order === current && current.length, '无法确认当前原生排列');

        const ids = current.map(item => item.identifier);
        const flat = model.items.flatMap(item => item.type === 'group' ? item.group.children : [item.prompt]);
        const visible = new Map(flat.map(item => [item.id, item]));
        check(visible.size === ids.length && flat.length === ids.length, '页面和原生排列数量不一致');

        for (const item of current) {
            const sourceItem = live.get(item.identifier);
            const shown = visible.get(item.identifier);
            const lookup = pm.getPromptById(item.identifier);
            check(shown && lookup && lookup.identifier === item.identifier && lookup.content === sourceItem.content && shown.enabled === (item.enabled !== false) && shown.name === String(sourceItem.name || '未命名条目'), '条目仍在同步，请稍后再试');
        }

        const personal = readStorage(PERSONAL);
        const record = personal['preset:' + encodeURIComponent(preset)];
        check(record == null || object(record), '当前个人分组记录异常');
        readStorage(SWITCHES);

        const fresh = buildInsertionModel(settings, ids.map(id => ({ id })), preset);
        const layout = value => value.groups.map(group => [group.id, group.name, group.children.map(child => child.id)]);
        check(signature(layout(model)) === signature(layout(fresh)), '分组尚未同步，请重新打开面板');

        const groups = model.groups.map((group, index) => ({
            id: String(index + 1),
            name: group.name,
            ...(group.keepEmpty === true ? { keepEmpty: true } : {}),
            enabled: Boolean(groupEnabled(preset, group)),
            collapsed: Boolean(getFolded(group)),
            members: group.children.map(item => item.id)
        }));

        const prompts = clone(source);
        const orders = clone(slots);
        const state = JSON.stringify([preset, prompts, orders, groups]);
        return {
            model, pm, preset, character, settings, prompts, orders,
            groups, ids, referenced, state,
            activeId: String(character.id),
            map: validatePrompts(prompts)
        };
    }

    function verify(previous) {
        const latest = snapshot();
        check(latest.pm === previous.pm && latest.character === previous.character && latest.settings === previous.settings && latest.preset === previous.preset && latest.state === previous.state, '当前预设已经变化，请重新选择文件');
        return latest;
    }

    function notice(sheet, value) {
        const text = node('div', 'fp-note', value);
        sheet.body.appendChild(text);
        return text;
    }

    function stats(sheet, rows) {
        const block = node('div', 'fp-stats');
        for (const [label, value] of rows) {
            const row = node('div', 'fp-stat');
            row.append(node('span', '', label), node('strong', '', String(value)));
            block.appendChild(row);
        }
        sheet.body.appendChild(block);
    }

    function list(sheet, title, values) {
        if (!values.length) return;
        const details = node('details', 'fp-details');
        details.appendChild(node('summary', '', `${title} · ${values.length}`));
        const content = node('div', 'fp-list');
        for (const item of values) {
            const row = node('div', 'fp-list-row');
            row.append(node('span', '', String(item.name || '未命名条目')), node('small', '', String(item.identifier || '')));
            content.appendChild(row);
        }
        details.appendChild(content);
        sheet.body.appendChild(details);
    }

    function showDifference(sheet, data, live, fileInfo) {
        const difference = diff(fileInfo.prompts, live.map);
        const slot = data.prompt_order.find(item => String(item.character_id) === live.activeId);
        const active = live.orders.find(item => String(item.character_id) === live.activeId);
        const unchanged = slot && signature(slot.order) === signature(active.order);
        const pack = data.extensions?.ruruFolio;

        stats(sheet, [
            ['文件内原件', fileInfo.prompts.size],
            ['当前实际原件', live.map.size],
            ['当前排列条目', live.ids.length],
            ['当前分组', live.groups.length],
            ['文件内 Folio 分组', Array.isArray(pack?.groups) ? pack.groups.length : 0],
            ['当前排列一致', unchanged ? '是' : '否'],
            ['文件失效引用', fileInfo.missing.size]
        ]);

        list(sheet, '当前有，文件没有', difference.added);
        list(sheet, '文件有，当前没有', difference.removed);
        list(sheet, '原件内容或属性不同', difference.changed);

        if (fileInfo.missing.size) {
            list(sheet, '文件缺失的原件', [...fileInfo.missing].map(id => ({ name: '失效引用', identifier: id })));
        }

        if (!difference.added.length && !difference.removed.length && !difference.changed.length && unchanged && !fileInfo.missing.size) {
            notice(sheet, '提示词原件及当前排列与页面数据一致。');
        } else {
            notice(sheet, '文件与当前数据存在差异。展开上面的分类可以查看具体条目。');
        }

        return difference;
    }

    function makeOutput(data, live, compact, name) {
        const output = clone(data);
        output.name = name;
        output.prompt_order = clone(live.orders);
        output.prompts = clone(live.prompts.filter(item => {
            if (!compact) return true;
            return live.referenced.has(item.identifier) || item.system_prompt !== false || Boolean(item.marker) || Boolean(item.readOnly);
        }));

        output.extensions = { ...(output.extensions || {}) };
        output.extensions.ruruFolio = {
            schema: 1,
            groups: clone(live.groups),
            emptyIntent: live.groups.length === 0
        };

        const compatible = makeCompatibleGroups(live);
        const toolkit = output.extensions.baibaiToolkit;
        check(toolkit == null || object(toolkit), '模板中的白白工具箱扩展格式异常，未导出');
        output.extensions.baibaiToolkit = {
            ...(toolkit || {}),
            presetPromptGroups: compatible
        };
        if (Object.prototype.hasOwnProperty.call(output.extensions, 'presetPromptGroups')) {
            output.extensions.presetPromptGroups = clone(compatible);
        }
        if (object(output.baibaiToolkit) && Object.prototype.hasOwnProperty.call(output.baibaiToolkit, 'presetPromptGroups')) {
            output.baibaiToolkit.presetPromptGroups = clone(compatible);
        }

        const checked = validatePrompts(output.prompts);
        validateOrders(output.prompt_order, checked);
        const groups = embeddedGroups(output);
        check(groups && groups.length === live.groups.length, '内嵌分组校验失败');
        check(signature(output.extensions.ruruFolio.groups) === signature(live.groups), '分组成员、开关或折叠状态校验失败');
        const exported = JSON.parse(JSON.stringify(output.extensions.baibaiToolkit.presetPromptGroups));
        check(signature(exported) === signature(compatible), '兼容分组序列化校验失败');
        const active = output.prompt_order.find(item => String(item.character_id) === live.activeId);
        check(active && same(active.order.map(entry => entry.identifier), live.ids), '排列校验失败');
        for (const id of live.ids) {
            check(checked.has(id) && signature(checked.get(id)) === signature(live.map.get(id)), '提示词正文校验失败');
        }
        return output;
    }

    function automaticPage(sheet, live, ticket) {
        const initial = automaticParameters(live.settings);
        const initialParameters = signature(initial.values);
        const excluded = live.prompts.filter(item => compactCandidate(item, live.referenced));
        const activeIds = new Set(live.ids);
        const elsewhere = live.prompts.filter(item => item.system_prompt === false && !activeIds.has(item.identifier) && live.referenced.has(item.identifier));
        const extensions = object(live.settings.extensions) ? Object.keys(live.settings.extensions).filter(key => key !== 'ruruFolio') : [];

        let compact = true;
        let submitted = false;
        let customName = false;

        sheet.clear();
        sheet.setTitle('导出预设', live.preset);

        const wrapper = node('label', 'fp-field');
        const name = node('input', 'fp-name');
        name.type = 'text';
        name.maxLength = 150;
        name.autocomplete = 'off';
        name.value = suggestedName(live.preset, true);
        name.addEventListener('input', () => { customName = true; });
        wrapper.append(node('span', '', '预设名称'), name);
        sheet.body.appendChild(wrapper);

        stats(sheet, [
            ['提示词原件', live.prompts.length],
            ['当前排列', live.ids.length],
            ['分组数量', live.groups.length],
            ['展开的分组', live.groups.filter(group => !group.collapsed).length],
            ['折叠的分组', live.groups.filter(group => group.collapsed).length],
            ['独立条目', live.model.independentCount],
            ['未链接普通原件', excluded.length]
        ]);

        notice(sheet, '两种导出方式均保留 Folio 分组。已有成员的分组同时写入白白工具箱兼容格式。');
        const emptyCount = live.groups.filter(group => !group.members.length).length;
        if (emptyCount) notice(sheet, `包含 ${emptyCount} 个空分组，仅写入 Folio 格式，不创建占位提示词。`);

        const modes = node('div', 'fp-modes');
        modes.setAttribute('role', 'radiogroup');
        modes.setAttribute('aria-label', '导出方式');
        modes.appendChild(node('div', 'fp-caption', '导出方式'));
        sheet.body.appendChild(modes);

        function choice(label, text, value) {
            const row = node('button', 'fp-mode');
            row.type = 'button';
            row.setAttribute('role', 'radio');
            const dot = node('span', 'fp-radio');
            dot.setAttribute('aria-hidden', 'true');
            const info = node('span', 'fp-mode-info');
            info.append(node('strong', '', label), node('small', '', text));
            row.append(dot, info);
            row.addEventListener('click', () => {
                compact = value;
                if (!customName) name.value = suggestedName(live.preset, compact);
                update();
            });
            modes.appendChild(row);
            return row;
        }

        const share = choice('精简分享版', '排除所有排列均未引用的普通原件', true);
        const full = choice('完整备份版', '保留全部提示词原件与排列', false);
        const summary = node('div', 'fp-export-summary');
        sheet.body.appendChild(summary);

        const advanced = node('details', 'fp-details fp-advanced');
        advanced.appendChild(node('summary', '', '高级选项'));
        const info = node('div', 'fp-advanced-body');
        advanced.appendChild(info);
        sheet.body.appendChild(advanced);

        function infoLine(label, value) {
            const row = node('div', 'fp-stat');
            row.append(node('span', '', label), node('strong', '', String(value)));
            info.appendChild(row);
        }

        infoLine('参数来源', '酒馆当前设置');
        infoLine('分组格式', 'Folio + 白白工具箱');
        infoLine('空分组', live.groups.filter(group => !group.members.length).length);
        infoLine('兼容分组', live.groups.filter(group => group.members.length).length);
        infoLine('兼容格式版本', 'presetPromptGroups v1');
        infoLine('分组成员', live.groups.reduce((sum, group) => sum + group.members.length, 0));
        infoLine('自动识别参数', Object.keys(initial.values).length);
        infoLine('温度', initial.values.temperature ?? '未读取');
        infoLine('上下文长度', initial.values.openai_max_context ?? '未读取');
        infoLine('最大回复长度', initial.values.openai_max_tokens ?? '未读取');
        infoLine('排列套数', live.orders.length);
        infoLine('已停用的分组', live.groups.filter(group => !group.enabled).length);

        if (initial.missing.length) {
            const missing = node('details', 'fp-details');
            missing.appendChild(node('summary', '', `未读取的参数 · ${initial.missing.length}`));
            missing.appendChild(node('div', 'fp-note', initial.missing.join('、')));
            info.appendChild(missing);
        }

        info.appendChild(node('div', 'fp-note', '自动导出包含已识别的预设参数、Folio 分组和白白工具箱兼容分组。其他扩展设置及未识别参数不自动写入。'));
        if (extensions.length) {
            info.appendChild(node('div', 'fp-note', '其他扩展：' + extensions.join('、')));
        }

        const manual = node('button', 'fp-manual');
        manual.type = 'button';
        manual.append(node('span', 'fa-solid fa-folder-open'), node('span', '', '使用酒馆预设模板导出'), node('span', 'fa-solid fa-chevron-right'));
        manual.addEventListener('click', () => {
            try {
                check(!disposed && ticket === serial && sheet.overlay.isConnected, '面板已经关闭');
                verify(live);
                open(sheet, compact ? 'compact' : 'full');
            } catch (error) {
                notify(error.message);
            }
        });
        info.appendChild(manual);

        if (elsewhere.length) {
            list(sheet, '其他排列仍引用的普通条目', elsewhere);
            notice(sheet, '这些条目在精简分享版中也会保留，请确认适合分享。');
        }
        if (excluded.length) list(sheet, '未链接的普通原件', excluded);
        if (live.groups.some(group => !group.enabled)) {
            notice(sheet, '存在关闭的分组。未安装 Folio 时，组内开启的条目仍可能参与生成。');
        }

        if (initial.unavailable.length) {
            advanced.open = true;
            notice(sheet, '无法读取必要参数：' + initial.unavailable.join('、') + '。请使用高级选项中的模板导出。');
        } else if (initial.missing.length || extensions.length) {
            notice(sheet, '部分参数或其他扩展未自动打包。需要原样保留时，请使用高级选项中的模板导出。');
        }

        const footer = node('div', 'fo-footer fp-export-footer');
        const cancel = node('button', 'fo-cancel', '取消');
        const save = node('button', 'fo-confirm', '导出预设');
        cancel.type = 'button';
        save.type = 'button';
        cancel.addEventListener('click', closeMenu);
        footer.append(cancel, save);
        sheet.body.appendChild(footer);

        function update() {
            share.setAttribute('aria-checked', String(compact));
            full.setAttribute('aria-checked', String(!compact));
            const count = live.prompts.length - (compact ? excluded.length : 0);
            summary.textContent = `将导出 ${count} 条原件 · ${live.groups.length} 个分组 · ${compact ? '排除' : '保留'} ${excluded.length} 条未链接原件`;
            save.disabled = submitted || Boolean(initial.unavailable.length);
        }

        save.addEventListener('click', () => {
            if (submitted) return;
            try {
                check(!disposed && ticket === serial && sheet.overlay.isConnected, '面板已经关闭');
                const latest = verify(live);
                const parameters = automaticParameters(latest.settings);
                check(!parameters.unavailable.length, '必要参数未读取，请使用手动模板');
                check(signature(parameters.values) === initialParameters, '预设参数已经变化，请重新打开导出面板');

                const value = name.value.trim();
                check(value && value.length <= 150, '请填写有效的预设名称');
                check(!/[\\/:*?"<>|]/.test(value), '名称中包含文件名不支持的符号');
                check(value !== latest.preset, '请使用新的预设名称，避免覆盖原预设');
                check(value !== '.' && value !== '..', '请使用有效的预设名称');

                const base = { ...parameters.values, name: value, extensions: {} };
                const output = makeOutput(base, latest, compact, value);
                const fileInfo = validateTemplate(output);
                check(!fileInfo.missing.size, '检测到失效引用，未导出');
                check(fileInfo.prompts.size === latest.prompts.length - (compact ? excluded.length : 0), '最终原件数量校验失败');
                check(signature(output.prompt_order) === signature(latest.orders), '排列或开关校验失败');
                check(signature(output.extensions.ruruFolio.groups) === signature(latest.groups), '分组校验失败');

                submitted = true;
                update();
                download(output, value);
                closeMenu();
                notify('已请求下载预设，请在手机文件中确认');
            } catch (error) {
                submitted = false;
                update();
                notify(error.message);
            }
        });

        update();
        sheet.body.scrollTop = 0;
    }

    function exportPage(sheet, data, live, fileInfo, compact) {
        check(data.name.trim() === live.preset.trim(), '模板名称与当前预设不同，请选择当前预设导出的 JSON');
        check(fileInfo.slots.has(live.activeId), '模板中没有当前角色的排列，请检查是否选错文件');
        check(fileInfo.slots.size === live.orders.length && live.orders.every(slot => fileInfo.slots.has(String(slot.character_id))), '模板与当前预设的排列范围不同，已停止打包，避免混入其他角色设置');

        const common = [...fileInfo.prompts.keys()].filter(id => live.map.has(id));
        check(common.length, '模板与当前预设没有共同条目');

        sheet.clear();
        sheet.setTitle(compact ? '导出精简分享版' : '导出完整预设', live.preset);
        const difference = showDifference(sheet, data, live, fileInfo);

        const excluded = compact ? live.prompts.filter(item => !live.referenced.has(item.identifier) && item.system_prompt === false && !item.marker && !item.readOnly) : [];
        const elsewhere = live.prompts.filter(item => !live.ids.includes(item.identifier) && live.referenced.has(item.identifier) && item.system_prompt === false);
        const unlinked = live.prompts.filter(item => !live.referenced.has(item.identifier) && item.system_prompt === false && !item.marker && !item.readOnly);

        list(sheet, '其他排列仍引用的普通条目', elsewhere);
        if (compact) list(sheet, '精简版将排除的未链接原件', excluded);
        else list(sheet, '完整版本将保留的未链接原件', unlinked);

        const otherExtensions = Object.keys(data.extensions || {}).filter(key => key !== 'ruruFolio');
        if (otherExtensions.length) notice(sheet, '模板包含其他扩展数据：' + otherExtensions.join('、') + '。白白工具箱的分组字段将按当前 Folio 分组重新生成，其余扩展设置保留，请确认适合分享。');
        if (live.groups.some(group => !group.enabled)) notice(sheet, '包含关闭的分组。未安装 Folio 时，酒馆可能仍会使用组内已开启的条目。');

        const wrapper = node('label', 'fp-field');
        const name = node('input', 'fp-name');
        name.type = 'text';
        name.maxLength = 150;
        name.value = live.preset + (compact ? '-精简分享' : '-Folio');
        wrapper.append(node('span', '', '新预设名称'), name);
        sheet.body.appendChild(wrapper);

        stats(sheet, [
            ['最终原件数量', live.prompts.length - excluded.length],
            ['完整排列套数', live.orders.length],
            ['写入分组', live.groups.length],
            ['补入模板缺失的原件', difference.added.filter(item => !excluded.some(entry => entry.identifier === item.identifier)).length],
            ['不再使用的旧模板原件', difference.removed.length]
        ]);

        notice(sheet, '提示词、全部排列及两种分组格式使用当前实际数据。其他参数和扩展设置使用所选模板。文件包含提示词正文，请核对后再分享。');
        if (live.groups.some(group => !group.members.length)) notice(sheet, '空分组仅保存在 Folio 格式中，不影响白白工具箱的已有成员分组。');

        const section = sheet.section();
        sheet.item(section, '确认生成 JSON', 'fa-file-export', () => {
            try {
                check(sheet.overlay.isConnected, '面板已经关闭');
                const latest = verify(live);
                const value = name.value.trim();
                check(value && value.length <= 150, '请填写有效的新预设名称');
                check(!/[\\/:*?"<>|]/.test(value), '名称不能包含文件路径或特殊符号');
                check(value !== latest.preset, '请使用不同的新名称，避免覆盖原预设');
                const output = makeOutput(data, latest, compact, value);
                download(output, value);
                closeMenu();
                notify(compact ? '已请求下载精简分享版' : '已请求下载完整备份版');
            } catch (error) {
                notify(error.message);
            }
        });
        sheet.item(section, '取消', 'fa-xmark', closeMenu);
    }

    function restorePage(sheet, data, live, fileInfo) {
        const imported = embeddedGroups(data);
        check(imported && imported.length, '这个文件没有可恢复的 Folio 分组');
        const slot = data.prompt_order.find(item => String(item.character_id) === live.activeId);
        check(slot && same(slot.order.map(entry => entry.identifier), live.ids), '当前条目排列与分享文件不一致，请先使用酒馆导入并切换到该预设');
        check(!fileInfo.missing.size, '分享文件存在缺失原件');
        for (const id of live.ids) {
            const fromFile = fileInfo.prompts.get(id);
            const current = live.map.get(id);
            check(fromFile && current && String(fromFile.content ?? '') === String(current.content ?? '') && String(fromFile.name ?? '') === String(current.name ?? ''), '当前提示词与文件不匹配，未恢复任何分组');
        }

        const source = data.extensions.ruruFolio.groups;
        const available = new Set(live.ids);
        check(source.every(group => group.members.every(id => available.has(id))), '存在不属于当前排列的分组成员');
        const key = 'preset:' + encodeURIComponent(live.preset);
        const original = localStorage.getItem(PERSONAL);
        const originalSwitches = localStorage.getItem(SWITCHES);
        const records = readStorage(PERSONAL);
        const old = records[key];
        check(old == null || object(old), '个人分组记录格式异常');

        const nonempty = old && Object.values(old).some(value => Array.isArray(value) ? value.length : object(value) ? Object.keys(value).length : value != null);
        check(!nonempty, '当前预设已有个人分组记录。为避免覆盖，请使用新的预设名称导入后再恢复');

        const currentGroups = live.groups.map(group => [group.name, group.enabled, group.collapsed, group.members]);
        const fileGroups = source.map(group => [group.name, group.enabled, group.collapsed, group.members]);
        if (signature(currentGroups) === signature(fileGroups)) {
            sheet.clear();
            sheet.setTitle('无需恢复', live.preset);
            notice(sheet, '当前分组、成员、开关及折叠状态已经与文件一致。');
            sheet.item(sheet.section(), '完成', 'fa-check', closeMenu);
            return;
        }

        sheet.clear();
        sheet.setTitle('恢复分享分组', live.preset);
        stats(sheet, [
            ['文件分组', source.length],
            ['已匹配成员', source.reduce((sum, item) => sum + item.members.length, 0)],
            ['当前显示分组', live.groups.length]
        ]);
        list(sheet, '将恢复的分组', source.map(item => ({ name: item.name, identifier: `${item.members.length} 条 · ${item.enabled ? '开启' : '关闭'}` })));
        notice(sheet, '将为当前预设建立本地分组记录，以文件中的分组为准。不会修改提示词正文或酒馆排列。');
        const section = sheet.section();
        sheet.item(section, '确认恢复分组', 'fa-folder-open', () => {
            let written = null;
            try {
                check(sheet.overlay.isConnected, '面板已经关闭');
                const latest = verify(live);
                check(localStorage.getItem(PERSONAL) === original && localStorage.getItem(SWITCHES) === originalSwitches, '分组记录已变化，请重新操作');
                const record = { custom: [], assignments: {}, folded: {}, names: {}, removed: [] };
                record.removed = readOriginal(latest.settings, latest.ids).map(group => group.id);
                for (const id of latest.ids) record.assignments['p:' + id] = null;
                const stamp = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
                for (const [index, group] of source.entries()) {
                    const id = 'personal:share-' + stamp + '-' + index;
                    record.custom.push({ id, name: group.name, enabled: group.enabled, collapsed: group.collapsed, keepEmpty: group.keepEmpty === true || !group.members.length });
                    record.folded['g:' + id] = group.collapsed;
                    for (const member of group.members) record.assignments['p:' + member] = id;
                }
                const next = readStorage(PERSONAL);
                next[key] = record;
                written = JSON.stringify(next);
                localStorage.setItem(PERSONAL, written);
                const checked = buildInsertionModel(latest.settings, latest.ids.map(id => ({ id })), latest.preset);
                check(checked.groups.length === source.length, '分组数量校验失败');
                for (const [index, group] of checked.groups.entries()) {
                    const expected = source[index];
                    check(expected && expected.name === group.name && same(group.children.map(item => item.id), expected.members) && group.enabled === expected.enabled && group.collapsed === expected.collapsed, '分组成员校验失败');
                }
                clearPresetFolds?.(latest.preset);
                closeMenu();
                refresh();
                notify(`已恢复 ${source.length} 个分组`);
            } catch (error) {
                if (written !== null) {
                    try {
                        if (localStorage.getItem(PERSONAL) === written) {
                            if (original === null) localStorage.removeItem(PERSONAL);
                            else localStorage.setItem(PERSONAL, original);
                            refresh();
                        }
                    } catch {
                        notify('本地记录恢复失败，请检查分组备份');
                    }
                }
                notify(error.message);
            }
        });
        sheet.item(section, '取消', 'fa-xmark', closeMenu);
    }

    function open(sheet, mode) {
        let live;
        try {
            live = snapshot();
        } catch (error) {
            notify(error.message);
            return;
        }

        const ticket = ++serial;
        if (mode === 'export') {
            try {
                automaticPage(sheet, live, ticket);
            } catch (error) {
                notify(error.message);
            }
            return;
        }

        const labels = {
            full: '导出完整预设',
            compact: '导出精简分享版',
            inspect: '检查预设文件',
            restore: '从完整预设恢复分组'
        };
        sheet.clear();
        sheet.setTitle(labels[mode], live.preset);
        stats(sheet, [
            ['当前实际原件', live.prompts.length],
            ['当前排列条目', live.ids.length],
            ['当前分组', live.groups.length],
            ['普通自定义原件', live.prompts.filter(item => item.system_prompt === false && !item.marker).length]
        ]);

        if (mode === 'restore') {
            notice(sheet, '请先使用酒馆导入分享预设并切换到它，然后选择同一份完整预设 JSON。');
        } else if (mode === 'inspect') {
            notice(sheet, '选择需要检查的酒馆完整预设 JSON。仅对比文件，不修改任何数据。');
        } else {
            notice(sheet, '选择当前预设通过酒馆导出的完整 JSON 作为参数模板。Folio 将使用当前实际条目和分组重新打包。');
            notice(sheet, mode === 'compact' ? '精简版只排除所有排列均未引用的普通原件，保留关闭的条目和系统原件。' : '完整版包含未链接原件和所有排列，适合自己备份。');
        }

        const section = sheet.section();
        const chooser = node('input');
        chooser.type = 'file';
        chooser.accept = '.json,application/json';
        chooser.hidden = true;
        sheet.body.appendChild(chooser);

        sheet.item(section, mode === 'restore' ? '选择分享预设' : mode === 'inspect' ? '选择需要检查的文件' : '选择酒馆预设模板', 'fa-folder-open', () => {
            chooser.value = '';
            chooser.click();
        });
        sheet.item(section, '取消', 'fa-xmark', closeMenu);

        chooser.addEventListener('change', async () => {
            const file = chooser.files?.[0];
            if (!file) return;
            try {
                check(file.size > 0 && file.size <= LIMIT, '文件为空或超过 30MB');
                const text = await file.text();
                if (disposed || serial !== ticket || !sheet.overlay.isConnected) return;
                let data;
                try {
                    data = JSON.parse(text.replace(/^\uFEFF/, ''));
                } catch {
                    throw new Error('无法读取 JSON，请选择酒馆完整预设文件');
                }
                const fileInfo = validateTemplate(data);
                const latest = verify(live);

                if (mode === 'inspect') {
                    sheet.clear();
                    sheet.setTitle('预设文件检查', data.name + ' → ' + latest.preset);
                    showDifference(sheet, data, latest, fileInfo);
                    const compatible = inspectCompatibleGroups(data);
                    if (compatible) {
                        stats(sheet, [
                            ['白白工具箱声明分组', compatible.declared],
                            ['有效兼容分组', compatible.groups.length],
                            ['有效兼容成员', compatible.members]
                        ]);
                        list(sheet, '白白工具箱分组详情', compatible.groups.map(group => ({ name: group.name, identifier: `${group.ids.length} 条 · ${group.enabled ? '开启' : '关闭'} · ${group.collapsed ? '折叠' : '展开'}` })));
                        const embedded = readEmbedded(data, data.prompts.map(item => item.identifier));
                        if (data.extensions?.ruruFolio && !embedded?.length && compatible.groups.length && !data.extensions.ruruFolio.emptyIntent) {
                            notice(sheet, '检测到 Folio 分组为空或已失效，当前版本可回退读取有效的白白工具箱分组。');
                        } else if (embedded?.length && compatible.groups.length) {
                            const compare = groups => groups.filter(group => group.ids.length > 0).map(group => JSON.stringify([group.name, group.enabled, group.collapsed, [...group.ids].sort()])).sort();
                            const consistent = signature(compare(embedded)) === signature(compare(compatible.groups));
                            notice(sheet, consistent ? '两种分组格式的名称、成员和状态一致。' : '两套分组内容不同，目前优先读取有效的 Folio 分组，请核对文件来源。');
                        }
                    } else {
                        notice(sheet, '文件没有白白工具箱兼容分组字段。');
                    }
                    if (data.name.trim() !== latest.preset.trim()) notice(sheet, '文件与当前预设名称不同，请确认比较对象。');
                    if (data.extensions?.ruruFolio) {
                        try {
                            const groups = embeddedGroups(data);
                            const fileGroups = data.extensions.ruruFolio.groups;
                            const emptyCount = fileGroups.filter(group => !group.members.length && group.keepEmpty === true).length;
                            if (emptyCount) notice(sheet, `文件包含 ${emptyCount} 个主动保留的空分组。`);
                            const comparable = value => value.map(item => [item.name, item.enabled, item.collapsed, item.members]);
                            const matches = signature(comparable(fileGroups)) === signature(comparable(latest.groups));
                            notice(sheet, `已识别 ${groups.length} 个内嵌分组，分组配置与当前${matches ? '一致' : '不同'}。`);
                        } catch (error) {
                            notice(sheet, error.message);
                        }
                    } else {
                        notice(sheet, '文件没有 Folio 内嵌分组数据。');
                    }
                    sheet.item(sheet.section(), '完成', 'fa-check', closeMenu);
                } else if (mode === 'restore') {
                    restorePage(sheet, data, latest, fileInfo);
                } else {
                    exportPage(sheet, data, latest, fileInfo, mode === 'compact');
                }
            } catch (error) {
                if (!disposed && serial === ticket && sheet.overlay.isConnected) notify(error.message);
            }
        });
    }

    return {
        open,
        reset() { serial++; },
        dispose() { disposed = true; serial++; }
    };
}
