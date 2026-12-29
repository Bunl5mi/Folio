import { retainPersonalGroups } from './groups.js?compat=dual-1&empty=1';

const PERSONAL_KEY = 'ruru_folio_personal_v2';

function sameOrder(a, b) {
    return a.length === b.length &&
        a.every((id, index) => id === b[index]);
}

function identity(entry) {
    return String(entry?.identifier ?? '');
}

function scrollParent(node) {
    let parent = node.parentElement;

    while (parent) {
        const style = getComputedStyle(parent);

        if (
            /(auto|scroll)/.test(style.overflowY) &&
            parent.scrollHeight > parent.clientHeight
        ) {
            return parent;
        }

        parent = parent.parentElement;
    }

    return document.scrollingElement;
}

function makeHandle(label) {
    const handle = document.createElement('button');

    handle.type = 'button';
    handle.className = 'folio-drag-handle';
    handle.title = label;

    handle.setAttribute('aria-label', label);

    handle.innerHTML = `
        <span
            class="fa-solid fa-grip-vertical"
            aria-hidden="true">
        </span>
    `;

    return handle;
}

function readPersonalData() {
    const raw = localStorage.getItem(PERSONAL_KEY);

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

export function createDrag(options) {
    const {
        root,
        getManager,
        getModel,
        getPreset,
        getList,
        buildModel,
        isBusy,
        setBusy,
        refresh,
        notify
    } = options;

    let session = null;
    let disposed = false;
    let saving = false;
    let frame = 0;

    const line = document.createElement('div');

    line.className = 'folio-drag-line';

    const ghost = document.createElement('div');

    ghost.className = 'folio-drag-ghost';

    function managerOrder(pm) {
        return pm.getPromptOrderForCharacter(
            pm.activeCharacter
        );
    }

    function movable(id) {
        const list = getList();

        if (!list) return false;

        const row = [...list.children].find(node =>
            node.getAttribute('data-pm-identifier') === id
        );

        return Boolean(
            row?.classList.contains(
                'completion_prompt_manager_prompt_draggable'
            )
        );
    }

    function addPromptHandle(row, prompt) {
        if (!movable(prompt.id)) return;

        const handle = makeHandle('拖动条目');

        handle.dataset.dragKind = 'prompt';
        handle.dataset.dragId = prompt.id;

        row.prepend(handle);
    }

    function addGroupHandle(bar, group) {
        const allowed = group.children.every(
            prompt => movable(prompt.id)
        );

        const handle = makeHandle('拖动分组');

        handle.dataset.dragKind = 'group';
        handle.dataset.dragId = group.id;

        if (!group.children.length) {
            handle.disabled = true;
            handle.classList.add('folio-empty-grip');
            handle.title = '空分组加入成员后可排序';
            handle.setAttribute('aria-hidden', 'true');
        } else if (!allowed) {
            handle.disabled = true;
            handle.title = '分组包含原生固定条目';
        }

        bar.prepend(handle);
    }

    function getGroup(model, id) {
        return model.groups.find(
            group => group.id === id
        );
    }

    function owner(model, id) {
        return model.groups.find(group =>
            group.children.some(
                prompt => prompt.id === id
            )
        )?.id || null;
    }

    function start(event) {
        const handle = event.target.closest(
            '.folio-drag-handle'
        );

        if (
            !handle ||
            !root.contains(handle) ||
            handle.disabled ||
            disposed ||
            saving ||
            session ||
            isBusy() ||
            event.isPrimary === false ||
            event.button !== 0
        ) return;

        const model = getModel();
        const pm = getManager();

        if (
            !model ||
            !pm?.activeCharacter ||
            model.preset !== getPreset()
        ) return;

        const kind = handle.dataset.dragKind;
        const id = handle.dataset.dragId;

        const source = kind === 'group'
            ? handle.closest('.folio-group')
            : handle.closest('.folio-prompt');

        if (!source) return;

        const group = kind === 'group'
            ? getGroup(model, id)
            : null;

        const ids = group
            ? group.children.map(item => item.id)
            : [id];

        if (
            !ids.length ||
            !ids.every(movable)
        ) return;

        const order = managerOrder(pm);

        if (!Array.isArray(order)) return;

        const name = group
            ? group.name
            : source.querySelector(
                '.folio-prompt-text'
            )?.textContent || '未命名条目';

        session = {
            handle,
            source,
            kind,
            id,
            ids,
            model,
            manager: pm,
            character: pm.activeCharacter,
            preset: model.preset,
            order: order.map(identity),
            owner: kind === 'prompt'
                ? owner(model, id)
                : null,
            pointer: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            x: event.clientX,
            y: event.clientY,
            scroll: scrollParent(source),
            target: null,
            active: false,
            timer: 0,
            name,
            oldUserSelect: document.body.style.userSelect
        };

        try {
            handle.setPointerCapture(event.pointerId);
        } catch {
            session = null;
            return;
        }

        const current = session;

        current.timer = window.setTimeout(() => {
            if (
                disposed ||
                session !== current ||
                !source.isConnected ||
                getPreset() !== current.preset ||
                isBusy()
            ) {
                cancel();
                return;
            }

            current.active = true;

            document.body.style.userSelect = 'none';

            root.classList.add('folio-dragging');
            source.classList.add('folio-drag-source');

            ghost.textContent = kind === 'group'
                ? `${name} · ${ids.length} 条`
                : name;

            ghost.style.color =
                getComputedStyle(root).color;

            line.style.color =
                getComputedStyle(root).color;

            document.body.append(ghost, line);

            moveGhost();
            findTarget();

            frame = requestAnimationFrame(autoScroll);

        }, 240);
    }

    function moveGhost() {
        if (!session) return;

        const width = ghost.offsetWidth || 160;

        const x = Math.max(
            8,
            Math.min(
                window.innerWidth - width - 8,
                session.x - width / 2
            )
        );

        const y = Math.max(
            8,
            session.y - 54
        );

        ghost.style.transform =
            `translate3d(${x}px, ${y}px, 0)`;
    }

    function clearTarget() {
        root.querySelectorAll(
            '.folio-drop-inside'
        ).forEach(node => {
            node.classList.remove(
                'folio-drop-inside'
            );
        });

        line.hidden = true;

        if (session) {
            session.target = null;
        }
    }

    function putLine(rect, after) {
        line.hidden = false;

        line.style.left = `${rect.left + 5}px`;

        line.style.width =
            `${Math.max(0, rect.width - 10)}px`;

        line.style.top =
            `${after ? rect.bottom : rect.top}px`;
    }

    function findTarget() {
        const s = session;

        if (!s?.active) return;

        clearTarget();

        const rootRect = root.getBoundingClientRect();

        if (
            s.x < rootRect.left - 10 ||
            s.x > rootRect.right + 10 ||
            s.y < rootRect.top - 8 ||
            s.y > rootRect.bottom + 8
        ) return;

        const hits = document.elementsFromPoint(
            s.x,
            s.y
        );

        let target = null;

        for (const node of hits) {
            const candidate = node.closest(
                '.folio-group-bar, .folio-prompt, .folio-empty-add'
            );

            if (
                candidate &&
                root.contains(candidate)
            ) {
                target = candidate;
                break;
            }
        }

        if (!target) {
            const rows = [...root.querySelectorAll(
                '.folio-group-bar, .folio-prompt, .folio-empty-add'
            )].filter(node =>
                node.getClientRects().length
            );

            let best = 13;

            for (const row of rows) {
                const rect = row.getBoundingClientRect();

                const distance = Math.min(
                    Math.abs(s.y - rect.top),
                    Math.abs(s.y - rect.bottom)
                );

                if (distance < best) {
                    best = distance;
                    target = row;
                }
            }
        }

        if (!target) return;

        const wrapper = target.closest('.folio-group');

        const groupId = wrapper?.dataset.groupId || null;

        const targetGroup = groupId ? getGroup(s.model, groupId) : null;
        if (targetGroup && !targetGroup.children.length) {
            if (s.kind !== 'prompt' || !targetGroup.keepEmpty) return;
            s.target = { mode: 'inside', groupId, after: true };
            target.classList.add('folio-drop-inside');
            return;
        }

        if (
            s.kind === 'group' &&
            groupId === s.id
        ) return;

        if (s.kind === 'group') {
            const anchor = wrapper || target;

            const rect = anchor.getBoundingClientRect();

            const after = s.y >
                rect.top + rect.height / 2;

            s.target = {
                mode: 'block',
                groupId,
                id: groupId
                    ? null
                    : target.dataset.promptId,
                after
            };

            putLine(rect, after);

            return;
        }

        const rect = target.getBoundingClientRect();

        if (target.classList.contains('folio-group-bar')) {
            const ratio = (s.y - rect.top) /
                Math.max(1, rect.height);

            if (ratio > .24 && ratio < .76) {
                s.target = {
                    mode: 'inside',
                    groupId,
                    after: true
                };

                target.classList.add('folio-drop-inside');

                return;
            }

            const after = ratio >= .76;

            s.target = {
                mode: 'block',
                groupId,
                id: null,
                after
            };

            putLine(
                wrapper.getBoundingClientRect(),
                after
            );

            return;
        }

        if (target.dataset.promptId === s.id) {
            return;
        }

        const after = s.y >
            rect.top + rect.height / 2;

        s.target = {
            mode: 'row',
            id: target.dataset.promptId,
            groupId,
            after
        };

        putLine(rect, after);
    }

    function autoScroll() {
        const s = session;

        if (!s?.active || disposed) return;

        const parent = s.scroll;

        const rect =
            parent === document.scrollingElement
                ? {
                    top: 0,
                    bottom: window.innerHeight
                }
                : parent.getBoundingClientRect();

        const top = Math.max(0, rect.top);
        const bottom = Math.min(
            window.innerHeight,
            rect.bottom
        );

        const edge = 65;

        let speed = 0;

        if (s.y < top + edge) {
            speed = -Math.min(
                15,
                (top + edge - s.y) * .25
            );
        } else if (s.y > bottom - edge) {
            speed = Math.min(
                15,
                (s.y - bottom + edge) * .25
            );
        }

        if (speed && parent) {
            const before = parent.scrollTop;

            parent.scrollTop += speed;

            if (before !== parent.scrollTop) {
                findTarget();
            }
        }

        frame = requestAnimationFrame(autoScroll);
    }

    function move(event) {
        const s = session;

        if (!s || event.pointerId !== s.pointer) return;

        s.x = event.clientX;
        s.y = event.clientY;

        if (!s.active) {
            const distance = Math.hypot(
                s.x - s.startX,
                s.y - s.startY
            );

            if (distance > 10) {
                cancel();
            }

            return;
        }

        if (event.cancelable) event.preventDefault();

        moveGhost();
        findTarget();
    }

    function cleanup() {
        const s = session;

        if (!s) return;

        window.clearTimeout(s.timer);

        cancelAnimationFrame(frame);

        clearTarget();

        root.classList.remove('folio-dragging');
        s.source.classList.remove('folio-drag-source');

        document.body.style.userSelect =
            s.oldUserSelect;

        ghost.remove();
        line.remove();

        session = null;

        try {
            if (
                s.handle.hasPointerCapture(s.pointer)
            ) {
                s.handle.releasePointerCapture(s.pointer);
            }
        } catch {}
    }

    function cancel() {
        cleanup();
    }

    function calculate(s, target, order) {
        const moving = new Set(s.ids);

        const original = order.map(identity);

        const remaining = original.filter(
            id => !moving.has(id)
        );

        const movingIds = original.filter(
            id => moving.has(id)
        );

        if (movingIds.length !== s.ids.length) {
            throw new Error('拖动成员已经变化');
        }

        let targetGroup = s.owner;
        let position = -1;

        if (target.mode === 'row') {
            position = remaining.indexOf(target.id);

            if (position < 0) {
                throw new Error('目标条目不存在');
            }

            if (target.after) position++;

            targetGroup = target.groupId;

        } else if (target.mode === 'inside') {
            const group = getGroup(
                s.model,
                target.groupId
            );

            if (!group) {
                throw new Error('目标分组不存在');
            }

            const ids = new Set(
                group.children.map(item => item.id)
            );

            for (let i = 0; i < remaining.length; i++) {
                if (ids.has(remaining[i])) {
                    position = i + 1;
                }
            }

            if (position < 0) {
                if (group.children.length || !group.keepEmpty || s.kind !== 'prompt') return null;
                position = original.indexOf(s.id);
                if (position < 0) return null;
            }

            targetGroup = group.id;

        } else {
            const anchorGroup = target.groupId
                ? getGroup(s.model, target.groupId)
                : null;

            const anchorIds = new Set(
                anchorGroup
                    ? anchorGroup.children.map(
                        item => item.id
                    )
                    : [target.id]
            );

            const positions = [];

            remaining.forEach((id, index) => {
                if (anchorIds.has(id)) {
                    positions.push(index);
                }
            });

            if (!positions.length) {
                throw new Error('找不到目标位置');
            }

            position = target.after
                ? positions[positions.length - 1] + 1
                : positions[0];

            if (s.kind === 'prompt') {
                targetGroup = null;
            }
        }

        remaining.splice(position, 0, ...movingIds);

        if (
            remaining.length !== original.length ||
            new Set(remaining).size !== original.length ||
            original.some(id => !remaining.includes(id))
        ) {
            throw new Error('排序校验失败');
        }

        const byId = new Map(
            order.map(entry => [
                identity(entry),
                entry
            ])
        );

        return {
            ids: remaining,
            entries: remaining.map(id => byId.get(id)),
            targetGroup,
            groupChanged:
                s.kind === 'prompt' &&
                targetGroup !== s.owner,
            orderChanged:
                !sameOrder(original, remaining)
        };
    }

    function verify(s) {
        if (
            disposed ||
            getPreset() !== s.preset ||
            getManager() !== s.manager ||
            getModel() !== s.model ||
            s.manager.activeCharacter !== s.character
        ) {
            throw new Error('预设已切换，取消排序');
        }

        const order = managerOrder(s.manager);

        if (
            !Array.isArray(order) ||
            !sameOrder(order.map(identity), s.order)
        ) {
            throw new Error('原生顺序已经变化');
        }

        if (!s.ids.every(movable)) {
            throw new Error('包含不可移动的条目');
        }

        return order;
    }

    async function save(s, target) {
        if (saving || disposed || isBusy()) return;

        saving = true;
        setBusy(true);

        let submitted = false;
        let personalChanged = false;
        let storage = null;
        let slot = null;
        let previousOrder = null;
        let next = null;
        let message = '';

        try {
            const order = verify(s);

            next = calculate(s, target, order);

            if (
                !next ||
                (!next.groupChanged && !next.orderChanged)
            ) return;

            const pm = s.manager;

            const slots = pm.serviceSettings
                .prompt_order.filter(item =>
                    String(item.character_id) ===
                    String(s.character.id)
                );

            if (
                slots.length !== 1 ||
                slots[0].order !== order
            ) {
                throw new Error('当前排序记录不唯一');
            }

            slot = slots[0];
            previousOrder = slot.order;

            const personal = readPersonalData();

            storage = personal;

            if (next.groupChanged) {
                const key =
                    'preset:' + encodeURIComponent(
                        s.preset
                    );

                const record = personal.data[key] || {};

                if (
                    typeof record !== 'object' ||
                    Array.isArray(record)
                ) {
                    throw new Error('个人分组格式异常');
                }

                retainPersonalGroups(record, s.model, [s.id], next.targetGroup);

                record.assignments = {
                    ...(record.assignments || {}),
                    ['p:' + s.id]: next.targetGroup
                };

                personal.data[key] = record;

                localStorage.setItem(
                    PERSONAL_KEY,
                    JSON.stringify(personal.data)
                );

                personalChanged = true;
            }

            const checked = buildModel(
                pm.serviceSettings,
                next.ids.map(id => ({ id })),
                s.preset
            );

            const assignments = new Map();

            for (const group of checked.groups) {
                for (const child of group.children) {
                    assignments.set(child.id, group.id);
                }
            }

            for (const id of next.ids) {
                const expected =
                    s.kind === 'prompt' && id === s.id
                        ? next.targetGroup
                        : owner(s.model, id);

                const actual = assignments.get(id) || null;

                if (expected !== actual) {
                    throw new Error(
                        '排序会改变其他成员归属，已取消'
                    );
                }
            }

            verify(s);

            if (next.orderChanged) {
                slot.order = next.entries;

                if (
                    !sameOrder(
                        managerOrder(pm).map(identity),
                        next.ids
                    )
                ) {
                    throw new Error('原生排序写入失败');
                }

                const savingPromise =
                    pm.saveServiceSettings();

                submitted = true;

                const result = await Promise.race([
                    Promise.resolve(savingPromise)
                        .then(() => true),
                    new Promise(resolve =>
                        window.setTimeout(
                            () => resolve(false),
                            5000
                        )
                    )
                ]);

                if (!result) {
                    message = '排序已提交，尚未收到保存确认';
                }

                if (
                    !disposed &&
                    getPreset() === s.preset &&
                    getManager() === pm &&
                    pm.activeCharacter === s.character
                ) {
                    await pm.render(false);
                }
            }

        } catch (error) {
            if (!submitted) {
                if (
                    slot &&
                    next &&
                    slot.order === next.entries
                ) {
                    slot.order = previousOrder;
                }

                if (personalChanged && storage) {
                    try {
                        if (storage.raw === null) {
                            localStorage.removeItem(
                                PERSONAL_KEY
                            );
                        } else {
                            localStorage.setItem(
                                PERSONAL_KEY,
                                storage.raw
                            );
                        }
                    } catch {
                        message = '请核对个人分组备份';
                    }
                }
            }

            message = message || (
                submitted
                    ? '排序已提交，请核对保存结果'
                    : error.message
            );

        } finally {
            saving = false;

            if (!disposed) {
                setBusy(false);
                refresh();

                if (message) {
                    notify(message);
                }
            }
        }
    }

    function finish(event) {
        const s = session;

        if (!s || event.pointerId !== s.pointer) return;

        if (s.active) {
            s.x = event.clientX;
            s.y = event.clientY;

            findTarget();
        }

        const target = s.target;

        cleanup();

        if (s.active && target && !disposed) {
            void save(s, target);
        }
    }

    function onCancel(event) {
        if (
            !session ||
            event.pointerId !== session.pointer
        ) return;

        cancel();
    }

    function onContext(event) {
        if (
            event.target.closest('.folio-drag-handle')
        ) {
            event.preventDefault();
        }
    }

    function onVisibility() {
        if (document.hidden) cancel();
    }

    root.addEventListener('pointerdown', start);
    root.addEventListener('contextmenu', onContext);

    document.addEventListener(
        'pointermove',
        move,
        { passive: false }
    );

    document.addEventListener('pointerup', finish);

    document.addEventListener(
        'pointercancel',
        onCancel
    );

    document.addEventListener(
        'visibilitychange',
        onVisibility
    );

    window.addEventListener('blur', cancel);

    function dispose() {
        disposed = true;

        cancel();

        root.removeEventListener('pointerdown', start);

        root.removeEventListener(
            'contextmenu',
            onContext
        );

        document.removeEventListener(
            'pointermove',
            move
        );

        document.removeEventListener(
            'pointerup',
            finish
        );

        document.removeEventListener(
            'pointercancel',
            onCancel
        );

        document.removeEventListener(
            'visibilitychange',
            onVisibility
        );

        window.removeEventListener('blur', cancel);
    }

    return {
        addPromptHandle,
        addGroupHandle,
        cancel,
        dispose,
        get saving() {
            return saving;
        }
    };
}
