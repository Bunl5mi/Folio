import { createSelection } from './selection.js?empty=1';
import { openSheet } from './sheet.js';
import { groupTotal } from './token-counter.js';

const KEY = 'ruru_folio_personal_v2';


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

function readData() {
    const data = JSON.parse(
        localStorage.getItem(KEY) || '{}'
    );

    if (
        !data ||
        typeof data !== 'object' ||
        Array.isArray(data)
    ) {
        throw new Error('个人分组数据异常');
    }

    return data;
}

function presetKey(preset) {
    return 'preset:' + encodeURIComponent(preset);
}

export function createManagement(options) {
    const {
        getPreset,
        getModel,
        isBusy,
        refresh,
        notify,
        groupEnabled
    } = options;

    let opened = null;
let editing = null;
let disposed = false;

const selection = createSelection(options);


    function valid(preset, group) {
        const model = getModel();

        return Boolean(
            !disposed &&
            !isBusy() &&
            model &&
            model.preset === preset &&
            getPreset() === preset &&
            model.groups.includes(group)
        );
    }

    function closeMenu() {
    if (!opened) return;

    const current = opened;

    opened = null;

    current.button.setAttribute(
        'aria-expanded',
        'false'
    );

    current.sheet.close();
}


    function cancelEdit() {
        if (!editing) return;

        editing.editor.remove();

        editing.header.hidden = false;

        editing = null;
    }

    function close() {
    closeMenu();
    cancelEdit();
    selection.close();
}


    function modify(preset, group, callback) {
        if (!valid(preset, group)) {
            throw new Error('请等待预设同步完成');
        }

        const data = readData();
        const key = presetKey(preset);

        const record = data[key] || {};

        if (
            typeof record !== 'object' ||
            Array.isArray(record)
        ) {
            throw new Error('当前分组记录异常');
        }

        callback(record);

        data[key] = record;

        localStorage.setItem(
            KEY,
            JSON.stringify(data)
        );

        close();
        refresh();
    }

    function rename(header, group, preset) {
        close();

        const editor = create(
            'div',
            'folio-name-editor'
        );

        const input = create(
            'input',
            'folio-name-input'
        );

        input.type = 'text';
        input.maxLength = 120;
        input.value = group.name;

        const save = create(
            'button',
            'folio-name-save'
        );

        save.type = 'button';
        save.title = '保存名称';
        save.setAttribute('aria-label', '保存名称');
        save.appendChild(icon('fa-check'));

        const cancel = create(
            'button',
            'folio-name-cancel'
        );

        cancel.type = 'button';
        cancel.title = '取消';
        cancel.setAttribute('aria-label', '取消编辑');
        cancel.appendChild(icon('fa-xmark'));

        editor.append(input, save, cancel);

        header.hidden = true;
        header.after(editor);

        editing = {
            editor,
            header
        };

        function submit() {
            const value = input.value.trim();

            if (!value) {
                notify('分组名称不能为空');
                input.focus();
                return;
            }

            if (value === group.name) {
                cancelEdit();
                return;
            }

            try {
                modify(preset, group, record => {
                    record.names = {
                        ...(record.names || {}),
                        ['g:' + group.id]: value
                    };
                });
            } catch (error) {
                notify(error.message);
            }
        }

        save.addEventListener('click', submit);

        cancel.addEventListener(
            'click',
            cancelEdit
        );

        input.addEventListener('keydown', event => {
            if (event.isComposing) return;

            if (event.key === 'Enter') {
                event.preventDefault();
                submit();
            }

            if (event.key === 'Escape') {
                event.preventDefault();
                cancelEdit();
            }
        });

        input.focus({
            preventScroll: true
        });

        input.select();
    }

    function restoreName(group, preset) {
        try {
            modify(preset, group, record => {
                if (record.names) {
                    delete record.names[
                        'g:' + group.id
                    ];
                }
            });
        } catch (error) {
            notify(error.message);
        }
    }

    function dissolve(group, preset) {
        try {
            modify(preset, group, record => {
                const assignments = {
                    ...(record.assignments || {})
                };

                for (const prompt of group.children) {
                    assignments[
                        'p:' + prompt.id
                    ] = null;
                }

                for (const key of Object.keys(assignments)) {
                    if (assignments[key] === group.id) {
                        assignments[key] = null;
                    }
                }

                record.assignments = assignments;

                if (group.imported) {
                    const removed = new Set(
                        Array.isArray(record.removed)
                            ? record.removed
                            : []
                    );

                    removed.add(group.id);

                    record.removed = [...removed];

                } else if (
                    Array.isArray(record.custom)
                ) {
                    record.custom =
                        record.custom.filter(
                            item => item.id !== group.id
                        );
                }

                const key = 'g:' + group.id;

                if (record.names) {
                    delete record.names[key];
                }

                if (record.folded) {
                    delete record.folded[key];
                }
            });
        } catch (error) {
            notify(error.message);
        }
    }

    function menuItem(menu, label, symbol, action) {
        const button = create(
            'button',
            'folio-menu-item'
        );

        button.type = 'button';

        button.append(
            icon(symbol),
            create('span', '', label)
        );

        button.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();

            action();
        });

        menu.appendChild(button);

        return button;
    }

    function confirmDissolve(menu, group, preset) {
        menu.replaceChildren();

        const enabled = groupEnabled(
            preset,
            group
        );

        const text = !group.children.length
            ? '仅移除这个空分组，不会删除任何提示词。'
            : enabled
                ? `保留全部 ${group.children.length} 个条目`
                : '解散后，开启的条目将重新参与生成';

        menu.appendChild(
            create(
                'div',
                'folio-menu-notice',
                text
            )
        );

        menuItem(
            menu,
            '确认解散',
            'fa-link-slash',
            () => dissolve(group, preset)
        ).classList.add('folio-menu-danger');

        menuItem(
            menu,
            '取消',
            'fa-xmark',
            closeMenu
        );
    }

function open(button, header, group, preset, adding = false) {
    if (opened?.button === button) {
        closeMenu();
        return;
    }

    close();

    if (!valid(preset, group)) return;

    const host = options.toolbar.closest(
        '#folio-preset-root'
    );

    if (!host) {
        notify('未找到 Folio 主界面');
        return;
    }

    const enabled = group.children.filter(
        item => item.enabled
    );

    const result = groupTotal(preset, group, groupEnabled);
    const subtitle = `${enabled.length}/${group.children.length} 条 · ${result.text} T`;

    const sheet = openSheet({
        host,
        title: adding ? '添加第一个条目' : group.name,
        subtitle: adding ? group.name : subtitle,
        onClose() {
            button.setAttribute(
                'aria-expanded',
                'false'
            );

            if (opened?.button === button) {
                opened = null;
            }
        }
    });

    if (!adding) sheet.panel.dataset.folioTokenGroup = group.id;

    const menu = sheet.body;

    opened = {
        menu,
        sheet,
        button
    };

    button.setAttribute(
        'aria-expanded',
        'true'
    );

    function run(action) {
        if (!valid(preset, group)) {
            closeMenu();

            notify('分组已变化，请重新操作');
            return;
        }

        closeMenu();

        action();
    }

    function libraryAction(action) {
        run(() => {
            host.dispatchEvent(
                new CustomEvent(
                    'folio-library-group',
                    {
                        detail: {
                            action,
                            group
                        }
                    }
                )
            );
        });
    }

    function removalAction(action) {
        run(() => {
            host.dispatchEvent(
                new CustomEvent(
                    'folio-removal-group',
                    {
                        detail: {
                            action,
                            group
                        }
                    }
                )
            );
        });
    }

    if (adding) {
        const section = sheet.section();
        sheet.item(section, '新建提示词', 'fa-square-plus', () => libraryAction('create'), { arrow: true });
        sheet.item(section, '添加已有条目', 'fa-plus', () => run(() => selection.open('add', group)), { arrow: true });
        sheet.item(section, '从收藏库添加', 'fa-bookmark', () => libraryAction('insert'), { arrow: true });
        return;
    }

    sheet.quick([
        {
            label: '重命名',
            icon: 'fa-pencil',
            action: () => run(() =>
                rename(header, group, preset)
            )
        },
        {
            label: '新建',
            icon: 'fa-square-plus',
            action: () =>
                libraryAction('create')
        },
        ...(group.children.length ? [
            {
                label: '收藏',
                icon: 'fa-bookmark',
                action: () => libraryAction('capture')
            },
            {
                label: '管理',
                icon: 'fa-list-check',
                action: () => run(() => selection.open('manage', group))
            }
        ] : [])
    ]);

    const members = sheet.section(
        '添加条目'
    );

    sheet.item(
        members,
        '添加已有条目',
        'fa-plus',
        () => run(() =>
            selection.open('add', group)
        ),
        { arrow: true }
    );

    sheet.item(
        members,
        '从收藏库添加',
        'fa-bookmark',
        () => libraryAction('insert'),
        { arrow: true }
    );

    const operations = sheet.section(
        '分组操作'
    );

    try {
        const data = readData();

        const record = data[
            presetKey(preset)
        ];

        if (
            group.imported &&
            record?.names?.['g:' + group.id]
        ) {
            sheet.item(
                operations,
                '恢复原名称',
                'fa-rotate-left',
                () => run(() =>
                    restoreName(group, preset)
                )
            );
        }
    } catch (error) {
        notify(error.message);
    }

    sheet.item(
        operations,
        '解散分组',
        'fa-folder-minus',
        () => {
            if (!valid(preset, group)) {
                closeMenu();
                return;
            }

            delete sheet.panel.dataset.folioTokenGroup;
            sheet.setTitle(
                '解散分组',
                group.name
            );

            try {
                confirmDissolve(
                    menu,
                    group,
                    preset
                );
            } catch (error) {
                notify(error.message);
            }
        }
    );

    if (!group.children.length) return;

    const danger = sheet.section();

    sheet.item(
        danger,
        '整组解除链接',
        'fa-link-slash',
        () => removalAction('detach')
    );

    sheet.item(
        danger,
        '删除整个分组',
        'fa-trash-can',
        () => removalAction('delete'),
        { danger: true }
    );
}


    function addGroupMenu(bar, header, group) {
        const preset = getModel()?.preset;

        if (!preset) return;

        const button = create(
            'button',
            'folio-group-more'
        );

        button.type = 'button';
        button.title = '分组管理';

        button.setAttribute(
            'aria-label',
            `管理分组：${group.name}`
        );

        button.setAttribute(
            'aria-expanded',
            'false'
        );

        button.appendChild(icon('fa-ellipsis'));

        button.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();

            open(button, header, group, preset);
        });

        const toggle = bar.querySelector(
            '.folio-group-switch'
        );

        if (toggle) {
            toggle.before(button);
        } else {
            bar.appendChild(button);
        }
    }


    function addEmptyAction(body, header, group) {
        const preset = getModel()?.preset;
        if (!preset || group.children.length) return;
        const button = create('button', 'folio-empty-add');
        button.type = 'button';
        button.setAttribute('aria-haspopup', 'dialog');
        button.setAttribute('aria-expanded', 'false');
        button.setAttribute('aria-label', '向「' + group.name + '」添加第一个条目');
        button.append(create('span', 'folio-empty-plus', '＋'), create('span', '', '添加第一个条目'));
        button.firstElementChild.setAttribute('aria-hidden', 'true');
        button.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            if (!valid(preset, group) || group.children.length || !button.isConnected) return;
            if (body.closest('.folio-dragging')) return;
            open(button, header, group, preset, true);
        });
        body.appendChild(button);
    }

    function keyboard(event) {
        if (event.key === 'Escape') {
            close();
        }
    }


    document.addEventListener(
        'keydown',
        keyboard
    );

    function dispose() {
    disposed = true;

    close();
    selection.dispose();



        document.removeEventListener(
            'keydown',
            keyboard
        );
    }

    return {
        addGroupMenu,
        addEmptyAction,
        close,
        dispose
    };
}
