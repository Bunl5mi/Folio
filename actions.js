const ROW = 'completion_prompt_manager_prompt';

const DISABLED =
    'completion_prompt_manager_prompt_disabled';

const TOGGLE = '.prompt-manager-toggle-action';

const EDIT = '.prompt-manager-edit-action';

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

export function getPromptType(prompt, row) {
    const cell = row?.querySelector(
        '.completion_prompt_manager_prompt_name'
    );

    if (cell?.querySelector('.fa-syringe')) {
        return 'injection';
    }

    if (
        prompt?.marker ||
        cell?.querySelector('.fa-thumb-tack')
    ) {
        return 'marker';
    }

    if (
        prompt?.system_prompt &&
        prompt?.forbid_overrides
    ) {
        return 'important';
    }

    if (prompt?.system_prompt) {
        return 'system';
    }

    if (prompt?.role === 'assistant') {
        return 'assistant';
    }

    if (prompt?.role === 'user') {
        return 'user';
    }

    return 'normal';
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
        dispose,
        get busy() {
            return active !== null;
        }
    };
}
