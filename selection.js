const KEY = 'ruru_folio_personal_v2';

function create(tag, cls, text) {
    const node = document.createElement(tag);

    if (cls) node.className = cls;

    if (text !== undefined) {
        node.textContent = text;
    }

    return node;
}

function icon(name) {
    const node = create(
        'span',
        'fa-solid ' + name
    );

    node.setAttribute('aria-hidden', 'true');

    return node;
}

function makeButton(cls, text) {
    const button = create('button', cls, text);

    button.type = 'button';

    return button;
}

function readStorage() {
    const raw = localStorage.getItem(KEY);

    const data = JSON.parse(raw || '{}');

    if (
        !data ||
        typeof data !== 'object' ||
        Array.isArray(data)
    ) {
        throw new Error('个人分组数据异常');
    }

    return { raw, data };
}

function presetKey(name) {
    return 'preset:' + encodeURIComponent(name);
}

function makeGroupId() {
    if (typeof crypto.randomUUID === 'function') {
        return 'personal:' + crypto.randomUUID();
    }

    const bytes = new Uint32Array(4);

    crypto.getRandomValues(bytes);

    return 'personal:' + [...bytes].join('-');
}

export function createSelection(options) {
    const {
        getPreset,
        getModel,
        isBusy,
        refresh,
        notify,
        toolbar,
        groupEnabled
    } = options;

    let active = null;
let disposed = false;
let scrollMemory = null;
let selectionMemory = null;


function rememberScroll() {
    const positions = [];

    let node = toolbar.parentElement;

    while (node) {
        if (
            node.scrollHeight > node.clientHeight &&
            node !== document.body &&
            node !== document.documentElement
        ) {
            positions.push({
                node,
                top: node.scrollTop
            });
        }

        node = node.parentElement;
    }

    return positions;
}

function restoreScroll(positions) {
    if (!positions) return;

    const apply = () => {
        for (const item of positions) {
            if (item.node.isConnected) {
                item.node.scrollTop = item.top;
            }
        }
    };

    apply();

    requestAnimationFrame(() => {
        requestAnimationFrame(apply);
    });
}


    const plus = makeButton(
        'folio-create-group'
    );

    plus.title = '新建分组';

    plus.setAttribute(
        'aria-label',
        '新建分组'
    );

    plus.appendChild(icon('fa-plus'));

    const fold = toolbar.querySelector(
        '.folio-fold-all'
    );

    if (fold) {
        fold.before(plus);
    } else {
        toolbar.appendChild(plus);
    }

    function close(restore = true) {
    if (!active) return;

    const current = active;

    active = null;

    current.dialog.remove();

    if (
        restore &&
        getPreset() === current.preset
    ) {
        restoreScroll(scrollMemory);
    }

    if (restore) {
    scrollMemory = null;
    selectionMemory = null;
}

}


    function open(mode = 'create', group = null) {
        if (disposed || isBusy()) return;

        const model = getModel();

        if (
            !model ||
            model.preset !== getPreset()
        ) {
            notify('请等待预设同步完成');
            return;
        }

        if (
            group &&
            !model.groups.includes(group)
        ) {
            notify('分组已经变化，请重新打开');
            return;
        }

        close(false);

if (!scrollMemory) {
    scrollMemory = rememberScroll();
}

const preset = model.preset;

        let snapshot;

        try {
            snapshot = readStorage();
        } catch (error) {
            notify(error.message);
            return;
        }

        const all = [];

        for (const item of model.items) {
            if (item.type === 'prompt') {
                all.push({
                    prompt: item.prompt,
                    owner: null
                });

                continue;
            }

            for (const prompt of item.group.children) {
                all.push({
                    prompt,
                    owner: item.group
                });
            }
        }

        const entries = mode === 'add'
            ? all.filter(item => item.owner !== group)
            : all;

        if (!entries.length) {
            notify('暂时没有可选择的条目');
            return;
        }

        const selected = new Set();

        if (mode === 'manage') {
            for (const prompt of group.children) {
                selected.add(prompt.id);
            }
        }

        const titles = {
            create: '新建分组',
            add: '添加成员',
            manage: '管理成员'
        };

        const saveLabels = {
            create: '创建分组',
            add: '添加到分组',
            manage: '保存修改'
        };

        let rangeMode = false;
        let anchor = null;
        let visible = entries;
        let saving = false;

        const dialog = create(
    'div',
    'folio-selection-dialog'
);

dialog.setAttribute('role', 'dialog');
dialog.setAttribute('aria-modal', 'true');


        const sheet = create(
            'section',
            'folio-selection-sheet'
        );

        const grip = create(
            'div',
            'folio-sheet-grip'
        );

        const header = create(
            'div',
            'folio-selection-header'
        );

        const title = create(
            'strong',
            'folio-selection-title',
            titles[mode]
        );

        const dismiss = makeButton(
            'folio-selection-close'
        );

        dismiss.setAttribute(
            'aria-label',
            '关闭'
        );

        dismiss.appendChild(icon('fa-xmark'));

        header.append(title, dismiss);

        dialog.setAttribute(
            'aria-label',
            titles[mode]
        );

        const name = create(
            'input',
            'folio-selection-name'
        );

        name.type = 'text';
        name.placeholder = '输入分组名称';
        name.maxLength = 120;
        name.autocomplete = 'off';

        const groupName = create(
            'div',
            'folio-selection-group-name',
            group?.name || ''
        );

        const searchBox = create(
            'div',
            'folio-selection-search'
        );

        const search = create('input');

        search.type = 'search';
        search.placeholder = '搜索条目或分组名称';
        search.autocomplete = 'off';

        searchBox.append(
            icon('fa-magnifying-glass'),
            search
        );

        const tabs = create(
            'div',
            'folio-selection-tabs'
        );

        const free = makeButton(
            'folio-select-free',
            '自由选择'
        );

        const range = makeButton(
            'folio-select-range',
            '连续选择'
        );

        tabs.append(free, range);

        const tools = create(
            'div',
            'folio-selection-tools'
        );

        const count = create(
            'span',
            'folio-selection-count'
        );

        const chooseAll = makeButton(
            'folio-select-all',
            '全选'
        );

        const clear = makeButton(
            'folio-select-clear',
            '清空'
        );

        tools.append(count, chooseAll, clear);

        const list = create(
            'div',
            'folio-selection-list'
        );

        const hint = create(
            'div',
            'folio-selection-hint'
        );

        const footer = create(
            'div',
            'folio-selection-footer'
        );

        const cancel = makeButton(
            'folio-selection-cancel',
            '取消'
        );

        const save = makeButton(
            'folio-selection-save',
            saveLabels[mode]
        );

        const saveNext = makeButton(
    'folio-selection-next',
    '保存并继续'
);

footer.append(cancel, saveNext, save);


        sheet.append(
            grip,
            header,
            mode === 'create' ? name : groupName,
            searchBox,
            tabs,
            tools,
            list,
            hint,
            footer
        );

        dialog.appendChild(sheet);

        const host = toolbar.closest(
    '#folio-preset-root'
);

if (!host) {
    notify('预设页面尚未加载');
    return;
}

host.appendChild(dialog);

for (const type of [
    'click',
    'pointerdown',
    'pointerup',
    'mousedown',
    'mouseup',
    'touchstart',
    'touchend'
]) {
    dialog.addEventListener(type, event => {
        event.stopPropagation();
    });
}


        active = {
            dialog,
            model,
            preset
        };

        const rows = new Map();

        function update() {
            free.setAttribute(
                'aria-pressed',
                String(!rangeMode)
            );

            range.setAttribute(
                'aria-pressed',
                String(rangeMode)
            );

            count.textContent =
                `已选择 ${selected.size} 条`;

            chooseAll.textContent =
                search.value.trim()
                    ? '全选结果'
                    : '全选';

            for (const [id, row] of rows) {
                row.setAttribute(
                    'aria-pressed',
                    String(selected.has(id))
                );

                row.classList.toggle(
                    'folio-range-anchor',
                    anchor === id
                );
            }

            let moved = 0;
            let removed = 0;
            let changesFilter = false;

            const emptied = new Set();

            try {
                const destinationEnabled = group
                    ? groupEnabled(preset, group)
                    : true;

                const remaining = new Map(
                    model.groups.map(item => [
                        item.id,
                        item.children.length
                    ])
                );

                for (const item of all) {
                    const id = item.prompt.id;
                    const owner = item.owner;

                    if (
                        selected.has(id) &&
                        owner &&
                        owner !== group
                    ) {
                        moved++;

                        remaining.set(
                            owner.id,
                            remaining.get(owner.id) - 1
                        );

                        if (
                            groupEnabled(preset, owner) !==
                            destinationEnabled
                        ) {
                            changesFilter = true;
                        }
                    }

                    if (
                        selected.has(id) &&
                        !owner &&
                        !destinationEnabled
                    ) {
                        changesFilter = true;
                    }

                    if (
                        mode === 'manage' &&
                        owner === group &&
                        !selected.has(id)
                    ) {
                        removed++;

                        if (!destinationEnabled) {
                            changesFilter = true;
                        }
                    }
                }

                for (const [id, length] of remaining) {
                    if (length === 0) emptied.add(id);
                }
            } catch (error) {
                hint.textContent = error.message;
                save.disabled = true;
                return;
            }

            const messages = [];

            if (rangeMode) {
                messages.push(
                    anchor === null
                        ? '点击范围起点，再点击终点'
                        : '已选择起点，请点击终点'
                );
            }

            if (moved) {
                messages.push(
                    `${moved} 条将移出原分组`
                );
            }

            if (removed) {
                messages.push(
                    `${removed} 条将成为独立条目`
                );
            }

            if (emptied.size) {
                messages.push(
                    `${emptied.size} 个空分组将隐藏`
                );
            }

            if (changesFilter) {
                messages.push(
                    '部分条目的生成状态可能改变'
                );
            }

            hint.textContent = messages.join(' · ');

            hint.hidden = !messages.length;

            save.disabled =
                saving ||
                selected.size === 0 ||
                anchor !== null;
        }

        function selectEntry(id) {
            if (!rangeMode) {
                if (selected.has(id)) {
                    selected.delete(id);
                } else {
                    selected.add(id);
                }

                update();
                return;
            }

            if (anchor === null) {
                anchor = id;
                update();
                return;
            }

            const start = visible.findIndex(
                item => item.prompt.id === anchor
            );

            const end = visible.findIndex(
                item => item.prompt.id === id
            );

            if (start >= 0 && end >= 0) {
                const from = Math.min(start, end);
                const to = Math.max(start, end);

                for (let i = from; i <= to; i++) {
                    selected.add(
                        visible[i].prompt.id
                    );
                }
            }

            anchor = null;

            update();
        }

        function renderList() {
            rows.clear();

            const text = search.value
                .trim()
                .toLowerCase();

            visible = entries.filter(item => {
                const label =
                    item.prompt.name + ' ' +
                    (item.owner?.name || '');

                return label.toLowerCase().includes(text);
            });

            const fragment =
                document.createDocumentFragment();

            if (!visible.length) {
                fragment.appendChild(
                    create(
                        'div',
                        'folio-selection-empty',
                        '没有找到相关条目'
                    )
                );
            }

            for (const item of visible) {
                const prompt = item.prompt;

                const row = makeButton(
                    'folio-selection-row'
                );

                row.dataset.promptId = prompt.id;

                const check = create(
                    'span',
                    'folio-selection-check'
                );

                check.appendChild(icon('fa-check'));

                const label = create(
                    'span',
                    'folio-selection-label',
                    prompt.name
                );

                if (!prompt.enabled) {
                    label.classList.add(
                        'folio-selection-disabled'
                    );
                }

                row.append(check, label);

                if (item.owner) {
                    const owner = create(
                        'span',
                        'folio-selection-owner',
                        item.owner.name
                    );

                    row.appendChild(owner);
                }

                row.addEventListener('click', () => {
                    selectEntry(prompt.id);
                });

                rows.set(prompt.id, row);

                fragment.appendChild(row);
            }

            list.replaceChildren(fragment);

            list.scrollTop = 0;

            update();
        }

        function submit(keepOpen = false) {

            if (
                disposed ||
                saving ||
                isBusy() ||
                !active ||
                active.dialog !== dialog
            ) return;

            if (
                getModel() !== model ||
                getPreset() !== preset
            ) {
                close();
                notify('预设已变化，请重新选择');
                return;
            }

            if (!selected.size) {
                notify('请至少选择一个条目');
                return;
            }

            if (anchor !== null) {
                notify('请先选择范围终点');
                return;
            }

            const value = name.value.trim();

            if (mode === 'create' && !value) {
                name.focus();
                hint.hidden = false;
                hint.textContent = '请输入分组名称';
                return;
            }

            if (
                mode === 'create' &&
                model.groups.some(
                    item => item.name.trim() === value
                )
            ) {
                hint.hidden = false;
                hint.textContent = '已经存在同名分组';
                return;
            }

            saving = true;
save.disabled = true;
saveNext.disabled = true;


            try {
                const current = readStorage();

                if (current.raw !== snapshot.raw) {
                    close();

                    notify(
                        '分组记录已变化，请重新打开'
                    );

                    return;
                }

                const data = current.data;

                const key = presetKey(preset);

                const record = data[key] || {};

                if (
                    typeof record !== 'object' ||
                    Array.isArray(record)
                ) {
                    throw new Error('预设分组记录异常');
                }

                if (
                    record.assignments != null &&
                    (
                        typeof record.assignments !==
                            'object' ||
                        Array.isArray(record.assignments)
                    )
                ) {
                    throw new Error('成员归属记录异常');
                }

                const assignments = {
                    ...(record.assignments || {})
                };

                let targetId = group?.id;

                if (mode === 'create') {
                    if (
                        record.custom != null &&
                        !Array.isArray(record.custom)
                    ) {
                        throw new Error('个人分组列表异常');
                    }

                    targetId = makeGroupId();

                    record.custom = [
                        ...(record.custom || []),
                        {
                            id: targetId,
                            name: value
                        }
                    ];
                }

                if (mode === 'manage') {
                    for (const item of group.children) {
                        if (!selected.has(item.id)) {
                            assignments[
                                'p:' + item.id
                            ] = null;
                        }
                    }
                }

                for (const id of selected) {
                    assignments['p:' + id] = targetId;
                }

                record.assignments = assignments;

                data[key] = record;

                localStorage.setItem(
                    KEY,
                    JSON.stringify(data)
                );

const memory = scrollMemory;
const previousPreset = preset;
const previousGroupId = group?.id;

if (keepOpen) {
    const listRect = list.getBoundingClientRect();

    const firstVisible = [...rows.entries()].find(
        ([, row]) =>
            row.getBoundingClientRect().bottom >
            listRect.top + 1
    );

    selectionMemory = {
        preset,
        top: list.scrollTop,
        id: firstVisible?.[0] || null,
        offset: firstVisible
            ? firstVisible[1]
                .getBoundingClientRect().top -
                listRect.top
            : 0,
        search: search.value,
        rangeMode
    };
} else {
    selectionMemory = null;
}


close(false);

try {
    refresh();

    restoreScroll(memory);

    if (
        keepOpen &&
        !disposed &&
        getPreset() === previousPreset
    ) {
        const latest = getModel();

        if (
            latest &&
            latest.preset === previousPreset
        ) {
            if (mode === 'create') {
                open('create');
            } else {
                const previousIndex =
                    model.groups.findIndex(
                        item =>
                            item.id === previousGroupId
                    );

                const nextGroup =
                    latest.groups[previousIndex + 1] ||
                    latest.groups[0];

                if (nextGroup) {
                    open('manage', nextGroup);
                }
            }
        }
    }
} finally {
    if (!active) {
    scrollMemory = null;
    selectionMemory = null;
}

}


            } catch (error) {
                saving = false;
saveNext.disabled = false;

hint.hidden = false;

                hint.textContent = error.message;

                save.disabled = false;
            }
        }

        free.addEventListener('click', () => {
            rangeMode = false;
            anchor = null;
            update();
        });

        range.addEventListener('click', () => {
            rangeMode = true;
            anchor = null;
            update();
        });

        chooseAll.addEventListener('click', () => {
            anchor = null;

            for (const item of visible) {
                selected.add(item.prompt.id);
            }

            update();
        });

        clear.addEventListener('click', () => {
            anchor = null;
            selected.clear();
            update();
        });

        search.addEventListener('input', () => {
            anchor = null;
            renderList();
        });

        name.addEventListener('keydown', event => {
            if (
                event.key === 'Enter' &&
                !event.isComposing
            ) {
                event.preventDefault();
                name.blur();
            }
        });

        dismiss.addEventListener('click', close);
        cancel.addEventListener('click', close);

        save.addEventListener('click', () => {
    submit(false);
});

saveNext.addEventListener('click', () => {
    if (!save.disabled) {
        submit(true);
    }
});


        dialog.addEventListener('cancel', event => {
            event.preventDefault();
            close();
        });

        dialog.addEventListener('click', event => {
            if (event.target !== dialog) return;

            const rect = sheet.getBoundingClientRect();

            if (
                event.clientX < rect.left ||
                event.clientX > rect.right ||
                event.clientY < rect.top ||
                event.clientY > rect.bottom
            ) {
                close();
            }
        });

        const savedPosition =
    selectionMemory?.preset === preset
        ? selectionMemory
        : null;

selectionMemory = null;

if (savedPosition) {
    search.value = savedPosition.search;
    rangeMode = savedPosition.rangeMode;
}

renderList();

dialog.classList.add('folio-selection-open');

if (savedPosition) {
    function restorePosition() {
        if (
            active?.dialog !== dialog ||
            !list.isConnected
        ) return;

        const target = rows.get(savedPosition.id);

        if (target) {
            const listRect =
                list.getBoundingClientRect();

            const targetRect =
                target.getBoundingClientRect();

            list.scrollTop +=
                targetRect.top -
                listRect.top -
                savedPosition.offset;
        } else {
            list.scrollTop = savedPosition.top;
        }
    }

    restorePosition();

    requestAnimationFrame(() => {
        requestAnimationFrame(restorePosition);
    });
}


    }

    plus.addEventListener('click', event => {
    event.preventDefault();
    event.stopPropagation();

    open('create');
});


    function dispose() {
        disposed = true;

        close();
        plus.remove();
    }

    return {
        open,
        close,
        dispose
    };
}
