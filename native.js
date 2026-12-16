export function createNativeTools(options) {
    const { host, notify, getModel, getPreset, isBusy } = options;

    let disposed = false;
    let current = null;
    let bar = null;
    let observer = null;

    function findFooter() {
        const manager = document.querySelector('#completion_prompt_manager');
        const select = manager?.querySelector('#completion_prompt_manager_footer_append_prompt');
        const footer = select?.closest('.completion_prompt_manager_footer');

        if (!footer || !footer.isConnected || host.contains(footer)) return null;
        return footer;
    }

    function restore() {
        observer?.disconnect();
        observer = null;
        current?.classList.remove('fn-native-visible');
        current = null;
        bar?.remove();
        bar = null;
    }

    function open() {
        if (disposed || isBusy() || !getModel() || getModel().preset !== getPreset()) {
            notify('请等待预设同步完成');
            return;
        }

        restore();

        const footer = findFooter();
        if (!footer) {
            notify('未找到原生提示词工具，请重新打开预设页面');
            return;
        }

        current = footer;
        footer.classList.add('fn-native-visible');

        bar = document.createElement('div');
        bar.className = 'fn-native-bar';

        const title = document.createElement('span');
        title.textContent = '原生提示词工具';

        const note = document.createElement('small');
        note.className = 'fn-native-note';
        note.textContent = '链接、解除和删除请优先使用 Folio，避免误删原件。';

        const close = document.createElement('button');
        close.type = 'button';
        close.textContent = '收起 ×';
        close.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            restore();
            host.querySelector('.folio-toolbar')?.scrollIntoView({ block: 'nearest' });
        });

        bar.append(title, close, note);
        footer.before(bar);

        const manager = document.querySelector('#completion_prompt_manager');
        observer = new MutationObserver(() => {
            if (!footer.isConnected || findFooter() !== footer) restore();
        });
        if (manager) observer.observe(manager, { childList: true, subtree: true });

        requestAnimationFrame(() => {
            if (disposed || current !== footer) return;
            footer.scrollIntoView({ block: 'center', behavior: 'smooth' });
        });
    }

    function inspect() {
        const footer = findFooter();
        if (!footer) {
            notify('未找到原生工具栏');
            return;
        }

        const controls = [...footer.querySelectorAll('button, a, select, [role="button"], .menu_button')];

        const result = controls.map((node, index) => ({
            index: index + 1,
            tag: node.tagName.toLowerCase(),
            id: node.id || '',
            classes: [...node.classList],
            title: node.getAttribute('title') || '',
            aria: node.getAttribute('aria-label') || '',
            i18n: node.getAttribute('data-i18n') || '',
            icons: [...node.querySelectorAll('i, span, svg')].map(icon => ({
                classes: [...icon.classList],
                icon: icon.getAttribute('data-icon') || ''
            }))
        }));

        return JSON.stringify({
            footer: {
                id: footer.id,
                classes: [...footer.classList]
            },
            controls: result
        }, null, 2);
    }

    function dispose() {
        disposed = true;
        restore();
    }

    return { open, restore, inspect, dispose };
}
