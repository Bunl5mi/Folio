import { createSelection } from './selection.js';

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

        opened.menu.remove();

        opened.button.setAttribute(
            'aria-expanded',
            'false'
        );

        opened = null;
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

        const text = enabled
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

    function open(button, header, group, preset) {
        if (opened?.button === button) {
            closeMenu();
            return;
        }

        close();

        if (!valid(preset, group)) return;

        const menu = create(
            'div',
            'folio-group-menu'
        );

        menuItem(
    menu,
    '重命名分组',
    'fa-pencil',
    () => rename(header, group, preset)
);

menuItem(
    menu,
    '新建组内条目',
    'fa-square-plus',
    () => {
        closeMenu();

        options.toolbar
            .closest('#folio-preset-root')
            ?.dispatchEvent(
                new CustomEvent(
                    'folio-library-group',
                    {
                        detail: {
                            action: 'create',
                            group
                        }
                    }
                )
            );
    }
);

menuItem(
    menu,
    '添加已有条目',
    'fa-plus',
    () => {
        closeMenu();

        selection.open('add', group);
    }
);


menuItem(
    menu,
    '管理条目',
    'fa-list-check',
    () => {
        closeMenu();
        selection.open('manage', group);
    }
);

menuItem(
    menu,
    '从收藏库添加',
    'fa-bookmark',
    () => {
        if (!valid(preset, group)) return;

        closeMenu();

        options.toolbar
            .closest('#folio-preset-root')
            ?.dispatchEvent(
                new CustomEvent(
                    'folio-library-group',
                    {
                        detail: {
                            action: 'insert',
                            group
                        }
                    }
                )
            );
    }
);

menuItem(
    menu,
    '收藏整个分组',
    'fa-folder-plus',
    () => {
        if (!valid(preset, group)) return;

        closeMenu();

        options.toolbar
            .closest('#folio-preset-root')
            ?.dispatchEvent(
                new CustomEvent(
                    'folio-library-group',
                    {
                        detail: {
                            action: 'capture',
                            group
                        }
                    }
                )
            );
    }
);

menuItem(
    menu,
    '整组解除链接',
    'fa-link-slash',
    () => {
        closeMenu();

        options.toolbar
            .closest('#folio-preset-root')
            ?.dispatchEvent(
                new CustomEvent(
                    'folio-removal-group',
                    {
                        detail: {
                            action: 'detach',
                            group
                        }
                    }
                )
            );
    }
);

menuItem(
    menu,
    '删除整个分组',
    'fa-trash-can',
    () => {
        closeMenu();

        options.toolbar
            .closest('#folio-preset-root')
            ?.dispatchEvent(
                new CustomEvent(
                    'folio-removal-group',
                    {
                        detail: {
                            action: 'delete',
                            group
                        }
                    }
                )
            );
    }
);

if (menu.lastElementChild) {
    menu.lastElementChild.style.color = '#c37373';
}




        try {
            const data = readData();

            const record =
                data[presetKey(preset)];

            if (
                group.imported &&
                record?.names?.['g:' + group.id]
            ) {
                menuItem(
                    menu,
                    '恢复原名称',
                    'fa-rotate-left',
                    () => restoreName(group, preset)
                );
            }
        } catch (error) {
            notify(error.message);
            return;
        }

        menuItem(
            menu,
            '解散分组',
            'fa-link-slash',
            () => {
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
        ).classList.add('folio-menu-danger');

        button.parentElement.appendChild(menu);

        button.setAttribute(
            'aria-expanded',
            'true'
        );

        opened = {
            menu,
            button
        };

        const rect = menu.getBoundingClientRect();

        const scrollBox = button.closest(
            '#folio-preset-root'
        );

        if (
            rect.bottom > window.innerHeight - 12 &&
            button.getBoundingClientRect().top >
                rect.height + 12
        ) {
            menu.classList.add('folio-menu-above');
        }

        if (
            scrollBox &&
            rect.left < 4
        ) {
            menu.style.right = '2px';
        }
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

    function outside(event) {
        if (
            opened &&
            !opened.menu.contains(event.target) &&
            !opened.button.contains(event.target)
        ) {
            closeMenu();
        }
    }

    function keyboard(event) {
        if (event.key === 'Escape') {
            close();
        }
    }

    document.addEventListener(
        'pointerdown',
        outside,
        true
    );

    document.addEventListener(
        'keydown',
        keyboard
    );

    function dispose() {
    disposed = true;

    close();
    selection.dispose();


        document.removeEventListener(
            'pointerdown',
            outside,
            true
        );

        document.removeEventListener(
            'keydown',
            keyboard
        );
    }

    return {
        addGroupMenu,
        close,
        dispose
    };
}
