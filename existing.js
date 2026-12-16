const PERSONAL_KEY = 'ruru_folio_personal_v2';

function create(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
}

function button(cls, label, symbol) {
    const node = create('button', cls);
    node.type = 'button';
    node.title = label;
    node.setAttribute('aria-label', label);
    if (symbol) {
        const icon = create('span', 'fa-solid ' + symbol);
        icon.setAttribute('aria-hidden', 'true');
        node.appendChild(icon);
    } else {
        node.textContent = label;
    }
    return node;
}

export function createExistingManager(options) {
    const {
        context, verify, mountLocation, link, openPanel, closePanel,
        field, selectField, footer, notify, isBusy, getManager,
        getModel, getPreset, refresh, setInsertionBusy
    } = options;

    let disposed = false;
    let saving = false;

    function check(session) {
        if (disposed || saving || isBusy()) throw new Error('请等待当前操作完成');
        verify(session);
        if (session.settings.prompts !== session.prompts || !Array.isArray(session.settings.prompt_order)) {
            throw new Error('原生提示词数据已变化');
        }
    }

    function available(source) {
        return Boolean(source && typeof source.identifier === 'string' && source.identifier && !source.marker && !source.readOnly && source.system_prompt === false);
    }

    function records(session) {
        const linked = new Set(session.ids);
        const counts = new Map();
        const assigned = new Map();

        for (const source of session.prompts) {
            const id = source?.identifier;
            counts.set(id, (counts.get(id) || 0) + 1);
        }

        for (const group of session.model.groups) {
            for (const prompt of group.children) {
                assigned.set(prompt.id, group.name);
            }
        }

        function inspect(source, index) {
            const id = source?.identifier;
            const reasons = [];
            const validId = typeof id === 'string' && Boolean(id);
            const attached = validId && linked.has(id);

            if (!validId) reasons.push('缺少有效标识');
            if (counts.get(id) !== 1) reasons.push('标识重复');
            if (source?.marker) reasons.push('动态条目');
            if (source?.readOnly) reasons.push('只读条目');
            if (source?.system_prompt === true) {
                reasons.push('系统条目');
            } else if (source?.system_prompt !== false) {
                reasons.push('系统属性未明确');
            }

            if (validId) {
                try {
                    const actual = session.pm.getPromptById(id);
                    if (!actual) reasons.push('原生接口未找到原件');
                    else if (actual !== source) reasons.push('原生接口返回不同对象');
                } catch {
                    reasons.push('原生接口读取异常');
                }
            }

            const elsewhere = validId && session.settings.prompt_order.some(slot =>
                slot?.order !== session.order &&
                Array.isArray(slot?.order) &&
                slot.order.some(entry => entry?.identifier === id)
            );

            let status = attached ? '当前已链接' : '当前未链接';
            if (attached && assigned.has(id)) status += ' · ' + assigned.get(id);
            else if (attached) status += ' · 独立条目';
            if (elsewhere) status += ' · 其他排列引用';

            return {
                id,
                index,
                name: String(source?.name || '未命名提示词'),
                enabled: source?.enabled !== false,
                source,
                snapshot: JSON.stringify(source),
                attached,
                elsewhere,
                reasons,
                status,
                selectable: !attached && !reasons.length && available(source)
            };
        }

        return session.prompts.map(inspect);
    }

    function validateItem(session, item, editing = false) {
        check(session);
        const source = session.pm.getPromptById(item.id);
        if (!available(source) || source !== item.source || JSON.stringify(source) !== item.snapshot || session.ids.includes(item.id) || session.prompts.filter(entry => entry?.identifier === item.id).length !== 1) {
            throw new Error('提示词已经变化，请重新打开列表');
        }
        if (editing) {
            const slots = session.settings.prompt_order;
            if (slots.some(slot => !Array.isArray(slot?.order) || slot.order.some(entry => !entry || typeof entry.identifier !== 'string'))) {
                throw new Error('无法确认其他排列的引用状态');
            }
            if (slots.some(slot => slot.order.some(entry => entry.identifier === item.id))) {
                throw new Error('此提示词仍被其他排列引用，暂不允许编辑或删除');
            }
        }
        return source;
    }

    function current(session) {
        return !disposed && getManager() === session.pm && getPreset() === session.preset && getModel() === session.model && session.pm.activeCharacter === session.character && session.pm.serviceSettings === session.settings && session.settings.prompts === session.prompts;
    }

    async function mutate(session, item, values) {
        let source;
        let index;
        let previous;
        let written = null;
        let storageChanged = false;
        let changed = false;
        let submitted = false;
        let locked = false;
        const deleting = values === null;

        try {
            source = validateItem(session, item, true);
            index = session.prompts.indexOf(source);
            if (index < 0 || Object.isFrozen(session.prompts)) throw new Error('提示词原件不可修改');

            if (deleting) {
                if (typeof session.pm.isPromptDeletionAllowed !== 'function' || session.pm.isPromptDeletionAllowed(source) !== true) {
                    throw new Error('酒馆不允许删除此提示词');
                }
                if (!window.confirm(`永久删除「${item.name}」？\n\n将删除提示词原件，无法通过重新链接恢复。收藏库不受影响。`)) return;
                source = validateItem(session, item, true);
                if (session.prompts[index] !== source || session.pm.isPromptDeletionAllowed(source) !== true) throw new Error('删除条件已经变化');

                const data = JSON.parse(session.storage || '{}');
                if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('个人分组记录异常');
                const record = data['preset:' + encodeURIComponent(session.preset)];
                if (record?.assignments != null) {
                    if (typeof record.assignments !== 'object' || Array.isArray(record.assignments)) throw new Error('个人分组归属异常');
                    if (Object.prototype.hasOwnProperty.call(record.assignments, 'p:' + item.id)) {
                        delete record.assignments['p:' + item.id];
                        written = JSON.stringify(data);
                    }
                }
            } else {
                if (Object.isFrozen(source)) throw new Error('此提示词不可编辑');
                previous = Object.getOwnPropertyDescriptors(source);
            }

            check(session);
            saving = true;
            locked = true;
            setInsertionBusy(true);
            verify(session);

            if (deleting) {
                if (written !== null) {
                    localStorage.setItem(PERSONAL_KEY, written);
                    storageChanged = true;
                }
                session.prompts.splice(index, 1);
                changed = true;
                if (session.prompts.some(entry => entry?.identifier === item.id)) throw new Error('原件删除校验失败');
            } else {
                changed = true;
                Object.assign(source, values);
                if (session.pm.getPromptById(item.id) !== source || source.name !== values.name || source.content !== values.content || source.role !== values.role) throw new Error('修改校验失败');
            }

            if (!current(session)) throw new Error('预设已经变化');
            const pending = session.pm.saveServiceSettings();
            submitted = true;
            closePanel();
            const confirmed = await Promise.race([
                Promise.resolve(pending).then(value => value !== false),
                new Promise(resolve => window.setTimeout(() => resolve(false), 6000))
            ]);
            if (!current(session)) return;
            await session.pm.render(false);
            notify(confirmed ? (deleting ? '已删除提示词原件' : '提示词修改已提交') : '已提交操作，请核对酒馆保存结果');
        } catch (error) {
            if (!submitted && locked) {
                try {
                    if (changed && session.settings.prompts === session.prompts) {
                        if (deleting) {
                            if (!session.prompts.some(entry => entry?.identifier === item.id)) session.prompts.splice(index, 0, source);
                        } else if (previous) {
                            for (const key of ['name', 'content', 'role']) {
                                if (previous[key]) Object.defineProperty(source, key, previous[key]);
                                else delete source[key];
                            }
                        }
                    }
                    if (storageChanged && localStorage.getItem(PERSONAL_KEY) === written) {
                        if (session.storage === null) localStorage.removeItem(PERSONAL_KEY);
                        else localStorage.setItem(PERSONAL_KEY, session.storage);
                    }
                } catch {
                    notify('恢复失败，请核对预设备份');
                }
            }
            notify(submitted ? '操作已提交，但未能确认保存结果，请核对预设' : error.message);
        } finally {
            if (locked) {
                saving = false;
                if (!disposed) {
                    setInsertionBusy(false);
                    if (getManager() === session.pm && getPreset() === session.preset) refresh();
                }
            }
        }
    }

    function edit(session, item, body) {
        try {
            const source = validateItem(session, item, true);
            const sheet = body.closest('.fl-sheet');
            if (!sheet || sheet.querySelector('.fe-editor')) return;
            const editor = create('div', 'fl-sheet-body fe-editor');
            const title = sheet.querySelector('.fl-sheet-header strong');
            const originalTitle = title?.textContent;
            const scroll = body.scrollTop;
            body.hidden = true;
            if (title) title.textContent = '编辑已有提示词';
            sheet.appendChild(editor);

            const name = field(editor, '提示词名称', source.name || '');
            const roles = [
                { value: 'system', label: 'System' },
                { value: 'user', label: 'User' },
                { value: 'assistant', label: 'Assistant' }
            ];
            const oldRole = String(source.role || 'system');
            if (!roles.some(entry => entry.value === oldRole)) roles.push({ value: oldRole, label: oldRole });
            const role = selectField(editor, '角色类型', roles, oldRole);
            const content = field(editor, '提示词正文', String(source.content ?? ''), true);
            editor.appendChild(create('div', 'fi-hint', '仅修改提示词原件的名称、角色与正文，保留原注入设置。'));

            const actions = create('div', 'fl-footer');
            const back = button('fl-cancel', '返回');
            const save = button('fl-save', '保存修改');
            back.addEventListener('click', () => {
                editor.remove();
                body.hidden = false;
                body.scrollTop = scroll;
                if (title) title.textContent = originalTitle;
            });
            save.addEventListener('click', async () => {
                if (!name.value.trim() || !content.value.trim()) {
                    notify('请填写名称和正文');
                    return;
                }
                save.disabled = true;
                try {
                    await mutate(session, item, { name: name.value.trim(), role: role.value, content: content.value });
                } finally {
                    if (save.isConnected) save.disabled = false;
                }
            });
            actions.append(back, save);
            editor.appendChild(actions);
        } catch (error) {
            notify(error.message);
        }
    }

    function open() {
        try {
            const session = context();
            check(session);
            const originals = records(session);
            const items = originals.filter(item => item.selectable);
            const body = openPanel('已有提示词');
            body.classList.add('fi-body', 'fe-body');
            const selected = new Set();
            let mode = 'available';
            const tabs = create('div', 'fe-source-tabs');
            const normalTab = button('fe-source-tab', `可链接 ${items.length}`);
            const allTab = button('fe-source-tab', `全部原件 ${originals.length}`);
            const blocked = originals.filter(item => !item.attached && !item.selectable);
            const blockedTab = button('fe-source-tab', `受限 ${blocked.length}`);
            tabs.append(normalTab, allTab, blockedTab);
            const search = create('input', 'fi-search');
            search.type = 'search';
            search.placeholder = '搜索名称、正文或条目标识';
            search.setAttribute('aria-label', '搜索已有提示词');
            const tools = create('div', 'fi-tools');
            const amount = create('span', 'fi-amount');
            const all = button('fi-text-button', '全选');
            const clear = button('fi-text-button', '清空');
            tools.append(amount, all, clear);
            const list = create('div', 'fi-collection-list fe-list');
            body.append(tabs, search, tools, list);

            const inspection = create('div', 'fe-inspection');
            inspection.hidden = true;
            body.appendChild(inspection);

            const location = mountLocation(body, session, { type: 'end' });
            const state = selectField(body, '链接后的状态', [
                { value: 'original', label: '按原件状态（无记录时开启）' },
                { value: 'on', label: '全部开启' },
                { value: 'off', label: '全部关闭' }
            ], 'original');

            const explanation = create('div', 'fi-hint', '重新链接使用提示词原件，不创建副本。');
            body.appendChild(explanation);

            function matches(item) {
                const word = search.value.trim().toLowerCase();
                return item.name.toLowerCase().includes(word) ||
                    String(item.source?.content ?? '').toLowerCase().includes(word) ||
                    String(item.id ?? '').toLowerCase().includes(word);
            }

            function update() {
                const inspectMode = mode !== 'available';
                const pool = mode === 'all' ? originals : mode === 'blocked' ? blocked : items;
                const found = pool.filter(matches).length;
                amount.textContent = inspectMode
                    ? `找到 ${found} 条 · 仅查看`
                    : `已选 ${selected.size} · 可链接 ${items.length}`;
                all.hidden = inspectMode;
                clear.hidden = inspectMode;
                normalTab.setAttribute('aria-pressed', String(mode === 'available'));
                allTab.setAttribute('aria-pressed', String(mode === 'all'));
                blockedTab.setAttribute('aria-pressed', String(mode === 'blocked'));
                location.location.hidden = inspectMode;
                if (inspectMode) {
                    location.hint.hidden = true;
                } else {
                    location.hint.hidden = !location.hint.textContent;
                }
                state.parentElement.hidden = inspectMode;
                explanation.textContent = inspectMode
                    ? '点击条目查看原件状态。此模式不会修改任何数据。'
                    : '重新链接使用提示词原件，不创建副本。';
                const actions = body.querySelector('.fl-footer');
                if (actions) actions.hidden = inspectMode;
                const save = body.querySelector('.fl-save');
                if (save) {
                    save.disabled = mode !== 'available' || !selected.size || saving || isBusy();
                    save.textContent = selected.size ? `链接 ${selected.size} 条` : '确认链接';
                }
            }

            function inspectItem(item) {
                inspection.replaceChildren();
                inspection.hidden = false;

                const head = create('div', 'fe-info-head');
                const close = button('fe-info-close', '关闭');
                close.addEventListener('click', () => {
                    inspection.hidden = true;
                    inspection.replaceChildren();
                });
                head.append(create('strong', '', item.name), close);
                inspection.appendChild(head);

                const details = [
                    ['当前状态', item.status],
                    ['条目标识', String(item.id || '缺失')],
                    ['原件序号', String(item.index + 1)],
                    ['是否可链接', item.selectable ? '可以' : '不可以'],
                    ['限制原因', item.reasons.length ? item.reasons.join('、') : item.attached ? '已经在当前排列中' : '无'],
                    ['正文长度', String(String(item.source?.content ?? '').length) + ' 字符']
                ];

                const duplicateNames = originals.filter(entry => entry.name === item.name).length;
                if (duplicateNames > 1) details.push(['同名原件', `${duplicateNames} 条，请核对标识`]);

                for (const [label, value] of details) {
                    const line = create('div', 'fe-info-line');
                    line.append(create('span', '', label), create('span', '', value));
                    inspection.appendChild(line);
                }

                const text = String(item.source?.content ?? '').trim();
                if (text) {
                    const preview = create('details', 'fe-info-preview');
                    preview.append(
                        create('summary', '', '查看正文开头'),
                        create('div', '', text.slice(0, 180) + (text.length > 180 ? '…' : ''))
                    );
                    inspection.appendChild(preview);
                }

                inspection.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            }

            function inspectionRow(item) {
                const row = button('fe-source-row', item.name);
                row.replaceChildren();
                const main = create('span', 'fe-source-main');
                main.append(
                    create('span', 'fe-source-name', item.name),
                    create('span', 'fe-source-status', item.status)
                );
                const badge = create('span', 'fe-source-badge', item.attached ? '已链接' : item.selectable ? '可链接' : '受限');
                row.append(main, badge, create('span', 'fa-solid fa-chevron-right'));
                row.addEventListener('click', () => inspectItem(item));
                return row;
            }

            function changeMode(next) {
                mode = next;
                inspection.hidden = true;
                inspection.replaceChildren();
                render();
            }

            normalTab.addEventListener('click', () => changeMode('available'));
            allTab.addEventListener('click', () => changeMode('all'));
            blockedTab.addEventListener('click', () => changeMode('blocked'));

            function render(keep = false) {
                const top = keep ? list.scrollTop : 0;
                list.replaceChildren();
                const pool = mode === 'all' ? originals : mode === 'blocked' ? blocked : items;
                const visible = pool.filter(matches);

                if (mode !== 'available') {
                    for (const item of visible) list.appendChild(inspectionRow(item));
                    if (!visible.length) {
                        list.appendChild(create('div', 'fi-empty', search.value.trim() ? '没有找到相关原件' : mode === 'blocked' ? '暂无受限的未链接原件' : '暂无提示词原件'));
                    }
                    list.scrollTop = top;
                    update();
                    return;
                }

                for (const item of visible) {
                    const row = create('div', 'fe-row');
                    const select = button('fi-row', item.name);
                    select.replaceChildren();
                    select.setAttribute('aria-pressed', String(selected.has(item.id)));
                    const check = create('span', 'fi-check');
                    check.appendChild(create('span', 'fa-solid fa-check'));
                    select.append(check, create('span', 'fi-item-name', item.name));
                    select.addEventListener('click', () => {
                        if (selected.has(item.id)) selected.delete(item.id);
                        else selected.add(item.id);
                        select.setAttribute('aria-pressed', String(selected.has(item.id)));
                        update();
                    });
                    const pencil = button('fe-action', '编辑：' + item.name, 'fa-pencil');
                    pencil.addEventListener('click', () => edit(session, item, body));
                    const remove = button('fe-action fe-danger', '永久删除：' + item.name, 'fa-trash-can');
                    remove.addEventListener('click', async () => {
                        remove.disabled = true;
                        try {
                            await mutate(session, item, null);
                        } finally {
                            if (remove.isConnected) remove.disabled = false;
                        }
                    });
                    row.append(select, pencil, remove);
                    list.appendChild(row);
                }
                if (!visible.length) list.appendChild(create('div', 'fi-empty', items.length ? '没有找到相关提示词' : '暂无可重新链接的普通提示词'));
                list.scrollTop = top;
                update();
            }

            all.addEventListener('click', () => {
                for (const item of items.filter(matches)) selected.add(item.id);
                render(true);
            });
            clear.addEventListener('click', () => {
                selected.clear();
                render(true);
            });
            search.addEventListener('input', () => {
                inspection.hidden = true;
                inspection.replaceChildren();
                render();
            });

            footer(body, '确认链接', async () => {
                if (disposed || saving || isBusy() || mode !== 'available' || !selected.size) return;
                const save = body.querySelector('.fl-save');
                save.disabled = true;
                save.textContent = '正在链接';
                try {
                    check(session);
                    const chosen = [...selected].map(id => items.find(item => item.id === id));
                    for (const item of chosen) validateItem(session, item);
                    await link(session, chosen, location.target, state.value);
                } catch (error) {
                    notify(error.message);
                } finally {
                    if (body.isConnected) update();
                }
            });
            render();
        } catch (error) {
            notify(error.message);
        }
    }

    return {
        open,
        dispose() { disposed = true; }
    };
}
