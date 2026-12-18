const ROW = 'completion_prompt_manager_prompt';

const DISABLED =
    'completion_prompt_manager_prompt_disabled';

const TOGGLE = '.prompt-manager-toggle-action';

const EDIT = '.prompt-manager-edit-action';

const INSPECT = '.prompt-manager-inspect-action';

function available(node) {
    return Boolean(
        node &&
        !node.matches(':disabled') &&
        node.getAttribute('aria-disabled') !== 'true' &&
        !node.classList.contains('disabled') &&
        !node.closest('[hidden]')
    );
}

function getRow(list, id) {
    if (!list?.isConnected) return null;

    let result = null;

    for (const row of list.children) {
        if (!row.classList.contains(ROW)) continue;

        if (
            row.getAttribute('data-pm-identifier') !== id
        ) continue;

        if (
            row.classList.contains(
                'ui-sortable-placeholder'
            )
        ) continue;

        if (result) return null;

        result = row;
    }

    return result;
}

export function getPromptActions(row) {
    return {
        canToggle: available(
            row?.querySelector(TOGGLE)
        ),
        canEdit: available(
            row?.querySelector(EDIT)
        )
    };
}

export function getPromptDecorations(row) {
    const cell = row?.querySelector(
        '.completion_prompt_manager_prompt_name'
    );

    const result = {
        leading: [],
        trailing: []
    };

    if (!cell) return result;

    const nodes = cell.querySelectorAll(
        '.fa-solid, .fa-regular, .fa-brands, ' +
        '.fa, .fas, .far, .fab, ' +
        '.prompt-manager-injection-depth'
    );

    for (const node of nodes) {
        if (
            node.parentElement !== cell &&
            node.parentElement?.closest(
                '.fa-solid, .fa-regular, .fa-brands, ' +
                '.fa, .fas, .far, .fab'
            )
        ) continue;

        if (
            node.classList.contains(
                'prompt-manager-injection-depth'
            )
        ) {
            result.trailing.push({
                kind: 'depth',
                text: node.textContent.trim(),
                title: node.getAttribute('title') || ''
            });

            continue;
        }

        const classes = [...node.classList].filter(
            name =>
                /^(fa|fas|far|fab|fal|fat|fad|fa-[\w-]+)$/.test(name)
        );

        if (!classes.length) continue;

        const role = node.getAttribute('data-role');

        const overridden = node.classList.contains(
            'prompt-manager-overridden'
        );

        const icon = {
            kind: 'icon',
            classes,
            title: node.getAttribute('title') || '',
            role: role || '',
            overridden
        };

        if (
            role ||
            overridden ||
            classes.includes('fa-robot') ||
            classes.includes('fa-user') ||
            classes.includes('fa-address-card')
        ) {
            result.trailing.push(icon);
        } else {
            result.leading.push(icon);
        }
    }

    return result;
}


function getState(pm, id) {
    if (
        !pm ||
        pm.activeCharacter == null
    ) return null;

    const order = pm.getPromptOrderForCharacter(
        pm.activeCharacter
    );

    if (!Array.isArray(order)) return null;

    const entry = order.find(item =>
        String(item?.identifier ?? '') === id
    );

    if (!entry) return null;

    return entry.enabled !== false;
}

function wait(delay) {
    return new Promise(resolve => {
        window.setTimeout(resolve, delay);
    });
}

export function createActions({
    getManager,
    getList,
    getPreset,
    isValid
}) {
    let active = null;
    let disposed = false;
    let inspectRevision = 0;
    let inspectLayout = null;

    function releaseInspectLayout() {
        if (!inspectLayout) return;
        const previous = inspectLayout;
        inspectLayout = null;
        previous.list.classList.remove('folio-inspect-layout');
    }

    function assertReady(preset) {
        if (
            disposed ||
            !isValid() ||
            getPreset() !== preset
        ) {
            throw new Error('当前预设已经变化');
        }
    }

    function resolve(id, selector, preset) {
        assertReady(preset);

        const row = getRow(getList(), id);

        if (!row) {
            throw new Error('原生条目尚未同步');
        }

        const button = row.querySelector(selector);

        if (!available(button)) {
            throw new Error('此条目不支持该操作');
        }

        return { row, button };
    }

    async function toggle(id, preset, expected) {
        if (active) {
            throw new Error('上一项操作尚未完成');
        }

        const token = Symbol();

        active = token;

        try {
            const pm = getManager();

            const { row, button } = resolve(
                id,
                TOGGLE,
                preset
            );

            const before = getState(pm, id);

            if (before === null) {
                throw new Error('未找到原生开启状态');
            }

            if (
                before !== expected ||
                before !== !row.classList.contains(DISABLED)
            ) {
                throw new Error('条目状态正在同步');
            }

            const character = pm.activeCharacter;

            button.click();

            const delays = [
                0, 25, 45, 80, 120,
                180, 260, 400, 600
            ];

            for (const delay of delays) {
                await wait(delay);

                assertReady(preset);

                if (
                    active !== token ||
                    getManager() !== pm ||
                    pm.activeCharacter !== character
                ) {
                    throw new Error('原生管理器已经变化');
                }

                const after = getState(pm, id);

                if (after === !before) {
                    return after;
                }
            }

            throw new Error('未确认条目状态变化');
        } finally {
            if (active === token) {
                active = null;
            }
        }
    }

    function inspect(id, preset) {
        const ticket = ++inspectRevision;
        releaseInspectLayout();
        return inspectNative(id, preset, ticket);
    }

    function inspectVisible() {
        const popup = document.getElementById('completion_prompt_manager_popup');
        const inspector = document.getElementById('completion_prompt_manager_popup_inspect');

        if (!popup || !inspector || !popup.contains(inspector)) return false;
        if (popup.hidden || inspector.hidden) return false;
        if (popup.getAttribute('aria-hidden') === 'true') return false;

        const popupStyle = getComputedStyle(popup);
        const inspectStyle = getComputedStyle(inspector);

        if (
            popupStyle.display === 'none' ||
            popupStyle.visibility === 'hidden' ||
            inspectStyle.display === 'none' ||
            inspectStyle.visibility === 'hidden'
        ) return false;

        const rect = inspector.getBoundingClientRect();

        return Boolean(
            rect.width > 0 &&
            rect.height > 0 &&
            popup.getClientRects().length &&
            rect.bottom > 0 &&
            rect.right > 0 &&
            rect.top < window.innerHeight &&
            rect.left < window.innerWidth
        );
    }

    async function inspectNative(id, preset, ticket) {
        if (active) {
            throw new Error('请等待条目操作完成');
        }

        assertReady(preset);

        const pm = getManager();
        const character = pm?.activeCharacter;
        const settings = pm?.serviceSettings;

        if (!pm || character == null || !settings) {
            throw new Error('原生提示词管理器尚未就绪');
        }

        function valid() {
            return !disposed && ticket === inspectRevision;
        }

        function checkContext() {
            assertReady(preset);
            if (
                getManager() !== pm ||
                pm.activeCharacter !== character ||
                pm.serviceSettings !== settings
            ) {
                throw new Error('预设或角色已经变化，请重新点击');
            }
        }

        const delays = [0, 70, 140, 240, 400];
        let row = null;
        let target = null;

        for (const delay of delays) {
            if (delay) await wait(delay);
            if (!valid()) return false;
            checkContext();

            if (active) throw new Error('请等待条目操作完成');

            row = getRow(getList(), id);
            if (!row) continue;

            const cell = row.querySelector(
                '.completion_prompt_manager_prompt_name'
            );

            target = cell?.querySelector(INSPECT) || row.querySelector(INSPECT);

            if (target?.isConnected) break;
        }

        if (!valid()) return false;
        checkContext();

        if (!row) {
            throw new Error('I01 · 未找到对应的酒馆原生条目');
        }

        if (!target?.isConnected || !row.contains(target)) {
            throw new Error('I02 · 酒馆当前未提供此条目的 Inspect 查看入口');
        }

        if (
            target.matches(':disabled, .disabled') ||
            target.getAttribute('aria-disabled') === 'true' ||
            target.hidden
        ) {
            throw new Error('I03 · 酒馆原生查看入口当前不可用');
        }

        if (getRow(getList(), id) !== row) {
            throw new Error('I04 · 原生条目正在刷新，请重新点击');
        }

        if (typeof target.click !== 'function') {
            throw new Error('I05 · 当前酒馆的查看入口不支持点击');
        }

        await wait(0);

        if (!valid()) return false;
        checkContext();

        const list = getList();

        if (!list?.isConnected || getRow(list, id) !== row || !target.isConnected || !row.contains(target)) {
            throw new Error('I04 · 原生列表已经变化，请重新点击');
        }

        if (active) throw new Error('请等待条目操作完成');

        if (inspectVisible()) return true;

        const layout = { list, ticket };
        inspectLayout = layout;
        list.classList.add('folio-inspect-layout');

        try {
            void list.offsetWidth;
            await wait(32);

            if (!valid()) return false;
            checkContext();

            if (
                getList() !== list ||
                getRow(list, id) !== row ||
                !target.isConnected ||
                !row.contains(target) ||
                active
            ) {
                throw new Error('I04 · 原生查看入口正在刷新');
            }

            const click = new MouseEvent('click', {
                bubbles: true,
                cancelable: true,
                composed: true,
                view: window,
                detail: 1,
                button: 0,
                buttons: 0
            });

            target.dispatchEvent(click);

            for (const delay of [0, 40, 80, 140, 220, 350, 500]) {
                if (delay) await wait(delay);
                if (!valid()) return false;
                checkContext();
                if (inspectVisible()) return true;
            }

            if (
                getList() !== list ||
                getRow(list, id) !== row ||
                !row.contains(target)
            ) {
                throw new Error('I04 · 原生条目已刷新，请重新点击');
            }

            return {
                fallback: true,
                list,
                row,
                target,
                pm,
                character,
                settings
            };
        } finally {
            if (inspectLayout === layout) {
                releaseInspectLayout();
            }
        }
    }

    function edit(id, preset) {
        if (active) {
            throw new Error('请等待条目操作完成');
        }

        const { button } = resolve(
            id,
            EDIT,
            preset
        );

        button.click();
    }

    function dispose() {
        disposed = true;
        inspectRevision++;
        releaseInspectLayout();
        active = null;
    }

    return {
        toggle,
        edit,
        inspect,
        dispose,
        get busy() {
            return active !== null;
        }
    };
}
