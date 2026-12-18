import { readOriginal, buildModel } from './groups.js';
import { listMemories, getMemory, putMemory, removeMemory } from './memory-store.js';

const PERSONAL = 'ruru_folio_personal_v2';
const SWITCHES = 'ruru_folio_group_switches_v1';
const AUTO = 'ruru_folio_memory_auto_v1';
const UNDO = 'ruru_folio_memory_undo_v1:';
const REPAIR = 'ruru_folio_assignment_repair_v1:';

function node(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
}

function button(cls, label) {
    const el = node('button', cls, label);
    el.type = 'button';
    return el;
}

function assert(value, message) {
    if (!value) throw new Error(message);
}

function object(value) {
    return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function clone(value) {
    return JSON.parse(JSON.stringify(value));
}

function equal(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
}

function uid() {
    return Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
}

function own(value, key) {
    return Object.prototype.hasOwnProperty.call(value, key);
}

function read(key) {
    const raw = localStorage.getItem(key);
    const data = JSON.parse(raw === null ? '{}' : raw);
    assert(object(data), '本地分组储存格式异常');
    return { raw, data };
}

function restore(key, value) {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
}

function belongs(key, preset) {
    try {
        const pair = JSON.parse(key);
        return Array.isArray(pair) && pair.length === 2 && pair[0] === preset && typeof pair[1] === 'string';
    } catch {
        return false;
    }
}

function statesFor(data, preset) {
    return Object.fromEntries(Object.entries(data).filter(([key]) => belongs(key, preset)));
}

function validateRecord(value) {
    assert(object(value), '个人分组记录异常');
    for (const key of ['custom', 'removed']) {
        assert(value[key] === undefined || Array.isArray(value[key]), '个人分组列表异常');
    }
    for (const key of ['names', 'assignments', 'folded']) {
        assert(value[key] === undefined || object(value[key]), '个人分组配置异常');
    }
    const ids = new Set();
    for (const group of value.custom || []) {
        assert(object(group) && typeof group.id === 'string' && group.id && typeof group.name === 'string' && group.name.trim() && !ids.has(group.id), '个人分组内容异常');
        ids.add(group.id);
    }
    for (const [key, target] of Object.entries(value.assignments || {})) {
        assert(key.startsWith('p:') && (target === null || typeof target === 'string'), '成员归属记录异常');
    }
    for (const [key, name] of Object.entries(value.names || {})) {
        assert(key.startsWith('g:') && typeof name === 'string', '分组名称记录异常');
    }
    for (const [key, folded] of Object.entries(value.folded || {})) {
        assert(key.startsWith('g:') && typeof folded === 'boolean', '分组折叠记录异常');
    }
    assert((value.removed || []).every(id => typeof id === 'string'), '解散记录异常');
}

function owners(model) {
    const map = new Map();
    for (const group of model.groups) {
        for (const prompt of group.children) map.set(prompt.id, group.id);
    }
    return map;
}

function layout(model) {
    return model.groups.map(group => [group.id, group.name, group.enabled, group.collapsed, group.children.map(item => item.id)]);
}

function normalize(text) {
    return String(text ?? '').replace(/\r\n?/g, '\n').trim();
}

function textKey(item) {
    const content = normalize(item.content);
    if (!content || item.marker) return '';
    return JSON.stringify([item.role, item.system, content]);
}

function validateMemory(memory) {
    assert(object(memory) && memory.schema === 1 && typeof memory.preset === 'string' && Array.isArray(memory.prompts) && Array.isArray(memory.groups), '历史记忆格式异常');
    const ids = new Set();
    const assigned = new Set();
    const groups = new Set();
    for (const item of memory.prompts) {
        assert(item && typeof item.id === 'string' && item.id && !ids.has(item.id) && typeof item.name === 'string' && typeof item.content === 'string', '历史条目记录异常');
        ids.add(item.id);
    }
    for (const group of memory.groups) {
        assert(group && typeof group.id === 'string' && !groups.has(group.id) && typeof group.name === 'string' && group.name.trim() && Array.isArray(group.members) && typeof group.enabled === 'boolean' && typeof group.collapsed === 'boolean', '历史分组记录异常');
        groups.add(group.id);
        for (const id of group.members) {
            assert(ids.has(id) && !assigned.has(id), '历史分组成员异常');
            assigned.add(id);
        }
    }
}

function match(source, target) {
    const results = [];
    const used = new Set();
    const targetIds = new Map(target.map(item => [item.id, item]));
    const sourceCounts = new Map();
    const targetTexts = new Map();
    const grouped = new Set(source.groups.flatMap(group => group.members));
    for (const item of source.prompts) {
        const key = textKey(item);
        if (key) sourceCounts.set(key, (sourceCounts.get(key) || 0) + 1);
    }
    for (const item of target) {
        const key = textKey(item);
        if (!key) continue;
        if (!targetTexts.has(key)) targetTexts.set(key, []);
        targetTexts.get(key).push(item);
    }
    const reserved = new Set(source.prompts.filter(item => targetIds.has(item.id)).map(item => item.id));
    for (const old of source.prompts) {
        if (!grouped.has(old.id)) continue;
        const current = targetIds.get(old.id);
        const result = { old, target: null, kind: 'pending', suggested: current || null };
        if (current) {
            const sameName = old.name === current.name;
            const sameText = normalize(old.content) === normalize(current.content);
            const compatible = old.role === current.role && old.marker === current.marker && old.system === current.system;
            if (compatible && sameName && sameText) {
                result.target = current;
                result.kind = 'exact';
            } else if (compatible && (sameName || (sameText && Boolean(normalize(old.content))))) {
                result.target = current;
                result.kind = 'updated';
            }
        } else {
            const key = textKey(old);
            const candidates = targetTexts.get(key) || [];
            if (key && sourceCounts.get(key) === 1 && candidates.length === 1 && !reserved.has(candidates[0].id) && !used.has(candidates[0].id)) {
                result.target = candidates[0];
                result.kind = 'content';
            } else {
                result.suggested = target.find(item => item.name === old.name) || candidates[0] || null;
            }
        }
        if (result.target) {
            assert(!used.has(result.target.id), '检测到重复匹配');
            used.add(result.target.id);
        }
        results.push(result);
    }
    return results;
}

export function createGroupMemory(options) {
    const {
        getManager, getPreset, getModel, isBusy, notify,
        groupEnabled, getFolded, getPresetFolds,
        replacePresetFolds, refreshGroupMemory, closeMenu
    } = options;

    let disposed = false;
    let revision = 0;
    let timer = 0;
    let autoRevision = 0;
    let writing = false;
    let previousAuto = '';
    let pausedPreset = '';
    let autoError = false;

    function autoEnabled() {
        try { return localStorage.getItem(AUTO) === 'true'; }
        catch { return false; }
    }

    function capture() {
        const model = getModel();
        const pm = getManager();
        const preset = getPreset();
        assert(!disposed && !isBusy() && model && model.preset === preset && preset && pm?.serviceSettings && pm.activeCharacter != null, '请等待当前预设同步完成');
        const settings = pm.serviceSettings;
        const character = pm.activeCharacter;
        const order = pm.getPromptOrderForCharacter(character);
        assert(Array.isArray(order) && order.length && Array.isArray(settings.prompts), '原生条目不可用');
        const ids = order.map(item => item?.identifier);
        assert(ids.every(id => typeof id === 'string' && id) && new Set(ids).size === ids.length, '当前排列存在重复或缺失标识');
        const all = new Map();
        for (const item of settings.prompts) {
            if (!item?.identifier) continue;
            assert(!all.has(item.identifier), '原件存在重复标识');
            all.set(item.identifier, item);
        }
        const visible = model.items.flatMap(item => item.type === 'group' ? item.group.children : [item.prompt]);
        const visibleMap = new Map(visible.map(item => [item.id, item]));
        assert(visible.length === ids.length && visibleMap.size === ids.length, '页面条目仍在同步');
        const prompts = ids.map((id, index) => {
            const source = all.get(id);
            const shown = visibleMap.get(id);
            assert(source && shown && pm.getPromptById(id)?.identifier === id && shown.name === String(source.name || '未命名条目') && shown.enabled === (order[index].enabled !== false), '提示词数据仍在同步');
            return {
                id,
                name: shown.name,
                content: String(source.content ?? ''),
                role: String(source.role || 'system'),
                marker: Boolean(source.marker),
                system: source.system_prompt === true
            };
        });
        const key = 'preset:' + encodeURIComponent(preset);
        const personal = read(PERSONAL);
        const switches = read(SWITCHES);
        const exists = own(personal.data, key);
        const record = exists ? personal.data[key] : {};
        validateRecord(record);
        const states = statesFor(switches.data, preset);
        assert(Object.values(states).every(value => typeof value === 'boolean'), '分组开关记录异常');
        const fresh = buildModel(settings, prompts, preset, record);
        assert(equal(layout(model), layout(fresh)), '分组数据仍在同步');
        const groups = model.items.filter(item => item.type === 'group').map(({ group }) => ({
            id: group.id,
            name: group.name,
            enabled: Boolean(groupEnabled(preset, group)),
            collapsed: Boolean(getFolded(group)),
            members: group.children.map(item => item.id)
        }));
        const memory = { schema: 1, preset, time: Date.now(), token: uid(), groups, prompts };
        const undoKey = UNDO + encodeURIComponent(preset);
        const repairKey = REPAIR + encodeURIComponent(preset);
        return {
            model, pm, settings, character, preset, ids, prompts, groups,
            memory, key, exists, record, personal, switches, states,
            folds: getPresetFolds(preset), undoKey,
            undoRaw: localStorage.getItem(undoKey),
            repairKey, repairRaw: localStorage.getItem(repairKey),
            signature: JSON.stringify([preset, prompts, groups, order.map(item => item.enabled !== false)])
        };
    }

    function valid(session) {
        return !disposed && !isBusy() && getModel() === session.model && getManager() === session.pm && getPreset() === session.preset && session.pm.serviceSettings === session.settings && session.pm.activeCharacter === session.character;
    }

    function verify(session) {
        assert(valid(session), '当前预设已经变化，请重新打开');
        const fresh = capture();
        assert(fresh.signature === session.signature && fresh.personal.raw === session.personal.raw && fresh.switches.raw === session.switches.raw && fresh.undoRaw === session.undoRaw && equal(fresh.folds, session.folds), '预设或分组记录已变化，请重新打开面板');
        assert(fresh.repairRaw === session.repairRaw, '条目找回记录已变化，请重新打开面板');
        return fresh;
    }

    function remember() {
        if (disposed || writing || !autoEnabled()) return;
        const model = getModel();
        if (!model || model.preset === pausedPreset) return;
        const ticket = ++autoRevision;
        window.clearTimeout(timer);
        timer = window.setTimeout(async () => {
            if (disposed || writing || ticket !== autoRevision || !autoEnabled() || getModel() !== model || isBusy()) return;
            try {
                const session = capture();
                if (!session.groups.length || session.signature === previousAuto || session.preset === pausedPreset) return;
                const old = await getMemory(session.preset);
                if (disposed || ticket !== autoRevision || !valid(session) || !autoEnabled()) return;
                if (old && equal(old.prompts, session.prompts) && equal(old.groups, session.groups)) {
                    previousAuto = session.signature;
                    return;
                }
                await putMemory(session.memory, old?.token || null, () => valid(session) && ticket === autoRevision && autoEnabled() && !writing && session.preset !== pausedPreset && capture().signature === session.signature);
                previousAuto = session.signature;
                autoError = false;
            } catch (error) {
                if (!disposed && ticket === autoRevision && !autoError && getModel() === model) {
                    autoError = true;
                    notify('自动保存记忆未完成：' + error.message);
                }
            }
        }, 1800);
    }

    function active(sheet, ticket) {
        return !disposed && revision === ticket && sheet.overlay.isConnected;
    }

    function safe(action) {
        return async () => {
            try { await action(); }
            catch (error) {
                if (!disposed) notify(error?.name === 'QuotaExceededError' ? '浏览器储存空间不足，操作已停止' : error.message || '操作失败');
            }
        };
    }

    function note(sheet, text) {
        const el = node('div', 'fp-note', text);
        sheet.body.appendChild(el);
        return el;
    }

    function stats(sheet, values) {
        const box = node('div', 'fp-stats');
        for (const [label, value] of values) {
            const row = node('div', 'fp-stat');
            row.append(node('span', '', label), node('strong', '', String(value)));
            box.appendChild(row);
        }
        sheet.body.appendChild(box);
    }

    function footer(sheet, cancelText, cancelAction, confirmText, confirmAction, danger = false) {
        const wrap = node('div', 'fo-footer fm-footer');
        const back = button('fo-cancel', cancelText);
        const confirm = button('fo-confirm' + (danger ? ' fo-danger' : ''), confirmText);
        back.addEventListener('click', safe(cancelAction));
        confirm.addEventListener('click', safe(async () => {
            if (confirm.disabled || disposed || !sheet.overlay.isConnected) return;
            confirm.disabled = true;
            try { await confirmAction(); }
            finally { if (confirm.isConnected) confirm.disabled = false; }
        }));
        wrap.append(back, confirm);
        sheet.body.appendChild(wrap);
        return confirm;
    }

    function toggle(parent, label, value, change) {
        const control = button('fm-toggle', '');
        control.setAttribute('role', 'switch');
        control.setAttribute('aria-label', label);
        const track = node('span', 'folio-switch-track');
        track.appendChild(node('span', 'folio-switch-thumb'));
        const holder = node('span', 'folio-switch');
        holder.appendChild(track);
        const text = node('span', 'fm-toggle-name', label);
        control.append(text, holder);
        function update() {
            control.setAttribute('aria-checked', String(value));
            holder.setAttribute('aria-checked', String(value));
        }
        control.addEventListener('click', safe(async () => {
            const next = !value;
            const accepted = await change(next);
            if (accepted === false) return;
            value = next;
            update();
        }));
        update();
        parent.appendChild(control);
        return control;
    }

    function showGroups(sheet, groups, label) {
        const details = node('details', 'fp-details');
        details.appendChild(node('summary', '', `${label} · ${groups.length}`));
        const list = node('div', 'fm-groups');
        for (const group of groups) {
            const row = node('details', 'fm-preview-group');
            const title = node('summary');
            title.append(node('span', '', group.name), node('small', '', `${group.names.length} 条 · ${group.enabled ? '开启' : '关闭'}`));
            row.appendChild(title);
            for (const name of group.names) row.appendChild(node('div', 'fm-preview-member', name));
            list.appendChild(row);
        }
        if (!groups.length) list.appendChild(node('div', 'fp-note', '没有分组，条目均为独立显示'));
        details.appendChild(list);
        sheet.body.appendChild(details);
        return details;
    }

    function undoData(session) {
        if (!session.undoRaw) return null;
        try {
            const data = JSON.parse(session.undoRaw);
            assert(data?.schema === 1 && data.preset === session.preset && equal(data.ids, session.ids) && object(data.before) && object(data.after), '撤销记录不匹配');
            for (const state of [data.before, data.after]) {
                assert(typeof state.exists === 'boolean' && object(state.states) && Array.isArray(state.folds), '撤销记录异常');
                validateRecord(state.record);
                assert(Object.entries(state.states).every(([key, value]) => belongs(key, session.preset) && typeof value === 'boolean'), '撤销开关异常');
                assert(state.folds.every(item => Array.isArray(item) && item.length === 2 && belongs(item[0], session.preset) && typeof item[1] === 'boolean'), '撤销折叠记录异常');
            }
            return data;
        } catch { return null; }
    }

    function currentState(session) {
        return { exists: session.exists, record: session.record, states: session.states, folds: session.folds };
    }

    function canUndo(session, backup) {
        if (!backup) return false;
        const now = currentState(session);
        return now.exists === backup.after.exists && equal(now.record, backup.after.record) && equal(now.states, backup.after.states);
    }

    function commit(session, state, label, undo = false, repair = false) {
        assert(!writing && !disposed, '请等待当前操作结束');
        const latest = verify(session);
        checkPresetIdentity(latest);
        if (repair) {
            latest.undoKey = latest.repairKey;
            latest.undoRaw = latest.repairRaw;
        }
        validateRecord(state.record);
        assert(state.folds.every(item => belongs(item[0], latest.preset) && typeof item[1] === 'boolean'), '折叠记录异常');
        assert(Object.entries(state.states).every(([key, value]) => belongs(key, latest.preset) && typeof value === 'boolean'), '分组开关异常');
        const expected = buildModel(latest.settings, latest.prompts, latest.preset, state.record);
        assert(expected.promptCount === latest.ids.length, '预览条目总数校验失败');
        const personal = { ...latest.personal.data };
        const switches = { ...latest.switches.data };
        if (state.exists) personal[latest.key] = state.record;
        else delete personal[latest.key];
        for (const key of Object.keys(latest.states)) delete switches[key];
        Object.assign(switches, state.states);
        const backupText = undo ? null : JSON.stringify({
            schema: 1, preset: latest.preset, ids: latest.ids,
            time: Date.now(), label, before: currentState(latest), after: state
        });
        const changed = [];
        let folded = false;
        let completed = false;
        function apply(key, old, value) {
            if (old === value) return;
            assert(localStorage.getItem(key) === old, '本地记录已变化');
            restore(key, value);
            changed.push({ key, old, value });
            assert(localStorage.getItem(key) === value, '本地写入校验失败');
        }
        writing = true;
        autoRevision++;
        window.clearTimeout(timer);
        try {
            if (!undo) apply(latest.undoKey, latest.undoRaw, backupText);
            apply(PERSONAL, latest.personal.raw, JSON.stringify(personal));
            apply(SWITCHES, latest.switches.raw, JSON.stringify(switches));
            folded = true;
            replacePresetFolds(latest.preset, state.folds);
            const checked = buildModel(latest.settings, latest.prompts, latest.preset);
            assert(equal(layout(checked), layout(expected)), '最终分组校验失败');
            assert(equal(statesFor(read(SWITCHES).data, latest.preset), state.states), '最终开关校验失败');
            assert(equal(getPresetFolds(latest.preset), state.folds), '折叠状态校验失败');
            if (undo) apply(latest.undoKey, latest.undoRaw, null);
            completed = true;
            pausedPreset = latest.preset;
            previousAuto = '';
        } catch (error) {
            let rollbackFailed = false;
            if (folded) {
                try { replacePresetFolds(latest.preset, latest.folds); }
                catch { rollbackFailed = true; }
            }
            for (const item of changed.reverse()) {
                try {
                    if (localStorage.getItem(item.key) !== item.value) {
                        rollbackFailed = true;
                        continue;
                    }
                    restore(item.key, item.old);
                } catch { rollbackFailed = true; }
            }
            if (rollbackFailed) throw new Error('恢复未完全成功，请核对个人分组备份');
            throw error;
        } finally {
            writing = false;
        }
        if (completed) {
            try {
                closeMenu();
                refreshGroupMemory();
                notify(label + '成功');
            } catch {
                notify('记录已保存，请刷新酒馆核对分组');
            }
        }
    }

    function checkPresetIdentity(session) {
        const select = document.querySelector('#settings_preset_openai');
        const selected = select?.selectedOptions?.[0];
        assert(select && selected, '当前无法确认选中的酒馆预设，已停止写入');
        const name = String(selected.textContent || '').trim();
        assert(name && name === session.preset && getPreset() === name, '预设名称正在切换，已停止写入');
        const duplicates = [...select.options].filter(option => String(option.textContent || '').trim() === name);
        assert(duplicates.length === 1, '检测到多个同名预设，无法安全区分个人记录');
        const nativeName = session.settings?.preset_settings_openai;
        if (typeof nativeName === 'string' && nativeName.trim() && !/^\d+$/.test(nativeName.trim())) {
            assert(nativeName.trim() === name, '酒馆选中名称与实际设置名称不一致，请重新切换预设后再操作');
        }
    }

    function repairBackup(session) {
        return undoData({ ...session, undoRaw: session.repairRaw });
    }

    function makeTrace(session) {
        const original = readOriginal(session.settings, session.ids);
        const originalOwners = new Map();
        const originalNames = new Map();
        const activeGroups = new Map(session.groups.map(group => [group.id, group]));
        const effective = owners(session.model);
        const currentAssignments = session.record.assignments || {};
        const rows = new Map();
        let invalid = 0;
        let undoCount = 0;
        let historyCount = 0;
        let personalCount = 0;

        for (const group of original) {
            originalNames.set(group.id, group.name);
            for (const id of group.ids) originalOwners.set(id, group);
        }

        for (const prompt of session.prompts) {
            if (effective.has(prompt.id)) continue;
            const key = 'p:' + prompt.id;
            const explicit = own(currentAssignments, key);
            const target = explicit ? currentAssignments[key] : undefined;
            const originalGroup = originalOwners.get(prompt.id) || null;
            let reason = '当前没有个人归属记录';
            if (explicit && target === null) reason = '当前记录明确指定为独立条目';
            else if (explicit && target && !activeGroups.has(target)) reason = '个人归属指向未显示或已失效的分组';
            else if (originalGroup && (session.record.removed || []).includes(originalGroup.id)) reason = '作者原始分组已被本地解散';
            else if (!originalGroup && !explicit) reason = '没有个人归属，作者原始分组也未收录';
            rows.set(prompt.id, {
                prompt, explicit, target, originalGroup, reason,
                broken: Boolean(explicit && target && !activeGroups.has(target)),
                references: [], seen: new Set()
            });
        }

        function add(id, info) {
            const row = rows.get(id);
            if (!row || !info.groupId) return;
            const key = JSON.stringify([info.source, info.kind, info.groupId]);
            if (row.seen.has(key)) return;
            row.seen.add(key);
            row.references.push(info);
        }

        function scanRecord(record, preset, kind) {
            if (!object(record)) return;
            const names = new Map();
            if (Array.isArray(record.custom)) {
                for (const group of record.custom) {
                    if (typeof group?.id === 'string' && typeof group.name === 'string') names.set(group.id, group.name);
                }
            }
            if (object(record.names)) {
                for (const [key, name] of Object.entries(record.names)) {
                    if (key.startsWith('g:') && typeof name === 'string' && name.trim()) names.set(key.slice(2), name);
                }
            }
            if (!object(record.assignments)) return;
            for (const [key, groupId] of Object.entries(record.assignments)) {
                if (!key.startsWith('p:') || typeof groupId !== 'string' || !groupId) continue;
                const id = key.slice(2);
                if (!rows.has(id)) continue;
                const local = preset === session.preset;
                const name = names.get(groupId) || (local ? originalNames.get(groupId) : null) || '';
                add(id, {
                    groupId, name, source: preset, kind,
                    detail: local ? '当前预设的归属记录' : '其他预设存在相同条目标识，需核对'
                });
            }
        }

        for (const row of rows.values()) {
            if (row.originalGroup) {
                add(row.prompt.id, {
                    groupId: row.originalGroup.id,
                    name: row.originalGroup.name,
                    source: session.preset,
                    kind: '预设自带分组',
                    detail: '当前预设文件提供的原始归属'
                });
            }
        }

        for (const [key, record] of Object.entries(session.personal.data)) {
            if (!key.startsWith('preset:')) continue;
            try {
                const preset = decodeURIComponent(key.slice(7));
                personalCount++;
                scanRecord(record, preset, preset === session.preset ? '当前个人记录' : '其他预设个人记录');
            } catch { invalid++; }
        }

        const keys = [];
        for (let index = 0; index < localStorage.length; index++) {
            const key = localStorage.key(index);
            if (key && (key.startsWith(UNDO) || key.startsWith(REPAIR))) keys.push(key);
        }

        for (const key of keys) {
            try {
                const value = JSON.parse(localStorage.getItem(key));
                const prefix = key.startsWith(UNDO) ? UNDO : REPAIR;
                if (!object(value) || value.schema !== 1 || typeof value.preset !== 'string' || key !== prefix + encodeURIComponent(value.preset)) {
                    invalid++;
                    continue;
                }
                undoCount++;
                const label = prefix === REPAIR ? '条目找回' : String(value.label || '分组操作');
                scanRecord(value.before?.record, value.preset, label + '前快照');
                scanRecord(value.after?.record, value.preset, label + '后快照');
            } catch { invalid++; }
        }

        try {
            const previous = JSON.parse(localStorage.getItem('ruru_folio_last_restore_backup') || 'null');
            if (object(previous) && typeof previous.preset === 'string') scanRecord(previous.record, previous.preset, '旧版个人分组备份');
        } catch { invalid++; }

        function scanMemory(memory) {
            validateMemory(memory);
            historyCount++;
            const old = new Map(memory.prompts.map(item => [item.id, item]));
            for (const group of memory.groups) {
                for (const id of group.members) {
                    const row = rows.get(id);
                    if (!row) continue;
                    const previous = old.get(id);
                    if (!previous) continue;
                    const sameName = row.prompt.name === previous.name;
                    const sameText = normalize(row.prompt.content) === normalize(previous.content);
                    const detail = sameName && sameText ? '条目标识、名称和正文一致' : sameText ? '条目标识和正文一致，名称不同' : sameName ? '条目标识和名称一致，正文不同' : '仅条目标识一致，请谨慎核对';
                    add(id, {
                        groupId: group.id, name: group.name,
                        source: memory.preset, kind: '历史记忆', detail
                    });
                }
            }
        }

        return {
            rows, original, activeGroups, scanMemory,
            get personalCount() { return personalCount; },
            get undoCount() { return undoCount; },
            get historyCount() { return historyCount; },
            get invalid() { return invalid; },
            failed() { invalid++; }
        };
    }

    function repairPlan(session, selected) {
        const record = clone(session.record);
        const assignments = { ...(record.assignments || {}) };
        const before = owners(session.model);
        const targets = new Map(session.groups.map(group => [group.id, group]));
        const prompts = new Map(session.prompts.map(item => [item.id, item]));
        const native = new Map(session.model.items.flatMap(item => item.type === 'group' ? item.group.children : [item.prompt]).map(item => [item.id, item]));
        const changes = [];
        let generationChanges = 0;
        let explicit = 0;

        for (const [id, groupId] of selected) {
            const prompt = prompts.get(id);
            const group = targets.get(groupId);
            assert(prompt && group && !before.has(id), '目标条目或分组已经发生变化');
            const key = 'p:' + id;
            if (own(assignments, key) && assignments[key] === null) explicit++;
            assignments[key] = groupId;
            changes.push({ id, name: prompt.name, groupId, groupName: group.name, enabled: group.enabled });
            if (native.get(id)?.enabled && !group.enabled) generationChanges++;
        }
        assert(changes.length, '请先选择需要找回的条目及目标分组');
        record.assignments = assignments;
        validateRecord(record);
        const model = buildModel(session.settings, session.prompts, session.preset, record);
        const after = owners(model);
        assert(model.promptCount === session.ids.length, '条目总数校验失败');
        for (const id of session.ids) {
            const expected = selected.has(id) ? selected.get(id) : before.get(id) || null;
            assert((after.get(id) || null) === expected, '其他条目的归属可能受到影响，已取消操作');
        }
        return {
            changes, generationChanges, explicit,
            independent: model.independentCount,
            state: { exists: true, record, states: clone(session.states), folds: clone(session.folds) }
        };
    }

    async function tracePage(sheet, session) {
        verify(session);
        const ticket = ++revision;
        const trace = makeTrace(session);
        const selected = new Map();
        const traceRows = [...trace.rows.values()];
        let keyword = '';
        let filter = 'all';
        let top = 0;
        let historyError = '';
        let identityError = '';
        try { checkPresetIdentity(session); }
        catch (error) { identityError = error.message; }

        sheet.clear();
        sheet.setTitle('分组归属排查与找回', session.preset);
        const loading = note(sheet, '正在只读检查本地归属记录、撤销快照和历史记忆……');
        try {
            const memories = await listMemories();
            let index = 0;
            for (const item of memories) {
                if (!active(sheet, ticket) || !loading.isConnected) return;
                loading.textContent = `正在检查历史记忆 ${++index}/${memories.length}`;
                try {
                    const memory = await getMemory(item.preset);
                    if (!active(sheet, ticket) || !loading.isConnected) return;
                    if (memory) trace.scanMemory(memory);
                } catch { trace.failed(); }
            }
        } catch (error) {
            historyError = '历史记忆读取失败：' + error.message;
        }
        if (!active(sheet, ticket) || !loading.isConnected) return;
        verify(session);

        function targetLabel(group) {
            const duplicate = session.groups.filter(item => item.name === group.name).length > 1;
            const index = session.groups.indexOf(group) + 1;
            return group.name + (duplicate ? ' · 第' + index + '组' : '') + (group.enabled ? '' : ' · 已关闭');
        }

        function preview() {
            verify(session);
            checkPresetIdentity(session);
            const result = repairPlan(session, selected);
            sheet.clear();
            sheet.setTitle('确认找回条目归属', session.preset);
            stats(sheet, [
                ['将重新归组', result.changes.length],
                ['归组后独立条目', result.independent],
                ['覆盖明确独立记录', result.explicit],
                ['可能停止参与生成', result.generationChanges]
            ]);
            const block = node('div', 'fm-match-list');
            for (const change of result.changes) {
                const row = node('div', 'fp-list-row');
                row.append(node('span', '', change.name), node('small', '', '→ ' + targetLabel(trace.activeGroups.get(change.groupId))));
                block.appendChild(row);
            }
            sheet.body.appendChild(block);
            note(sheet, '只调整以上独立条目的本地归属，不修改正文、原生排列、原生条目开关或其他预设。');
            if (result.generationChanges) note(sheet, '目标分组中存在关闭的分组，部分已开启条目会受到分组过滤。');
            if (result.explicit) note(sheet, '部分条目原本被明确设置为独立，请确认这些条目确实需要重新归组。');
            note(sheet, '将单独保存一次找回撤销记录，不覆盖原来的分组恢复或继承快照。再次找回会替换上一次找回撤销记录。');
            footer(sheet, '返回修改', display, '确认找回', () => {
                if (!active(sheet, ticket)) return;
                const current = verify(session);
                checkPresetIdentity(current);
                const checked = repairPlan(current, selected);
                assert(equal(checked.state, result.state), '找回计划已变化，请重新核对');
                if (!window.confirm(`确认将 ${result.changes.length} 条独立条目归入所选分组？\n\n只修改「${session.preset}」的个人分组归属。`)) return;
                commit(session, result.state, '找回条目归属', false, true);
            });
        }

        function display() {
            if (!active(sheet, ticket)) return;
            verify(session);
            sheet.clear();
            sheet.setTitle('分组归属排查与找回', session.preset);
            const withHistory = traceRows.filter(row => row.references.length);
            const broken = traceRows.filter(row => row.broken);
            const explicit = traceRows.filter(row => row.explicit && row.target === null);
            const noHistory = traceRows.filter(row => !row.references.length);
            stats(sheet, [
                ['当前排列条目', session.ids.length],
                ['当前显示分组', session.groups.length],
                ['当前独立条目', traceRows.length],
                ['存在归属线索', withHistory.length],
                ['指向失效分组', broken.length],
                ['明确记录为独立', explicit.length],
                ['没有归属线索', noHistory.length]
            ]);
            const info = node('details', 'fp-details');
            info.appendChild(node('summary', '', '查看储存排查详情'));
            const selectedOption = document.querySelector('#settings_preset_openai')?.selectedOptions?.[0];
            const names = [
                '当前识别名称：' + session.preset,
                '酒馆下拉框：' + String(selectedOption?.textContent || '未读取').trim(),
                '酒馆设置名称：' + String(session.settings?.preset_settings_openai ?? '未提供'),
                '当前个人记录：' + (session.exists ? '存在' : '不存在'),
                '当前个人归属记录：' + Object.keys(session.record.assignments || {}).length,
                '当前个人新建分组：' + (session.record.custom?.length || 0),
                '预设自带分组：' + trace.original.length,
                '已检查个人预设：' + trace.personalCount,
                '已检查撤销快照：' + trace.undoCount,
                '已检查历史记忆：' + trace.historyCount,
                '异常或无法读取：' + trace.invalid
            ];
            for (const text of names) info.appendChild(node('div', 'fp-note', text));
            sheet.body.appendChild(info);
            if (historyError) note(sheet, historyError);
            if (identityError) note(sheet, '只读保护：' + identityError);
            if (trace.invalid) note(sheet, '部分历史记录无法读取，当前排查结果可能不完整。');
            note(sheet, '这里只读列出独立条目及相同标识的历史归属。相同标识不代表一定是同一用途，请核对后自行选择目标分组。不会自动移动任何条目。');

            const backup = repairBackup(session);
            if (backup) {
                const undoSection = sheet.section();
                const allowed = canUndo(session, backup) && !identityError;
                sheet.item(undoSection, '撤销最近一次条目找回', 'fa-clock-rotate-left', safe(() => {
                    const current = verify(session);
                    checkPresetIdentity(current);
                    assert(canUndo(current, backup), '找回后分组已变化，不能直接撤销');
                    if (!window.confirm('撤销最近一次条目找回？\n\n将恢复当时的分组归属与折叠记录，不影响原始分组恢复快照。')) return;
                    commit(session, backup.before, '撤销条目找回', true, true);
                }), { disabled: !allowed });
                if (!allowed) note(sheet, '个人分组记录或当前预设已经变化，暂时不能安全撤销找回。');
            }

            if (!traceRows.length) {
                note(sheet, '当前没有独立条目。');
                sheet.item(sheet.section(), '返回记忆管理', 'fa-arrow-left', safe(() => open(sheet)));
                return;
            }

            const search = node('input', 'fm-search');
            search.type = 'search';
            search.placeholder = '搜索名称、标识、历史分组或预设';
            search.value = keyword;
            search.setAttribute('aria-label', '搜索独立条目和归属线索');
            const scope = node('select', 'fm-search');
            scope.setAttribute('aria-label', '筛选归属状态');
            scope.style.fontSize = '16px';
            for (const [value, label] of [['all', '全部独立条目'], ['history', '存在历史归属线索'], ['broken', '指向失效分组'], ['explicit', '明确记录为独立'], ['none', '没有历史线索'], ['chosen', '已选择找回']]) {
                const option = node('option', '', label);
                option.value = value;
                scope.appendChild(option);
            }
            scope.value = filter;
            const amount = node('div', 'fp-note');
            amount.setAttribute('aria-live', 'polite');
            const list = node('div', 'fm-match-list');
            sheet.body.append(search, scope, amount, list);
            if (!session.groups.length) note(sheet, '当前没有可用分组。请先核对历史分组名称，再通过新建个人分组整理成员。');
            const confirm = footer(sheet, '返回', () => open(sheet), '预览找回', preview);
            const clear = sheet.item(sheet.section(), '清空本次选择', 'fa-xmark', () => {
                selected.clear();
                render();
            });

            function refreshAmount(count) {
                amount.textContent = `当前显示 ${count} 条 · 已选择 ${selected.size} 条`;
                confirm.textContent = selected.size ? `预览找回 ${selected.size} 条` : '预览找回';
                confirm.disabled = Boolean(identityError) || !selected.size;
                clear.disabled = !selected.size;
            }

            function render() {
                const word = keyword.trim().toLowerCase();
                const visible = traceRows.filter(row => {
                    if (filter === 'history' && !row.references.length) return false;
                    if (filter === 'broken' && !row.broken) return false;
                    if (filter === 'explicit' && !(row.explicit && row.target === null)) return false;
                    if (filter === 'none' && row.references.length) return false;
                    if (filter === 'chosen' && !selected.has(row.prompt.id)) return false;
                    const text = [row.prompt.name, row.prompt.id, ...row.references.flatMap(ref => [ref.name, ref.source, ref.groupId, ref.kind])].join(' ').toLowerCase();
                    return !word || text.includes(word);
                });
                list.replaceChildren();
                const fragment = document.createDocumentFragment();
                for (const row of visible) {
                    const details = node('details', 'fm-preview-group');
                    const title = node('summary');
                    const label = node('span', '', row.prompt.name);
                    const status = node('small');
                    function updateStatus() {
                        status.textContent = selected.has(row.prompt.id) ? '已选择' : row.references.length ? `${row.references.length} 条线索` : '无记录';
                    }
                    updateStatus();
                    title.append(label, status);
                    details.appendChild(title);
                    let mounted = false;
                    details.addEventListener('toggle', () => {
                        if (!details.open || mounted) return;
                        mounted = true;
                        details.appendChild(node('div', 'fp-note', row.reason));
                        const identifier = node('div', 'fp-note', '条目标识：' + row.prompt.id);
                        identifier.style.userSelect = 'text';
                        identifier.style.webkitUserSelect = 'text';
                        details.appendChild(identifier);
                        if (row.target) details.appendChild(node('div', 'fp-note', '现存归属标识：' + row.target));
                        for (const ref of row.references) {
                            const box = node('div', 'fm-compare');
                            const sameId = trace.activeGroups.get(ref.groupId);
                            box.append(node('small', '', ref.source + ' · ' + ref.kind));
                            box.append(node('strong', '', ref.name || '历史分组名称未保存'));
                            box.append(node('small', '', ref.detail));
                            box.append(node('small', '', '分组标识：' + ref.groupId));
                            if (sameId) box.append(node('small', '', '当前同标识分组：' + sameId.name + '（请核对）'));
                            else box.append(node('small', '', '当前没有同标识的可见分组'));
                            details.appendChild(box);
                        }
                        if (!row.references.length) details.appendChild(node('div', 'fp-note', '没有找到相同条目标识对应的历史归属，不能自动推断原分组。'));
                        if (!session.groups.length || identityError) return;
                        const picker = node('select', 'fm-search');
                        picker.style.fontSize = '16px';
                        picker.setAttribute('aria-label', '选择找回分组：' + row.prompt.name);
                        const empty = node('option', '', '保持独立，不做修改');
                        empty.value = '';
                        picker.appendChild(empty);
                        const exactIds = new Set(row.references.map(ref => ref.groupId));
                        const exactNames = new Set(row.references.map(ref => ref.name).filter(Boolean));
                        const ordered = session.groups.slice().sort((a, b) => {
                            const score = item => exactIds.has(item.id) ? 2 : exactNames.has(item.name) ? 1 : 0;
                            return score(b) - score(a);
                        });
                        for (const group of ordered) {
                            const hint = exactIds.has(group.id) ? '〔同标识〕' : exactNames.has(group.name) ? '〔同名〕' : '';
                            const option = node('option', '', hint + targetLabel(group));
                            option.value = group.id;
                            picker.appendChild(option);
                        }
                        picker.value = selected.get(row.prompt.id) || '';
                        picker.addEventListener('change', () => {
                            if (picker.value) selected.set(row.prompt.id, picker.value);
                            else selected.delete(row.prompt.id);
                            updateStatus();
                            refreshAmount(visible.length);
                        });
                        details.appendChild(node('div', 'fp-note', '选择目标分组（不会立即保存）'));
                        details.appendChild(picker);
                    });
                    fragment.appendChild(details);
                }
                if (!visible.length) fragment.appendChild(node('div', 'fp-note', '没有符合条件的独立条目'));
                list.appendChild(fragment);
                refreshAmount(visible.length);
                list.scrollTop = top;
            }

            search.addEventListener('input', () => {
                keyword = search.value;
                top = 0;
                render();
            });
            scope.addEventListener('change', () => {
                filter = scope.value;
                top = 0;
                render();
            });
            list.addEventListener('scroll', () => { top = list.scrollTop; }, { passive: true });
            render();
        }

        display();
    }

    function recoveryPage(sheet, session) {
        verify(session);
        sheet.clear();
        sheet.setTitle('恢复预设原始分组', session.preset);
        const original = readOriginal(session.settings, session.ids);
        const record = session.record;
        stats(sheet, [
            ['当前显示分组', session.groups.length],
            ['预设自带分组', original.length],
            ['个人新建分组', record.custom?.length || 0],
            ['重命名记录', Object.keys(record.names || {}).length],
            ['成员归属记录', Object.keys(record.assignments || {}).length],
            ['解散记录', record.removed?.length || 0],
            ['分组开关记录', Object.keys(session.states).length],
            ['临时折叠记录', session.folds.length]
        ]);
        const names = new Map(session.prompts.map(item => [item.id, item.name]));
        showGroups(sheet, original.map(group => ({ ...group, names: group.ids.map(id => names.get(id)) })), '预设原始分组');
        note(sheet, '清除当前预设的本地个人分组、重命名、解散、成员归属和开关记录。恢复为当前预设自带的分组结构，不删除任何提示词。');
        if (!original.length) note(sheet, '未检测到作者自带分组，恢复后所有提示词将显示为独立条目。');
        note(sheet, '会保存新的撤销记录，替换此预设上一次撤销记录。历史记忆库不会被删除。');
        const confirm = footer(sheet, '返回', () => open(sheet), '恢复原始分组', () => {
            verify(session);
            if (!window.confirm('确认清除「' + session.preset + '」的个人分组记忆？\n\n保留原生条目、正文、排列和历史记忆库。')) return;
            commit(session, { exists: false, record: {}, states: {}, folds: [] }, '恢复原始分组');
        }, true);
        confirm.disabled = !session.exists && !session.folds.length && !Object.keys(session.states).length;
    }

    function undoPage(sheet, session, backup) {
        verify(session);
        assert(canUndo(session, backup), '分组已再次修改，无法安全撤销');
        sheet.clear();
        sheet.setTitle('撤销上次分组操作', session.preset);
        stats(sheet, [['上次操作', backup.label], ['操作时间', new Date(backup.time).toLocaleString()]]);
        note(sheet, '将恢复操作之前的分组结构、成员归属、分组开关和折叠记录。当前临时展开状态会被替换。撤销成功后这份撤销记录将被使用。');
        footer(sheet, '返回', () => open(sheet), '确认撤销', () => {
            const latest = verify(session);
            assert(canUndo(latest, backup), '分组已变化，不能撤销');
            commit(session, backup.before, '撤销分组操作', true);
        });
    }

    function plan(session, source, results, config) {
        const record = clone(session.record);
        const states = { ...session.states };
        const assignments = { ...(record.assignments || {}) };
        const custom = [...(record.custom || [])];
        const folded = { ...(record.folded || {}) };
        const before = owners(session.model);
        const targetMap = new Map(results.map(result => [result.old.id, result.target]));
        const expected = new Map();
        const used = new Set();
        const occupied = new Set(session.groups.map(group => group.name));
        const allGroupIds = new Set([...session.model.groups.map(group => group.id), ...custom.map(group => group.id), ...(record.removed || [])]);
        let created = 0;
        let skipped = 0;
        const incoming = [];
        for (const group of source.groups) {
            const members = [];
            for (const id of group.members) {
                const target = targetMap.get(id);
                if (!target) continue;
                assert(!used.has(target.id), '同一条目不能重复继承');
                used.add(target.id);
                assert(session.ids.includes(target.id), '目标条目已经变化');
                if (config.freeOnly && before.has(target.id)) {
                    skipped++;
                    continue;
                }
                members.push(target.id);
            }
            if (!members.length) continue;
            const id = config.prefix + ':' + created;
            assert(!allGroupIds.has(id), '分组标识冲突，请重新打开');
            allGroupIds.add(id);
            let name = group.name;
            let number = 1;
            const oldOwnerIds = new Set(members.map(member => before.get(member)).filter(Boolean));
            const sameExisting = session.model.groups.find(item => item.name === group.name && oldOwnerIds.has(item.id) && item.children.every(child => members.includes(child.id)));
            if (sameExisting) occupied.delete(group.name);
            while (occupied.has(name)) {
                name = group.name + (number === 1 ? '（继承）' : `（继承${number}）`);
                number++;
            }
            occupied.add(name);
            const enabled = config.switches ? group.enabled : true;
            const collapsed = config.folds ? group.collapsed : false;
            custom.push({ id, name, enabled, collapsed });
            folded['g:' + id] = collapsed;
            for (const member of members) {
                assignments['p:' + member] = id;
                expected.set(member, id);
            }
            incoming.push({ id, name, enabled, collapsed, members });
            created++;
        }
        record.custom = custom;
        record.assignments = assignments;
        record.folded = folded;
        const model = buildModel(session.settings, session.prompts, session.preset, record);
        const after = owners(model);
        for (const id of session.ids) {
            assert((after.get(id) || null) === (expected.get(id) || before.get(id) || null), '继承会意外改变其他条目归属，已停止');
        }
        const oldGroups = new Map(session.groups.map(group => [group.id, group]));
        const nextGroups = new Map(model.groups.map(group => [group.id, group]));
        const liveState = new Map(session.model.items.flatMap(item => item.type === 'group' ? item.group.children : [item.prompt]).map(item => [item.id, item.enabled]));
        let changedGeneration = 0;
        let moved = 0;
        for (const [id, next] of expected) {
            if (before.has(id)) moved++;
            const oldEnabled = oldGroups.get(before.get(id))?.enabled ?? true;
            const newEnabled = nextGroups.get(next)?.enabled ?? true;
            if (liveState.get(id) && oldEnabled !== newEnabled) changedGeneration++;
        }
        const visibleGroups = model.items.filter(item => item.type === 'group').map(({ group }) => ({
            name: group.name,
            enabled: oldGroups.get(group.id)?.enabled ?? group.enabled,
            names: group.children.map(item => item.name)
        }));
        return {
            state: { exists: true, record, states, folds: clone(session.folds) },
            incoming, groups: visibleGroups, moved, skipped,
            amount: expected.size, created, changedGeneration,
            hidden: session.model.groups.filter(group => !nextGroups.has(group.id)).length,
            independent: model.independentCount
        };
    }

    function inherit(sheet, session, source) {
        verify(session);
        validateMemory(source);
        const results = match(source, session.prompts);
        assert(results.length, '来源记忆没有可继承的分组成员');
        const config = { freeOnly: false, switches: false, folds: true, prefix: 'personal:memory-' + uid() };
        const oldOwners = new Map();
        for (const group of source.groups) {
            for (const id of group.members) oldOwners.set(id, group.name);
        }
        const newOwners = new Map();
        for (const group of session.groups) {
            for (const id of group.members) newOwners.set(id, group.name);
        }
        const labels = { exact: '完全匹配', updated: '标识相同，内容或名称更新', content: '相同正文', pending: '待确认', manual: '手动匹配', skip: '已跳过' };

        function overview() {
            verify(session);
            sheet.clear();
            sheet.setTitle('继承分组记忆', source.preset + ' → ' + session.preset);
            const amount = kind => results.filter(item => item.kind === kind).length;
            const matched = results.filter(item => item.target).length;
            stats(sheet, [
                ['来源分组', source.groups.length],
                ['来源分组成员', results.length],
                ['完全匹配', amount('exact')],
                ['名称或正文更新', amount('updated')],
                ['相同正文匹配', amount('content')],
                ['手动匹配', amount('manual')],
                ['待确认', amount('pending')],
                ['已跳过', amount('skip')],
                ['当前未匹配条目', session.ids.length - matched]
            ]);
            const reviewSection = sheet.section('匹配检查');
            sheet.item(reviewSection, `待确认条目 · ${amount('pending')}`, 'fa-code-compare', safe(() => review(true)), { arrow: true });
            sheet.item(reviewSection, '查看全部匹配关系', 'fa-list-check', safe(() => review(false)), { arrow: true });
            const settings = sheet.section('继承选项');
            toggle(settings, '仅整理新版独立条目', config.freeOnly, value => { config.freeOnly = value; });
            toggle(settings, '继承来源分组开关', config.switches, value => { config.switches = value; });
            toggle(settings, '继承来源折叠状态', config.folds, value => { config.folds = value; });
            note(sheet, '默认智能合并：已匹配成员移动至来源分组，未匹配条目保留现有归属。仅整理独立条目时，不会移动新版已有分组成员。');
            note(sheet, '未开启继承分组开关时，新建的继承分组默认开启。原来位于关闭分组中的条目可能重新参与生成，下一步会显示数量。');
            note(sheet, '只继承来源分组中的成员。待确认和跳过的条目不会被移动，旧版独立条目不强制改变新版归属。');
            footer(sheet, '返回', () => open(sheet), '查看继承预览', preview);
        }

        function review(pendingOnly) {
            verify(session);
            sheet.clear();
            sheet.setTitle(pendingOnly ? '待确认条目' : '全部匹配关系', source.preset);
            const input = node('input', 'fm-search');
            input.type = 'search';
            input.placeholder = '搜索旧条目、新条目或分组';
            input.setAttribute('aria-label', '搜索匹配关系');
            const list = node('div', 'fm-match-list');
            sheet.body.append(input, list);
            function render() {
                list.replaceChildren();
                const word = input.value.trim().toLowerCase();
                for (const result of results) {
                    if (pendingOnly && result.kind !== 'pending') continue;
                    if (![result.old.name, result.target?.name || '', oldOwners.get(result.old.id) || ''].join(' ').toLowerCase().includes(word)) continue;
                    const row = button('fm-match-row', '');
                    const info = node('span', 'fm-match-info');
                    info.append(node('strong', '', result.old.name), node('small', '', oldOwners.get(result.old.id) + ' · ' + labels[result.kind]), node('span', '', result.target ? '→ ' + result.target.name : '未指定新版条目'));
                    row.append(info, node('span', 'fa-solid fa-chevron-right'));
                    row.addEventListener('click', safe(() => compare(result, pendingOnly)));
                    list.appendChild(row);
                }
                if (!list.childElementCount) list.appendChild(node('div', 'fp-note', '没有对应的条目'));
            }
            input.addEventListener('input', render);
            render();
            sheet.item(sheet.section(), '返回继承选项', 'fa-arrow-left', safe(overview));
        }

        function compare(result, pendingOnly) {
            verify(session);
            sheet.clear();
            sheet.setTitle('核对新旧条目', oldOwners.get(result.old.id));
            const occupied = new Set(results.filter(item => item !== result && item.target).map(item => item.target.id));
            let selected = result.target || result.suggested || null;
            if (selected && occupied.has(selected.id)) selected = null;
            const oldBox = node('div', 'fm-compare');
            oldBox.append(node('small', '', '旧版条目'), node('strong', '', result.old.name), node('div', 'fm-content', result.old.content || '动态条目或无固定正文'));
            sheet.body.appendChild(oldBox);
            const nextBox = node('div', 'fm-compare');
            sheet.body.appendChild(nextBox);
            const search = node('input', 'fm-search');
            search.type = 'search';
            search.placeholder = '搜索新版名称或正文';
            search.setAttribute('aria-label', '选择新版匹配条目');
            const list = node('div', 'fm-picker');
            sheet.body.append(search, list);
            const available = session.prompts.filter(item => !occupied.has(item.id));
            available.sort((a, b) => {
                const score = item => item.id === result.old.id ? 4 : item.name === result.old.name ? 3 : textKey(item) && textKey(item) === textKey(result.old) ? 2 : 0;
                return score(b) - score(a);
            });
            const controls = sheet.section();
            sheet.item(controls, '跳过此条目', 'fa-forward-step', safe(() => {
                result.target = null;
                result.kind = 'skip';
                review(pendingOnly);
            }));
            const confirm = footer(sheet, '返回', () => review(pendingOnly), '确认匹配', () => {
                verify(session);
                assert(selected && !occupied.has(selected.id), '请选择有效的新版条目');
                result.target = selected;
                result.kind = 'manual';
                review(pendingOnly);
            });
            function render() {
                nextBox.replaceChildren();
                nextBox.append(node('small', '', '新版条目'), node('strong', '', selected?.name || '请选择对应条目'));
                if (selected) {
                    nextBox.append(node('small', '', newOwners.get(selected.id) || '独立条目'), node('div', 'fm-content', selected.content || '动态条目或无固定正文'));
                }
                confirm.disabled = !selected;
                const top = list.scrollTop;
                list.replaceChildren();
                const word = search.value.trim().toLowerCase();
                for (const item of available) {
                    if (word && !item.name.toLowerCase().includes(word) && !item.content.toLowerCase().includes(word)) continue;
                    const row = button('fm-pick', '');
                    row.setAttribute('aria-pressed', String(selected?.id === item.id));
                    row.append(node('span', '', item.name), node('small', '', newOwners.get(item.id) || '独立条目'));
                    row.addEventListener('click', () => { selected = item; render(); });
                    list.appendChild(row);
                }
                if (!list.childElementCount) list.appendChild(node('div', 'fp-note', '没有未占用的匹配条目'));
                list.scrollTop = top;
            }
            search.addEventListener('input', () => { list.scrollTop = 0; render(); });
            render();
        }

        function preview() {
            verify(session);
            const result = plan(session, source, results, config);
            assert(result.amount, '当前没有可继承的成员，请检查匹配或继承选项');
            sheet.clear();
            sheet.setTitle('继承预览', session.preset);
            stats(sheet, [
                ['将继承的成员', result.amount],
                ['新建继承分组', result.created],
                ['从现有分组移动', result.moved],
                ['跳过已有分组成员', result.skipped],
                ['原分组变空并隐藏', result.hidden],
                ['最终分组数量', result.groups.length],
                ['最终独立条目', result.independent],
                ['生成状态可能变化', result.changedGeneration]
            ]);
            const details = showGroups(sheet, result.groups, '查看最终分组');
            details.open = true;
            if (result.changedGeneration) note(sheet, '有 ' + result.changedGeneration + ' 条已开启提示词可能因分组开关发生变化而改变生成参与状态，请确认。');
            note(sheet, '仅修改当前预设的 Folio 本地分组。保留新版提示词正文、条目开关和酒馆原生排列。原分组无人时只隐藏，不删除提示词。');
            note(sheet, '同名且仍有其他成员的分组将使用“继承”后缀区分。确认后会替换此预设最近一次撤销记录。');
            footer(sheet, '返回修改', overview, '确认继承', () => {
                const latest = verify(session);
                const checked = plan(latest, source, results, config);
                assert(equal(checked.state, result.state), '继承预览已变化，请重新确认');
                if (!window.confirm(`确定向「${session.preset}」继承 ${result.created} 个分组、${result.amount} 条成员？\n\n不会修改原生提示词正文或排列。`)) return;
                commit(session, result.state, '继承分组');
            });
        }

        overview();
    }

    function memoryPage(sheet, session, source) {
        verify(session);
        validateMemory(source);
        sheet.clear();
        sheet.setTitle('历史分组记忆', source.preset);
        stats(sheet, [
            ['保存时间', new Date(source.time).toLocaleString()],
            ['分组', source.groups.length],
            ['提示词', source.prompts.length],
            ['已分组成员', source.groups.reduce((sum, group) => sum + group.members.length, 0)]
        ]);
        const names = new Map(source.prompts.map(item => [item.id, item.name]));
        showGroups(sheet, source.groups.map(group => ({ ...group, names: group.members.map(id => names.get(id)) })), '查看历史分组');
        const section = sheet.section();
        sheet.item(section, '继承到当前预设', 'fa-code-branch', safe(() => inherit(sheet, session, source)), { arrow: true, disabled: !source.groups.length });
        sheet.item(section, '删除这份历史记忆', 'fa-trash-can', safe(async () => {
            if (!window.confirm('确定删除「' + source.preset + '」的历史记忆？\n\n仅删除记忆库中的快照，不影响当前预设和已有分组。删除后无法撤销。')) return;
            verify(session);
            autoRevision++;
            window.clearTimeout(timer);
            if (source.preset === session.preset) pausedPreset = session.preset;
            await removeMemory(source.preset, source.token);
            if (!disposed && sheet.overlay.isConnected) {
                notify('已删除历史记忆');
                await open(sheet);
            }
        }), { danger: true });
        sheet.item(sheet.section(), '返回记忆管理', 'fa-arrow-left', safe(() => open(sheet)));
    }

    async function open(sheet) {
        if (disposed || writing || !sheet?.overlay?.isConnected) return;
        try {
            const session = capture();
            const ticket = ++revision;
            sheet.clear();
            sheet.setTitle('分组记忆管理', session.preset);
            const current = sheet.section('当前预设');
            sheet.item(current, '保存当前分组记忆', 'fa-bookmark', safe(async () => {
                const old = await getMemory(session.preset);
                if (!active(sheet, ticket)) return;
                verify(session);
                const message = old ? '将覆盖此名称已有的历史记忆。' : '将在当前浏览器中保存一份记忆。';
                if (!window.confirm(`保存「${session.preset}」的分组记忆？\n\n${message}\n包含 ${session.groups.length} 个分组、${session.prompts.length} 条提示词及正文。`)) return;
                const latest = verify(session);
                autoRevision++;
                window.clearTimeout(timer);
                await putMemory(latest.memory, old?.token || null, () => active(sheet, ticket) && valid(latest) && capture().signature === latest.signature);
                previousAuto = latest.signature;
                pausedPreset = '';
                if (active(sheet, ticket)) {
                    notify('分组记忆已保存');
                    await open(sheet);
                }
            }));
            toggle(current, '自动更新记忆', autoEnabled(), value => {
                verify(session);
                if (value && !window.confirm('开启后，Folio 会在预设同步或分组变化后自动保存含正文的本地记忆。\n\n同名预设只保留最新快照，重新导入同名预设时也可能覆盖旧快照。确定开启？')) return false;
                localStorage.setItem(AUTO, String(value));
                autoRevision++;
                window.clearTimeout(timer);
                pausedPreset = '';
                previousAuto = '';
                if (value) remember();
                return true;
            });
            note(sheet, '每个预设名称保留一份最新记忆，包含提示词正文。仅在当前浏览器储存，不调用 AI。自动更新默认关闭，开启后只自动记录有分组的预设。');
            if (pausedPreset === session.preset && autoEnabled()) note(sheet, '当前预设暂缓自动更新，避免覆盖恢复前的历史记忆。手动保存或切换预设后恢复。');
            const traceSection = sheet.section('分组归属');
            sheet.item(traceSection, '分组归属排查与找回', 'fa-magnifying-glass', safe(() => tracePage(sheet, session)), { arrow: true });
            const history = sheet.section('历史记忆');
            const loading = node('div', 'fp-note', '正在读取记忆库……');
            history.appendChild(loading);
            const actions = sheet.section('恢复与撤销');
            sheet.item(actions, '恢复预设原始分组', 'fa-rotate-left', safe(() => recoveryPage(sheet, session)), { arrow: true });
            const backup = undoData(session);
            const undoAvailable = canUndo(session, backup);
            sheet.item(actions, '撤销上次分组操作', 'fa-clock-rotate-left', safe(() => undoPage(sheet, session, backup)), { arrow: true, disabled: !undoAvailable });
            if (session.undoRaw && !undoAvailable) note(sheet, '存在历史撤销记录，但当前排列或分组已变化，暂不允许直接撤销。');
            sheet.item(sheet.section(), '关闭', 'fa-xmark', closeMenu);
            try {
                const memories = await listMemories();
                if (!active(sheet, ticket) || !history.isConnected) return;
                loading.remove();
                if (!memories.length) history.appendChild(node('div', 'fp-note', '暂无历史记忆。先切换到旧版预设，保存分组记忆，再切换到新版预设进行继承。'));
                for (const item of memories) {
                    const row = button('fm-history-row', '');
                    const info = node('span', 'fm-history-info');
                    info.append(node('strong', '', item.preset), node('small', '', `${item.groups} 组 · ${item.prompts} 条 · ${new Date(item.time).toLocaleDateString()}`));
                    row.append(info, node('span', 'fa-solid fa-chevron-right'));
                    row.addEventListener('click', safe(async () => {
                        verify(session);
                        const source = await getMemory(item.preset);
                        if (!active(sheet, ticket) || !row.isConnected) return;
                        assert(source && source.token === item.token, '历史记忆已经变化，请重新打开');
                        memoryPage(sheet, session, source);
                    }));
                    history.appendChild(row);
                }
            } catch (error) {
                if (active(sheet, ticket)) loading.textContent = '记忆库读取失败：' + error.message + '。原始分组恢复仍可使用。';
            }
        } catch (error) {
            notify(error.message);
        }
    }

    return {
        open,
        remember,
        reset() {
            revision++;
            autoRevision++;
            window.clearTimeout(timer);
            if (getPreset() !== pausedPreset) pausedPreset = '';
        },
        dispose() {
            disposed = true;
            revision++;
            autoRevision++;
            window.clearTimeout(timer);
        }
    };
}
