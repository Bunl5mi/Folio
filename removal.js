import { confirmSheet } from './sheet.js';

const PERSONAL_KEY = 'ruru_folio_personal_v2';

function collect(model) {
    return model.items.flatMap(item =>
        item.type === 'group'
            ? item.group.children
            : [item.prompt]
    );
}

function remember(host) {
    const records = [];

    let node = host.parentElement;

    while (
        node &&
        node !== document.body &&
        node !== document.documentElement
    ) {
        if (node.scrollHeight > node.clientHeight) {
            records.push({
                node,
                top: node.scrollTop
            });
        }

        node = node.parentElement;
    }

    return records;
}

function restore(records) {
    for (const item of records) {
        if (item.node.isConnected) {
            item.node.scrollTop = item.top;
        }
    }
}

function equal(a, b) {
    return a.length === b.length &&
        a.every((item, index) => item === b[index]);
}

function readPersonal(raw, preset) {
    const data = JSON.parse(raw || '{}');

    if (
        !data ||
        typeof data !== 'object' ||
        Array.isArray(data)
    ) {
        throw new Error('个人分组记录异常');
    }

    const key = 'preset:' + encodeURIComponent(preset);

    const record = data[key] || {};

    if (
        !record ||
        typeof record !== 'object' ||
        Array.isArray(record)
    ) {
        throw new Error('当前预设的分组记录异常');
    }

    for (const name of [
        'assignments',
        'names',
        'folded'
    ]) {
        const value = record[name];

        if (
            value != null &&
            (
                typeof value !== 'object' ||
                Array.isArray(value)
            )
        ) {
            throw new Error('个人分组配置异常');
        }
    }

    for (const name of ['custom', 'removed']) {
        if (
            record[name] != null &&
            !Array.isArray(record[name])
        ) {
            throw new Error('个人分组列表异常');
        }
    }

    return { data, key, record };
}

export function createRemoval(options) {
    const {
        host,
        getManager,
        getPreset,
        getModel,
        isBusy,
        setInsertionBusy,
        refresh,
        notify
    } = options;

    let disposed = false;
let saving = false;
let confirmationController = null;


    function prepare(entries, group, permanent) {
        if (disposed || saving || isBusy()) {
            throw new Error('请等待当前操作完成');
        }

        const pm = getManager();
        const model = getModel();
        const preset = getPreset();

        if (
            !pm?.serviceSettings ||
            !model ||
            model.preset !== preset ||
            pm.activeCharacter == null
        ) {
            throw new Error('当前预设尚未同步');
        }

        if (
            group &&
            !model.groups.includes(group)
        ) {
            throw new Error('分组已经变化，请重新操作');
        }

        const settings = pm.serviceSettings;
        const character = pm.activeCharacter;

        const prompts = settings.prompts;
        const slots = settings.prompt_order;

        const order =
            pm.getPromptOrderForCharacter(character);

        if (
            !Array.isArray(prompts) ||
            !Array.isArray(slots) ||
            !Array.isArray(order) ||
            Object.isFrozen(order) ||
            (permanent && Object.isFrozen(prompts))
        ) {
            throw new Error('原生条目数据暂不可修改');
        }

        const currentSlots = slots.filter(slot =>
            String(slot.character_id) ===
            String(character.id)
        );

        if (
            currentSlots.length !== 1 ||
            currentSlots[0].order !== order
        ) {
            throw new Error('无法确认当前原生排列');
        }

        if (
            slots.some(slot =>
                !Array.isArray(slot?.order)
            )
        ) {
            throw new Error('存在无法识别的原生排列');
        }

        const visible = collect(model);

        const currentIds = order.map(
            item => item.identifier
        );

        const modelIds = new Set(
            visible.map(item => item.id)
        );

        if (
            currentIds.length !== modelIds.size ||
            new Set(currentIds).size !== currentIds.length ||
            currentIds.some(id => !modelIds.has(id))
        ) {
            throw new Error('预设条目正在同步');
        }

        if (
            !entries.length ||
            entries.some(item => !visible.includes(item))
        ) {
            throw new Error('目标条目已经变化');
        }

        const selected = new Set(
            entries.map(item => item.id)
        );

        if (selected.size !== entries.length) {
            throw new Error('检测到重复条目标识');
        }

        if (selected.size >= currentIds.length) {
            throw new Error('请至少保留一个原生条目');
        }

        const sources = [];
        const blocked = [];
        const referenced = [];

        for (const entry of entries) {
            const source = pm.getPromptById(entry.id);

            if (
                !source ||
                prompts.filter(item =>
                    item?.identifier === entry.id
                ).length !== 1 ||
                !currentIds.includes(entry.id)
            ) {
                throw new Error(
                    `无法确认条目：${entry.name}`
                );
            }

            const nativeRow = [
                ...document.querySelectorAll(
                    '#completion_prompt_manager_list > ' +
                    '.completion_prompt_manager_prompt'
                )
            ].find(row =>
                row.getAttribute(
                    'data-pm-identifier'
                ) === entry.id
            );

            const detach = nativeRow?.querySelector(
                '.prompt-manager-detach-action'
            );

            const detachable = Boolean(
                detach &&
                !detach.matches(':disabled') &&
                !detach.classList.contains('disabled') &&
                detach.getAttribute('aria-disabled') !==
                    'true' &&
                !detach.closest('[hidden]')
            );

            if (
                !detachable ||
                (
                    permanent &&
                    (
                        source.marker === true ||
                        source.readOnly === true ||
                        source.system_prompt !== false ||
                        pm.isPromptDeletionAllowed(source) !== true
                    )
                )
            ) {
                blocked.push(entry.name);
            }

            if (permanent) {
                const usedElsewhere = slots.some(slot =>
                    slot !== currentSlots[0] &&
                    slot.order.some(item =>
                        item.identifier === entry.id
                    )
                );

                if (usedElsewhere) {
                    referenced.push(entry.name);
                }
            }

            sources.push(source);
        }

        if (blocked.length) {
            const names = blocked.slice(0, 3).join('、');

            throw new Error(
                `${blocked.length} 条受保护或无法解除链接：${names}`
            );
        }

        if (referenced.length) {
            const names = referenced.slice(0, 3).join('、');

            throw new Error(
                `${referenced.length} 条仍被其他排列引用：${names}。请使用解除链接。`
            );
        }

        const raw = localStorage.getItem(PERSONAL_KEY);

        const personal = readPersonal(raw, preset);

        return {
            pm,
            model,
            preset,
            settings,
            character,
            prompts,
            slots,
            order,
            selected,
            sources,
            currentIds,
            raw,
            personal,
            group,
            permanent
        };
    }

    function buildRecord(session) {
        const {
            personal,
            group,
            permanent,
            selected
        } = session;

        const { data, key, record } = personal;

        const assignments = {
            ...(record.assignments || {})
        };

        if (permanent) {
            for (const id of selected) {
                delete assignments['p:' + id];
            }
        }

        if (group) {
            const groupKey = 'g:' + group.id;

            const custom = record.custom || [];

            record.custom = custom.filter(
                item => item.id !== group.id
            );

            if (group.imported) {
                record.removed = [
                    ...new Set([
                        ...(record.removed || []),
                        group.id
                    ])
                ];
            }

            if (record.names) {
                delete record.names[groupKey];
            }

            if (record.folded) {
                delete record.folded[groupKey];
            }

            for (const id of selected) {
                if (!permanent) {
                    assignments['p:' + id] = null;
                }
            }

            for (const [id, owner] of
                Object.entries(assignments)) {
                if (owner === group.id) {
                    assignments[id] = null;
                }
            }
        }

        record.assignments = assignments;

        data[key] = record;

        return JSON.stringify(data);
    }

async function confirmation(
    entries,
    group,
    permanent
) {
    confirmationController?.abort();

    const controller = new AbortController();

    confirmationController = controller;

    const title = group
        ? permanent
            ? '永久删除分组及原件'
            : '整组解除链接'
        : permanent
            ? '永久删除提示词原件'
            : '解除链接（保留原件）';

    const subtitle = group
        ? `${group.name} · ${entries.length} 条提示词`
        : entries[0].name;

    let message = '';

    if (group && permanent) {
        message =
            '将永久删除分组及以上全部提示词原件。\n' +
            '删除后无法通过重新链接恢复。\n\n' +
            '收藏库中的原件不受影响。';
    } else if (group) {
        message =
            '将移除分组及当前排列中的全部成员。\n' +
            '提示词原件保留，可以重新链接。\n\n' +
            '收藏库中的原件不受影响。';
    } else if (permanent) {
        message =
            '将永久删除此提示词原件。\n' +
            '删除后无法通过重新链接恢复。\n\n' +
            '收藏库中的原件不受影响。';
    } else {
        message =
            '仅从当前预设排列中移除此条目。\n' +
            '提示词原件保留，可以重新链接。';
    }

    try {
        return await confirmSheet({
            host,
            title,
            subtitle,
            message,
            names: group
                ? entries.map(item => item.name)
                : [],
            confirmText: permanent
                ? '永久删除'
                : '确认解除',
            danger: permanent,
            signal: controller.signal
        });
    } finally {
        if (confirmationController === controller) {
            confirmationController = null;
        }
    }
}


    async function execute(entries, group, permanent) {
        if (disposed || saving || isBusy()) return;

        let session;

        try {
            session = prepare(
                entries,
                group,
                permanent
            );

            const accepted = await confirmation(
    entries,
    group,
    permanent
);

if (
    !accepted ||
    disposed ||
    saving ||
    isBusy()
) return;


            const checked = prepare(
                entries,
                group,
                permanent
            );

            if (
                checked.pm !== session.pm ||
                checked.model !== session.model ||
                checked.settings !== session.settings ||
                checked.character !== session.character ||
                checked.order !== session.order ||
                checked.prompts !== session.prompts ||
                checked.raw !== session.raw ||
                !equal(
                    checked.currentIds,
                    session.currentIds
                ) ||
                !equal(
                    checked.sources,
                    session.sources
                )
            ) {
                throw new Error('数据已变化，请重新操作');
            }

            session = checked;

        } catch (error) {
            notify(error.message);
            return;
        }

        const {
            pm,
            model,
            preset,
            settings,
            character,
            prompts,
            order,
            selected,
            sources,
            currentIds,
            raw
        } = session;

        const oldOrder = order.slice();
        const oldPrompts = prompts.slice();

        const scroll = remember(host);

        let submitted = false;
        let written = false;
        let changedRaw = null;
        let mutated = false;

        try {
            changedRaw = buildRecord(session);

            if (
                disposed ||
                getManager() !== pm ||
                getModel() !== model ||
                getPreset() !== preset ||
                pm.activeCharacter !== character ||
                pm.serviceSettings !== settings ||
                settings.prompts !== prompts ||
                pm.getPromptOrderForCharacter(
                    character
                ) !== order ||
                localStorage.getItem(
                    PERSONAL_KEY
                ) !== raw
            ) {
                throw new Error('预设已经发生变化');
            }

            saving = true;
            setInsertionBusy(true);

            mutated = true;

            for (const source of sources) {
                pm.detachPrompt(
                    source,
                    character
                );
            }

            const expected = currentIds.filter(
                id => !selected.has(id)
            );

            const actual = order.map(
                entry => entry.identifier
            );

            if (!equal(expected, actual)) {
                throw new Error('解除链接校验失败');
            }

            if (permanent) {
                for (const source of sources) {
                    if (
                        pm.isPromptDeletionAllowed(
                            source
                        ) !== true ||
                        source.marker ||
                        source.readOnly
                    ) {
                        throw new Error('条目不允许删除');
                    }

                    const referenced =
                        settings.prompt_order.some(slot =>
                            slot.order.some(entry =>
                                entry.identifier ===
                                source.identifier
                            )
                        );

                    if (referenced) {
                        throw new Error('条目仍然被引用');
                    }

                    const index = Number(
                        pm.getPromptIndexById(
                            source.identifier
                        )
                    );

                    if (
                        !Number.isInteger(index) ||
                        index < 0 ||
                        prompts[index] !== source
                    ) {
                        throw new Error('删除位置校验失败');
                    }

                    prompts.splice(index, 1);
                }

                const expectedPrompts = oldPrompts.filter(
                    item => !sources.includes(item)
                );

                if (!equal(prompts, expectedPrompts)) {
                    throw new Error('提示词删除校验失败');
                }

            } else if (!equal(prompts, oldPrompts)) {
                throw new Error('提示词原件发生异常变化');
            }

            if (
                localStorage.getItem(
                    PERSONAL_KEY
                ) !== raw
            ) {
                throw new Error('个人分组记录发生变化');
            }

            localStorage.setItem(
                PERSONAL_KEY,
                changedRaw
            );

            written = true;

            const pending = pm.saveServiceSettings();

            submitted = true;

            const confirmed = await Promise.race([
                Promise.resolve(pending).then(
                    result => result !== false
                ),
                new Promise(resolve =>
                    window.setTimeout(
                        () => resolve(false),
                        6000
                    )
                )
            ]);

            if (
                disposed ||
                getPreset() !== preset ||
                getManager() !== pm ||
                pm.activeCharacter !== character ||
                pm.serviceSettings !== settings
            ) return;

            await pm.render(false);

            if (!confirmed) {
                notify('已提交操作，请核对原生保存结果');
                return;
            }

            const amount = entries.length;
            const latestOrder = pm.getPromptOrderForCharacter(character);
            const latestPrompts = settings.prompts;

            if (
                !Array.isArray(latestOrder) ||
                !Array.isArray(latestPrompts) ||
                latestOrder.some(entry => selected.has(entry.identifier)) ||
                (permanent && latestPrompts.some(item => selected.has(item.identifier))) ||
                (!permanent && sources.some(source => !latestPrompts.some(item => item.identifier === source.identifier)))
            ) {
                notify('保存后条目状态不一致，请检查当前预设');
                return;
            }

            notify(
                permanent
                    ? `当前已删除 ${amount} 条原件，请使用 Folio 完整导出核对`
                    : `已解除 ${amount} 条链接，原件已保留`
            );

        } catch (error) {
            if (!submitted && mutated) {
                try {
                    if (
                        settings.prompts === prompts
                    ) {
                        prompts.splice(
                            0,
                            prompts.length,
                            ...oldPrompts
                        );
                    }

                    if (
                        settings.prompt_order.some(
                            slot => slot.order === order
                        )
                    ) {
                        order.splice(
                            0,
                            order.length,
                            ...oldOrder
                        );
                    }

                    if (
                        written &&
                        localStorage.getItem(
                            PERSONAL_KEY
                        ) === changedRaw
                    ) {
                        if (raw === null) {
                            localStorage.removeItem(
                                PERSONAL_KEY
                            );
                        } else {
                            localStorage.setItem(
                                PERSONAL_KEY,
                                raw
                            );
                        }
                    }

                } catch {
                    notify('恢复失败，请检查预设备份');
                }
            }

            notify(
                submitted
                    ? '操作已提交，请核对原生列表和保存结果'
                    : error.message
            );

        } finally {
            saving = false;

            if (!disposed) {
                setInsertionBusy(false);

                if (
                    getPreset() === preset &&
                    getManager() === pm &&
                    pm.activeCharacter === character &&
                    pm.serviceSettings === settings
                ) {
                    refresh();

                    restore(scroll);

                    requestAnimationFrame(() => {
                        requestAnimationFrame(() => {
                            if (
                                !disposed &&
                                getPreset() === preset &&
                                getManager() === pm
                            ) {
                                restore(scroll);
                            }
                        });
                    });
                }
            }
        }
    }

    function onGroupAction(event) {
        const {
            action,
            group
        } = event.detail || {};

        if (
            disposed ||
            !group ||
            !Array.isArray(group.children)
        ) return;

        if (action === 'detach') {
            void execute(
                group.children.slice(),
                group,
                false
            );
        }

        if (action === 'delete') {
            void execute(
                group.children.slice(),
                group,
                true
            );
        }
    }

    host.addEventListener(
        'folio-removal-group',
        onGroupAction
    );

    function dispose() {
    disposed = true;

    confirmationController?.abort();
    confirmationController = null;

    host.removeEventListener(

            'folio-removal-group',
            onGroupAction
        );
    }

    return {
        detach(prompt) {
            void execute(
                [prompt],
                null,
                false
            );
        },

        remove(prompt) {
            void execute(
                [prompt],
                null,
                true
            );
        },

        dispose,

        get saving() {
            return saving;
        }
    };
}
