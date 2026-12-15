import { createLibrary } from './library.js';
import { createSearch } from './search.js';

const PERSONAL_KEY = 'ruru_folio_personal_v2';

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

function button(cls, symbol, label) {
    const node = create('button', cls);

    node.type = 'button';
    node.title = label;

    node.setAttribute('aria-label', label);

    if (symbol) {
        node.appendChild(icon(symbol));
    }

    return node;
}

function presetKey(preset) {
    return 'preset:' + encodeURIComponent(preset);
}

function readData() {
    const raw = localStorage.getItem(PERSONAL_KEY);

    const data = JSON.parse(raw || '{}');

    if (
        !data ||
        typeof data !== 'object' ||
        Array.isArray(data)
    ) {
        throw new Error('个人分组记录异常');
    }

    return data;
}

function isObject(value) {
    return Boolean(
        value &&
        typeof value === 'object' &&
        !Array.isArray(value)
    );
}

function validateRecord(record) {
    if (!isObject(record)) {
        throw new Error('备份数据格式异常');
    }

    if (record.custom !== undefined) {
        if (!Array.isArray(record.custom)) {
            throw new Error('个人分组列表异常');
        }

        const ids = new Set();

        for (const group of record.custom) {
            if (
                !isObject(group) ||
                typeof group.id !== 'string' ||
                !group.id ||
                typeof group.name !== 'string' ||
                !group.name.trim() ||
                ids.has(group.id)
            ) {
                throw new Error('个人分组内容异常');
            }

            ids.add(group.id);
        }
    }

    for (const key of [
        'assignments',
        'names',
        'folded'
    ]) {
        if (record[key] === undefined) continue;

        if (!isObject(record[key])) {
            throw new Error('分组配置格式异常');
        }

        for (const [id, value] of
            Object.entries(record[key])) {
            if (key === 'assignments') {
                if (
                    !id.startsWith('p:') ||
                    (
                        value !== null &&
                        typeof value !== 'string'
                    )
                ) {
                    throw new Error('条目归属异常');
                }
            } else if (key === 'names') {
                if (
                    !id.startsWith('g:') ||
                    typeof value !== 'string'
                ) {
                    throw new Error('分组名称异常');
                }
            } else if (
                !id.startsWith('g:') ||
                typeof value !== 'boolean'
            ) {
                throw new Error('折叠记录异常');
            }
        }
    }

    if (
        record.removed !== undefined &&
        (
            !Array.isArray(record.removed) ||
            record.removed.some(
                id => typeof id !== 'string'
            )
        )
    ) {
        throw new Error('解散记录异常');
    }
}

function entries(model) {
    const result = [];

    for (const item of model.items) {
        if (item.type === 'prompt') {
            result.push({
                prompt: item.prompt,
                group: null
            });

            continue;
        }

        for (const prompt of item.group.children) {
            result.push({
                prompt,
                group: item.group
            });
        }
    }

    return result;
}

export function createTools(options) {
    const {
        host,
        toolbar,
        itemsArea,
        getModel,
        getManager,
        getPreset,
        isBusy,
        refresh,
        showGroups,
        expandGroup,
        groupEnabled,
        notify
    } = options;

    let disposed = false;
    let menu = null;
    

const library = createLibrary(options);


    const searchButton = button(
        'folio-tool-search',
        'fa-magnifying-glass',
        '搜索条目'
    );

    const moreButton = button(
        'folio-tool-more',
        'fa-ellipsis',
        '更多功能'
    );

    const plus = toolbar.querySelector(
        '.folio-create-group'
    );

    if (plus) {
        plus.before(searchButton);
        plus.after(moreButton);
    } else {
        toolbar.append(searchButton, moreButton);
    }

function valid(model) {
    return Boolean(
        !disposed &&
        !isBusy() &&
        model &&
        getModel() === model &&
        model.preset === getPreset()
    );
}

function closeMenu() {
    if (!menu) return;

    menu.node.remove();

    menu.button.setAttribute(
        'aria-expanded',
        'false'
    );

    menu = null;
}

const searchModule = createSearch({
    ...options,
    searchButton,
    closeMenu
});

const searchBar = searchModule.searchBar;


    function addItem(node, label, symbol, action) {
        const item = button(
            'folio-tool-item',
            null,
            label
        );

        item.append(
            icon(symbol),
            create('span', '', label)
        );

        item.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();

            action();
        });

        node.appendChild(item);

        return item;
    }

    function openMenu(trigger, anchor) {
        if (menu?.button === trigger) {
            closeMenu();
            return null;
        }

        closeMenu();

        const node = create(
            'div',
            'folio-tool-menu'
        );

        anchor.after(node);

        trigger.setAttribute(
            'aria-expanded',
            'true'
        );

        menu = {
            node,
            button: trigger
        };

        return node;
    }

    function persistAssignment(
        model,
        prompt,
        target
    ) {
        try {
            if (!valid(model)) {
                throw new Error('预设已变化，请重新操作');
            }

            const found = entries(model).find(
                item => item.prompt.id === prompt.id
            );

            if (!found) {
                throw new Error('未找到当前条目');
            }

            if (
                target &&
                !model.groups.some(
                    group => group.id === target.id
                )
            ) {
                throw new Error('目标分组不存在');
            }

            const data = readData();

            const key = presetKey(model.preset);

            const record = data[key] || {};

            validateRecord(record);

            record.assignments = {
                ...(record.assignments || {}),
                ['p:' + prompt.id]: target?.id || null
            };

            data[key] = record;

            localStorage.setItem(
                PERSONAL_KEY,
                JSON.stringify(data)
            );

            closeMenu();
            refresh();

            notify(
                target
                    ? '已移动至「' + target.name + '」'
                    : '已移出分组'
            );

        } catch (error) {
            notify(error.message);
        }
    }

    function confirmMove(
        node,
        model,
        prompt,
        group,
        target
    ) {
        node.replaceChildren();

        try {
            const before = group
                ? groupEnabled(model.preset, group)
                : true;

            const after = target
                ? groupEnabled(model.preset, target)
                : true;

            const text = target
                ? `移动至「${target.name}」`
                : '恢复为独立条目';

            const notice = create(
                'div',
                'folio-tool-notice',
                text
            );

            node.appendChild(notice);

            if (prompt.enabled && before !== after) {
                node.appendChild(
                    create(
                        'div',
                        'folio-tool-notice',
                        after
                            ? '此条目将重新参与生成'
                            : '此条目将停止参与生成'
                    )
                );
            }

            if (group?.children.length === 1) {
                node.appendChild(
                    create(
                        'div',
                        'folio-tool-notice',
                        '原分组将因没有条目而隐藏'
                    )
                );
            }

            addItem(
                node,
                '确认',
                'fa-check',
                () => persistAssignment(
                    model,
                    prompt,
                    target
                )
            );

            addItem(
                node,
                '取消',
                'fa-xmark',
                closeMenu
            );

        } catch (error) {
            notify(error.message);
            closeMenu();
        }
    }

    function chooseGroup(
        node,
        model,
        prompt,
        group
    ) {
        node.replaceChildren();

        const choices = model.items
            .filter(item =>
                item.type === 'group' &&
                item.group.id !== group?.id
            )
            .map(item => item.group);

        if (!choices.length) {
            node.appendChild(
                create(
                    'div',
                    'folio-tool-notice',
                    '暂无其他分组'
                )
            );
        }

        for (const target of choices) {
            addItem(
                node,
                target.name,
                'fa-folder',
                () => confirmMove(
                    node,
                    model,
                    prompt,
                    group,
                    target
                )
            );
        }

        addItem(
            node,
            '取消',
            'fa-xmark',
            closeMenu
        );
    }

    async function copyPrompt(model, prompt) {
        if (!valid(model)) return;

        const pm = getManager();

        const source = pm?.getPromptById(
            prompt.id
        );

        const text = String(source?.content ?? '');

        if (!text.trim()) {
            notify('此条目没有可复制的固定正文');
            return;
        }

        try {
            await navigator.clipboard.writeText(text);

            closeMenu();

            notify('提示词已复制');

        } catch {
            if (!menu) return;

            menu.node.replaceChildren();

            const area = create(
                'textarea',
                'folio-copy-area'
            );

            area.readOnly = true;
            area.value = text;

            menu.node.appendChild(area);

            addItem(
                menu.node,
                '关闭',
                'fa-xmark',
                closeMenu
            );

            area.focus();
            area.select();
        }
    }

    function addPromptMenu(row, controls, prompt, group) {
        const more = button(
            'folio-prompt-more',
            'fa-ellipsis',
            '条目操作'
        );

        more.setAttribute(
            'aria-expanded',
            'false'
        );

        const toggle = controls.querySelector(
            '.folio-switch'
        );

        if (toggle) {
            toggle.before(more);
        } else {
            controls.appendChild(more);
        }

        more.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();

            const model = getModel();

            if (!valid(model)) return;

            const node = openMenu(more, row);
if (!node) return;

addItem(
    node,
    '复制为新条目',
    'fa-clone',
    () => {
        if (!valid(model)) return;

        closeMenu();

        library.duplicatePrompt(prompt);
    }
);

addItem(
    node,
    '复制提示词正文',
    'fa-copy',
    () => {
        void copyPrompt(model, prompt);
    }
);

addItem(
    node,
    '收藏此条目',
    'fa-bookmark',
    () => {
        closeMenu();

        library.capture(prompt);
    }
);

addItem(
    node,
    '在上方插入收藏',
    'fa-arrow-up',
    () => {
        if (!valid(model)) return;

        closeMenu();

        library.insertAt(
            prompt,
            'before'
        );
    }
);

addItem(
    node,
    '在下方插入收藏',
    'fa-arrow-down',
    () => {
        if (!valid(model)) return;

        closeMenu();

        library.insertAt(
            prompt,
            'after'
        );
    }
);

addItem(
    node,
    '在上方新建条目',
    'fa-square-plus',
    () => {
        if (!valid(model)) return;

        closeMenu();

        library.createAt(
            prompt,
            'before'
        );
    }
);

addItem(
    node,
    '在下方新建条目',
    'fa-square-plus',
    () => {
        if (!valid(model)) return;

        closeMenu();

        library.createAt(
            prompt,
            'after'
        );
    }
);

addItem(
    node,
    '移动至分组',
    'fa-folder-open',
    () => chooseGroup(
        node,
        model,
        prompt,
        group
    )
);


            if (group) {
                addItem(
                    node,
                    '移出当前分组',
                    'fa-link-slash',
                    () => confirmMove(
                        node,
                        model,
                        prompt,
                        group,
                        null
                    )
                );
            }
        });
    }

function updateGroupTokens(group, bar) {
    if (!group || !bar) return;

    let amount = 0;
    let unknown = 0;
    let enabled = 0;

    for (const prompt of group.children) {
        if (!prompt.enabled) continue;

        enabled++;

        const value = String(
            prompt.tokens ?? ''
        ).replace(/[,，\s]/g, '');

        if (!/^\d+$/.test(value)) {
            unknown++;
            continue;
        }

        amount += Number(value);
    }

    const count = bar.querySelector(
        '.folio-group-count'
    );

    if (!count) return;

    let meta = bar.querySelector(
        '.folio-group-meta'
    );

    if (!meta) {
        meta = create(
            'span',
            'folio-group-meta'
        );

        const name = bar.querySelector(
            '.folio-group-name'
        );

        if (!name) return;

        name.after(meta);

        meta.append(
            create('span', '', '［'),
            count,
            create(
                'span',
                'folio-meta-divider',
                ' · '
            ),
            create(
                'span',
                'folio-group-tokens'
            ),
            create('span', '', '］')
        );
    }

    const token = meta.querySelector(
        '.folio-group-tokens'
    );

    count.textContent =
        `${enabled}/${group.children.length}`;

    token.textContent = unknown
        ? amount
            ? `${amount}+T`
            : '—'
        : `${amount}T`;

    meta.title = unknown
        ? `已开启 ${enabled} 条，已统计 ${amount} Tokens，另有 ${unknown} 条暂未获取`
        : `已开启 ${enabled} 条，合计 ${amount} Tokens`;
}


    function refreshTokens() {
        const model = getModel();

        if (!model || disposed) return;

        const groups = new Map(
            model.groups.map(group => [
                group.id,
                group
            ])
        );

        for (const wrapper of itemsArea.children) {
            const id = wrapper.dataset.groupId;

            if (!id) continue;

            updateGroupTokens(
                groups.get(id),
                wrapper.querySelector(
                    '.folio-group-bar'
                )
            );
        }
    }

    function exportBackup() {
        try {
            const model = getModel();

            if (!valid(model)) {
                throw new Error('请等待预设加载完成');
            }

            const data = readData();

            const record = data[
                presetKey(model.preset)
            ] || {};

            validateRecord(record);

            const backup = {
                format: 'folio-personal-backup',
                schema: 1,
                preset: model.preset,
                exportedAt: new Date().toISOString(),
                record
            };

            const blob = new Blob(
                [JSON.stringify(backup, null, 2)],
                {
                    type: 'application/json'
                }
            );

            const url = URL.createObjectURL(blob);

            const link = document.createElement('a');

            const filename = model.preset.replace(
                /[\\/:*?"<>|]/g,
                '_'
            );

            link.href = url;
            link.download = `Folio-${filename}.json`;

            document.body.appendChild(link);

            link.click();
            link.remove();

            window.setTimeout(
                () => URL.revokeObjectURL(url),
                30000
            );

            closeMenu();

        } catch (error) {
            notify(error.message);
        }
    }

    function importBackup(node) {
        const model = getModel();

        if (!valid(model)) return;

        const input = create('input');

        input.type = 'file';

        input.accept = '.json,application/json';

        input.addEventListener('change', async () => {
            const file = input.files?.[0];

            if (!file) return;

            try {
                if (file.size > 5 * 1024 * 1024) {
                    throw new Error('备份文件过大');
                }

                const backup = JSON.parse(
                    await file.text()
                );

                if (
                    backup?.format !==
                        'folio-personal-backup' ||
                    backup?.schema !== 1
                ) {
                    throw new Error('不是 Folio 个人分组备份');
                }

                if (backup.preset !== model.preset) {
                    throw new Error('备份与当前预设名称不一致');
                }

                validateRecord(backup.record);

                if (
                    !valid(model) ||
                    menu?.node !== node
                ) return;

                const currentIds = new Set(
                    entries(model).map(
                        item => item.prompt.id
                    )
                );

                const assignments = Object.keys(
                    backup.record.assignments || {}
                );

                const missing = assignments.filter(
                    id => !currentIds.has(id.slice(2))
                ).length;

                const original = localStorage.getItem(
                    PERSONAL_KEY
                );

                node.replaceChildren();

                node.appendChild(
                    create(
                        'div',
                        'folio-tool-notice',
                        '将替换当前预设的个人分组记录'
                    )
                );

                if (missing) {
                    node.appendChild(
                        create(
                            'div',
                            'folio-tool-notice',
                            `${missing} 条归属记录未匹配当前条目`
                        )
                    );
                }

                addItem(
                    node,
                    '确认恢复',
                    'fa-check',
                    () => {
                        try {
                            if (!valid(model)) {
                                throw new Error(
                                    '预设已经变化'
                                );
                            }

                            if (
                                localStorage.getItem(
                                    PERSONAL_KEY
                                ) !== original
                            ) {
                                throw new Error(
                                    '个人分组记录已更新'
                                );
                            }

                            const data = readData();

                            const key = presetKey(
                                model.preset
                            );

                            const previous =
                                data[key] || {};

                            localStorage.setItem(
                                'ruru_folio_last_restore_backup',
                                JSON.stringify({
                                    preset: model.preset,
                                    record: previous
                                })
                            );

                            data[key] = backup.record;

                            localStorage.setItem(
                                PERSONAL_KEY,
                                JSON.stringify(data)
                            );

                            closeMenu();
                            refresh();

                            notify('个人分组记录已恢复');

                        } catch (error) {
                            notify(error.message);
                        }
                    }
                );

                addItem(
                    node,
                    '取消',
                    'fa-xmark',
                    closeMenu
                );

            } catch (error) {
                notify(error.message);
            }
        });

        input.click();
    }

    moreButton.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();

        const node = openMenu(
            moreButton,
            searchBar
        );

        if (!node) return;

        addItem(
            node,
            '导出个人分组',
            'fa-file-export',
            exportBackup
        );

        addItem(
    node,
    '导入个人分组',
    'fa-file-import',
    () => importBackup(node)
);

addItem(
    node,
    '删除接口检测',
    'fa-stethoscope',
    async () => {
        const pm = getManager();

        if (!pm) {
            notify('原生管理器尚未就绪');
            return;
        }

        const names = [
            'detachPrompt',
            'handleDeletePrompt',
            'isPromptDeletionAllowed',
            'isPromptEditAllowed',
            'getPromptOrderEntry',
            'getPromptsForCharacter',
            'renderNowAndRefresh'
        ];

        const sections = [];

        for (const name of names) {
            const method = pm[name];

            if (typeof method !== 'function') {
                continue;
            }

            sections.push(
                `--- ${name} ---`,
                Function.prototype.toString.call(
                    method
                ),
                ''
            );
        }

        const report = sections.join('\n');

        try {
            await navigator.clipboard.writeText(
                report
            );

            closeMenu();

            notify('删除接口检测结果已复制');

        } catch {
            node.replaceChildren();

            const area = create(
                'textarea',
                'folio-copy-area'
            );

            area.value = report;
            area.readOnly = true;

            node.appendChild(area);

            area.focus();
            area.select();

            area.setSelectionRange(
                0,
                report.length
            );
        }
    }
);

    });

    function outside(event) {
        if (
            menu &&
            !menu.node.contains(event.target) &&
            !menu.button.contains(event.target)
        ) {
            closeMenu();
        }
    }

    document.addEventListener(
        'pointerdown',
        outside,
        true
    );

    function reset() {
    closeMenu();
    searchModule.reset();
    library.close();
}


function dispose() {
    disposed = true;

    reset();

    library.dispose();
searchModule.dispose();



        document.removeEventListener(
            'pointerdown',
            outside,
            true
        );

        searchButton.remove();
        moreButton.remove();
    }

    return {
        addPromptMenu,
        updateGroupTokens,
        refreshTokens,
        reset,
        dispose
    };
}
