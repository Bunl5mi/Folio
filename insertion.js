import { createExistingManager } from './existing.js';

const PERSONAL_KEY = 'ruru_folio_personal_v2';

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

function clone(value) {
    return JSON.parse(JSON.stringify(value));
}

function uid() {
    if (typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }

    const bytes = crypto.getRandomValues(
        new Uint8Array(16)
    );

    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;

    const hex = [...bytes]
        .map(value => value.toString(16).padStart(2, '0'))
        .join('');

    return [
        hex.slice(0, 8),
        hex.slice(8, 12),
        hex.slice(12, 16),
        hex.slice(16, 20),
        hex.slice(20)
    ].join('-');
}

function same(a, b) {
    return a.length === b.length &&
        a.every((value, index) => value === b[index]);
}

function normalize(text) {
    return String(text || '')
        .replace(/\r\n/g, '\n')
        .trim();
}

function flatten(model) {
    return model.items.flatMap(item =>
        item.type === 'group'
            ? item.group.children
            : [item.prompt]
    );
}

function owners(model) {
    const map = new Map();

    for (const group of model.groups) {
        for (const prompt of group.children) {
            map.set(prompt.id, group.id);
        }
    }

    return map;
}

function captureScroll(host) {
    const records = [];

    let node = host.parentElement;

    while (node) {
        if (
            node.scrollHeight > node.clientHeight &&
            node !== document.body &&
            node !== document.documentElement
        ) {
            records.push({
                node,
                top: node.scrollTop
            });
        }

        node = node.parentElement;
    }

    return records;
}

function restoreScroll(records) {
    for (const item of records) {
        if (item.node.isConnected) {
            item.node.scrollTop = item.top;
        }
    }
}

function makePrompt(item, enabled) {
    const source = item.prompt;

    if (
        !source ||
        source.marker ||
        !normalize(source.content)
    ) {
        throw new Error('收藏缺少有效正文');
    }

    const number = (value, fallback) =>
        typeof value === 'number' &&
        Number.isFinite(value)
            ? value
            : fallback;

    const prompt = {
        name: String(item.name).trim(),
        content: source.content,
        role: String(source.role || 'system'),
        enabled,
        marker: false,
        system_prompt: false,
        readOnly: false,
        forbid_overrides:
            source.forbid_overrides === true,
        injection_position: number(
            source.injection_position,
            0
        ),
        injection_depth: number(
            source.injection_depth,
            4
        ),
        injection_order: number(
            source.injection_order,
            100
        ),
        injection_trigger:
            Array.isArray(source.injection_trigger)
                ? source.injection_trigger.filter(
                    value => typeof value === 'string'
                )
                : []
    };

    if (typeof source.attach_role === 'string') {
        prompt.attach_role = source.attach_role;
    }

    if (typeof source.attach_side === 'string') {
        prompt.attach_side = source.attach_side;
    }

    if (Number.isFinite(source.attach_index)) {
        prompt.attach_index = source.attach_index;
    }

    if (source.fields !== undefined) {
        prompt.fields = clone(source.fields);
    }

    return prompt;
}

export function createInsertion(options) {
    const {
        host,
        getManager,
        getModel,
        getPreset,
        isBusy,
        refresh,
        notify,
        groupEnabled,
        buildInsertionModel,
        setInsertionBusy,
        readLibrary,
        commitLibrary,
        openPanel,
        closePanel,
        field,
        selectField,
        footer
    } = options;

    let disposed = false;
    let saving = false;

    const stylesheet = create('link');

    stylesheet.rel = 'stylesheet';

    stylesheet.href = new URL(
        './insertion.css',
        import.meta.url
    ).href;

    document.head.appendChild(stylesheet);

    function context() {
        const model = getModel();
        const pm = getManager();

        if (
            disposed ||
            saving ||
            isBusy() ||
            !model ||
            !pm?.serviceSettings ||
            pm.activeCharacter == null ||
            model.preset !== getPreset()
        ) {
            throw new Error('请等待预设同步完成');
        }

        const character = pm.activeCharacter;

        const order = pm.getPromptOrderForCharacter(
            character
        );

        const prompts = pm.serviceSettings.prompts;

        const slots = pm.serviceSettings.prompt_order
            .filter(item =>
                String(item.character_id) ===
                String(character.id)
            );

        if (
            !Array.isArray(prompts) ||
            !Array.isArray(order) ||
            slots.length !== 1 ||
            slots[0].order !== order ||
            Object.isFrozen(prompts) ||
            Object.isFrozen(order)
        ) {
            throw new Error('当前原生排列暂不可写入');
        }

        const ids = order.map(
            item => String(item.identifier)
        );

        const known = new Set(
            flatten(model).map(item => item.id)
        );

        if (
            known.size !== ids.length ||
            new Set(ids).size !== ids.length ||
            ids.some(id => !known.has(id))
        ) {
            throw new Error('条目正在同步，请稍后再试');
        }

        return {
            pm,
            model,
            character,
            preset: model.preset,
            order,
            prompts,
            ids,
            settings: pm.serviceSettings,
            storage: localStorage.getItem(PERSONAL_KEY)
        };
    }

    function verify(session) {
        const {
            pm,
            model,
            preset,
            character,
            order,
            prompts,
            settings,
            ids,
            storage
        } = session;

        if (
            disposed ||
            getPreset() !== preset ||
            getModel() !== model ||
            getManager() !== pm ||
            pm.activeCharacter !== character ||
            pm.serviceSettings !== settings ||
            settings.prompts !== prompts ||
            pm.getPromptOrderForCharacter(character) !== order ||
            !same(
                order.map(item => String(item.identifier)),
                ids
            ) ||
            localStorage.getItem(PERSONAL_KEY) !== storage
        ) {
            throw new Error('预设已经变化，请重新选择');
        }
    }

    function groupName(model, id) {
        return model.groups.find(
            group => group.id === id
        )?.name || '独立条目';
    }

    function resolveTarget(session, target) {
        const { model, ids } = session;

        if (target.type === 'start') {
            return {
                index: 0,
                groupId: null,
                label: '预设最前方'
            };
        }

        if (target.type === 'end') {
            return {
                index: ids.length,
                groupId: null,
                label: '预设最末尾'
            };
        }

        if (target.type === 'groupBefore' || target.type === 'groupAfter') {
            const group = model.groups.find(item => item.id === target.id);
            if (!group) throw new Error('目标分组不存在');

            const members = new Set(group.children.map(item => item.id));
            const positions = ids.map((id, index) => members.has(id) ? index : -1).filter(index => index >= 0);
            if (!positions.length) throw new Error('找不到分组成员');

            const after = target.type === 'groupAfter';
            return {
                index: after ? Math.max(...positions) + 1 : Math.min(...positions),
                groupId: null,
                label: `「${group.name}」${after ? '下方' : '上方'}`
            };
        }

        if (target.type === 'group') {
            const group = model.groups.find(
                item => item.id === target.id
            );

            if (!group) {
                throw new Error('目标分组不存在');
            }

            const members = new Set(
                group.children.map(item => item.id)
            );

            let index = -1;

            ids.forEach((id, position) => {
                if (members.has(id)) {
                    index = position + 1;
                }
            });

            if (index < 0) {
                if (group.children.length || !group.keepEmpty) {
                    throw new Error('找不到分组成员');
                }
                index = ids.length;
            }

            return {
                index,
                groupId: group.id,
                label: group.children.length ? `「${group.name}」末尾` : `「${group.name}」第一个条目`
            };
        }

        const index = ids.indexOf(target.id);

        const prompt = flatten(model).find(
            item => item.id === target.id
        );

        if (index < 0 || !prompt) {
            throw new Error('找不到目标条目');
        }

        return {
            index: index + Number(target.type === 'after'),
            groupId: owners(model).get(target.id) || null,
            label:
                `「${prompt.name}」` +
                (target.type === 'after' ? '下方' : '上方')
        };
    }

    async function insert(
    session,
    items,
    target,
    state,
    newGroupName = null,
    relink = false,
    operation = '插入'
) {

        if (saving || isBusy() || disposed) return;

        const {
            pm,
            model,
            order,
            prompts,
            settings,
            ids,
            preset,
            storage,
            character
        } = session;

        const scroll = captureScroll(host);

        let submitted = false;
        let personalWritten = false;
        let writtenRaw = null;

        const inserted = [];

        const oldOrder = order.slice();
        const oldPrompts = prompts.slice();

        try {
            verify(session);

            if (!items.length) {
                throw new Error('请先选择收藏');
            }

            const destination = resolveTarget(
                session,
                target
            );

            const data = JSON.parse(storage || '{}');

            if (
                !data ||
                typeof data !== 'object' ||
                Array.isArray(data)
            ) {
                throw new Error('个人分组数据异常');
            }

            const key =
                'preset:' + encodeURIComponent(preset);

            const record = data[key] || {};

            if (
                typeof record !== 'object' ||
                Array.isArray(record) ||
                (
                    record.assignments != null &&
                    (
                        typeof record.assignments !== 'object' ||
                        Array.isArray(record.assignments)
                    )
                )
            ) {
                throw new Error('成员归属数据异常');
            }

            const assignments = {
    ...(record.assignments || {})
};

if (newGroupName !== null) {
    const value = newGroupName.trim();

    if (!value) {
        throw new Error('请输入分组名称');
    }

    if (
        model.groups.some(group =>
            group.name.trim() === value
        )
    ) {
        throw new Error('当前预设已存在同名分组');
    }

    if (
        record.custom != null &&
        !Array.isArray(record.custom)
    ) {
        throw new Error('个人分组记录异常');
    }

    const groupId = 'personal:' + uid();

    record.custom = [
        ...(record.custom || []),
        {
            id: groupId,
            name: value,
            keepEmpty: true,
            enabled: true,
            collapsed: false
        }
    ];

    destination.groupId = groupId;
}

const reserved = new Set(
    prompts.map(item => item.identifier)
);


            const linkingIds = new Set();

            for (const item of items) {
                let id;

                if (relink) {
                    id = item.id;
                    const source = pm.getPromptById(id);
                    if (
                        typeof id !== 'string' || !id ||
                        !source || source !== item.source ||
                        JSON.stringify(source) !== item.snapshot ||
                        source.marker || source.readOnly ||
                        source.system_prompt !== false ||
                        ids.includes(id) || linkingIds.has(id) ||
                        prompts.filter(entry => entry?.identifier === id).length !== 1
                    ) {
                        throw new Error('提示词已变化、受到保护或已经链接，请重新打开列表');
                    }
                    linkingIds.add(id);
                } else {
                    do {
                        id = uid();
                    } while (reserved.has(id));
                    reserved.add(id);
                }

                const enabled =
                    state === 'on'
                        ? true
                        : state === 'off'
                            ? false
                            : item.enabled !== false;

                inserted.push({
                    id,
                    enabled,
                    prompt: relink ? item.source : makePrompt(item, enabled)
                });

                assignments['p:' + id] =
                    destination.groupId;
            }

            record.assignments = assignments;
            data[key] = record;

            writtenRaw = JSON.stringify(data);

            saving = true;
            setInsertionBusy(true);

            verify(session);

            for (const item of inserted) {
                if (relink) continue;

                pm.addPrompt(item.prompt, item.id);

                const created = pm.getPromptById(item.id);

                if (
                    !created ||
                    created.identifier !== item.id ||
                    created.content !== item.prompt.content ||
                    created.marker !== false ||
                    created.system_prompt !== false
                ) {
                    throw new Error('原生新建条目校验失败');
                }
            }

            if (
                prompts.length !==
                oldPrompts.length + (relink ? 0 : inserted.length)
            ) {
                throw new Error('原生提示词数量异常');
            }

            if (relink && !same(prompts, oldPrompts)) {
                throw new Error('提示词原件发生变化');
            }

            order.splice(
                destination.index,
                0,
                ...inserted.map(item => ({
                    identifier: item.id,
                    enabled: item.enabled
                }))
            );

            const expected = ids.slice();

            expected.splice(
                destination.index,
                0,
                ...inserted.map(item => item.id)
            );

            const actual =
                pm.getPromptOrderForCharacter(character);

            if (
                actual !== order ||
                !same(
                    actual.map(item => item.identifier),
                    expected
                )
            ) {
                throw new Error('原生插入位置校验失败');
            }

            localStorage.setItem(
                PERSONAL_KEY,
                writtenRaw
            );

            personalWritten = true;

            const checked = buildInsertionModel(
                settings,
                expected.map(id => ({ id })),
                preset
            );

            const beforeOwners = owners(model);
            const afterOwners = owners(checked);

            for (const id of ids) {
                if (
                    (beforeOwners.get(id) || null) !==
                    (afterOwners.get(id) || null)
                ) {
                    throw new Error('其他成员归属发生变化');
                }
            }

            for (const item of inserted) {
                if (
                    (afterOwners.get(item.id) || null) !==
                    destination.groupId
                ) {
                    throw new Error('收藏分组归属校验失败');
                }
            }

            if (
                getPreset() !== preset ||
                getManager() !== pm ||
                pm.activeCharacter !== character ||
                pm.serviceSettings !== settings
            ) {
                throw new Error('预设已切换，取消插入');
            }

            const pending = pm.saveServiceSettings();

            submitted = true;

            closePanel();

            const confirmed = await Promise.race([
                Promise.resolve(pending).then(result => result !== false),
                new Promise(resolve =>
                    window.setTimeout(
                        () => resolve(false),
                        6000
                    )
                )
            ]);

            if (
                !disposed &&
                getPreset() === preset &&
                getManager() === pm &&
                pm.activeCharacter === character &&
                pm.serviceSettings === settings
            ) {
                await pm.render(false);

                const savedOrder = pm.getPromptOrderForCharacter(character);
                const savedPrompts = settings.prompts;
                if (
                    !Array.isArray(savedOrder) ||
                    !Array.isArray(savedPrompts) ||
                    !same(savedOrder.map(entry => entry.identifier), expected) ||
                    inserted.some(item => {
                        const source = savedPrompts.find(entry => entry.identifier === item.id);
                        return !source || source.content !== item.prompt.content || source.name !== item.prompt.name;
                    })
                ) {
                    notify('保存后条目校验未通过，请检查当前预设');
                    return;
                }

                if (confirmed) {
                    options.bubbleReact?.(relink ? 'link' : operation === '创建' ? 'create' : 'insert');
                }

                notify(
                    confirmed
                        ? `已${relink ? '链接' : operation} ${inserted.length} 条提示词`
                        : '已提交插入，请核对保存结果'
                );
            }

        } catch (error) {
            if (!submitted) {
                if (
                    settings.prompts === prompts &&
                    prompts.length !== oldPrompts.length
                ) {
                    prompts.splice(
                        0,
                        prompts.length,
                        ...oldPrompts
                    );
                }

                if (
                    settings.prompt_order.some(
                        item => item.order === order
                    )
                ) {
                    order.splice(
                        0,
                        order.length,
                        ...oldOrder
                    );
                }

                if (personalWritten) {
                    try {
                        if (
                            localStorage.getItem(
                                PERSONAL_KEY
                            ) === writtenRaw
                        ) {
                            if (storage === null) {
                                localStorage.removeItem(
                                    PERSONAL_KEY
                                );
                            } else {
                                localStorage.setItem(
                                    PERSONAL_KEY,
                                    storage
                                );
                            }
                        }
                    } catch {
                        notify('请检查个人分组备份');
                    }
                }
            }

            notify(
                submitted
                    ? '插入已提交，请核对原生保存结果'
                    : error.message
            );

        } finally {
            saving = false;

            if (!disposed) {
                setInsertionBusy(false);

                if (
                    getPreset() === preset &&
                    getManager() === pm
                ) {
                    refresh();

                    restoreScroll(scroll);

                    requestAnimationFrame(() => {
                        requestAnimationFrame(() => {
                            if (
                                !disposed &&
                                getPreset() === preset &&
                                getManager() === pm
                            ) {
                                restoreScroll(scroll);
                            }
                        });
                    });
                }
            }
        }
    }

    function chooseTarget(initial, collection = null) {
        choose({ type: 'end' }, initial, collection);
    }

    function mountLocation(body, session, initial, onChange) {
        let target = { ...initial };
        let destination = resolveTarget(session, target);

        const location = button('fi-location fi-location-button', '');
        const info = create('span', 'fi-location-main');
        const caption = create('span', 'fi-location-caption', '插入位置');
        const label = create('span', 'fi-destination');
        const owner = create('span', 'fi-owner');
        const arrow = icon('fa-chevron-right');
        info.append(caption, label);
        location.append(info, owner, arrow);
        body.appendChild(location);

        const hint = create('div', 'fi-hint');
        body.appendChild(hint);

        function update() {
            destination = resolveTarget(session, target);
            label.textContent = destination.label;
            owner.textContent = groupName(session.model, destination.groupId);
            location.setAttribute('aria-label', '修改插入位置：' + destination.label);
            const group = session.model.groups.find(item => item.id === destination.groupId);
            hint.hidden = !group || groupEnabled(session.preset, group);
            hint.textContent = hint.hidden ? '' : '目标分组当前已关闭';
        }

        update();

        location.addEventListener('click', () => {
            try {
                verify(session);
                if (saving || isBusy() || !body.isConnected) return;

                const sheet = body.closest('.fl-sheet');
                if (!sheet || sheet.querySelector('.fi-position-page')) return;

                const header = sheet.querySelector('.fl-sheet-header');
                const top = body.scrollTop;
                const page = create('div', 'fl-sheet-body fi-position-page');
                const nav = create('div', 'fi-position-header');
                const back = button('fi-position-back', '‹ 返回');
                nav.append(back, create('strong', '', '选择插入位置'));

                const search = create('input', 'fi-search');
                search.type = 'search';
                search.placeholder = '搜索分组或条目';
                search.setAttribute('aria-label', '搜索插入位置');

                const list = create('div', 'fi-target-list');
                const opened = new Set();
                const ownerId = destination.groupId;
                if (ownerId) opened.add(ownerId);

                page.append(nav, search, list);
                body.hidden = true;
                if (header) header.hidden = true;
                sheet.appendChild(page);

                function leave() {
                    page.remove();
                    body.hidden = false;
                    if (header) header.hidden = false;
                    body.scrollTop = top;
                }

                function pick(next) {
                    try {
                        verify(session);
                        resolveTarget(session, next);
                        target = { ...next };
                        update();
                        leave();
                        onChange?.(target, destination);
                    } catch (error) {
                        notify(error.message);
                    }
                }

                function choice(parent, text, next) {
                    const control = button('fi-side', text);
                    control.setAttribute('aria-pressed', String(target.type === next.type && target.id === next.id));
                    control.addEventListener('click', () => pick(next));
                    parent.appendChild(control);
                }

                function edge(label, type, symbol) {
                    const row = button('fi-target-row', '');
                    row.append(icon(symbol), create('span', '', label));
                    row.setAttribute('aria-pressed', String(target.type === type));
                    row.addEventListener('click', () => pick({ type }));
                    list.appendChild(row);
                }

                function promptRow(prompt, member) {
                    const row = create('div', 'fi-position-row' + (member ? ' fi-position-member' : ''));
                    row.appendChild(create('span', 'fi-position-name', prompt.name));
                    choice(row, '上方', { type: 'before', id: prompt.id });
                    choice(row, '下方', { type: 'after', id: prompt.id });
                    list.appendChild(row);
                }

                function render(keep = false) {
                    const scroll = keep ? list.scrollTop : 0;
                    const word = search.value.trim().toLowerCase();
                    list.replaceChildren();

                    if (!word) {
                        edge('预设最前方', 'start', 'fa-arrow-up');
                        edge('预设最末尾', 'end', 'fa-arrow-down');
                    }

                    for (const item of session.model.items) {
                        if (item.type === 'prompt') {
                            if (item.prompt.name.toLowerCase().includes(word)) promptRow(item.prompt, false);
                            continue;
                        }

                        const group = item.group;
                        const match = group.name.toLowerCase().includes(word);
                        const members = group.children.filter(prompt => match || prompt.name.toLowerCase().includes(word));
                        if (!match && !members.length) continue;

                        const row = create('div', 'fi-position-row fi-position-group');
                        const title = button('fi-position-name', '');
                        const empty = group.children.length === 0;
                        const expanded = !empty && (Boolean(word) || opened.has(group.id));
                        if (!empty) title.setAttribute('aria-expanded', String(expanded));
                        title.append(icon(empty ? 'fa-folder' : expanded ? 'fa-chevron-down' : 'fa-chevron-right'), create('span', '', group.name + (empty ? ' · 空分组' : '')));
                        title.addEventListener('click', () => {
                            if (empty) {
                                pick({ type: 'group', id: group.id });
                                return;
                            }
                            if (word) return;
                            if (opened.has(group.id)) opened.delete(group.id);
                            else opened.add(group.id);
                            render(true);
                        });
                        row.appendChild(title);
                        if (!empty) choice(row, '上方', { type: 'groupBefore', id: group.id });
                        choice(row, '组内', { type: 'group', id: group.id });
                        if (!empty) choice(row, '下方', { type: 'groupAfter', id: group.id });
                        list.appendChild(row);
                        if (expanded) members.forEach(prompt => promptRow(prompt, true));
                    }

                    if (!list.childElementCount) list.appendChild(create('div', 'fi-empty', '没有找到相关位置'));
                    list.scrollTop = scroll;
                }

                back.addEventListener('click', leave);
                search.addEventListener('input', () => render());
                render();
            } catch (error) {
                notify(error.message);
            }
        });

        return {
            location,
            owner,
            hint,
            get target() { return target; },
            get destination() { return destination; }
        };
    }

    function choose(
    target,
    initial = [],
    collection = null
) {

        try {
            const session = context();
            const data = readLibrary();

            if (!data.items.length) {
                notify('收藏库里还没有提示词');
                return;
            }

            const destination = resolveTarget(
                session,
                target
            );

            const body = openPanel('插入收藏');

            body.classList.add('fi-body');

            const selected = new Set(
                initial.filter(id =>
                    data.items.some(item => item.id === id)
                )
            );

            const collapsed = new Set();

            const existing = new Set();

            for (const id of session.ids) {
                const prompt =
                    session.pm.getPromptById(id);

                const text = normalize(prompt?.content);

                if (text) existing.add(text);
            }

            function duplicate(item) {
                return existing.has(
                    normalize(item.prompt.content)
                );
            }

            const picker = mountLocation(body, session, target, (next, resolved) => {
                target = next;
                Object.assign(destination, resolved);
                confirmedDuplicates = false;
                picker.hint.hidden = true;
                if (structure?.value === 'group') picker.owner.textContent = '新建独立分组';
                update();
            });
            const location = picker.location;
            picker.hint.hidden = true;

let structure = null;
let collectionName = null;

if (collection) {
    structure = selectField(
        body,
        '插入方式',
        [
            {
                value: 'group',
                label: '保留分组结构'
            },
            {
                value: 'items',
                label: '仅插入分组成员'
            }
        ],
        'group'
    );

    collectionName = field(
        body,
        '分组名称',
        collection.name
    );

    const ownerLabel = location.querySelector(
        '.fi-owner'
    );

    function updateStructure() {
        const grouped = structure.value === 'group';

        collectionName.parentElement.hidden =
            !grouped;

        ownerLabel.textContent = grouped
            ? '新建独立分组'
            : groupName(
                session.model,
                destination.groupId
            );
    }

    structure.addEventListener('change', () => {
        updateStructure();
        confirmedDuplicates = false;
        update();
    });

    updateStructure();
}


            const search = create(
                'input',
                'fi-search'
            );

            search.type = 'search';
            search.placeholder = '搜索收藏名称或正文';

            const tools = create(
                'div',
                'fi-tools'
            );

            const amount = create(
                'span',
                'fi-amount'
            );

            const all = button(
                'fi-text-button',
                '全选'
            );

            const clear = button(
                'fi-text-button',
                '清空'
            );

            tools.append(amount, all, clear);

            const list = create(
                'div',
                'fi-collection-list'
            );

            body.append(search, tools, list);

            const state = selectField(
                body,
                '插入后的开启状态',
                [
                    {
                        value: 'original',
                        label: '保留收藏原状态'
                    },
                    {
                        value: 'on',
                        label: '全部开启'
                    },
                    {
                        value: 'off',
                        label: '全部关闭'
                    }
                ],
                'original'
            );

            const hint = create(
                'div',
                'fi-hint'
            );

            body.appendChild(hint);

            let confirmedDuplicates = false;

            function chosen() {
                return [...selected]
                    .map(id =>
                        data.items.find(
                            item => item.id === id
                        )
                    )
                    .filter(Boolean);
            }

            function update() {
                amount.textContent =
                    `已选 ${selected.size}/${data.items.length}`;

                const repeated = chosen().filter(
                    duplicate
                ).length;

                const messages = [];

                if (repeated) {
                    messages.push(
                        `${repeated} 条正文已存在`
                    );
                }

                if (
    destination.groupId &&
    structure?.value !== 'group'
) {

                    const group =
                        session.model.groups.find(
                            item =>
                                item.id === destination.groupId
                        );

                    if (
                        group &&
                        !groupEnabled(
                            session.preset,
                            group
                        )
                    ) {
                        messages.push('目标分组当前已关闭');
                    }
                }

                hint.textContent = messages.join(' · ');
                hint.hidden = !messages.length;

                const save = body.querySelector(
                    '.fl-save'
                );

                if (save) {
                    save.disabled =
                        !selected.size || saving;

                    save.textContent =
                        confirmedDuplicates
                            ? '仍然插入'
                            : '确认插入';
                }
            }

            function itemRow(item, member) {
                const row = button(
                    'fi-row' + (member ? ' fi-member' : ''),
                    ''
                );

                const check = create(
                    'span',
                    'fi-check'
                );

                check.appendChild(icon('fa-check'));

                row.setAttribute(
                    'aria-pressed',
                    String(selected.has(item.id))
                );

                row.append(
                    check,
                    create(
                        'span',
                        'fi-item-name',
                        item.name
                    )
                );

                if (duplicate(item)) {
                    row.appendChild(
                        create(
                            'span',
                            'fi-existing',
                            '已存在'
                        )
                    );
                }

                row.addEventListener('click', () => {
                    if (selected.has(item.id)) {
                        selected.delete(item.id);
                    } else {
                        selected.add(item.id);
                    }

                    confirmedDuplicates = false;

                    row.setAttribute(
                        'aria-pressed',
                        String(selected.has(item.id))
                    );

                    render(true);
                });

                return row;
            }

            function matches(item) {
                const word = search.value
                    .trim()
                    .toLowerCase();

                const group = data.groups.find(
                    entry => entry.id === item.group
                );

                return (
                    item.name.toLowerCase().includes(word) ||
                    item.prompt.content
                        .toLowerCase()
                        .includes(word) ||
                    group?.name.toLowerCase().includes(word)
                );
            }

            function render(keepPosition = false) {
                const top = keepPosition
                    ? list.scrollTop
                    : 0;

                list.replaceChildren();

                for (const group of data.groups) {
                    const members = data.items.filter(
                        item =>
                            item.group === group.id &&
                            matches(item)
                    );

                    if (!members.length) continue;

                    const header = create(
                        'div',
                        'fi-group'
                    );

                    const title = button(
                        'fi-group-title',
                        ''
                    );

                    const arrow = icon(
                        collapsed.has(group.id)
                            ? 'fa-chevron-right'
                            : 'fa-chevron-down'
                    );

                    title.append(
                        arrow,
                        create(
                            'span',
                            '',
                            group.name
                        ),
                        create(
                            'span',
                            'fi-group-count',
                            `［${members.length}］`
                        )
                    );

                    title.addEventListener('click', () => {
                        if (collapsed.has(group.id)) {
                            collapsed.delete(group.id);
                        } else {
                            collapsed.add(group.id);
                        }

                        render(true);
                    });

                    const groupSelect = button(
                        'fi-group-select',
                        ''
                    );

                    groupSelect.setAttribute(
                        'aria-label',
                        `选择整个分组：${group.name}`
                    );

                    const checked = members.every(
                        item => selected.has(item.id)
                    );

                    groupSelect.setAttribute(
                        'aria-pressed',
                        String(checked)
                    );

                    const check = create(
                        'span',
                        'fi-check'
                    );

                    check.appendChild(icon('fa-check'));

                    groupSelect.appendChild(check);

                    groupSelect.addEventListener(
                        'click',
                        () => {
                            for (const item of members) {
                                if (checked) {
                                    selected.delete(item.id);
                                } else {
                                    selected.add(item.id);
                                }
                            }

                            confirmedDuplicates = false;

                            render(true);
                        }
                    );

                    header.append(title, groupSelect);

                    list.appendChild(header);

                    if (!collapsed.has(group.id)) {
                        for (const item of members) {
                            list.appendChild(
                                itemRow(item, true)
                            );
                        }
                    }
                }

                for (const item of data.items) {
                    if (!item.group && matches(item)) {
                        list.appendChild(
                            itemRow(item, false)
                        );
                    }
                }

                if (!list.childElementCount) {
                    list.appendChild(
                        create(
                            'div',
                            'fi-empty',
                            '没有找到相关收藏'
                        )
                    );
                }

                list.scrollTop = top;

                update();
            }

            all.addEventListener('click', () => {
                for (const item of data.items) {
                    if (matches(item)) {
                        selected.add(item.id);
                    }
                }

                confirmedDuplicates = false;

                render(true);
            });

            clear.addEventListener('click', () => {
                selected.clear();

                confirmedDuplicates = false;

                render(true);
            });

            search.addEventListener('input', () => {
                collapsed.clear();
                render();
            });

            footer(body, '确认插入', async () => {
                if (!selected.size || saving) return;

                const items = chosen();

                if (
                    !confirmedDuplicates &&
                    items.some(duplicate)
                ) {
                    confirmedDuplicates = true;
                    update();
                    return;
                }

                const save = body.querySelector(
                    '.fl-save'
                );

                save.disabled = true;
                save.textContent = '正在插入';

                try {
                    await insert(
    session,
    items,
    target,
    state.value,
    structure?.value === 'group'
        ? collectionName.value
        : null
);

                } finally {
                    if (body.isConnected) {
                        update();
                    }
                }
            });

            render();

        } catch (error) {
            notify(error.message);
        }
    }

    function captureGroup(group) {
        try {
            const session = context();

            if (!session.model.groups.includes(group)) {
                throw new Error('分组已变化，请重新打开');
            }

            const records = [];

            for (const prompt of group.children) {
                const source = session.pm.getPromptById(
                    prompt.id
                );

                if (
                    !source ||
                    source.marker ||
                    !normalize(source.content)
                ) continue;

                const snapshot = clone(source);

                delete snapshot.identifier;

                records.push({
                    id: uid(),
                    name: prompt.name,
                    enabled: prompt.enabled,
                    sourcePreset: session.preset,
                    sourceId: prompt.id,
                    createdAt: Date.now(),
                    updatedAt: Date.now(),
                    prompt: snapshot
                });
            }

            if (!records.length) {
                throw new Error('该分组没有可收藏的固定正文');
            }

            const body = openPanel('收藏整个分组');

            const name = field(
                body,
                '收藏分组名称',
                group.name
            );

            const skipped =
                group.children.length - records.length;

            body.appendChild(
                create(
                    'div',
                    'fi-hint',
                    `可收藏 ${records.length} 条` +
                    (skipped
                        ? `，跳过 ${skipped} 条动态或空白条目`
                        : '')
                )
            );

            footer(body, '确认收藏', () => {
                const value = name.value.trim();

                if (!value) {
                    notify('请输入分组名称');
                    return;
                }

                try {
                    verify(session);
                } catch (error) {
                    notify(error.message);
                    return;
                }

                const success = commitLibrary(data => {
                    if (
                        data.groups.some(
                            item => item.name === value
                        )
                    ) {
                        throw new Error('已存在同名收藏分组');
                    }

                    const id = uid();

                    data.groups.push({
                        id,
                        name: value
                    });

                    for (const item of records) {
                        data.items.push({
                            ...item,
                            group: id
                        });
                    }
                });

                if (success) {
                    options.bubbleReact?.('favorite');
                    notify(`已收藏 ${records.length} 条提示词`);
                }
            });

        } catch (error) {
            notify(error.message);
        }
    }

function duplicatePrompt(prompt) {
    try {
        const session = context();

        if (
            !flatten(session.model).includes(prompt)
        ) {
            throw new Error('条目已经变化');
        }

        const source = session.pm.getPromptById(
            prompt.id
        );

        if (
            !source ||
            source.marker ||
            !normalize(source.content)
        ) {
            throw new Error('此条目没有可复制的固定正文');
        }

        const snapshot = clone(source);

        delete snapshot.identifier;

        const item = {
            name: prompt.name + '（副本）',
            enabled: prompt.enabled,
            prompt: snapshot
        };

        void insert(
            session,
            [item],
            {
                type: 'after',
                id: prompt.id
            },
            'original'
        );

    } catch (error) {
        notify(error.message);
    }
}

function newPrompt(target) {
    try {
        const session = context();

        const destination = resolveTarget(
            session,
            target
        );

        const body = openPanel('新建提示词');

        mountLocation(body, session, target, (next, resolved) => {
            target = next;
            Object.assign(destination, resolved);
        });

        const name = field(
            body,
            '条目名称',
            ''
        );

        name.placeholder = '输入提示词名称';

        const role = selectField(
            body,
            '角色类型',
            [
                {
                    value: 'system',
                    label: 'System'
                },
                {
                    value: 'user',
                    label: 'User'
                },
                {
                    value: 'assistant',
                    label: 'Assistant'
                }
            ],
            'system'
        );

        const content = field(
            body,
            '提示词正文',
            '',
            true
        );

        content.placeholder = '输入提示词内容';

        const state = selectField(
            body,
            '条目状态',
            [
                {
                    value: 'on',
                    label: '开启'
                },
                {
                    value: 'off',
                    label: '关闭'
                }
            ],
            'on'
        );

        const advanced = create(
            'details',
            'fi-advanced'
        );

        advanced.appendChild(
            create(
                'summary',
                '',
                '注入设置'
            )
        );

        body.appendChild(advanced);

        const position = selectField(
            advanced,
            '注入位置',
            [
                {
                    value: '0',
                    label: '按照预设排列'
                },
                {
                    value: '1',
                    label: '指定深度'
                }
            ],
            '0'
        );

        const depth = field(
            advanced,
            '注入深度',
            '4'
        );

        depth.type = 'number';
        depth.min = '0';
        depth.step = '1';

        const injectionOrder = field(
            advanced,
            '注入顺序',
            '100'
        );

        injectionOrder.type = 'number';
        injectionOrder.step = '1';

        const forbid = selectField(
            advanced,
            '禁止覆盖',
            [
                {
                    value: 'no',
                    label: '否'
                },
                {
                    value: 'yes',
                    label: '是'
                }
            ],
            'no'
        );

        function updateDepth() {
            const show = position.value === '1';

            depth.parentElement.hidden = !show;
            injectionOrder.parentElement.hidden = !show;
        }

        position.addEventListener(
            'change',
            updateDepth
        );

        updateDepth();

        footer(body, '创建条目', async () => {
            if (saving || isBusy()) return;

            const value = name.value.trim();

            if (!value) {
                notify('请输入条目名称');
                return;
            }

            if (!content.value.trim()) {
                notify('请输入提示词正文');
                return;
            }

            const depthValue = Number(depth.value);
            const orderValue = Number(
                injectionOrder.value
            );

            if (
                !depth.value.trim() ||
                !injectionOrder.value.trim() ||
                !Number.isSafeInteger(depthValue) ||
                depthValue < 0 ||
                !Number.isSafeInteger(orderValue)
            ) {
                notify('请检查注入深度和顺序');
                return;
            }

            const item = {
                name: value,
                enabled: state.value === 'on',
                prompt: {
                    name: value,
                    content: content.value,
                    role: role.value,
                    injection_position: Number(
                        position.value
                    ),
                    injection_depth: depthValue,
                    injection_order: orderValue,
                    injection_trigger: [],
                    forbid_overrides:
                        forbid.value === 'yes'
                }
            };

            const save = body.querySelector(
                '.fl-save'
            );

            save.disabled = true;
            save.textContent = '正在创建';

            try {
                await insert(
                    session,
                    [item],
                    target,
                    state.value,
                    null,
                    false,
                    '创建'
                );
            } finally {
                if (body.isConnected) {
                    save.disabled = false;
                    save.textContent = '创建条目';
                }
            }
        });

    } catch (error) {
        notify(error.message);
    }
}


    const existingManager = createExistingManager({
        ...options,
        context,
        verify,
        mountLocation,
        link(session, items, target, state) {
            return insert(session, items, target, state, null, true, '链接');
        }
    });

    function onGroupAction(event) {
        const { action, group } = event.detail || {};

        if (!group || disposed) return;

        if (action === 'capture') {
    captureGroup(group);
}

if (action === 'create') {
    newPrompt({
        type: 'group',
        id: group.id
    });
}


        if (action === 'insert') {
            choose({
                type: 'group',
                id: group.id
            });
        }
    }

    host.addEventListener(
        'folio-library-group',
        onGroupAction
    );

    function dispose() {
        disposed = true;
        existingManager.dispose();

        stylesheet.remove();

        host.removeEventListener(
            'folio-library-group',
            onGroupAction
        );
    }

    return {
    choose,
    duplicatePrompt,
    newPrompt,

    openExisting() {
        existingManager.open();
    },

    createIndependent() {
        newPrompt({
            type: 'end'
        });
    },

    insertFromLibrary() {
        chooseTarget([]);
    },

    insertItem(item) {


            chooseTarget([item.id]);
        },

        insertGroup(group) {
            try {
                const items = readLibrary().items
                    .filter(item => item.group === group.id);

                if (!items.length) {
                    notify('该收藏分组暂时没有成员');
                    return;
                }

                chooseTarget(
    items.map(item => item.id),
    {
        id: group.id,
        name: group.name
    }
);

            } catch (error) {
                notify(error.message);
            }
        },

        dispose,

        get saving() {
            return saving;
        }
    };
}
