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
        ),
        canInspect: available(
            row?.querySelector(INSPECT)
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
        if (active) {
            throw new Error('请等待条目操作完成');
        }

        const { button } = resolve(
            id,
            INSPECT,
            preset
        );

        button.click();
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
