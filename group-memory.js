import { readOriginal, buildModel } from './groups.js?compat=dual-1&empty=1';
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

function choiceBox(select) {
    const wrap = node('div', 'fm-choice-box');
    const label = node('span', 'fm-choice-label');
    label.setAttribute('aria-hidden', 'true');
    const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    arrow.setAttribute('viewBox', '0 0 24 24');
    arrow.setAttribute('width', '17');
    arrow.setAttribute('height', '17');
    arrow.setAttribute('fill', 'none');
    arrow.setAttribute('stroke', 'currentColor');
    arrow.setAttribute('stroke-width', '1.6');
    arrow.setAttribute('stroke-linecap', 'round');
    arrow.setAttribute('stroke-linejoin', 'round');
    arrow.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M5 9l7 7 7-7');
    arrow.appendChild(path);
    select.className = 'fm-choice-native';
    function paint() {
        label.textContent = select.selectedOptions?.[0]?.textContent || '请选择';
        wrap.classList.toggle('fm-choice-disabled', select.disabled);
    }
    select.addEventListener('change', paint);
    select.addEventListener('input', paint);
    wrap.append(label, arrow, select);
    paint();
    return wrap;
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
    let previousView = null;
    let renameHint = null;
    const announced = new Set();
    let renameRevision = 0;
    let pendingRename = null;
    const declinedCopies = new Set();

    function copyIdentity(pm, order) {
        try {
            const values = order.map(entry => {
                const source = pm.getPromptById(entry.identifier);
                if (!source || source.identifier !== entry.identifier) throw new Error('提示词尚未同步');
                return [
                    entry.identifier,
                    String(source.name || ''),
                    String(source.content ?? ''),
                    String(source.role || 'system'),
                    Boolean(source.marker),
                    source.system_prompt === true
                ];
            });
            return JSON.stringify(values);
        } catch {
            return null;
        }
    }

    function copyRenamedPreset(old, current) {
        if (disposed || writing || isBusy()) return false;
        if (getPreset() !== current.preset || getModel() !== current.model) return false;
        if (!old?.preset || !current.preset || old.preset === current.preset) return false;
        if (old.names.has(current.preset) || !old.names.has(old.preset)) return false;
        if (!equal(old.ids, current.ids)) return false;

        const select = document.querySelector('#settings_preset_openai');
        if (!select || String(select.selectedOptions?.[0]?.textContent || '').trim() !== current.preset) return false;
        const names = new Set([...select.options].map(option => String(option.textContent || '').trim()));
        if (!names.has(current.preset)) return false;
        const savingAs = names.has(old.preset);
        if (names.size !== old.names.size + Number(savingAs)) return false;
        if (names.size !== select.options.length || old.duplicateNames) return false;
        for (const name of old.names) {
            if ((savingAs || name !== old.preset) && !names.has(name)) return false;
        }
        const copyKey = JSON.stringify([old.preset, current.preset]);
        if (savingAs && declinedCopies.has(copyKey)) return false;

        const pm = getManager();
        if (!pm?.serviceSettings || pm.activeCharacter == null) return false;
        const nativeName = pm.serviceSettings.preset_settings_openai;
        if (typeof nativeName === 'string' && nativeName.trim() && !/^\d+$/.test(nativeName.trim()) && nativeName.trim() !== current.preset) return false;
        const order = pm.getPromptOrderForCharacter(pm.activeCharacter);
        if (!Array.isArray(order) || !equal(order.map(item => item.identifier).sort(), current.ids)) return false;
        if (savingAs) {
            if (!old.identity || old.identity !== copyIdentity(pm, order)) return false;
            if (old.characterId !== String(pm.activeCharacter.id)) return false;
            if (!old.model.groups.length) return false;
        }

        const personal = read(PERSONAL);
        const switches = read(SWITCHES);
        const oldKey = 'preset:' + encodeURIComponent(old.preset);
        const nextKey = 'preset:' + encodeURIComponent(current.preset);
        const hasRecord = own(personal.data, oldKey);
        const oldStates = statesFor(switches.data, old.preset);
        const targetStates = statesFor(switches.data, current.preset);
        if (!hasRecord && !Object.keys(oldStates).length) return false;
        if (own(personal.data, nextKey) || Object.keys(targetStates).length) return false;

        const record = hasRecord ? clone(personal.data[oldKey]) : {};
        validateRecord(record);
        const prompts = order.map(item => ({ id: item.identifier }));
        const expected = buildModel(pm.serviceSettings, prompts, current.preset, record);
        const comparable = model => model.groups.map(group => [group.id, group.name, group.children.map(item => item.id)]);
        if (!equal(comparable(old.model), comparable(expected))) return false;

        if (savingAs) {
            if (!equal(old.original, readOriginal(pm.serviceSettings, order.map(item => item.identifier)))) return false;
            if (typeof window.confirm !== 'function') return false;
            const accepted = window.confirm(`检测到可能是另存为的新预设。\n\n来源：${old.preset}\n目标：${current.preset}\n\n已核对 ${current.ids.length} 条提示词，来源有 ${old.model.groups.length} 个分组。\n\n是否复制个人分组、成员归属、开关和已保存的折叠设置？\n\n只在确认是同一预设的副本时选择确定。旧预设保持不变。`);
            if (!accepted) {
                declinedCopies.add(copyKey);
                renameHint = null;
                pendingRename = null;
                renameRevision++;
                return false;
            }
            if (disposed || writing || isBusy() || getPreset() !== current.preset || getModel() !== current.model || getManager() !== pm) return false;
            if (pm.activeCharacter == null || String(pm.activeCharacter.id) !== old.characterId) return false;
            const latestOrder = pm.getPromptOrderForCharacter(pm.activeCharacter);
            if (!Array.isArray(latestOrder) || copyIdentity(pm, latestOrder) !== old.identity) return false;
            if (localStorage.getItem(PERSONAL) !== personal.raw || localStorage.getItem(SWITCHES) !== switches.raw) return false;
            if (!equal(old.original, readOriginal(pm.serviceSettings, latestOrder.map(item => item.identifier)))) return false;
            if (String(select.selectedOptions?.[0]?.textContent || '').trim() !== current.preset) return false;
        }

        if (hasRecord) personal.data[nextKey] = record;
        for (const [key, value] of Object.entries(oldStates)) {
            const pair = JSON.parse(key);
            if (typeof value !== 'boolean') return false;
            switches.data[JSON.stringify([current.preset, pair[1]])] = value;
        }

        const nextPersonal = hasRecord ? JSON.stringify(personal.data) : personal.raw;
        const nextSwitches = Object.keys(oldStates).length ? JSON.stringify(switches.data) : switches.raw;
        const changed = [];

        function writeChecked(key, before, after) {
            if (before === after) return;
            assert(localStorage.getItem(key) === before, '分组记录已变化');
            localStorage.setItem(key, after);
            changed.push({ key, before, after });
            assert(localStorage.getItem(key) === after, '分组写入校验失败');
        }

        try {
            writeChecked(PERSONAL, personal.raw, nextPersonal);
            writeChecked(SWITCHES, switches.raw, nextSwitches);
            assert(getPreset() === current.preset && getModel() === current.model, '预设已经切换');
            const checked = buildModel(pm.serviceSettings, prompts, current.preset);
            assert(equal(layout(checked), layout(expected)), '迁移后分组校验失败');
            const savedPersonal = read(PERSONAL).data;
            const savedSwitches = read(SWITCHES).data;
            if (hasRecord) {
                assert(equal(savedPersonal[oldKey], record), '原预设个人分组发生变化');
                assert(equal(savedPersonal[nextKey], record), '新预设个人分组校验失败');
            }
            assert(equal(statesFor(savedSwitches, old.preset), oldStates), '来源分组开关发生变化');
            for (const [key, value] of Object.entries(oldStates)) {
                const groupId = JSON.parse(key)[1];
                assert(savedSwitches[JSON.stringify([current.preset, groupId])] === value, '新预设分组开关校验失败');
            }
        } catch (error) {
            for (const item of changed.reverse()) {
                try {
                    if (localStorage.getItem(item.key) === item.after) restore(item.key, item.before);
                } catch {}
            }
            throw error;
        }

        renameHint = null;
        pendingRename = null;
        previousAuto = '';
        previousView = null;
        renameRevision++;
        refreshGroupMemory();
        notify(savingAs ? '新预设已继承个人分组及开关，原预设保持不变' : '预设已改名，个人分组及开关已自动保留');
        return true;
    }

    function checkPendingRename(old, current) {
        const ticket = ++renameRevision;
        pendingRename = { old, current };

        function checkLater(attempt) {
            if (disposed || ticket !== renameRevision || !pendingRename) return;
            if (getPreset() !== current.preset) return;
            const model = getModel();
            if (model?.preset === current.preset) current.model = model;

            try {
                if (copyRenamedPreset(old, current)) return;
                if (disposed || ticket !== renameRevision || !pendingRename) return;
            } catch (error) {
                pendingRename = null;
                notify('自动保留分组未完成，旧记录仍保留：' + error.message);
                return;
            }

            const delays = [180, 400, 800, 1400, 2200];
            if (attempt < delays.length) {
                window.setTimeout(() => checkLater(attempt + 1), delays[attempt]);
                return;
            }

            pendingRename = null;
            const select = document.querySelector('#settings_preset_openai');
            const names = new Set([...(select?.options || [])].map(option => String(option.textContent || '').trim()));
            if (names.has(old.preset)) {
                const copyKey = JSON.stringify([old.preset, current.preset]);
                const targetKey = 'preset:' + encodeURIComponent(current.preset);
                try {
                    const protectedTarget = own(read(PERSONAL).data, targetKey) || Object.keys(statesFor(read(SWITCHES).data, current.preset)).length > 0;
                    if (!protectedTarget && !declinedCopies.has(copyKey) && !announced.has(copyKey) && old.model.groups.length) {
                        announced.add(copyKey);
                        renameHint = { source: old.preset, target: current.preset };
                        notify('检测到可能的另存为预设，未能安全复制分组。请到「备份与恢复 → 找回丢失的分组」核对来源。');
                    } else if (renameHint?.target === current.preset) renameHint = null;
                } catch {
                    notify('分组记录读取异常，未自动复制个人配置');
                }
                return;
            }
            const key = JSON.stringify([old.preset, current.preset]);
            if (!announced.has(key)) {
                announced.add(key);
                renameHint = { source: old.preset, target: current.preset };
                notify('检测到预设改名，但无法安全自动复制。旧记录仍在，请进入「备份与恢复 → 找回丢失的分组」。');
            }
        }

        window.setTimeout(() => checkLater(0), 100);
    }


    function observePresetNames() {
        if (disposed || writing || isBusy()) return;
        const model = getModel();
        const pm = getManager();
        const preset = getPreset();
        if (!model || !preset || model.preset !== preset || !pm?.serviceSettings || pm.activeCharacter == null) return;
        const select = document.querySelector('#settings_preset_openai');
        const selected = String(select?.selectedOptions?.[0]?.textContent || '').trim();
        if (!selected || selected !== preset) return;
        const nativeName = pm.serviceSettings.preset_settings_openai;
        if (typeof nativeName === 'string' && nativeName.trim() && !/^\d+$/.test(nativeName.trim()) && nativeName.trim() !== preset) return;
        const order = pm.getPromptOrderForCharacter(pm.activeCharacter);
        if (!Array.isArray(order) || !order.length) return;
        const ids = order.map(entry => entry?.identifier);
        if (!ids.every(id => typeof id === 'string' && id) || new Set(ids).size !== ids.length) return;
        const visible = model.items.flatMap(item => item.type === 'group' ? item.group.children.map(child => child.id) : [item.prompt.id]);
        if (visible.length !== ids.length || !equal([...visible].sort(), [...ids].sort())) return;
        const names = new Set([...select.options].map(option => String(option.textContent || '').trim()));
        const identity = copyIdentity(pm, order);
        if (!identity) return;
        const current = {
            model,
            preset,
            names,
            ids: [...ids].sort(),
            identity,
            original: readOriginal(pm.serviceSettings, ids),
            characterId: String(pm.activeCharacter.id),
            duplicateNames: names.size !== select.options.length
        };
        const old = previousView;
        if (old?.preset === preset && names.size === old.names.size + 1 && [...old.names].every(name => names.has(name))) {
            const recentlyAdded = [...names].filter(name => !old.names.has(name));
            if (recentlyAdded.length === 1) {
                current.namesBeforeAddition = old.names;
                current.addedName = recentlyAdded[0];
                current.addedAt = Date.now();
            }
        } else if (old?.preset === preset && old.addedName && names.has(old.addedName) && Date.now() - old.addedAt < 10000) {
            current.namesBeforeAddition = old.namesBeforeAddition;
            current.addedName = old.addedName;
            current.addedAt = old.addedAt;
        }
        previousView = current;
        if (!old) return;
        if (old.preset === preset) {
            if (pendingRename?.current.preset === preset) pendingRename.current.model = model;
            return;
        }
        if (old.addedName === preset && old.namesBeforeAddition && Date.now() - old.addedAt < 10000) {
            old.names = old.namesBeforeAddition;
        }

        renameRevision++;
        pendingRename = null;
        renameHint = null;
        const newName = !old.names.has(preset);
        const oldGone = !names.has(old.preset);
        if (!newName && !oldGone) return;
        if (!equal(old.ids, current.ids)) return;

        const personal = read(PERSONAL).data;
        const oldKey = 'preset:' + encodeURIComponent(old.preset);
        const nextKey = 'preset:' + encodeURIComponent(preset);
        const oldStates = statesFor(read(SWITCHES).data, old.preset);
        if (!own(personal, oldKey) && !Object.keys(oldStates).length) return;
        if (own(personal, oldKey)) validateRecord(personal[oldKey]);

        if (own(personal, nextKey)) {
            if (oldGone && newName) {
                const key = JSON.stringify([old.preset, preset]);
                if (!announced.has(key)) {
                    announced.add(key);
                    renameHint = { source: old.preset, target: preset };
                    notify('新名称已有个人分组，未覆盖。旧记录可在「找回丢失的分组」中查看。');
                }
            }
            return;
        }

        if (newName) {
            const copyKey = JSON.stringify([old.preset, preset]);
            if (!oldGone && declinedCopies.has(copyKey)) return;
            renameHint = { source: old.preset, target: preset };
            checkPendingRename(old, current);
        }
    }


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
            ...(group.keepEmpty === true ? { keepEmpty: true } : {}),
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
            signature: JSON.stringify([preset, prompts, groups, readOriginal(settings, ids), order.map(item => item.enabled !== false)])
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
        try { observePresetNames(); } catch {}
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
                checkPresetIdentity(session);
                if (renameHint?.target === session.preset && !session.exists) return;
                const old = await getMemory(session.preset);
                if (disposed || ticket !== autoRevision || !valid(session) || !autoEnabled()) return;
                if (old && equal(old.prompts, session.prompts) && equal(old.groups, session.groups)) {
                    previousAuto = session.signature;
                    return;
                }
                await putMemory(session.memory, old?.token || null, () => {
                    if (!valid(session) || ticket !== autoRevision || !autoEnabled() || writing || session.preset === pausedPreset) return false;
                    const latest = capture();
                    checkPresetIdentity(latest);
                    return latest.signature === session.signature && latest.personal.raw === session.personal.raw && latest.switches.raw === session.switches.raw;
                });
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
            const actualRecord = read(PERSONAL).data;
            assert(own(actualRecord, latest.key) === state.exists, '个人分组记录存在状态校验失败');
            if (state.exists) assert(equal(actualRecord[latest.key], state.record), '个人分组记录内容校验失败');
            for (const [key, value] of Object.entries(latest.personal.data)) {
                if (key === latest.key) continue;
                assert(own(actualRecord, key) && equal(actualRecord[key], value), '其他预设的个人记录发生变化，已停止操作');
            }
            if (!undo) assert(localStorage.getItem(latest.undoKey) === backupText, '撤销快照保存校验失败');
            assert(equal(statesFor(read(SWITCHES).data, latest.preset), state.states), '最终开关校验失败');
            assert(equal(getPresetFolds(latest.preset), state.folds), '折叠状态校验失败');
            if (undo) apply(latest.undoKey, latest.undoRaw, null);
            completed = true;
            pausedPreset = latest.preset;
            previousAuto = '';
            if (repair && !undo && renameHint?.target === latest.preset) renameHint = null;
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
        const sources = [];
        const scannedBackups = new Set();

        function registerSource(preset, kind, record, extra = {}) {
            if (!preset || !object(record)) return;
            try {
                validateRecord(record);
                const assignments = record.assignments || {};
                const matches = session.ids.filter(id => typeof assignments['p:' + id] === 'string' && assignments['p:' + id]);
                const free = matches.filter(id => !effective.has(id));
                const matchingKeys = session.ids.filter(id => own(assignments, 'p:' + id));
                const originalIds = new Set(original.map(group => group.id));
                const metadata = [...Object.keys(record.names || {}), ...Object.keys(record.folded || {})].some(key => originalIds.has(key.slice(2))) || (record.removed || []).some(id => originalIds.has(id));
                if (!matchingKeys.length && !metadata) return;
                sources.push({
                    preset, kind, record, matches, free,
                    matchingKeys, ...extra
                });
            } catch { invalid++; }
        }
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
                if (preset !== session.preset) registerSource(preset, '个人分组记录', record, {
                    live: true,
                    storageKey: key,
                    states: statesFor(session.switches.data, preset)
                });
            } catch { invalid++; }
        }

        const keys = [];
        for (let index = 0; index < localStorage.length; index++) {
            const key = localStorage.key(index);
            if (key && (key.startsWith(UNDO) || key.startsWith(REPAIR))) keys.push(key);
        }

        function inspectBackup(key) {
            if (scannedBackups.has(key)) return;
            scannedBackups.add(key);
            try {
                const raw = localStorage.getItem(key);
                if (raw === null) return;
                const value = JSON.parse(raw);
                const prefix = key.startsWith(UNDO) ? UNDO : REPAIR;
                if (!object(value) || value.schema !== 1 || typeof value.preset !== 'string' || key !== prefix + encodeURIComponent(value.preset)) {
                    invalid++;
                    return;
                }
                undoCount++;
                const label = prefix === REPAIR ? '条目找回' : String(value.label || '分组操作');
                for (const [side, suffix] of [['before', '前快照'], ['after', '后快照']]) {
                    const state = value[side];
                    if (!state || !object(state.record)) continue;
                    scanRecord(state.record, value.preset, label + suffix);
                    registerSource(value.preset, label + suffix, state.record, {
                        backupKey: key,
                        backupRaw: raw,
                        states: object(state.states) ? statesFor(state.states, value.preset) : {},
                        time: value.time
                    });
                }
            } catch { invalid++; }
        }

        function probePreset(preset) {
            if (!preset) return;
            inspectBackup(UNDO + encodeURIComponent(preset));
            inspectBackup(REPAIR + encodeURIComponent(preset));
        }

        for (const key of keys) inspectBackup(key);
        probePreset(session.preset);
        const select = document.querySelector('#settings_preset_openai');
        for (const option of select?.options || []) probePreset(String(option.textContent || '').trim());
        for (const key of Object.keys(session.personal.data)) {
            if (!key.startsWith('preset:')) continue;
            try { probePreset(decodeURIComponent(key.slice(7))); } catch {}
        }

        try {
            const backupKey = 'ruru_folio_last_restore_backup';
            const backupRaw = localStorage.getItem(backupKey);
            const previous = JSON.parse(backupRaw || 'null');
            if (object(previous) && typeof previous.preset === 'string') {
                scanRecord(previous.record, previous.preset, '旧版个人分组备份');
                registerSource(previous.preset, '旧版个人分组备份', previous.record, { backupKey, backupRaw, states: {} });
                probePreset(previous.preset);
            }
        } catch { invalid++; }

        function scanMemory(memory) {
            validateMemory(memory);
            historyCount++;
            probePreset(memory.preset);
            const assignments = {};
            const names = {};
            const folded = {};
            const custom = [];
            const states = {};
            for (const group of memory.groups) {
                names['g:' + group.id] = group.name;
                folded['g:' + group.id] = group.collapsed;
                states[JSON.stringify([memory.preset, group.id])] = group.enabled;
                if (group.id.startsWith('personal:')) custom.push({ id: group.id, name: group.name, enabled: group.enabled, collapsed: group.collapsed, keepEmpty: group.keepEmpty === true });
                for (const id of group.members) assignments['p:' + id] = group.id;
            }
            registerSource(memory.preset, '历史记忆', { assignments, names, folded, custom }, {
                memoryToken: memory.token,
                memorySource: true,
                states,
                time: memory.time,
                memoryPrompts: new Map(memory.prompts.map(item => [item.id, item]))
            });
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
            rows, original, activeGroups, scanMemory, sources,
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

    async function tracePage(sheet, session, batchMode = false) {
        verify(session);
        autoRevision++;
        window.clearTimeout(timer);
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
        sheet.setTitle(batchMode ? '找回丢失的分组' : '高级排查', session.preset);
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

        function exportSource(source) {
            verify(session);
            assert(!source.memorySource, '请从历史个人记录导出');
            if (source.backupKey) assert(localStorage.getItem(source.backupKey) === source.backupRaw, '来源快照已变化，请重新打开');
            validateRecord(source.record);
            const backup = {
                format: 'folio-personal-backup', schema: 1,
                preset: source.preset,
                exportedAt: new Date().toISOString(),
                record: source.record
            };
            const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const link = node('a');
            link.href = url;
            link.download = 'Folio-' + source.preset.replace(/[\\/:*?"<>|]/g, '_') + '-history.json';
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 30000);
            notify('已请求下载历史个人分组备份，请在手机文件中确认');
        }

        function sourceEnabled(source, id, definition) {
            const value = source.states?.[JSON.stringify([source.preset, id])];
            if (typeof value === 'boolean') return value;
            return definition?.enabled !== false;
        }

        function sourceGroups(source) {
            const record = source.record;
            const custom = new Map((record.custom || []).map(group => [group.id, group]));
            const removed = new Set(record.removed || []);
            const original = new Map(trace.original.map(group => [group.id, group]));
            const groups = new Map();
            const occupied = new Set(session.groups.map(group => group.name.trim()));
            for (const group of session.record.custom || []) occupied.add(group.name.trim());
            for (const name of Object.values(session.record.names || {})) occupied.add(name.trim());
            for (const id of source.free) {
                const row = trace.rows.get(id);
                const groupId = record.assignments?.['p:' + id];
                if (!row || !groupId || removed.has(groupId)) continue;
                let group = groups.get(groupId);
                if (!group) {
                    const definition = custom.get(groupId);
                    const existing = trace.activeGroups.get(groupId);
                    const historicalName = String(record.names?.['g:' + groupId] || definition?.name || '').trim();
                    const name = historicalName || existing?.name || original.get(groupId)?.name || '';
                    const sameName = session.groups.filter(item => name && item.name.trim() === name);
                    const canCreate = Boolean(name && (definition || source.memorySource));
                    const exact = Boolean(existing && (!historicalName || existing.name.trim() === historicalName));
                    let freshName = name;
                    let number = 1;
                    while (freshName && occupied.has(freshName)) {
                        freshName = name + (number === 1 ? '（找回）' : `（找回${number}）`);
                        number++;
                    }
                    if (freshName) occupied.add(freshName);
                    const knownRemoved = (session.record.removed || []).includes(groupId);
                    const ambiguous = Boolean(!exact && (existing || sameName.length || knownRemoved));
                    const newId = 'personal:repair-' + uid();
                    const target = exact ? existing.id : canCreate && !ambiguous ? newId : '';
                    group = {
                        id: groupId, name: name || '未保存名称的历史分组',
                        newId, freshName, canCreate, target, exact, ambiguous,
                        enabled: sourceEnabled(source, groupId, definition),
                        collapsed: record.folded?.['g:' + groupId] ?? definition?.collapsed ?? false,
                        members: []
                    };
                    groups.set(groupId, group);
                }
                const possible = new Set(row.references.map(ref => ref.groupId));
                const previous = source.memoryPrompts?.get(id);
                const conflict = possible.size > 1;
                const hasOwn = row.explicit;
                const special = row.prompt.marker || row.prompt.system;
                const changed = Boolean(previous && (previous.name !== row.prompt.name || normalize(previous.content) !== normalize(row.prompt.content) || previous.role !== row.prompt.role || previous.marker !== row.prompt.marker || previous.system !== row.prompt.system));
                const reason = conflict ? '存在不同历史归属' : hasOwn ? '已有个人归属记录' : special ? '系统或动态条目' : changed ? '历史名称、正文或类型不同' : '';
                group.members.push({ row, reason, checked: false });
            }
            return [...groups.values()];
        }

        function summarizePlan(state) {
            validateRecord(state.record);
            const before = owners(session.model);
            const afterModel = buildModel(session.settings, session.prompts, session.preset, state.record);
            const after = owners(afterModel);
            const oldGroups = new Map(session.groups.map(group => [group.id, group]));
            const newGroups = new Map(afterModel.groups.map(group => [group.id, group]));
            const prompts = new Map(session.prompts.map(item => [item.id, item]));
            const native = new Map(session.model.items.flatMap(item => item.type === 'group' ? item.group.children : [item.prompt]).map(item => [item.id, item]));
            const changes = [];
            let generationChanges = 0;
            let moved = 0;
            let detached = 0;
            const enabled = group => group ? state.states[JSON.stringify([session.preset, group.id])] ?? group.enabled : true;
            for (const id of session.ids) {
                const oldId = before.get(id) || null;
                const newId = after.get(id) || null;
                const oldGroup = oldGroups.get(oldId);
                const newGroup = newGroups.get(newId);
                const oldEnabled = oldGroup?.enabled ?? true;
                const newEnabled = enabled(newGroup);
                if (native.get(id)?.enabled && oldEnabled !== newEnabled) generationChanges++;
                if (oldId === newId) continue;
                if (oldId) moved++;
                if (!newId) detached++;
                changes.push({ id, name: prompts.get(id).name, before: oldGroup?.name || '独立条目', after: newGroup?.name || '独立条目' });
            }
            assert(afterModel.promptCount === session.ids.length, '预览条目数量校验失败');
            const groups = afterModel.items.filter(item => item.type === 'group').map(({ group }) => ({
                name: group.name, enabled: enabled(group), names: group.children.map(item => item.name)
            }));
            return {
                state, changes, moved, detached, generationChanges, groups,
                created: afterModel.groups.filter(group => !oldGroups.has(group.id)).length,
                hidden: session.groups.filter(group => !newGroups.has(group.id)).length,
                independent: afterModel.independentCount
            };
        }

        function makeBatchPlan(groups, switches) {
            const record = clone(session.record);
            const assignments = { ...(record.assignments || {}) };
            const custom = [...(record.custom || [])];
            const folded = { ...(record.folded || {}) };
            const expected = new Map();
            const before = owners(session.model);
            const known = new Set([...trace.original.map(group => group.id), ...custom.map(group => group.id), ...(record.removed || [])]);
            const usedNames = new Set([...session.groups.map(group => group.name.trim()), ...custom.map(group => group.name.trim()), ...Object.values(record.names || {}).map(name => name.trim())]);
            let risky = 0;
            for (const group of groups) {
                const members = group.members.filter(item => item.checked);
                if (!members.length) continue;
                assert(group.target, '请为「' + group.name + '」选择目标分组');
                if (group.target === group.newId) {
                    assert(group.canCreate && group.freshName && !known.has(group.newId), '历史分组无法重新建立');
                    assert(!usedNames.has(group.freshName), '目标分组名称已被使用');
                    known.add(group.newId);
                    usedNames.add(group.freshName);
                    custom.push({ id: group.newId, name: group.freshName, enabled: switches ? group.enabled : true, collapsed: Boolean(group.collapsed) });
                    folded['g:' + group.newId] = Boolean(group.collapsed);
                } else {
                    assert(trace.activeGroups.has(group.target), '目标分组已失效');
                }
                for (const member of members) {
                    const id = member.row.prompt.id;
                    assert(trace.rows.has(id) && !before.has(id) && !expected.has(id), '某个成员不再是独立条目或被重复选择');
                    if (member.reason) risky++;
                    assignments['p:' + id] = group.target;
                    expected.set(id, group.target);
                }
            }
            assert(expected.size, '请选择需要找回的成员');
            record.assignments = assignments;
            if (custom.length) record.custom = custom;
            if (Object.keys(folded).length) record.folded = folded;
            const state = { exists: true, record, states: clone(session.states), folds: clone(session.folds) };
            const after = owners(buildModel(session.settings, session.prompts, session.preset, record));
            for (const id of session.ids) {
                const desired = expected.get(id) || before.get(id) || null;
                assert((after.get(id) || null) === desired, '发现未选择的条目归属变化，已停止');
            }
            const result = summarizePlan(state);
            assert(result.changes.length === expected.size && !result.moved && !result.detached, '批量找回校验失败');
            result.risky = risky;
            return result;
        }

        function canCopy(source) {
            return Boolean(!source.memorySource && source.preset !== session.preset && !session.exists && !Object.keys(session.states).length && source.matchingKeys.length);
        }

        function makeCopyPlan(source) {
            assert(canCopy(source), '目标预设已有个人配置，或来源不是可复制的个人记录');
            const old = source.record;
            validateRecord(old);
            const ids = new Set(session.ids);
            const original = new Set(trace.original.map(group => group.id));
            const removed = new Set((old.removed || []).filter(id => original.has(id)));
            const validGroups = new Set([...original].filter(id => !removed.has(id)));
            const custom = [];
            const assignedTargets = new Set(Object.entries(old.assignments || {}).filter(([key, value]) => ids.has(key.slice(2)) && typeof value === 'string' && value).map(([, value]) => value));
            const sourceRemoved = new Set(old.removed || []);
            for (const group of old.custom || []) {
                if ((!assignedTargets.has(group.id) && group.keepEmpty !== true) || sourceRemoved.has(group.id)) continue;
                assert(group.id.startsWith('personal:') && !original.has(group.id) && !validGroups.has(group.id), '个人分组标识冲突，已停止完整复制');
                if (group.enabled !== undefined) assert(typeof group.enabled === 'boolean', '来源分组开关格式异常');
                if (group.collapsed !== undefined) assert(typeof group.collapsed === 'boolean', '来源折叠配置异常');
                validGroups.add(group.id);
                custom.push(clone(group));
            }
            const assignments = {};
            let skipped = 0;
            for (const [key, value] of Object.entries(old.assignments || {})) {
                if (!ids.has(key.slice(2)) || (value !== null && !validGroups.has(value))) {
                    skipped++;
                    continue;
                }
                assignments[key] = value;
            }
            const names = Object.fromEntries(Object.entries(old.names || {}).filter(([key, value]) => validGroups.has(key.slice(2)) && value.trim()));
            const folded = Object.fromEntries(Object.entries(old.folded || {}).filter(([key]) => validGroups.has(key.slice(2))));
            const states = {};
            for (const [key, value] of Object.entries(source.states || {})) {
                if (!belongs(key, source.preset) || typeof value !== 'boolean') continue;
                const groupId = JSON.parse(key)[1];
                if (validGroups.has(groupId)) states[JSON.stringify([session.preset, groupId])] = value;
            }
            const record = { custom, assignments, names, folded, removed: [...removed] };
            assert(Object.keys(assignments).length || custom.length || removed.size || Object.keys(names).length || Object.keys(folded).length || Object.keys(states).length, '当前预设没有可以安全复制的配置');
            const state = { exists: true, record, states, folds: [] };
            const result = summarizePlan(state);
            result.skipped = skipped;
            result.risky = 0;
            result.copied = Object.keys(assignments).length;
            return result;
        }

        async function verifySource(source) {
            if (source.memorySource) {
                const memory = await getMemory(source.preset);
                assert(memory && memory.token === source.memoryToken, '历史记忆已更新，请重新检查');
            }
            assert(active(sheet, ticket), '面板已关闭或预设已切换');
            const latest = verify(session);
            checkPresetIdentity(latest);
            if (source.live) assert(own(latest.personal.data, source.storageKey) && equal(latest.personal.data[source.storageKey], source.record), '来源个人记录已变化');
            if (source.backupKey) assert(localStorage.getItem(source.backupKey) === source.backupRaw, '来源快照已经变化，请重新检查');
            return latest;
        }

        function showPlan(source, builder, back, full) {
            verify(session);
            checkPresetIdentity(session);
            const result = builder();
            sheet.clear();
            sheet.setTitle(full ? '完整个人配置迁移预览' : '批量找回预览', source.preset + ' → ' + session.preset);
            const values = [
                ['归属发生变化', result.changes.length],
                ['新增可见分组', result.created],
                ['原分组变空或隐藏', result.hidden],
                ['最终分组', result.groups.length],
                ['最终独立条目', result.independent],
                ['可能影响生成状态', result.generationChanges]
            ];
            if (full) values.push(['复制归属记录', result.copied], ['跳过不匹配记录', result.skipped], ['移动已有成员', result.moved], ['变为独立条目', result.detached], ['迁移重命名记录', Object.keys(result.state.record.names).length], ['迁移解散记录', result.state.record.removed.length], ['迁移分组开关', Object.keys(result.state.states).length]);
            else values.push(['手动选择的需核对成员', result.risky]);
            stats(sheet, values);
            if (result.changes.length) {
                const details = node('details', 'fp-details');
                details.open = true;
                details.appendChild(node('summary', '', '逐条核对归属变化'));
                const list = node('div', 'fp-list');
                for (const change of result.changes) {
                    const row = node('div', 'fp-list-row');
                    row.append(node('span', '', change.name), node('small', '', change.before + ' → ' + change.after));
                    list.appendChild(row);
                }
                details.appendChild(list);
                sheet.body.appendChild(details);
            }
            const final = showGroups(sheet, result.groups, '查看最终分组');
            if (!result.changes.length) final.open = true;
            if (result.generationChanges) note(sheet, '部分已开启条目的分组过滤状态会变化，请核对最终分组开关。');
            if (result.risky) note(sheet, '你手动选择了含冲突、动态、系统或已有个人记录的成员，请逐条确认。');
            if (full) {
                note(sheet, '完整复制会应用来源中能够匹配的个人归属、独立设置、重命名、解散、折叠与开关配置，可能改变当前作者分组。不会复制未匹配的条目或提示词正文。');
                note(sheet, '个人记录没有完整旧正文，请只在确认这是同一预设的改名版或另存版时使用。');
            } else {
                note(sheet, '仅移动所选独立条目。当前已有分组成员保持不变，复用分组时保留其开关。');
            }
            note(sheet, '不删除来源记录，不修改酒馆提示词正文、条目开关或原生排列。将保存当前预设的找回撤销记录，并替换上一次找回撤销记录。');
            footer(sheet, '返回修改', back, full ? '确认复制' : '确认找回', async () => {
                if (!active(sheet, ticket)) return;
                await verifySource(source);
                const checked = builder();
                assert(equal(checked.state, result.state) && equal(checked.changes, result.changes) && equal(checked.groups, result.groups), '预览结果已变化，请重新检查');
                const message = full ? '确认复制旧名称的个人配置？' : '确认批量找回 ' + result.changes.length + ' 条独立成员？';
                if (!window.confirm(`${message}\n\n来源：${source.preset}\n目标：${session.preset}\n\n来源记录将原样保留。`)) return;
                await verifySource(source);
                commit(session, result.state, full ? '复制旧名个人配置' : '批量找回分组', false, true);
            });
        }

        function chooseSource(source) {
            verify(session);
            const groups = sourceGroups(source);
            let inheritSwitches = false;
            let scroll = 0;

            function renderSource() {
                if (!active(sheet, ticket)) return;
                verify(session);
                sheet.clear();
                sheet.setTitle('旧名个人记录', source.preset);
                stats(sheet, [
                    ['目标预设', session.preset],
                    ['来源类型', source.kind],
                    ['匹配归属记录', source.matchingKeys.length],
                    ['匹配独立成员', source.free.length],
                    ['可检查历史分组', groups.length]
                ]);
                if (source.time) note(sheet, '记录时间：' + new Date(source.time).toLocaleString());
                if (!source.memorySource) {
                    const backup = sheet.section('历史记录保护');
                    sheet.item(backup, '导出这份历史个人分组', 'fa-file-export', safe(() => exportSource(source)));
                }
                if (identityError) note(sheet, '只读保护：' + identityError);
                if (groups.length) {
                    const actions = sheet.section('批量找回独立成员');
                    const checkAll = sheet.item(actions, '选择无冲突成员', 'fa-check-double', () => {
                        for (const group of groups) {
                            if (!group.target || group.ambiguous) continue;
                            for (const member of group.members) {
                                if (!member.reason) member.checked = true;
                            }
                        }
                        refresh();
                    }, { disabled: Boolean(identityError) });
                    const clearAll = sheet.item(actions, '清空本次选择', 'fa-xmark', () => {
                        for (const group of groups) for (const member of group.members) member.checked = false;
                        refresh();
                    });
                    note(sheet, '只列出当前独立条目。相同标识不一定代表相同用途，请确认来源。存在冲突、已有个人记录或系统类型的成员需要单独勾选。');
                    const count = node('div', 'fp-export-summary');
                    sheet.body.appendChild(count);
                    const bindings = [];
                    for (const group of groups) {
                        const block = node('details', 'fm-preview-group fm-repair-group');
                        block.open = groups.length <= 3;
                        const title = node('summary');
                        const status = node('small');
                        title.append(node('span', '', group.name), status);
                        block.appendChild(title);
                        const caption = node('div', 'fp-note');
                        block.appendChild(caption);
                        const picker = node('select');
                        picker.setAttribute('aria-label', '目标分组：' + group.name);
                        const placeholder = node('option', '', '请选择目标分组');
                        placeholder.value = '';
                        picker.appendChild(placeholder);
                        if (group.canCreate) {
                            const fresh = node('option', '', '新建 · ' + group.freshName);
                            fresh.value = group.newId;
                            picker.appendChild(fresh);
                        }
                        const current = session.groups.slice().sort((a, b) => {
                            const rank = item => item.id === group.id ? 2 : item.name.trim() === group.name.trim() ? 1 : 0;
                            return rank(b) - rank(a);
                        });
                        for (const item of current) {
                            const hint = item.id === group.id ? '〔同标识〕' : item.name.trim() === group.name.trim() ? '〔同名〕' : '';
                            const option = node('option', '', hint + targetLabel(item));
                            option.value = item.id;
                            picker.appendChild(option);
                        }
                        picker.value = group.target;
                        picker.disabled = Boolean(identityError);
                        picker.addEventListener('change', () => {
                            group.target = picker.value;
                            refresh();
                        });
                        block.appendChild(choiceBox(picker));
                        const controls = node('div', 'fm-repair-controls');
                        const all = button('fm-repair-link', '选择本组无冲突成员');
                        const clear = button('fm-repair-link', '取消本组');
                        all.addEventListener('click', () => {
                            if (!group.target) { notify('请先选择目标分组'); return; }
                            for (const member of group.members) {
                                if (!member.reason) member.checked = true;
                            }
                            refresh();
                        });
                        clear.addEventListener('click', () => {
                            for (const member of group.members) member.checked = false;
                            refresh();
                        });
                        controls.append(all, clear);
                        block.appendChild(controls);
                        const buttons = [];
                        for (const member of group.members) {
                            const action = button('fm-repair-member', '');
                            const check = node('span', 'fm-repair-check');
                            check.setAttribute('aria-hidden', 'true');
                            const text = node('span', 'fm-repair-description');
                            text.appendChild(node('span', '', member.row.prompt.name));
                            if (member.reason) text.appendChild(node('small', '', member.reason + ' · 需单独确认'));
                            action.append(check, text);
                            action.setAttribute('role', 'checkbox');
                            action.disabled = Boolean(identityError);
                            action.addEventListener('click', () => {
                                if (!member.checked && !group.target) { notify('请先为本组选择目标分组'); return; }
                                member.checked = !member.checked;
                                refresh();
                            });
                            buttons.push({ action, member });
                            block.appendChild(action);
                        }
                        bindings.push({ group, status, caption, buttons, all, clear });
                        sheet.body.appendChild(block);
                    }
                    const settings = sheet.section('找回选项');
                    toggle(settings, '新建分组沿用历史开关', inheritSwitches, value => { inheritSwitches = value; });
                    note(sheet, '默认新建分组开启。历史记录没有开关信息时也按开启处理。复用当前分组时不改变它的开关。');
                    const confirm = footer(sheet, '返回来源', showSources, '查看预览', () => {
                        scroll = sheet.body.scrollTop;
                        showPlan(source, () => makeBatchPlan(groups, inheritSwitches), renderSource, false);
                    });
                    function refresh() {
                        let amount = 0;
                        let missing = 0;
                        let risky = 0;
                        let created = 0;
                        let available = 0;
                        for (const binding of bindings) {
                            const { group, status, caption, buttons, all, clear } = binding;
                            const number = group.members.filter(item => item.checked).length;
                            amount += number;
                            risky += group.members.filter(item => item.checked && item.reason).length;
                            if (group.target && !group.ambiguous) available += group.members.filter(item => !item.reason && !item.checked).length;
                            if (number && !group.target) missing++;
                            if (number && group.target === group.newId) created++;
                            status.textContent = `${number}/${group.members.length} 条`;
                            caption.textContent = group.target === group.newId ? '将重新建立个人分组：' + group.freshName : group.target ? '将复用当前分组：' + targetLabel(trace.activeGroups.get(group.target)) : '没有可靠的对应分组，请手动指定目标。';
                            if (group.ambiguous) caption.textContent += ' 已检测到同名、同标识差异或历史解散记录，请核对。';
                            all.disabled = Boolean(identityError) || !group.members.some(item => !item.reason && !item.checked);
                            clear.disabled = !number;
                            for (const entry of buttons) entry.action.setAttribute('aria-checked', String(entry.member.checked));
                        }
                        count.textContent = `已选 ${amount} 条 · 新建 ${created} 组 · 手动核对 ${risky} 条`;
                        clearAll.disabled = !amount;
                        checkAll.disabled = Boolean(identityError) || !available;
                        confirm.disabled = Boolean(identityError) || !amount || Boolean(missing);
                        confirm.textContent = amount ? `预览 ${amount} 条` : '查看预览';
                    }
                    refresh();
                } else {
                    note(sheet, '这份记录没有可直接批量找回的独立成员。');
                }
                if (!source.memorySource && source.preset !== session.preset) {
                    const full = sheet.section('改名 / 另存为专用');
                    const allowed = canCopy(source) && !identityError;
                    sheet.item(full, '复制完整个人配置', 'fa-copy', safe(() => {
                        scroll = sheet.body.scrollTop;
                        showPlan(source, () => makeCopyPlan(source), renderSource, true);
                    }), { arrow: true, disabled: !allowed });
                    if (allowed) note(sheet, '仅适合同一预设改名或另存后的新名称。会复制匹配的个人分组、归属、重命名、解散、折叠与开关记录，可能重新整理已有作者分组。');
                    else note(sheet, '为避免覆盖，目标必须没有个人配置和分组开关记录，并且存在可匹配的条目归属。');
                }
                if (!groups.length) sheet.item(sheet.section(), '返回历史来源', 'fa-arrow-left', safe(showSources));
                sheet.body.scrollTop = scroll;
            }
            renderSource();
        }

        function showSources() {
            if (!active(sheet, ticket)) return;
            verify(session);
            sheet.clear();
            sheet.setTitle('找回丢失的分组', session.preset);
            const sources = trace.sources.filter(source => source.free.length || canCopy(source));
            sources.sort((a, b) => {
                const priority = source => renameHint?.target === session.preset && renameHint.source === source.preset ? 3 : source.live ? 2 : source.backupKey ? 1 : 0;
                return priority(b) - priority(a) || b.free.length - a.free.length || b.matches.length - a.matches.length;
            });
            stats(sheet, [
                ['当前独立条目', trace.rows.size],
                ['发现关联来源', sources.length],
                ['已检查个人记录', trace.personalCount],
                ['已检查撤销快照', trace.undoCount],
                ['已检查历史记忆', trace.historyCount]
            ]);
            if (historyError) note(sheet, historyError);
            if (identityError) note(sheet, '只读保护：' + identityError);
            if (trace.invalid) note(sheet, '部分历史记录无法读取，结果可能不完整。');
            note(sheet, '根据相同条目标识查找历史来源，不会自动迁移。请优先选择你确认使用过的旧名称。独立成员数量可能包含系统条目或冲突条目。');
            const section = sheet.section('关联来源');
            if (!sources.length) section.appendChild(node('div', 'fp-note', '未找到符合条件的来源。可以继续通过单条排查查看其他历史线索。'));
            for (const source of sources) {
                const row = button('fm-history-row', '');
                const info = node('span', 'fm-history-info');
                info.append(node('strong', '', source.preset), node('small', '', source.kind + ' · 匹配独立成员 ' + source.free.length + ' 条 · 归属记录 ' + source.matchingKeys.length + ' 条'));
                if (source.time) info.appendChild(node('small', '', new Date(source.time).toLocaleString()));
                if (renameHint?.target === session.preset && renameHint.source === source.preset) info.appendChild(node('small', '', '疑似以前使用的名称，请核对'));
                row.append(info, node('span', 'fa-solid fa-chevron-right'));
                row.addEventListener('click', safe(() => chooseSource(source)));
                section.appendChild(row);
            }
            const actions = sheet.section('其他操作');
            sheet.item(actions, '逐条排查与找回', 'fa-magnifying-glass', safe(display), { arrow: true });
            sheet.item(actions, '返回备份与恢复', 'fa-arrow-left', safe(() => open(sheet)));
        }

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
            sheet.setTitle('高级排查', session.preset);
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

            const batchSection = sheet.section();
            sheet.item(batchSection, '找回丢失的分组', 'fa-folder-tree', safe(() => {
                if (selected.size && !window.confirm('切换到批量找回会清空本次尚未保存的单条选择，确定继续？')) return;
                selected.clear();
                showSources();
            }), { arrow: true });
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
                sheet.item(sheet.section(), '返回备份与恢复', 'fa-arrow-left', safe(() => open(sheet)));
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
            sheet.body.append(search, choiceBox(scope), amount, list);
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
                        details.appendChild(choiceBox(picker));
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

        if (batchMode) showSources();
        else display();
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
        const currentIds = new Set(session.ids);
        const unmatched = Object.keys(record.assignments || {}).filter(key => !currentIds.has(key.slice(2))).length;
        if (unmatched) note(sheet, '特别注意：这份个人配置包含 ' + unmatched + ' 条不在当前排列中的历史归属，可能来自旧版或改名前的自用预设。建议先导出个人分组备份，再决定是否恢复。');
        const extras = session.ids.filter(id => {
            const target = record.assignments?.['p:' + id];
            return Boolean(target && !original.some(group => group.ids.includes(id)));
        }).length;
        if (extras) note(sheet, '恢复后有 ' + extras + ' 条只依靠个人归属的提示词可能变为独立条目，请先核对。');
        note(sheet, '清除当前预设的本地个人分组、重命名、解散、成员归属和开关记录。恢复为当前预设自带的分组结构，不删除任何提示词。');
        if (!original.length) note(sheet, '未检测到作者自带分组，恢复后所有提示词将显示为独立条目。');
        note(sheet, '会保存新的撤销记录，替换此预设上一次撤销记录。历史记忆库不会被删除。');
        const confirm = footer(sheet, '返回', () => open(sheet), '恢复原始分组', () => {
            verify(session);
            if (!window.confirm('确认清除「' + session.preset + '」的个人分组记忆？\n\n保留原生条目、正文、排列和历史记忆库。')) return;
            if (unmatched && !window.confirm('发现 ' + unmatched + ' 条当前预设没有使用的历史归属。\n\n这些记录可能与改名后的其他预设有关，恢复将从当前名称的个人记录中移除它们，并保存到本次撤销快照。\n\n确认已经备份并继续？')) return;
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
            const intentionalEmpty = group.keepEmpty === true && group.members.length === 0;
            if (!members.length && !intentionalEmpty) continue;
            if (intentionalEmpty && session.model.groups.some(item => item.name.trim() === group.name.trim() && !item.children.length)) continue;
            const id = config.prefix + ':' + created;
            assert(!allGroupIds.has(id), '分组标识冲突，请重新打开');
            allGroupIds.add(id);
            let name = group.name;
            let number = 1;
            const oldOwnerIds = new Set(members.map(member => before.get(member)).filter(Boolean));
            const sameExisting = session.model.groups.find(item => item.name === group.name && oldOwnerIds.has(item.id) && item.children.every(child => members.includes(child.id)));
            if (sameExisting && !sameExisting.keepEmpty) occupied.delete(group.name);
            while (occupied.has(name)) {
                name = group.name + (number === 1 ? '（继承）' : `（继承${number}）`);
                number++;
            }
            occupied.add(name);
            const enabled = config.switches ? group.enabled : true;
            const collapsed = config.folds ? group.collapsed : false;
            custom.push({ id, name, enabled, collapsed, keepEmpty: group.keepEmpty === true });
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
        assert(results.length || source.groups.some(group => group.keepEmpty === true && !group.members.length), '来源备份没有可复制的分组或成员');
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
            sheet.setTitle('复制分组', source.preset + ' → ' + session.preset);
            const amount = kind => results.filter(item => item.kind === kind).length;
            const matched = results.filter(item => item.target).length;
            stats(sheet, [
                ['来源分组', source.groups.length],
                ['来源空分组', source.groups.filter(group => group.keepEmpty === true && !group.members.length).length],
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
            const settings = sheet.section('复制选项');
            toggle(settings, '只整理尚未分组的条目', config.freeOnly, value => { config.freeOnly = value; });
            toggle(settings, '同时复制分组开关', config.switches, value => { config.switches = value; });
            toggle(settings, '同时复制折叠状态', config.folds, value => { config.folds = value; });
            note(sheet, '只复制分组关系，不替换提示词正文。匹配成功的条目会移入对应分组，未匹配条目保持原样。');
            note(sheet, '不复制开关时，新分组默认开启。可能影响生成的条目会在下一步提示。');
            note(sheet, '待确认、已跳过及来源中的独立条目不会被强制移动。');
            footer(sheet, '返回', () => open(sheet), '查看复制预览', preview);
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
            sheet.item(sheet.section(), '返回复制选项', 'fa-arrow-left', safe(overview));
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
            assert(result.amount || result.created, '没有可复制的成员或新的空分组，请检查匹配与复制选项');
            sheet.clear();
            sheet.setTitle('复制预览', session.preset);
            stats(sheet, [
                ['将复制归属的成员', result.amount],
                ['新建分组', result.created],
                ['其中空分组', result.incoming.filter(group => !group.members.length).length],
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
            note(sheet, '仅修改当前预设的 Folio 本地分组，不修改提示词正文、条目开关和酒馆原生排列。主动保留的空分组会继续显示，已有同名空分组不会重复创建。');
            note(sheet, '同名且仍有其他成员的分组将使用“继承”后缀区分。确认后会替换此预设最近一次撤销记录。');
            footer(sheet, '返回修改', overview, '确认复制', () => {
                const latest = verify(session);
                const checked = plan(latest, source, results, config);
                assert(equal(checked.state, result.state), '继承预览已变化，请重新确认');
                if (!window.confirm(`确定向「${session.preset}」复制 ${result.created} 个分组、${result.amount} 条成员的归属？\n\n不会修改原生提示词正文或排列。`)) return;
                commit(session, result.state, '复制分组');
            });
        }

        overview();
    }

    function memoryPage(sheet, session, source) {
        verify(session);
        validateMemory(source);
        sheet.clear();
        sheet.setTitle('分组备份', source.preset);
        stats(sheet, [
            ['保存时间', new Date(source.time).toLocaleString()],
            ['分组', source.groups.length],
            ['空分组', source.groups.filter(group => group.keepEmpty === true && !group.members.length).length],
            ['提示词', source.prompts.length],
            ['已分组成员', source.groups.reduce((sum, group) => sum + group.members.length, 0)]
        ]);
        const names = new Map(source.prompts.map(item => [item.id, item.name]));
        showGroups(sheet, source.groups.map(group => ({ ...group, names: group.members.map(id => names.get(id)) })), '查看历史分组');
        const section = sheet.section();
        sheet.item(section, '复制到当前预设', 'fa-copy', safe(() => inherit(sheet, session, source)), { arrow: true, disabled: !source.groups.length });
        sheet.item(section, '删除这份本地备份', 'fa-trash-can', safe(async () => {
            if (!window.confirm('确定删除「' + source.preset + '」的本地备份？\n\n仅删除这份备份，不影响当前预设和已有分组。删除后无法撤销。')) return;
            verify(session);
            autoRevision++;
            window.clearTimeout(timer);
            if (source.preset === session.preset) pausedPreset = session.preset;
            await removeMemory(source.preset, source.token);
            if (!disposed && sheet.overlay.isConnected) {
                notify('已删除本地备份');
                await open(sheet);
            }
        }), { danger: true });
        sheet.item(sheet.section(), '返回备份与恢复', 'fa-arrow-left', safe(() => open(sheet)));
    }

    async function open(sheet) {
        if (disposed || writing || !sheet?.overlay?.isConnected) return;
        try {
            const session = capture();
            const ticket = ++revision;
            sheet.clear();
            sheet.setTitle('备份与恢复', session.preset);
            note(sheet, '分组和折叠状态会自动保存，无需开启自动备份。');
            const current = sheet.section();
            sheet.item(current, '备份当前分组', 'fa-bookmark', safe(async () => {
                const old = await getMemory(session.preset);
                if (!active(sheet, ticket)) return;
                verify(session);
                const message = old ? '将覆盖此名称已有的本地备份。' : '将在当前浏览器中保存一份本地备份。';
                if (!window.confirm(`备份「${session.preset}」的分组？\n\n${message}\n包含 ${session.groups.length} 个分组、${session.prompts.length} 条提示词及正文。`)) return;
                const latest = verify(session);
                autoRevision++;
                window.clearTimeout(timer);
                checkPresetIdentity(latest);
                await putMemory(latest.memory, old?.token || null, () => {
                    if (!active(sheet, ticket) || !valid(latest)) return false;
                    const current = verify(latest);
                    checkPresetIdentity(current);
                    return true;
                });
                previousAuto = latest.signature;
                pausedPreset = '';
                if (active(sheet, ticket)) {
                    notify('当前分组已备份');
                    await open(sheet);
                }
            }));
            toggle(current, '自动备份', autoEnabled(), value => {
                verify(session);
                if (value && !window.confirm('开启自动备份？\n\n有分组的预设会自动备份到当前浏览器，包含提示词正文。\n\n同名预设只保留最新一份备份，重新导入同名预设也可能覆盖旧备份。\n\n日常分组和折叠状态无需开启此功能也会保存。')) return false;
                localStorage.setItem(AUTO, String(value));
                autoRevision++;
                window.clearTimeout(timer);
                pausedPreset = '';
                previousAuto = '';
                if (value) remember();
                return true;
            });
            note(sheet, '备份包含提示词正文，仅存于当前浏览器。同名预设只保留最新一份。自动备份默认关闭，只记录有分组的预设。');
            if (pausedPreset === session.preset && autoEnabled()) note(sheet, '当前预设已暂缓自动备份，避免覆盖恢复前的记录。手动备份或切换预设后恢复。');
            const history = sheet.section('本地备份');
            const loading = node('div', 'fp-note', '正在读取本地备份……');
            history.appendChild(loading);

            const recovery = sheet.section();
            const advanced = node('details', 'fp-details fp-advanced fm-advanced-tools');
            advanced.appendChild(node('summary', '', '高级恢复工具'));
            const advancedBody = node('div', 'fp-advanced-body');
            advanced.appendChild(advancedBody);
            sheet.body.appendChild(advanced);
            const traceSection = node('div', 'fo-section');
            advancedBody.appendChild(traceSection);
            if (renameHint?.target === session.preset && !session.exists) recovery.appendChild(node('div', 'fp-note', '发现疑似旧名称：' + renameHint.source + '。可通过下方找回功能核对。'));
            sheet.item(recovery, '找回丢失的分组', 'fa-folder-tree', safe(() => tracePage(sheet, session, true)), { arrow: true });
            const recentRepair = repairBackup(session);
            if (recentRepair) {
                const allowed = canUndo(session, recentRepair);
                sheet.item(traceSection, '撤销最近一次找回或迁移', 'fa-clock-rotate-left', safe(() => {
                    const latest = verify(session);
                    checkPresetIdentity(latest);
                    assert(canUndo(latest, recentRepair), '找回后已有新的分组修改，无法安全撤销');
                    if (!window.confirm('确认撤销「' + recentRepair.label + '」？\n\n将恢复该次操作之前的个人分组、开关及折叠记录，不影响其他预设。')) return;
                    commit(session, recentRepair.before, '撤销找回或迁移', true, true);
                }), { disabled: !allowed });
                if (!allowed) traceSection.appendChild(node('div', 'fp-note', '当前分组配置已变化，暂时不能安全撤销最近一次找回。'));
            }
            sheet.item(traceSection, '高级排查', 'fa-magnifying-glass', safe(() => tracePage(sheet, session)), { arrow: true });
            const actions = node('div', 'fo-section');
            advancedBody.appendChild(actions);
            sheet.item(actions, '恢复预设原始分组', 'fa-rotate-left', safe(() => recoveryPage(sheet, session)), { arrow: true });
            const backup = undoData(session);
            const undoAvailable = canUndo(session, backup);
            sheet.item(actions, '撤销上次分组操作', 'fa-clock-rotate-left', safe(() => undoPage(sheet, session, backup)), { arrow: true, disabled: !undoAvailable });
            if (session.undoRaw && !undoAvailable) actions.appendChild(node('div', 'fp-note', '当前排列或分组已变化，暂时不能直接撤销上次操作。'));
            sheet.item(sheet.section(), '关闭', 'fa-xmark', closeMenu);
            try {
                const memories = await listMemories();
                if (!active(sheet, ticket) || !history.isConnected) return;
                loading.remove();
                const openBackups = (onlyOthers = false) => {
                    verify(session);
                    const available = memories.filter(item => !onlyOthers || item.preset !== session.preset);
                    sheet.clear();
                    sheet.setTitle(onlyOthers ? '从其他预设复制分组' : '本地备份', session.preset);
                    const search = node('input', 'fm-search');
                    search.type = 'search';
                    search.placeholder = '搜索预设名称';
                    search.setAttribute('aria-label', '搜索本地备份');
                    sheet.body.appendChild(search);
                    const results = sheet.section();
                    function renderBackups() {
                        results.replaceChildren();
                        const word = search.value.trim().toLowerCase();
                        const visible = available.filter(item => item.preset.toLowerCase().includes(word));
                        if (!visible.length) {
                            results.appendChild(node('div', 'fp-note', word ? '没有找到相关备份' : onlyOthers ? '还没有其他预设的备份。请先切换到来源预设，点击「备份当前分组」。' : '暂无本地备份。'));
                        }
                        for (const item of visible) {
                            const row = button('fm-history-row', '');
                            const info = node('span', 'fm-history-info');
                            const label = item.preset === session.preset ? item.preset + ' · 当前预设' : item.preset;
                            info.append(node('strong', '', label), node('small', '', `${item.groups} 组 · ${item.prompts} 条 · ${new Date(item.time).toLocaleDateString()}`));
                            row.append(info, node('span', 'fa-solid fa-chevron-right'));
                            row.addEventListener('click', safe(async () => {
                                verify(session);
                                const source = await getMemory(item.preset);
                                if (!active(sheet, ticket) || !row.isConnected) return;
                                assert(source && source.token === item.token, '备份已经变化，请重新打开');
                                if (onlyOthers) inherit(sheet, session, source);
                                else memoryPage(sheet, session, source);
                            }));
                            results.appendChild(row);
                        }
                    }
                    search.addEventListener('input', renderBackups);
                    renderBackups();
                    sheet.item(sheet.section(), '返回备份与恢复', 'fa-arrow-left', safe(() => open(sheet)));
                };
                const others = memories.filter(item => item.preset !== session.preset);
                sheet.item(history, `查看本地备份 · ${memories.length}`, 'fa-box-archive', safe(() => openBackups(false)), { arrow: true });
                sheet.item(history, '从其他预设复制分组', 'fa-copy', safe(() => openBackups(true)), { arrow: true });
                if (!others.length && !memories.length) history.appendChild(node('div', 'fp-note', '还没有备份。点击上方「备份当前分组」即可保存。'));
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
            renameRevision++;
            pendingRename = null;
            previousView = null;
            declinedCopies.clear();
            window.clearTimeout(timer);
        }
    };
}
