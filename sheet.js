let activeSheet = null;

const stylesheet = document.createElement('link');

stylesheet.rel = 'stylesheet';

stylesheet.href = new URL(
    './sheet.css?layout=history-repair',
    import.meta.url
).href;

document.head.appendChild(stylesheet);

function create(tag, cls, text) {
    const node = document.createElement(tag);

    if (cls) node.className = cls;

    if (text !== undefined) {
        node.textContent = text;
    }

    return node;
}

function icon(symbol) {
    const node = create(
        'span',
        'fa-solid ' + symbol
    );

    node.setAttribute('aria-hidden', 'true');

    return node;
}

function button(cls, label) {
    const node = create('button', cls);

    node.type = 'button';
    node.title = label;

    node.setAttribute('aria-label', label);

    return node;
}

export function openSheet(options) {
    const {
    host,
    title,
    subtitle = '',
    beforeClose,
    onClose
} = options;


    if (!host) {
        throw new Error('未找到 Folio 主界面');
    }

    activeSheet?.close();

    let closed = false;

    const overlay = create(
        'div',
        'fo-overlay'
    );

    const panel = create(
        'section',
        'fo-panel'
    );

    panel.setAttribute('role', 'dialog');

    panel.setAttribute(
        'aria-label',
        title
    );

    panel.setAttribute(
        'aria-modal',
        'true'
    );

    const grip = create(
        'div',
        'fo-grip'
    );

    const header = create(
        'div',
        'fo-header'
    );

    const information = create(
        'div',
        'fo-information'
    );

    const heading = create(
        'div',
        'fo-title',
        title
    );

    const detail = create(
        'div',
        'fo-subtitle',
        subtitle
    );

    detail.hidden = !subtitle;

    information.append(
        heading,
        detail
    );

    const dismiss = button(
        'fo-dismiss',
        '关闭'
    );

    dismiss.appendChild(icon('fa-xmark'));

    header.append(
        information,
        dismiss
    );

    const body = create(
        'div',
        'fo-body'
    );

    panel.append(
        grip,
        header,
        body
    );

    overlay.appendChild(panel);

    function close() {
        if (closed) return;

        closed = true;

        document.removeEventListener(
            'keydown',
            keyboard,
            true
        );

        try {
            beforeClose?.();
        } finally {
            overlay.remove();

            if (activeSheet === api) {
                activeSheet = null;
            }

            onClose?.();
        }

    }

    function keyboard(event) {
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();

            close();
        }
    }

    function quick(actions) {
        const row = create(
            'div',
            'fo-quick'
        );

        for (const item of actions) {
            if (!item) continue;

            const action = button(
                'fo-quick-button',
                item.label
            );

            action.append(
                icon(item.icon),
                create(
                    'span',
                    'fo-quick-label',
                    item.label
                )
            );

            action.addEventListener(
                'click',
                item.action
            );

            row.appendChild(action);
        }

        if (row.childElementCount) {
            body.appendChild(row);
        }
    }

    function section(label = '') {
        const node = create(
            'div',
            'fo-section'
        );

        if (label) {
            node.appendChild(
                create(
                    'div',
                    'fo-section-title',
                    label
                )
            );
        }

        body.appendChild(node);

        return node;
    }

    function item(
        parent,
        label,
        symbol,
        action,
        config = {}
    ) {
        const node = button(
            'fo-action',
            label
        );

        const text = create(
            'span',
            'fo-action-name',
            label
        );

        node.append(
            icon(symbol),
            text
        );

        if (config.arrow) {
            const arrow = icon(
                'fa-chevron-right'
            );

            arrow.classList.add(
                'fo-action-arrow'
            );

            node.appendChild(arrow);
        }

        if (config.danger) {
            node.classList.add(
                'fo-danger'
            );
        }

        if (config.disabled) {
            node.disabled = true;
        }

        node.addEventListener(
            'click',
            action
        );

        parent.appendChild(node);

        return node;
    }

    function pair(
        parent,
        label,
        symbol,
        before,
        after
    ) {
        const row = create(
            'div',
            'fo-pair'
        );

        const name = create(
            'span',
            'fo-action-name',
            label
        );

        const up = button(
            'fo-position',
            '在上方' + label
        );

        const down = button(
            'fo-position',
            '在下方' + label
        );

        up.textContent = '上方';
        down.textContent = '下方';

        up.addEventListener('click', before);
        down.addEventListener('click', after);

        row.append(
            icon(symbol),
            name,
            up,
            down
        );

        parent.appendChild(row);

        return row;
    }

    function setTitle(value, description = '') {
        heading.textContent = value;

        detail.textContent = description;

        detail.hidden = !description;

        panel.setAttribute(
            'aria-label',
            value
        );
    }

    function clear() {
        body.replaceChildren();
        body.scrollTop = 0;
    }

    const api = {
        overlay,
        panel,
        body,
        close,
        quick,
        section,
        item,
        pair,
        setTitle,
        clear
    };

    activeSheet = api;

    dismiss.addEventListener('click', close);

    overlay.addEventListener('click', event => {
        if (event.target === overlay) {
            close();
        }
    });

    for (const type of [
        'pointerdown',
        'pointerup',
        'mousedown',
        'mouseup',
        'touchstart',
        'touchend',
        'click'
    ]) {
        overlay.addEventListener(type, event => {
            event.stopPropagation();
        });
    }

    document.addEventListener(
        'keydown',
        keyboard,
        true
    );

    host.appendChild(overlay);

    return api;
}

export function confirmSheet(options) {
    const {
        host,
        title,
        subtitle = '',
        message,
        names = [],
        confirmText = '确认',
        danger = false,
        signal
    } = options;

    return new Promise(resolve => {
        let completed = false;

        function finish(value) {
            if (completed) return;

            completed = true;

            signal?.removeEventListener(
                'abort',
                abort
            );

            resolve(value);
        }

        function abort() {
            sheet.close();
        }

        const sheet = openSheet({
            host,
            title,
            subtitle,
            onClose() {
                finish(false);
            }
        });

        if (signal?.aborted) {
            sheet.close();
            return;
        }

        signal?.addEventListener(
            'abort',
            abort,
            { once: true }
        );

        if (names.length) {
            const list = create(
                'div',
                'fo-confirm-list'
            );

            names.forEach((name, index) => {
                const row = create(
                    'div',
                    'fo-confirm-row'
                );

                row.append(
                    create(
                        'span',
                        'fo-confirm-index',
                        String(index + 1).padStart(
                            2,
                            '0'
                        )
                    ),
                    create(
                        'span',
                        'fo-confirm-name',
                        name
                    )
                );

                list.appendChild(row);
            });

            sheet.body.appendChild(list);
        }

        if (message) {
            sheet.body.appendChild(
                create(
                    'div',
                    'fo-confirm-message',
                    message
                )
            );
        }

        const footer = create(
            'div',
            'fo-footer'
        );

        const cancel = button(
            'fo-cancel',
            '取消'
        );

        cancel.textContent = '取消';

        const confirm = button(
            'fo-confirm',
            confirmText
        );

        confirm.textContent = confirmText;

        if (danger) {
            confirm.classList.add(
                'fo-danger'
            );
        }

        cancel.addEventListener('click', () => {
            sheet.close();
        });

        confirm.addEventListener('click', () => {
            finish(true);
            sheet.close();
        });

        footer.append(
            cancel,
            confirm
        );

        sheet.panel.appendChild(footer);
    });
}
