import {
    createInsertion
} from './insertion.js?bubble=1';

const KEY = 'ruru_folio_library_v1';

function create(tag, cls, text) {
    const node = document.createElement(tag);

    if (cls) node.className = cls;

    if (text !== undefined) {
        node.textContent = text;
    }

    return node;
}

function icon(name, regular = false) {
    const node = create(
        'span',
        `${regular ? 'fa-regular' : 'fa-solid'} ${name}`
    );

    node.setAttribute('aria-hidden', 'true');

    return node;
}

function button(cls, symbol, label) {
    const node = create('button', cls);

    node.type = 'button';
    node.title = label;

    node.setAttribute('aria-label', label);

    if (symbol) {
        node.appendChild(icon(symbol));
    } else {
        node.textContent = label;
    }

    return node;
}

function uid() {
    if (typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }

    const values = new Uint32Array(4);

    crypto.getRandomValues(values);

    return [...values].join('-');
}

function copy(value) {
    return JSON.parse(JSON.stringify(value));
}

function validate(data) {
    if (
        !data ||
        !Array.isArray(data.items) ||
        !Array.isArray(data.groups)
    ) {
        throw new Error('收藏库数据格式异常');
    }

    const groups = new Set();
    const items = new Set();

    for (const group of data.groups) {
        if (
            !group ||
            typeof group.id !== 'string' ||
            !group.id ||
            typeof group.name !== 'string' ||
            !group.name.trim() ||
            groups.has(group.id)
        ) {
            throw new Error('收藏分组数据异常');
        }

        groups.add(group.id);
    }

    for (const item of data.items) {
        if (
            !item ||
            typeof item.id !== 'string' ||
            !item.id ||
            items.has(item.id) ||
            typeof item.name !== 'string' ||
            !item.name.trim() ||
            !item.prompt ||
            typeof item.prompt !== 'object' ||
            typeof item.prompt.content !== 'string' ||
            (
                item.group !== null &&
                !groups.has(item.group)
            )
        ) {
            throw new Error('收藏条目数据异常');
        }

        items.add(item.id);
    }

    return data;
}

function read() {
    const raw = localStorage.getItem(KEY);

    if (raw === null) {
        return {
            items: [],
            groups: []
        };
    }

    return validate(JSON.parse(raw));
}

export function createLibrary(options) {
    const {
        host,
        itemsArea,
        getManager,
        getPreset,
        getModel,
        isBusy,
        notify
    } = options;

    let disposed = false;
    let expanded = false;
    let panel = null;
    let keyword = '';

    const folded = new Set();

    const stylesheet = create('link');

    stylesheet.rel = 'stylesheet';

    stylesheet.href = new URL(
        './library.css?layout=drawer-1',
        import.meta.url
    ).href;

    document.head.appendChild(stylesheet);

    const root = create(
        'section',
        'folio-library'
    );

    const header = create(
        'div',
        'fl-header'
    );

    const heading = button(
        'fl-heading',
        null,
        '我的收藏库'
    );

    heading.replaceChildren();

    const arrow = icon('fa-chevron-right');

    const title = create(
        'span',
        'fl-title',
        '我的收藏库'
    );

    const count = create(
        'span',
        'fl-count'
    );

    heading.append(
        icon('fa-bookmark', true),
        title,
        count,
        arrow
    );

    const searchButton = button(
        'fl-icon',
        'fa-magnifying-glass',
        '搜索收藏'
    );

    const plus = button(
        'fl-icon',
        'fa-plus',
        '新建收藏'
    );

    const more = button(
        'fl-icon',
        'fa-ellipsis',
        '收藏库管理'
    );

    const actions = create('div', 'fl-drawer-actions');
    actions.hidden = true;

    function drawerAction(control, label, path) {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '1.6');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        svg.setAttribute('aria-hidden', 'true');
        const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        shape.setAttribute('d', path);
        svg.appendChild(shape);
        control.classList.add('fl-drawer-action');
        control.setAttribute('aria-label', label);
        control.title = label;
        control.replaceChildren(svg, create('span', '', label));
        actions.appendChild(control);
    }

    drawerAction(searchButton, '搜索收藏', 'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0ZM15.5 15.5 21 21');
    drawerAction(plus, '添加收藏', 'M12 4v16M4 12h16');
    drawerAction(more, '管理', 'M5 12h.2M12 12h.2M19 12h.2');
    more.querySelector('svg').setAttribute('stroke-width', '3');
    header.appendChild(heading);

    const searchBox = create(
        'div',
        'fl-search'
    );

    const search = create('input');

    search.type = 'search';
    search.placeholder = '搜索收藏名称或正文';

    const searchClose = button(
        'fl-icon',
        'fa-xmark',
        '关闭搜索'
    );

    searchBox.append(
        icon('fa-magnifying-glass'),
        search,
        searchClose
    );

    searchBox.hidden = true;

    const list = create(
        'div',
        'fl-list'
    );

    root.append(header, actions, searchBox, list);

    itemsArea.before(root);

const insertion = createInsertion({
    ...options,
    readLibrary: read,
    commitLibrary: commit,
    openPanel,
    closePanel: close,
    field,
    selectField,
    footer
});


    function close() {
        panel?.remove();
        panel = null;
    }

    function commit(change, expected = undefined) {
        try {
            if (disposed) return false;

            if (
                expected !== undefined &&
                localStorage.getItem(KEY) !== expected
            ) {
                throw new Error('收藏库已变化，请重新打开编辑');
            }

            const data = read();

            change(data);

            validate(data);

            localStorage.setItem(
                KEY,
                JSON.stringify(data)
            );

            close();
            render();

            return true;

        } catch (error) {
            notify(error.message);
            return false;
        }
    }

    function openPanel(label) {
        close();

        panel = create(
            'div',
            'fl-overlay'
        );

        const overlay = panel;

        const sheet = create(
            'section',
            'fl-sheet'
        );

        sheet.setAttribute('role', 'dialog');

        sheet.setAttribute(
            'aria-label',
            label
        );

        const grip = create(
            'div',
            'fl-grip'
        );

        const top = create(
            'div',
            'fl-sheet-header'
        );

        const dismiss = button(
            'fl-icon',
            'fa-xmark',
            '关闭'
        );

        dismiss.addEventListener('click', close);

        top.append(
            create('strong', '', label),
            dismiss
        );

        const body = create(
            'div',
            'fl-sheet-body'
        );

        sheet.append(grip, top, body);

        overlay.appendChild(sheet);

        host.appendChild(overlay);

        for (const type of [
            'pointerdown',
            'pointerup',
            'mousedown',
            'mouseup',
            'touchstart',
            'touchend',
            'click'
        ]) {
            overlay.addEventListener(type, event => {
                event.stopPropagation();
            });
        }

        overlay.addEventListener('click', event => {
            if (event.target === overlay) close();
        });

        return body;
    }

    function option(body, label, symbol, action) {
        const node = button(
            'fl-option',
            symbol,
            label
        );

        node.appendChild(
            create('span', '', label)
        );

        node.addEventListener('click', action);

        body.appendChild(node);

        return node;
    }

    function field(body, label, value, area = false) {
        const wrapper = create(
            'label',
            'fl-field'
        );

        const input = create(
            area ? 'textarea' : 'input'
        );

        if (!area) {
            input.type = 'text';
            input.maxLength = 160;
        }

        input.value = value || '';

        wrapper.append(
            create('span', '', label),
            input
        );

        body.appendChild(wrapper);

        return input;
    }

    function selectField(body, label, options, value) {
        const wrapper = create(
            'label',
            'fl-field'
        );

        const select = create('select');

        for (const item of options) {
            const node = create(
                'option',
                '',
                item.label
            );

            node.value = item.value;

            select.appendChild(node);
        }

        select.value = value || '';

        wrapper.append(
            create('span', '', label),
            select
        );

        body.appendChild(wrapper);

        return select;
    }

    function footer(body, label, action) {
        const bottom = create(
            'div',
            'fl-footer'
        );

        const cancel = button(
            'fl-cancel',
            null,
            '取消'
        );

        const save = button(
            'fl-save',
            null,
            label
        );

        cancel.addEventListener('click', close);

        save.addEventListener('click', action);

        bottom.append(cancel, save);

        body.appendChild(bottom);
    }

    function confirmAction(label, text, action) {
        const body = openPanel(label);

        body.appendChild(
            create('div', 'fl-notice', text)
        );

        footer(body, '确认', action);
    }

    function editGroup(group = null) {
        const expected = localStorage.getItem(KEY);

        const body = openPanel(
            group ? '重命名收藏分组' : '新建收藏分组'
        );

        const name = field(
            body,
            '分组名称',
            group?.name || ''
        );

        name.placeholder = '输入分组名称';

        footer(body, '保存', () => {
            const value = name.value.trim();

            if (!value) {
                notify('请输入分组名称');
                return;
            }

            commit(data => {
                if (
                    data.groups.some(item =>
                        item.name === value &&
                        item.id !== group?.id
                    )
                ) {
                    throw new Error('已经存在同名分组');
                }

                if (group) {
                    const original = data.groups.find(
                        item => item.id === group.id
                    );

                    if (!original) {
                        throw new Error('分组不存在');
                    }

                    original.name = value;
                } else {
                    data.groups.push({
                        id: uid(),
                        name: value
                    });
                }

                expanded = true;
            }, expected);
        });
    }

    function editItem(item = null, source = null) {
        let data;
        let expected;

        try {
            expected = localStorage.getItem(KEY);
            data = read();
        } catch (error) {
            notify(error.message);
            return;
        }

        const original = item
            ? copy(item)
            : source
                ? copy(source)
                : {
                    name: '',
                    group: null,
                    enabled: true,
                    sourcePreset: '',
                    sourceId: '',
                    prompt: {
                        name: '',
                        content: '',
                        role: 'system'
                    }
                };

        const body = openPanel(
            item
                ? '编辑收藏'
                : source
                    ? '收藏提示词'
                    : '新建收藏'
        );

        const name = field(
            body,
            '收藏名称',
            original.name
        );

        name.placeholder = '输入提示词名称';

        const group = selectField(
            body,
            '收藏位置',
            [
                {
                    value: '',
                    label: '独立收藏'
                },
                ...data.groups.map(item => ({
                    value: item.id,
                    label: item.name
                }))
            ],
            original.group
        );

        const roles = [
            { value: 'system', label: 'System' },
            { value: 'user', label: 'User' },
            { value: 'assistant', label: 'Assistant' }
        ];

        const originalRole =
            original.prompt.role || 'system';

        if (!roles.some(item => item.value === originalRole)) {
            roles.push({
                value: originalRole,
                label: originalRole
            });
        }

        const role = selectField(
            body,
            '角色类型',
            roles,
            originalRole
        );

        const content = field(
            body,
            '提示词正文',
            original.prompt.content,
            true
        );

        content.placeholder = '输入提示词内容';

        const enabled = selectField(
            body,
            '插入后的默认状态',
            [
                { value: 'on', label: '开启' },
                { value: 'off', label: '关闭' }
            ],
            original.enabled === false ? 'off' : 'on'
        );

        if (original.sourcePreset) {
            body.appendChild(
                create(
                    'div',
                    'fl-notice',
                    `收藏来源：${original.sourcePreset}`
                )
            );
        }

        footer(
            body,
            item ? '保存修改' : '确认收藏',
            () => {
                const value = name.value.trim();

                if (!value || !content.value.trim()) {
                    notify('请填写名称和提示词正文');
                    return;
                }

                const success = commit(latest => {
                    const record = {
                        ...original,
                        id: item?.id || uid(),
                        name: value,
                        group: group.value || null,
                        enabled: enabled.value === 'on',
                        updatedAt: Date.now(),
                        createdAt:
                            original.createdAt || Date.now(),
                        prompt: {
                            ...original.prompt,
                            name: value,
                            role: role.value,
                            content: content.value
                        }
                    };

                    if (item) {
                        const index = latest.items.findIndex(
                            entry => entry.id === item.id
                        );

                        if (index < 0) {
                            throw new Error('收藏已经不存在');
                        }

                        latest.items[index] = record;
                    } else {
                        const duplicate = latest.items.some(
                            entry =>
                                entry.name === record.name &&
                                entry.prompt.content ===
                                    record.prompt.content &&
                                entry.prompt.role ===
                                    record.prompt.role &&
                                entry.group === record.group
                        );

                        if (duplicate) {
                            throw new Error('该位置已存在相同收藏');
                        }

                        latest.items.push(record);
                    }
                }, expected);

                if (success) {
                    if (!item) options.bubbleReact?.('favorite');
                    notify(item ? '收藏已更新' : '已加入收藏库');
                }
            }
        );
    }

    function capture(prompt) {
        try {
            const model = getModel();

            if (
                disposed ||
                isBusy() ||
                !model ||
                model.preset !== getPreset()
            ) {
                throw new Error('请等待预设同步完成');
            }

            const exists = model.items.some(item =>
                item.type === 'prompt'
                    ? item.prompt === prompt
                    : item.group.children.includes(prompt)
            );

            if (!exists) {
                throw new Error('当前条目已经变化');
            }

            const source = getManager()
                ?.getPromptById(prompt.id);

            if (
                !source ||
                source.marker ||
                typeof source.content !== 'string' ||
                !source.content.trim()
            ) {
                throw new Error('该条目没有可收藏的固定正文');
            }

            const snapshot = copy(source);

            delete snapshot.identifier;

            editItem(null, {
                name: prompt.name,
                enabled: prompt.enabled,
                group: null,
                sourcePreset: model.preset,
                sourceId: prompt.id,
                prompt: snapshot
            });

        } catch (error) {
            notify(error.message);
        }
    }

    async function copyText(item) {
        try {
            await navigator.clipboard.writeText(
                item.prompt.content
            );

            close();
            notify('提示词已复制');

        } catch {
            const body = openPanel('复制提示词');

            const area = field(
                body,
                item.name,
                item.prompt.content,
                true
            );

            area.readOnly = true;
            area.focus();
            area.select();
        }
    }

    function itemMenu(item) {
        const body = openPanel(item.name);

        option(
            body,
            '编辑收藏',
            'fa-pencil',
            () => editItem(item)
        );

        option(
            body,
            '复制提示词',
            'fa-copy',
            () => void copyText(item)
        );

        option(
            body,
            '移动至收藏分组',
            'fa-folder-open',
            () => {
                const data = read();

                const target = openPanel('移动收藏');

                const choices = [
                    { id: null, name: '独立收藏' },
                    ...data.groups
                ];

                for (const group of choices) {
                    option(
                        target,
                        group.name,
                        group.id === item.group
                            ? 'fa-check'
                            : 'fa-folder',
                        () => commit(latest => {
                            const record = latest.items.find(
                                entry => entry.id === item.id
                            );

                            if (!record) {
                                throw new Error('收藏不存在');
                            }

                            record.group = group.id;
                        })
                    );
                }
            }
        );

        option(
            body,
            '删除收藏',
            'fa-trash-can',
            () => confirmAction(
                '删除收藏',
                `确定删除「${item.name}」？不会删除已有预设中的条目。`,
                () => commit(data => {
                    data.items = data.items.filter(
                        entry => entry.id !== item.id
                    );
                })
            )
        ).classList.add('fl-danger');
    }

    function groupMenu(group) {
        const body = openPanel(group.name);

        option(
            body,
            '重命名分组',
            'fa-pencil',
            () => editGroup(group)
        );

        option(
            body,
            '在此组新建收藏',
            'fa-plus',
            () => editItem(null, {
                name: '',
                enabled: true,
                group: group.id,
                prompt: {
                    role: 'system',
                    content: ''
                }
            })
        );

        option(
            body,
            '解散收藏分组',
            'fa-link-slash',
            () => confirmAction(
                '解散收藏分组',
                '保留全部收藏，成员将恢复为独立收藏。',
                () => commit(data => {
                    data.groups = data.groups.filter(
                        item => item.id !== group.id
                    );

                    for (const item of data.items) {
                        if (item.group === group.id) {
                            item.group = null;
                        }
                    }
                })
            )
        ).classList.add('fl-danger');
    }

    function itemRow(item, member = false) {
        const row = create(
            'div',
            'fl-row' + (member ? ' fl-member' : '')
        );

        const name = button(
            'fl-item-name',
            null,
            item.name
        );

        const edit = button(
            'fl-icon',
            'fa-pencil',
            '编辑收藏'
        );

        const menu = button(
            'fl-icon',
            'fa-ellipsis',
            '更多操作'
        );

        name.addEventListener(
            'click',
            () => editItem(item)
        );

        edit.addEventListener(
            'click',
            () => editItem(item)
        );

        menu.addEventListener(
            'click',
            () => itemMenu(item)
        );

        const insert = button(
    'fl-icon fl-insert',
    'fa-plus',
    '插入到预设'
);

insert.addEventListener('click', () => {
    insertion.insertItem(item);
});

row.append(name, edit, menu, insert);


        return row;
    }

    function render() {
        if (disposed) return;

        let data;

        try {
            data = read();
        } catch (error) {
            count.textContent = '［读取异常］';
            list.replaceChildren();
            notify(error.message);
            return;
        }

        count.textContent = `[${data.items.length}]`;

        heading.setAttribute(
            'aria-expanded',
            String(expanded)
        );

        arrow.classList.toggle(
            'fl-open',
            expanded
        );

        list.hidden = !expanded;
        actions.hidden = !expanded;
        root.classList.toggle('fl-expanded', expanded);
        if (!expanded) searchBox.hidden = true;

        list.replaceChildren();

        if (!expanded) return;

        const word = keyword.trim().toLowerCase();

        function matches(item) {
            return (
                item.name.toLowerCase().includes(word) ||
                item.prompt.content
                    .toLowerCase()
                    .includes(word)
            );
        }

        for (const group of data.groups) {
            const children = data.items.filter(
                item => item.group === group.id
            );

            const groupMatch = group.name
                .toLowerCase()
                .includes(word);

            const shown = word && !groupMatch
                ? children.filter(matches)
                : children;

            if (word && !groupMatch && !shown.length) {
                continue;
            }

            const row = create(
                'div',
                'fl-group-row'
            );

            const label = button(
                'fl-group-label',
                null,
                group.name
            );

            label.replaceChildren();

            const chevron = icon('fa-chevron-right');

            const opened = Boolean(word) ||
                !folded.has(group.id);

            chevron.classList.toggle(
                'fl-open',
                opened
            );

            label.setAttribute(
                'aria-expanded',
                String(opened)
            );

            label.append(
                chevron,
                create('span', 'fl-group-name', group.name),
                create(
                    'span',
                    'fl-count',
                    `［${children.length}］`
                )
            );

            label.addEventListener('click', () => {
                if (folded.has(group.id)) {
                    folded.delete(group.id);
                } else {
                    folded.add(group.id);
                }

                render();
            });

            const menu = button(
                'fl-icon',
                'fa-ellipsis',
                '管理收藏分组'
            );

            menu.addEventListener(
                'click',
                () => groupMenu(group)
            );

            const insert = button(
    'fl-icon fl-insert',
    'fa-plus',
    '插入整个收藏分组'
);

insert.addEventListener('click', () => {
    insertion.insertGroup(group);
});

row.append(label, menu, insert);


            list.appendChild(row);

            if (opened) {
                for (const item of shown) {
                    list.appendChild(
                        itemRow(item, true)
                    );
                }
            }
        }

        for (const item of data.items) {
            if (!item.group && matches(item)) {
                list.appendChild(itemRow(item));
            }
        }

        if (!list.childElementCount) {
            list.appendChild(
                create(
                    'div',
                    'fl-empty',
                    word
                        ? '没有找到相关收藏'
                        : '还没有收藏的提示词'
                )
            );
        }
    }

    function exportLibrary() {
        try {
            const data = read();

            const backup = {
                format: 'folio-library',
                schema: 1,
                date: new Date().toISOString(),
                data
            };

            const blob = new Blob(
                [JSON.stringify(backup, null, 2)],
                { type: 'application/json' }
            );

            const url = URL.createObjectURL(blob);

            const link = create('a');

            link.href = url;

            link.download =
                `Folio-收藏库-${Date.now()}.json`;

            document.body.appendChild(link);

            link.click();
            link.remove();

            window.setTimeout(
                () => URL.revokeObjectURL(url),
                30000
            );

            close();

        } catch (error) {
            notify(error.message);
        }
    }

    function importLibrary() {
        const input = create('input');

        input.type = 'file';
        input.accept = '.json,application/json';

        input.addEventListener('change', async () => {
            const file = input.files?.[0];

            if (!file) return;

            try {
                if (file.size > 10 * 1024 * 1024) {
                    throw new Error('文件过大');
                }

                const backup = JSON.parse(
                    await file.text()
                );

                if (
                    backup?.format !== 'folio-library' ||
                    backup?.schema !== 1
                ) {
                    throw new Error('不是 Folio 收藏库备份');
                }

                const imported = validate(backup.data);

                if (disposed) return;

                confirmAction(
                    '合并收藏库',
                    `备份包含 ${imported.items.length} 条收藏和 ${imported.groups.length} 个分组。保留现有收藏，跳过相同记录。`,
                    () => {
                        let added = 0;

                        const success = commit(data => {
                            const groupMap = new Map();

                            for (const group of imported.groups) {
                                let existing = data.groups.find(
                                    item => item.name === group.name
                                );

                                if (!existing) {
                                    existing = {
                                        id: uid(),
                                        name: group.name
                                    };

                                    data.groups.push(existing);
                                }

                                groupMap.set(
                                    group.id,
                                    existing.id
                                );
                            }

                            for (const item of imported.items) {
                                const group = item.group
                                    ? groupMap.get(item.group)
                                    : null;

                                const duplicate = data.items.some(
                                    entry =>
                                        entry.name === item.name &&
                                        entry.group === group &&
                                        entry.prompt.content ===
                                            item.prompt.content &&
                                        entry.prompt.role ===
                                            item.prompt.role
                                );

                                if (duplicate) continue;

                                data.items.push({
                                    ...copy(item),
                                    id: uid(),
                                    group
                                });

                                added++;
                            }
                        });

                        if (success) {
                            notify(`已导入 ${added} 条收藏`);
                        }
                    }
                );

            } catch (error) {
                notify(error.message);
            }
        });

        input.click();
    }

    function libraryMenu() {
    const body = openPanel('收藏库管理');


        option(
            body,
            '新建收藏',
            'fa-plus',
            () => editItem()
        );

        option(
            body,
            '新建收藏分组',
            'fa-folder-plus',
            () => editGroup()
        );

        option(
            body,
            '展开全部分组',
            'fa-angles-down',
            () => {
                folded.clear();
                expanded = true;
                close();
                render();
            }
        );

        option(
            body,
            '折叠全部分组',
            'fa-angles-up',
            () => {
                for (const group of read().groups) {
                    folded.add(group.id);
                }

                close();
                render();
            }
        );

        option(
            body,
            '导出收藏库',
            'fa-file-export',
            exportLibrary
        );

        option(
            body,
            '导入收藏库',
            'fa-file-import',
            importLibrary
        );
    }

    heading.addEventListener('click', () => {
        expanded = !expanded;

        if (!expanded) {
            searchBox.hidden = true;
            search.value = '';
            keyword = '';
        }

        render();
    });

    plus.addEventListener(
        'click',
        () => editItem()
    );

    more.addEventListener('click', libraryMenu);

    searchButton.addEventListener('click', () => {
        expanded = true;
        searchBox.hidden = false;

        render();

        search.focus({
            preventScroll: true
        });
    });

    search.addEventListener('input', () => {
        keyword = search.value;
        render();
    });

    searchClose.addEventListener('click', () => {
        search.value = '';
        keyword = '';
        searchBox.hidden = true;

        render();
    });

    function onStorage(event) {
        if (event.key === KEY) {
            render();
        }
    }

    window.addEventListener('storage', onStorage);

    function dispose() {
        disposed = true;

        close();

        window.removeEventListener(
            'storage',
            onStorage
        );

        insertion.dispose();

stylesheet.remove();
root.remove();

    }

    render();

return {
    capture,
    close,
    dispose,

    openExisting() {
        insertion.openExisting();
    },

    createIndependent() {
        insertion.createIndependent();
    },

    insertFromLibrary() {
        insertion.insertFromLibrary();
    },

    duplicatePrompt(prompt) {

        insertion.duplicatePrompt(prompt);
    },

    createAt(prompt, side) {
        insertion.newPrompt({
            type: side,
            id: prompt.id
        });
    },

    insertAt(prompt, side) {
        insertion.choose({
            type: side,
            id: prompt.id
        });
    }
};

}
