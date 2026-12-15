const KEY = 'ruru_folio_group_switches_v1';

function storageKey(preset, id) {
    return JSON.stringify([preset, id]);
}

function readStates() {
    const data = JSON.parse(
        localStorage.getItem(KEY) || '{}'
    );

    if (
        !data ||
        typeof data !== 'object' ||
        Array.isArray(data)
    ) {
        throw new Error('分组开关记录异常');
    }

    return data;
}

export function createGeneration({
    getPreset,
    buildModel
}) {
    let manager = null;
    let original = null;
    let wrapped = null;
    let descriptor = null;
    let disposed = false;
    let lastError = '';

    function enabled(preset, group, states = readStates()) {
        const key = storageKey(preset, group.id);

        return typeof states[key] === 'boolean'
            ? states[key]
            : group.enabled !== false;
    }

    function setEnabled(preset, group, value) {
        if (
            disposed ||
            !preset ||
            preset !== getPreset()
        ) {
            throw new Error('当前预设已经切换');
        }

        const states = readStates();

        states[storageKey(preset, group.id)] =
            Boolean(value);

        localStorage.setItem(
            KEY,
            JSON.stringify(states)
        );
    }

    function blockedIds(pm) {
        const preset = getPreset();

        if (!preset) {
            throw new Error('尚未识别当前预设');
        }

        const order = pm.getPromptOrderForCharacter(
            pm.activeCharacter
        );

        if (!Array.isArray(order) || !order.length) {
            return new Set();
        }

        const prompts = order.map(entry => ({
            id: String(entry.identifier),
            enabled: entry.enabled !== false
        }));

        const model = buildModel(
            pm.serviceSettings,
            prompts,
            preset
        );

        const states = readStates();
        const blocked = new Set();

        for (const group of model.groups) {
            if (enabled(preset, group, states)) {
                continue;
            }

            for (const prompt of group.children) {
                blocked.add(prompt.id);
            }
        }

        return blocked;
    }

    function detach() {
        if (
            manager &&
            manager.getPromptCollection === wrapped
        ) {
            if (descriptor) {
                Object.defineProperty(
                    manager,
                    'getPromptCollection',
                    descriptor
                );
            } else {
                delete manager.getPromptCollection;
            }
        }

        manager = null;
        original = null;
        wrapped = null;
        descriptor = null;
    }

    function attach(pm) {
        if (disposed || !pm) return false;

        if (pm === manager) {
            return pm.getPromptCollection === wrapped;
        }

        detach();

        if (
            typeof pm.getPromptCollection !== 'function' ||
            typeof pm.getPromptOrderForCharacter !== 'function'
        ) {
            return false;
        }

        const previous = pm.getPromptCollection;

        const previousDescriptor =
            Object.getOwnPropertyDescriptor(
                pm,
                'getPromptCollection'
            );

        const replacement = function (...args) {
            if (disposed || this !== pm) {
                return previous.apply(this, args);
            }

            let blocked;

            try {
                blocked = blockedIds(pm);
                lastError = '';
            } catch (error) {
                lastError = error.message;

                throw new Error(
                    'Folio 分组过滤失败：' +
                    error.message
                );
            }

            if (!blocked.size) {
                return previous.apply(this, args);
            }

            const oldOrder =
                pm.getPromptOrderForCharacter;

            const orderDescriptor =
                Object.getOwnPropertyDescriptor(
                    pm,
                    'getPromptOrderForCharacter'
                );

            const filteredOrder = function (character) {
                const order = oldOrder.call(
                    this,
                    character
                );

                if (character !== pm.activeCharacter) {
                    return order;
                }

                return order.map(entry =>
                    blocked.has(String(entry.identifier))
                        ? {
                            ...entry,
                            enabled: false
                        }
                        : entry
                );
            };

            try {
                pm.getPromptOrderForCharacter =
                    filteredOrder;

                if (
                    pm.getPromptOrderForCharacter !==
                    filteredOrder
                ) {
                    throw new Error('无法应用分组过滤');
                }

                return previous.apply(this, args);

            } finally {
                if (
                    pm.getPromptOrderForCharacter ===
                    filteredOrder
                ) {
                    if (orderDescriptor) {
                        Object.defineProperty(
                            pm,
                            'getPromptOrderForCharacter',
                            orderDescriptor
                        );
                    } else {
                        delete pm.getPromptOrderForCharacter;
                    }
                }
            }
        };

        pm.getPromptCollection = replacement;

        if (pm.getPromptCollection !== replacement) {
            return false;
        }

        manager = pm;
        original = previous;
        wrapped = replacement;
        descriptor = previousDescriptor;

        return true;
    }

    function dispose() {
        disposed = true;
        detach();
    }

    return {
        attach,
        dispose,
        enabled,
        setEnabled,

        get ready() {
            return Boolean(
                !disposed &&
                manager &&
                manager.getPromptCollection === wrapped
            );
        },

        get error() {
            return lastError;
        }
    };
}
