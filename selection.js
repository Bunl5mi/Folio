import { retainPersonalGroups } from './groups.js?compat=dual-1&empty=1';

const KEY = 'ruru_folio_personal_v2';

function create(tag, cls, text) {
    const node = document.createElement(tag);

    if (cls) node.className = cls;

    if (text !== undefined) {
        node.textContent = text;
    }

    return node;
}

function button(cls, text) {
    const node = create('button', cls, text);

    node.type = 'button';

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

function readStorage() {
    const raw = localStorage.getItem(KEY);

    const data = JSON.parse(raw || '{}');

    if (
        !data ||
        typeof data !== 'object' ||
        Array.isArray(data)
    ) {
        throw new Error('个人分组记录异常');
    }

    return { raw, data };
}

function presetKey(name) {
    return 'preset:' + encodeURIComponent(name);
}

function newId() {
    if (typeof crypto.randomUUID === 'function') {
        return 'personal:' + crypto.randomUUID();
    }

    const values = new Uint32Array(4);

    crypto.getRandomValues(values);

    return 'personal:' + [...values].join('-');
}

function getEntries(model) {
    const result = [];

    for (const item of model.items) {
        if (item.type === 'prompt') {
            result.push({
                prompt: item.prompt,
                owner: null
            });

            continue;
        }

        for (const prompt of item.group.children) {
            result.push({
                prompt,
                owner: item.group
            });
        }
    }

    return result;
}

function rememberOuter(toolbar) {
    const positions = [];

    let node = toolbar.parentElement;

    while (node) {
        if (
            node !== document.body &&
            node !== document.documentElement &&
            node.scrollHeight > node.clientHeight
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

function restoreOuter(positions) {
    for (const item of positions || []) {
        if (item.node.isConnected) {
            item.node.scrollTop = item.top;
        }
    }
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
    let revision = 0;

    const plus = button('folio-create-group');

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

    function close() {
        if (!active) return;

        const previous = active;

        active = null;
        revision++;

        previous.dialog.remove();

        if (getPreset() === previous.preset) {
            restoreOuter(previous.outer);

            const ticket = revision;

            requestAnimationFrame(() => {
                if (
                    ticket === revision &&
                    !active &&
                    getPreset() === previous.preset
                ) {
                    restoreOuter(previous.outer);
                }
            });
        }
    }

    function open(mode = 'create', group = null) {
        if (disposed || isBusy()) return;

        let model = getModel();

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

        const host = toolbar.closest(
            '#folio-preset-root'
        );

        if (!host) {
            notify('预设页面尚未加载');
            return;
        }

        let snapshot;

        try {
            snapshot = readStorage();
        } catch (error) {
            notify(error.message);
            return;
        }

        close();

        const preset = model.preset;
        const outer = rememberOuter(toolbar);

        let currentGroupId = group?.id || null;
        let entries = getEntries(model);
        let visible = [];
        let filter = 'all';
        let rangeMode = false;
        let anchor = null;
        let saving = false;
        let page = 'members';
        let destination = null;
        let positionTicket = 0;

        const selected = new Set();
        const rows = new Map();
        const positions = new Map();

        const dialog = create(
            'div',
            'folio-selection-dialog'
        );

        dialog.setAttribute('role', 'dialog');

        dialog.setAttribute(
            'aria-modal',
            'true'
        );

        dialog.setAttribute(
            'aria-label',
            '分组管理'
        );

        dialog.innerHTML = `
            <section class="folio-selection-sheet">
                <div class="folio-sheet-grip"></div>

                <div class="folio-selection-header">
                    <button type="button"
                        class="folio-selection-back"
                        aria-label="返回"
                        hidden>
                        <span class="fa-solid fa-chevron-left"></span>
                    </button>

                    <strong class="folio-selection-title"></strong>

                    <button type="button"
                        class="folio-selection-close"
                        aria-label="关闭">
                        <span class="fa-solid fa-xmark"></span>
                    </button>
                </div>

                <div class="folio-member-page">

                    <input class="folio-selection-name"
                        type="text"
                        placeholder="输入分组名称"
                        maxlength="120"
                        autocomplete="off">

                    <div class="folio-group-select-wrap">
                        <select class="folio-group-select"
                            aria-label="切换管理分组">
                        </select>

                        <span class="fa-solid fa-chevron-down"></span>
                    </div>

                    <div class="folio-selection-search">
                        <span class="fa-solid fa-magnifying-glass"></span>

                        <input type="search"
                            placeholder="搜索条目或分组名称"
                            autocomplete="off">
                    </div>

                    <div class="folio-selection-filters">
                        <button type="button" data-filter="all">
                            全部条目
                        </button>
                        <button type="button" data-filter="free">
                            独立条目
                        </button>
                        <button type="button" data-filter="grouped">
                            已分组
                        </button>
                    </div>

                    <div class="folio-selection-tabs">
                        <button type="button"
                            class="folio-select-free">
                            自由选择
                        </button>

                        <button type="button"
                            class="folio-select-range">
                            连续选择
                        </button>
                    </div>

                    <div class="folio-selection-tools">
                        <span class="folio-selection-count"></span>

                        <button type="button"
                            class="folio-select-all">
                            全选
                        </button>

                        <button type="button"
                            class="folio-select-invert">
                            反选
                        </button>

                        <button type="button"
                            class="folio-select-clear">
                            清空
                        </button>
                    </div>

                    <div class="folio-selection-list"></div>

                    <div class="folio-selection-hint"
                        aria-live="polite"
                        hidden>
                    </div>

                    <div class="folio-selection-footer">
                        <button type="button"
                            class="folio-selection-cancel">
                            取消
                        </button>

                        <button type="button"
                            class="folio-selection-next">
                            保存并继续
                        </button>

                        <button type="button"
                            class="folio-selection-save">
                            创建分组
                        </button>
                    </div>

                </div>

                <div class="folio-target-page" hidden>

                    <div class="folio-selection-search">
                        <span class="fa-solid fa-magnifying-glass"></span>

                        <input type="search"
                            placeholder="搜索目标分组"
                            autocomplete="off">
                    </div>

                    <div class="folio-target-list"></div>

                    <input class="folio-target-name"
                        type="text"
                        placeholder="输入新分组名称"
                        maxlength="120"
                        autocomplete="off"
                        hidden>

                    <div class="folio-target-hint"
                        aria-live="polite">
                    </div>

                    <div class="folio-selection-footer">
                        <button type="button"
                            class="folio-target-cancel">
                            返回
                        </button>

                        <button type="button"
                            class="folio-target-confirm">
                            确认移动
                        </button>
                    </div>

                </div>
            </section>
        `;

        const find = selector =>
            dialog.querySelector(selector);

        const title = find('.folio-selection-title');
        const back = find('.folio-selection-back');
        const dismiss = find('.folio-selection-close');

        const memberPage = find('.folio-member-page');
        const targetPage = find('.folio-target-page');

        const name = find('.folio-selection-name');
        const groupWrap = find('.folio-group-select-wrap');
        const groupSelect = find('.folio-group-select');

        const search = memberPage.querySelector(
            'input[type="search"]'
        );

        const filters = find('.folio-selection-filters');

        const free = find('.folio-select-free');
        const range = find('.folio-select-range');
        const count = find('.folio-selection-count');

        const chooseAll = find('.folio-select-all');
        const invert = find('.folio-select-invert');
        const clear = find('.folio-select-clear');

        const list = find('.folio-selection-list');
        const hint = find('.folio-selection-hint');

        const cancel = find('.folio-selection-cancel');
        const next = find('.folio-selection-next');
        const save = find('.folio-selection-save');

        const targetSearch = targetPage.querySelector(
            'input[type="search"]'
        );

        const targetList = find('.folio-target-list');
        const targetName = find('.folio-target-name');
        const targetHint = find('.folio-target-hint');

        const targetCancel = find('.folio-target-cancel');
        const targetConfirm = find('.folio-target-confirm');

        const session = {
            preset,
            dialog,
            outer
        };

        active = session;

        host.appendChild(dialog);

        dialog.classList.add(
            'folio-selection-open'
        );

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

        function currentGroup() {
            return model.groups.find(
                item => item.id === currentGroupId
            ) || null;
        }

        function valid() {
            return Boolean(
                !disposed &&
                active === session &&
                getPreset() === preset &&
                model === getModel() &&
                !isBusy()
            );
        }

        function message(text) {
            const node = page === 'target'
                ? targetHint
                : hint;

            node.hidden = !text;
            node.textContent = text;
        }

        function positionKey() {
            return [
                mode,
                currentGroupId || '',
                filter,
                search.value
            ].join('|');
        }

        function capturePosition() {
            const rect = list.getBoundingClientRect();

            const candidates = [];

            for (const [id, row] of rows) {
                const box = row.getBoundingClientRect();

                if (box.bottom <= rect.top + 1) {
                    continue;
                }

                candidates.push({
                    id,
                    offset: box.top - rect.top
                });

                if (candidates.length >= 8) break;
            }

            return {
                top: list.scrollTop,
                candidates
            };
        }

        function restorePosition(memory) {
            const ticket = ++positionTicket;

            function apply() {
                if (
                    !memory ||
                    active !== session ||
                    page !== 'members' ||
                    ticket !== positionTicket
                ) return;

                const anchorItem =
                    memory.candidates.find(item =>
                        rows.has(item.id)
                    );

                if (!anchorItem) {
                    list.scrollTop = memory.top;
                    return;
                }

                const row = rows.get(anchorItem.id);

                const difference =
                    row.getBoundingClientRect().top -
                    list.getBoundingClientRect().top -
                    anchorItem.offset;

                list.scrollTop += difference;
            }

            apply();

            requestAnimationFrame(() => {
                requestAnimationFrame(apply);
            });
        }

        function fillGroups() {
            groupSelect.replaceChildren();

            if (mode === 'manage') {
                const all = create(
                    'option',
                    '',
                    `整理全部条目 · ${entries.length}条`
                );

                all.value = '';

                groupSelect.appendChild(all);

                const independent = create(
                    'option',
                    '',
                    `独立条目 · ${model.independentCount}条`
                );

                independent.value = '__free__';

                groupSelect.appendChild(independent);
            }

            for (const item of model.items) {
                if (item.type !== 'group') continue;

                const group = item.group;

                const option = create(
                    'option',
                    '',
                    `${group.name} · ${group.children.length}条`
                );

                option.value = group.id;

                groupSelect.appendChild(option);
            }

            groupSelect.value =
                currentGroupId || '';
        }

        function sourceEntries() {
            if (mode === 'manage') {
                if (currentGroupId === '__free__') {
                    return entries.filter(
                        item => !item.owner
                    );
                }

                if (currentGroupId) {
                    return entries.filter(
                        item =>
                            item.owner?.id === currentGroupId
                    );
                }

                return entries;
            }

            if (mode === 'add') {
                return entries.filter(
                    item =>
                        item.owner?.id !== currentGroupId
                );
            }

            return entries;
        }

        function configure() {
            const managing = mode === 'manage';

            title.textContent =
                mode === 'create'
                    ? '新建分组'
                    : managing
                        ? '管理成员'
                        : '添加成员';

            name.hidden = mode !== 'create';

            groupWrap.hidden = mode === 'create';

            filters.hidden =
                managing && Boolean(currentGroupId);

            search.placeholder =
                managing && currentGroupId &&
                currentGroupId !== '__free__'
                    ? '搜索组内成员'
                    : '搜索条目或分组名称';

            cancel.textContent =
                managing ? '移出分组' : '取消';

            next.hidden = managing;

            save.textContent =
                managing
                    ? '移动至分组 ›'
                    : mode === 'add'
                        ? '添加到分组'
                        : '创建分组';

            fillGroups();
        }

        function changeSummary(targetId) {
            let moved = 0;
            let released = 0;
            let emptied = 0;
            let filterChanged = 0;

            const destinationGroup =
                model.groups.find(
                    item => item.id === targetId
                );

            const destinationEnabled =
                destinationGroup
                    ? groupEnabled(
                        preset,
                        destinationGroup
                    )
                    : true;

            const remaining = new Map(
                model.groups.map(item => [
                    item.id,
                    item.children.length
                ])
            );

            const states = new Map();

            for (const item of entries) {
                if (!selected.has(item.prompt.id)) {
                    continue;
                }

                const owner = item.owner;

                if (
                    owner &&
                    owner.id !== targetId
                ) {
                    if (targetId === null) {
                        released++;
                    } else {
                        moved++;
                    }

                    remaining.set(
                        owner.id,
                        remaining.get(owner.id) - 1
                    );
                }

                let before = true;

                if (owner) {
                    if (!states.has(owner.id)) {
                        states.set(
                            owner.id,
                            groupEnabled(preset, owner)
                        );
                    }

                    before = states.get(owner.id);
                }

                if (
                    item.prompt.enabled &&
                    before !== destinationEnabled
                ) {
                    filterChanged++;
                }
            }

            let retained = 0;
            for (const group of model.groups) {
                if (!group.children.length || group.id === targetId || remaining.get(group.id) !== 0) continue;
                if (group.keepEmpty || !group.imported) retained++;
                else emptied++;
            }

            const messages = [];

            if (moved) {
                messages.push(`${moved} 条将移出原分组`);
            }

            if (released) {
                messages.push(`${released} 条将成为独立条目`);
            }

            if (retained) {
                messages.push(`${retained} 个分组将保留为空组`);
            }

            if (emptied) {
                messages.push(`${emptied} 个原始分组将暂时隐藏`);
            }

            if (filterChanged) {
                messages.push(
                    `${filterChanged} 条的生成状态可能改变`
                );
            }

            return messages.join(' · ');
        }

        function update() {
            const managing = mode === 'manage';

            free.setAttribute(
                'aria-pressed',
                String(!rangeMode)
            );

            range.setAttribute(
                'aria-pressed',
                String(rangeMode)
            );

            for (const node of filters.children) {
                node.setAttribute(
                    'aria-pressed',
                    String(node.dataset.filter === filter)
                );
            }

            const total = sourceEntries().length;

            count.textContent =
                `已选 ${selected.size}/${total}`;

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

            const creating = mode === 'create' && page === 'members';
            const emptyCreation = creating && !selected.size;
            const unavailable = saving || anchor !== null ||
                (!selected.size && !creating) ||
                (creating && !name.value.trim());

            next.disabled = unavailable;
            save.disabled = unavailable;

            if (creating) {
                save.textContent = emptyCreation ? '创建空分组' : '创建分组';
                next.textContent = '保存并继续';
            }

            const removable = entries.some(item =>
                selected.has(item.prompt.id) &&
                item.owner
            );

            cancel.disabled = managing &&
                (unavailable || !removable);

            chooseAll.disabled = !visible.length;
            invert.disabled = !visible.length;
            clear.disabled = !selected.size &&
                anchor === null;

            const messages = [];

            if (emptyCreation && anchor === null) {
                messages.push('可暂不选择条目，先创建空分组');
            }

            if (rangeMode) {
                messages.push(
                    anchor === null
                        ? '点击起点，再点击终点'
                        : '已选起点，请点击终点'
                );
            }

            if (search.value.trim()) {
                messages.push(`找到 ${visible.length} 条`);
            }

            if (selected.size && !managing) {
                try {
                    const summary = changeSummary(
                        mode === 'add'
                            ? currentGroupId
                            : '__new__'
                    );

                    if (summary) messages.push(summary);
                } catch (error) {
                    messages.push(error.message);
                    next.disabled = true;
                    save.disabled = true;
                }
            }

            hint.textContent = messages.join(' · ');
            hint.hidden = !messages.length;
        }

        function selectEntry(id) {
            if (saving) return;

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

        function renderList(memory = null) {
            positionTicket++;
            rows.clear();

            const keyword = search.value
                .trim()
                .toLowerCase();

            visible = sourceEntries().filter(item => {
                if (!filters.hidden) {
                    if (filter === 'free' && item.owner) {
                        return false;
                    }

                    if (
                        filter === 'grouped' &&
                        !item.owner
                    ) {
                        return false;
                    }
                }

                const text = [
                    item.prompt.name,
                    item.owner?.name || ''
                ].join(' ').toLowerCase();

                return text.includes(keyword);
            });

            const fragment =
                document.createDocumentFragment();

            if (!visible.length) {
                fragment.appendChild(
                    create(
                        'div',
                        'folio-selection-empty',
                        keyword
                            ? '没有找到相关条目'
                            : '这里暂时没有条目'
                    )
                );
            }

            for (const item of visible) {
                const prompt = item.prompt;

                const row = button(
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

                if (
                    item.owner &&
                    !(
                        mode === 'manage' &&
                        currentGroupId
                    )
                ) {
                    row.appendChild(
                        create(
                            'span',
                            'folio-selection-owner',
                            item.owner.name
                        )
                    );
                }

                row.addEventListener('click', () => {
                    selectEntry(prompt.id);
                });

                rows.set(prompt.id, row);

                fragment.appendChild(row);
            }

            list.replaceChildren(fragment);

            update();

            if (memory) {
                restorePosition(memory);
            } else {
                list.scrollTop = 0;
            }
        }

        function targetOption(id, label, extra) {
            const row = button('folio-target-row');

            row.classList.toggle(
                'folio-target-selected',
                destination === id
            );

            row.setAttribute(
                'aria-pressed',
                String(destination === id)
            );

            const symbol = id === '__new__'
                ? 'fa-plus'
                : id === null
                    ? 'fa-link-slash'
                    : 'fa-folder';

            row.append(
                icon(symbol),
                create(
                    'span',
                    'folio-target-label',
                    label
                )
            );

            if (extra) {
                row.appendChild(
                    create(
                        'span',
                        'folio-target-count',
                        extra
                    )
                );
            }

            if (destination === id) {
                row.appendChild(icon('fa-check'));
            }

            row.addEventListener('click', () => {
                destination = id;

                const top = targetList.scrollTop;

                renderTargets();

                targetList.scrollTop = top;

                if (id === '__new__') {
                    targetName.focus({
                        preventScroll: true
                    });
                }
            });

            return row;
        }

        function renderTargets() {
            const keyword = targetSearch.value
                .trim()
                .toLowerCase();

            const fragment =
                document.createDocumentFragment();

            if (destination === null) {
                fragment.appendChild(
                    targetOption(
                        null,
                        '移出分组',
                        ''
                    )
                );
            } else {
                fragment.appendChild(
                    targetOption(
                        '__new__',
                        '新建分组',
                        ''
                    )
                );

                for (const item of model.items) {
                    if (item.type !== 'group') continue;

                    const group = item.group;

                    if (group.id === currentGroupId) {
                        continue;
                    }

                    if (
                        !group.name
                            .toLowerCase()
                            .includes(keyword)
                    ) continue;

                    fragment.appendChild(
                        targetOption(
                            group.id,
                            group.name,
                            `${group.children.length} 条`
                        )
                    );
                }
            }

            targetList.replaceChildren(fragment);

            targetName.hidden =
                destination !== '__new__';

            targetSearch.parentElement.hidden =
                destination === null;

            targetConfirm.textContent =
                destination === '__new__'
                    ? '创建并移动'
                    : destination === null
                        ? '确认移出'
                        : '确认移动';

            targetConfirm.disabled =
                destination === undefined ||
                saving;

            let description =
                `已选择 ${selected.size} 条`;

            if (destination !== undefined) {
                try {
                    const summary =
                        changeSummary(destination);

                    if (summary) {
                        description += ' · ' + summary;
                    }
                } catch (error) {
                    description = error.message;
                    targetConfirm.disabled = true;
                }
            }

            targetHint.textContent = description;
            targetHint.hidden = false;
        }

        function showTargets(remove = false) {
            if (
                !selected.size ||
                anchor !== null ||
                saving
            ) return;

            positions.set(
                positionKey(),
                capturePosition()
            );

            destination = remove ? null : undefined;

            page = 'target';

            memberPage.hidden = true;
            targetPage.hidden = false;

            title.textContent = remove
                ? '移出分组'
                : '移动至分组';

            back.hidden = false;

            targetSearch.value = '';
            targetName.value = '';

            renderTargets();

            targetList.scrollTop = 0;
        }

        function showMembers() {
            page = 'members';

            memberPage.hidden = false;
            targetPage.hidden = true;

            back.hidden = true;

            configure();

            update();

            const memory = positions.get(positionKey());

            if (memory) {
                restorePosition(memory);
            }
        }

        function saveChanges(
            targetId,
            newName = '',
            keepOpen = false
        ) {
            const allowEmpty = mode === 'create' && page === 'members' && targetId === '__new__';
            if (
                saving ||
                (!selected.size && !allowEmpty) ||
                anchor !== null
            ) return;

            if (!valid()) {
                message('预设正在同步，请重新打开面板');
                return;
            }

            const creating = targetId === '__new__';

            const value = newName.trim();

            if (creating) {
                if (!value) {
                    message('请输入分组名称');

                    const input = page === 'target'
                        ? targetName
                        : name;

                    input.focus({
                        preventScroll: true
                    });

                    return;
                }

                if (
                    model.groups.some(item =>
                        item.name.trim() === value
                    )
                ) {
                    message('已经存在同名分组');
                    return;
                }
            }

            if (
                targetId !== null &&
                !creating &&
                !model.groups.some(
                    item => item.id === targetId
                )
            ) {
                message('目标分组已经不存在');
                return;
            }

            const entryMap = new Map(
                entries.map(item => [
                    item.prompt.id,
                    item
                ])
            );

            if (
                [...selected].some(id =>
                    !entryMap.has(id)
                )
            ) {
                message('条目已经变化，请重新打开面板');
                return;
            }

            const memory = page === 'target'
                ? positions.get(positionKey())
                : capturePosition();

            const previousGroupIndex =
                model.items
                    .filter(item => item.type === 'group')
                    .findIndex(
                        item =>
                            item.group.id === currentGroupId
                    );

            saving = true;
            update();

            targetConfirm.disabled = true;

            let written = false;

            try {
                const latest = readStorage();

                if (latest.raw !== snapshot.raw) {
                    throw new Error(
                        '分组记录已变化，请重新打开面板'
                    );
                }

                const data = latest.data;
                const key = presetKey(preset);

                const record = data[key] || {};

                if (
                    typeof record !== 'object' ||
                    Array.isArray(record)
                ) {
                    throw new Error('分组记录格式异常');
                }

                if (
                    record.assignments != null &&
                    (
                        typeof record.assignments !==
                            'object' ||
                        Array.isArray(record.assignments)
                    )
                ) {
                    throw new Error('成员归属数据异常');
                }

                const assignments = {
                    ...(record.assignments || {})
                };

                let actualTarget = targetId;

                if (creating) {
                    if (
                        record.custom != null &&
                        !Array.isArray(record.custom)
                    ) {
                        throw new Error('个人分组记录异常');
                    }

                    actualTarget = newId();

                    record.custom = [
                        ...(record.custom || []),
                        {
                            id: actualTarget,
                            name: value,
                            enabled: true,
                            collapsed: false,
                            keepEmpty: true
                        }
                    ];
                }

                let changed = 0;

                for (const id of selected) {
                    const item = entryMap.get(id);

                    const before =
                        item.owner?.id || null;

                    if (before === actualTarget) {
                        continue;
                    }

                    assignments['p:' + id] =
                        actualTarget;

                    changed++;
                }

                if (!changed && !(creating && allowEmpty && !selected.size)) {
                    throw new Error('没有需要移动的条目');
                }

                retainPersonalGroups(record, model, selected, actualTarget);
                record.assignments = assignments;

                data[key] = record;

                const raw = JSON.stringify(data);
                if (!valid() || localStorage.getItem(KEY) !== snapshot.raw) {
                    throw new Error('分组记录已经变化，请重新打开面板');
                }

                localStorage.setItem(KEY, raw);

                written = true;
                if (localStorage.getItem(KEY) !== raw) {
                    throw new Error('个人分组写入校验失败');
                }

                snapshot = { raw, data };

                refresh();

                const updated = getModel();

                if (
                    !updated ||
                    updated.preset !== preset ||
                    getPreset() !== preset
                ) {
                    close();
                    notify('已保存，请等待预设同步');
                    return;
                }

                if (creating) {
                    const created = updated.groups.find(item => item.id === actualTarget);
                    if (!created || created.name !== value || created.children.length !== selected.size) {
                        close();
                        notify('分组记录已保存，请刷新后核对新分组');
                        return;
                    }
                }

                const updatedEntries =
                    getEntries(updated);

                const updatedOwners = new Map(
                    updatedEntries.map(item => [
                        item.prompt.id,
                        item.owner?.id || null
                    ])
                );

                if (
                    [...selected].some(id =>
                        updatedOwners.get(id) !==
                        actualTarget
                    )
                ) {
                    close();

                    notify(
                        '记录已保存，请刷新后核对成员归属'
                    );

                    return;
                }

                model = updated;
                entries = updatedEntries;

                restoreOuter(outer);

                if (!keepOpen) {
                    close();
                    if (creating && !changed) {
                        notify('已创建空分组「' + value + '」');
                        requestAnimationFrame(() => {
                            if (disposed || active || getPreset() !== preset || getModel() !== updated) return;
                            const wrapper = [...host.querySelectorAll('.folio-group[data-group-id]')].find(node => node.dataset.groupId === actualTarget);
                            wrapper?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
                        });
                    }
                    return;
                }

                selected.clear();
                anchor = null;

                saving = false;

                if (
                    currentGroupId &&
                    currentGroupId !== '__free__' &&
                    !currentGroup()
                ) {
                    const groups = model.items
                        .filter(item => item.type === 'group')
                        .map(item => item.group);

                    const index = Math.max(
                        0,
                        Math.min(
                            previousGroupIndex,
                            groups.length - 1
                        )
                    );

                    currentGroupId =
                        groups[index]?.id || null;

                    if (
                        !currentGroupId &&
                        mode === 'add'
                    ) {
                        mode = 'create';
                    }
                }

                if (mode === 'create') {
                    name.value = '';
                }

                destination = undefined;

                page = 'members';

                memberPage.hidden = false;
                targetPage.hidden = true;

                back.hidden = true;

                configure();
                renderList(memory);

                if (creating && !changed) {
                    message('已创建空分组「' + value + '」，可继续创建');
                    name.focus({ preventScroll: true });
                } else {
                    sequenceNotice(changed);
                }

            } catch (error) {
                saving = false;

                if (written) {
                    close();

                    notify('记录已写入，请重新打开核对');
                    return;
                }

                update();

                if (page === 'target') {
                    renderTargets();
                }

                message(error.message);
            }
        }

        function sequenceNotice(amount) {
            const text =
                mode === 'manage'
                    ? `已整理 ${amount} 条成员`
                    : `已保存 ${amount} 条成员`;

            hint.hidden = false;
            hint.textContent = text;
        }

        name.addEventListener('input', () => {
            if (mode === 'create' && page === 'members' && !saving) update();
        });

        groupSelect.addEventListener('change', () => {
            positions.set(
                positionKey(),
                capturePosition()
            );

            currentGroupId =
                groupSelect.value || null;

            selected.clear();

            anchor = null;
            filter = 'all';
            search.value = '';

            configure();

            renderList(
                positions.get(positionKey())
            );
        });

        for (const node of filters.children) {
            node.addEventListener('click', () => {
                if (node.dataset.filter === filter) {
                    return;
                }

                positions.set(
                    positionKey(),
                    capturePosition()
                );

                filter = node.dataset.filter;
                anchor = null;

                renderList(
                    positions.get(positionKey())
                );
            });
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

        invert.addEventListener('click', () => {
            anchor = null;

            for (const item of visible) {
                const id = item.prompt.id;

                if (selected.has(id)) {
                    selected.delete(id);
                } else {
                    selected.add(id);
                }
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

        targetSearch.addEventListener(
            'input',
            () => {
                renderTargets();
                targetList.scrollTop = 0;
            }
        );

        cancel.addEventListener('click', () => {
            if (mode === 'manage') {
                showTargets(true);
            } else {
                close();
            }
        });

        save.addEventListener('click', () => {
            if (mode === 'manage') {
                showTargets();
                return;
            }

            saveChanges(
                mode === 'create'
                    ? '__new__'
                    : currentGroupId,
                name.value,
                false
            );
        });

        next.addEventListener('click', () => {
            saveChanges(
                mode === 'create'
                    ? '__new__'
                    : currentGroupId,
                name.value,
                true
            );
        });

        targetConfirm.addEventListener('click', () => {
            if (destination === undefined) return;

            saveChanges(
                destination,
                targetName.value,
                true
            );
        });

        for (const input of [name, targetName]) {
            input.addEventListener('keydown', event => {
                if (
                    event.key === 'Enter' &&
                    !event.isComposing
                ) {
                    event.preventDefault();
                    input.blur();
                }
            });
        }

        dismiss.addEventListener('click', close);

        back.addEventListener('click', showMembers);

        targetCancel.addEventListener(
            'click',
            showMembers
        );

        dialog.addEventListener('click', event => {
            if (event.target !== dialog) return;

            if (page === 'target') {
                showMembers();
            } else {
                close();
            }
        });

        dialog.addEventListener('keydown', event => {
            if (event.key !== 'Escape') return;

            event.preventDefault();
            event.stopPropagation();

            if (page === 'target') {
                showMembers();
            } else {
                close();
            }
        });

        configure();
        renderList();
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
