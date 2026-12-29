import { createLibrary } from './library.js?layout=drawer-1&bubble=1';
import { retainPersonalGroups } from './groups.js?compat=dual-1&empty=1';
import { groupTotal, summaryText } from './token-counter.js';
import { createSearch } from './search.js';
import { createRemoval } from './removal.js';
import { openSheet } from './sheet.js';
import { createNativeTools } from './native.js';
import { createPresetTransfer } from './preset-transfer.js?compat=dual-1&empty=1';
import { createGroupMemory } from './group-memory.js?layout=simple-backup-1&compat=dual-1&empty=1';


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
const removal = createRemoval(options);
const nativeTools = createNativeTools(options);
const presetTransfer = createPresetTransfer({ ...options, closeMenu });
const groupMemory = createGroupMemory({ ...options, closeMenu });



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

    const originalPlus = toolbar.querySelector(
        '.folio-create-group'
    );

    const plusButton = button(
        'folio-create-group',
        'fa-plus',
        '新建与添加'
    );

    if (originalPlus) {
        originalPlus.hidden = true;

        originalPlus.before(
            searchButton,
            plusButton,
            moreButton
        );
    } else {
        const fold = toolbar.querySelector(
            '.folio-fold-all'
        );

        if (fold) {
            fold.before(
                searchButton,
                plusButton,
                moreButton
            );
        } else {
            toolbar.append(
                searchButton,
                plusButton,
                moreButton
            );
        }
    }

    plusButton.setAttribute('aria-expanded', 'false');
    moreButton.setAttribute('aria-expanded', 'false');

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

    const current = menu;

    menu = null;

    current.button.setAttribute(
        'aria-expanded',
        'false'
    );

    if (current.sheet) {
        current.sheet.close();
    } else {
        current.node.remove();
    }
}


const searchModule = createSearch({
    ...options,
    searchButton,
    closeMenu
});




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

    function openToolbarSheet(trigger, title, subtitle = '') {
        closeMenu();

        const sheet = openSheet({
            host,
            title,
            subtitle,
            beforeClose() {
                nativeTools.restore();
            },
            onClose() {
                trigger.setAttribute('aria-expanded', 'false');

                if (menu?.button === trigger) {
                    menu = null;
                }
            }
        });

        trigger.setAttribute('aria-expanded', 'true');

        menu = {
            node: sheet.body,
            button: trigger,
            sheet
        };

        return sheet;
    }

    function mountNativeSection(sheet) {
        sheet.clear();
        sheet.setTitle('原生管理', getPreset());
        const section = sheet.section();

        sheet.item(
            section,
            '已有提示词与原件管理',
            'fa-link',
            () => {
                closeMenu();
                library.openExisting();
            },
            { arrow: true }
        );

        sheet.item(
            section,
            '酒馆原生提示词工具',
            'fa-sliders',
            () => {
                closeMenu();
                nativeTools.open(() => library.openExisting());
            },
            { arrow: true }
        );
    }

    function openNativeManager() {
        library.openExisting();
    }

    plusButton.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();

        const model = getModel();

        if (!valid(model)) {
            notify('请等待预设同步完成');
            return;
        }

        const sheet = openToolbarSheet(
            plusButton,
            '新建与添加'
        );

        function run(action) {
            if (!valid(model)) {
                closeMenu();
                notify('预设已变化，请重新操作');
                return;
            }

            closeMenu();
            action();
        }

        const creation = sheet.section('新建');

        sheet.item(
            creation,
            '新建独立条目',
            'fa-square-plus',
            () => run(() => library.createIndependent()),
            { arrow: true }
        );

        if (originalPlus) {
            sheet.item(
                creation,
                '新建个人分组',
                'fa-folder-plus',
                () => run(() => originalPlus.click()),
                { arrow: true }
            );
        }

        const insertion = sheet.section('添加');

        sheet.item(
            insertion,
            '从收藏库插入',
            'fa-bookmark',
            () => run(() => library.insertFromLibrary()),
            { arrow: true }
        );

        sheet.item(
            insertion,
            '链接已有提示词',
            'fa-link',
            () => run(() => openNativeManager()),
            { arrow: true }
        );
    });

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

            retainPersonalGroups(record, model, [prompt.id], target?.id || null);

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
                        group.keepEmpty || !group.imported
                            ? '原分组将保留为空分组'
                            : '原始分组将因没有成员而暂时隐藏'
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
                target.name + (target.children.length ? '' : ' · 空分组'),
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

function addPromptMenu(
    row,
    controls,
    prompt,
    group
) {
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

        closeMenu();

        const pm = getManager();

        const source = pm?.getPromptById(
            prompt.id
        );

        const fixed = Boolean(
            source &&
            !source.marker &&
            typeof source.content === 'string' &&
            source.content.trim()
        );

        const owner = group?.name || '独立条目';

        const tokens = String(
            prompt.tokens ?? ''
        ).trim();

        const subtitle = /^\d+$/.test(
            tokens.replace(/[,，\s]/g, '')
        )
            ? `${owner} · ${tokens} Tokens`
            : owner;

        const sheet = openSheet({
            host,
            title: prompt.name,
            subtitle,
            onClose() {
                more.setAttribute(
                    'aria-expanded',
                    'false'
                );

                if (menu?.button === more) {
                    menu = null;
                }
            }
        });

        more.setAttribute(
            'aria-expanded',
            'true'
        );

        const node = sheet.body;

        menu = {
            node,
            button: more,
            sheet
        };

        function run(action) {
            if (!valid(model)) {
                closeMenu();

                notify('预设已变化，请重新操作');
                return;
            }

            closeMenu();

            action();
        }

        const editButton = controls.querySelector(
            '.folio-edit'
        );

        const shortcuts = [];

        if (editButton && !editButton.disabled) {
            shortcuts.push({
                label: '编辑',
                icon: 'fa-pencil',
                action: () => run(
                    () => editButton.click()
                )
            });
        }

        if (fixed) {
            shortcuts.push(
                {
                    label: '复制',
                    icon: 'fa-clone',
                    action: () => run(() =>
                        library.duplicatePrompt(prompt)
                    )
                },
                {
                    label: '收藏',
                    icon: 'fa-bookmark',
                    action: () => run(() =>
                        library.capture(prompt)
                    )
                },
                {
                    label: '正文',
                    icon: 'fa-copy',
                    action: () => {
                        void copyPrompt(
                            model,
                            prompt
                        );
                    }
                }
            );
        }

        sheet.quick(shortcuts);

        const insertion = sheet.section(
            '插入条目'
        );

        sheet.pair(
            insertion,
            '新建提示词',
            'fa-square-plus',
            () => run(() =>
                library.createAt(prompt, 'before')
            ),
            () => run(() =>
                library.createAt(prompt, 'after')
            )
        );

        sheet.pair(
            insertion,
            '插入收藏',
            'fa-bookmark',
            () => run(() =>
                library.insertAt(prompt, 'before')
            ),
            () => run(() =>
                library.insertAt(prompt, 'after')
            )
        );

        const groups = sheet.section(
            '分组管理'
        );

        sheet.item(
            groups,
            '移动至分组',
            'fa-folder-open',
            () => {
                if (!valid(model)) {
                    closeMenu();
                    return;
                }

                sheet.setTitle(
                    '移动至分组',
                    prompt.name
                );

                chooseGroup(
                    node,
                    model,
                    prompt,
                    group
                );
            },
            { arrow: true }
        );

        if (group) {
            sheet.item(
                groups,
                '移出当前分组',
                'fa-folder-minus',
                () => {
                    if (!valid(model)) {
                        closeMenu();
                        return;
                    }

                    sheet.setTitle(
                        '移出当前分组',
                        prompt.name
                    );

                    confirmMove(
                        node,
                        model,
                        prompt,
                        group,
                        null
                    );
                }
            );
        }

        const nativeRow = [
            ...document.querySelectorAll(
                '#completion_prompt_manager_list > ' +
                '.completion_prompt_manager_prompt'
            )
        ].find(item =>
            item.getAttribute(
                'data-pm-identifier'
            ) === prompt.id
        );

        const detach = nativeRow?.querySelector(
            '.prompt-manager-detach-action'
        );

        const detachable = Boolean(
            detach &&
            !detach.matches(':disabled') &&
            !detach.classList.contains('disabled') &&
            detach.getAttribute(
                'aria-disabled'
            ) !== 'true' &&
            !detach.closest('[hidden]')
        );

        if (detachable) {
            const danger = sheet.section();

            sheet.item(
                danger,
                '解除链接（保留原件）',
                'fa-link-slash',
                () => run(() =>
                    removal.detach(prompt)
                )
            );

            if (
                source &&
                !source.marker &&
                !source.readOnly &&
                source.system_prompt === false &&
                typeof pm.isPromptDeletionAllowed === 'function' &&
                pm.isPromptDeletionAllowed(source) === true
            ) {
                sheet.item(
                    danger,
                    '永久删除原件',
                    'fa-trash-can',
                    () => run(() =>
                        removal.remove(prompt)
                    ),
                    { danger: true }
                );
            }
        }
    });
}


function updateGroupTokens(group, bar) {

    if (!group || !bar) return;

    const model = getModel();
    const result = groupTotal(model?.preset || getPreset(), group, groupEnabled);
    const enabled = group.children.filter(item => item.enabled).length;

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

    const countText = `${enabled}/${group.children.length}`;
    if (count.textContent !== countText) count.textContent = countText;

    const value = result.text === '…' || result.text === '—'
        ? result.text
        : `${result.text}T`;
    if (token.textContent !== value) token.textContent = value;
    meta.title = result.pending
        ? '正在计算提示词正文 Token'
        : result.unknown
            ? '部分正文暂时无法获得可靠的 Token 数量'
            : `计入 ${result.included} 条预设固定正文，合计 ${result.amount} Tokens`;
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

        const model = getModel();
        if (!valid(model)) {
            notify('请等待预设同步完成');
            return;
        }

        const sheet = openToolbarSheet(
            moreButton,
            '更多操作',
            summaryText(model, groupEnabled)
        );
        sheet.panel.dataset.folioTotal = 'true';

        function run(action) {
            if (!valid(model)) {
                closeMenu();
                notify('预设已变化，请重新打开');
                return;
            }
            delete sheet.panel.dataset.folioTotal;
            action();
        }

        const main = sheet.section();
        sheet.item(main, '导出预设', 'fa-file-export', () => run(() => presetTransfer.open(sheet, 'export')), { arrow: true });
        sheet.item(main, '备份与恢复', 'fa-clock-rotate-left', () => run(() => groupMemory.open(sheet)), { arrow: true });
        sheet.item(main, '原生管理', 'fa-sliders', () => run(() => mountNativeSection(sheet)), { arrow: true });

        const advanced = create('details', 'fp-details fp-advanced');
        const advancedTitle = create('summary', '', '高级工具');
        const backup = create('div', 'fp-advanced-body');
        advanced.append(advancedTitle, backup);
        sheet.body.appendChild(advanced);

        sheet.item(backup, '重新计算正文 Token', 'fa-rotate-right', () => {
            if (!valid(model)) return;
            closeMenu();
            options.recalculateTokens?.();
            notify('正在重新计算预设正文 Token');
        });
        sheet.item(backup, '检查预设文件', 'fa-file-circle-check', () => run(() => presetTransfer.open(sheet, 'inspect')), { arrow: true });
        sheet.item(backup, '从完整预设恢复分组', 'fa-folder-open', () => run(() => presetTransfer.open(sheet, 'restore')), { arrow: true });

        sheet.item(
            backup,
            '导出个人分组',
            'fa-file-export',
            exportBackup
        );

        sheet.item(
            backup,
            '导入个人分组',
            'fa-file-import',
            () => {
                nativeTools.restore();
                delete sheet.panel.dataset.folioTotal;

                sheet.setTitle(
                    '导入个人分组',
                    model.preset
                );

                sheet.clear();

                sheet.body.appendChild(
                    create(
                        'div',
                        'folio-tool-notice',
                        '请选择当前预设的个人分组备份文件'
                    )
                );

                addItem(
                    sheet.body,
                    '选择备份文件',
                    'fa-file-import',
                    () => importBackup(sheet.body)
                );

                addItem(
                    sheet.body,
                    '取消',
                    'fa-xmark',
                    closeMenu
                );

                importBackup(sheet.body);
            }
        );
    });

    


    

    function reset() {
        presetTransfer.reset();
        groupMemory.reset();
        closeMenu();
        nativeTools.restore();
        searchModule.reset();
        library.close();
    }


function dispose() {
    disposed = true;

    reset();

    presetTransfer.dispose();
    groupMemory.dispose();
    library.dispose();
searchModule.dispose();
removal.dispose();




        nativeTools.dispose();

        plusButton.remove();

        if (originalPlus) {
            originalPlus.hidden = false;
        }

        searchButton.remove();
        moreButton.remove();
    }

    return {
        addPromptMenu,
        updateGroupTokens,
        refreshTokens,
        rememberGroups() {
            groupMemory.remember();
        },
        reset,
        dispose
    };
}
