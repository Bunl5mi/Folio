export function createNativeTools(options) {
    const { host, notify, getModel, getPreset, isBusy } = options;

    let disposed = false;
    let current = null;
    let bar = null;
    let observer = null;
    let guard = null;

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

        if (guard) {
            document.removeEventListener('click', guard, true);
            guard = null;
        }

        current?.classList.remove('fn-native-visible');
        current = null;
        bar?.remove();
        bar = null;
    }

    function open(openExisting) {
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

        const preset = getPreset();
        current = footer;
        footer.classList.add('fn-native-visible');

        function valid() {
            return !disposed && !isBusy() && current === footer && footer.isConnected && getPreset() === preset && getModel()?.preset === preset;
        }

        guard = event => {
            if (disposed || current !== footer || !footer.isConnected) return;
            if (!(event.target instanceof Element)) return;

            const target = event.target.closest('.menu_button');
            if (!target || !footer.contains(target)) return;

            function block() {
                event.preventDefault();
                event.stopImmediatePropagation();
            }

            if (target.matches('.fa-chain, .fa-x.caution, .fa-plus-square')) {
                block();
                notify('请使用 Folio 的提示词管理功能');
                return;
            }

            if (!target.matches('#prompt-manager-import, #prompt-manager-export, #prompt-manager-reset-character')) return;

            if (target.matches(':disabled, .disabled, [aria-disabled="true"]')) {
                block();
                return;
            }

            if (!valid()) {
                block();
                notify('请等待当前预设同步完成');
                return;
            }

            if (target.id === 'prompt-manager-reset-character') {
                const confirmed = window.confirm('确定重置当前角色的提示词设置吗？\n\n这可能改变提示词排列和开启状态，建议先导出备份。');

                if (!confirmed || !valid()) {
                    block();
                }
            }
        };

        document.addEventListener('click', guard, true);

        bar = document.createElement('div');
        bar.className = 'fn-native-bar';

        const title = document.createElement('span');
        title.className = 'fn-native-title';
        title.textContent = '原生提示词工具';

        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'fn-native-close';
        close.textContent = '收起 ×';

        close.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            restore();
            host.querySelector('.folio-toolbar')?.scrollIntoView({ block: 'nearest' });
        });

        const manage = document.createElement('button');
        manage.type = 'button';
        manage.className = 'fn-native-manage';

        const symbol = document.createElement('span');
        symbol.className = 'fa-solid fa-layer-group';
        symbol.setAttribute('aria-hidden', 'true');

        const label = document.createElement('span');
        label.textContent = '提示词原件管理';

        const arrow = document.createElement('span');
        arrow.className = 'fa-solid fa-chevron-right';
        arrow.setAttribute('aria-hidden', 'true');

        manage.append(symbol, label, arrow);

        manage.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();

            if (!valid()) {
                notify('请等待当前预设同步完成');
                return;
            }

            if (typeof openExisting !== 'function') {
                notify('提示词管理暂未就绪');
                return;
            }

            restore();
            openExisting();
        });

        bar.append(title, close, manage);
        footer.before(bar);

        const manager = document.querySelector('#completion_prompt_manager');

        observer = new MutationObserver(() => {
            if (!footer.isConnected || findFooter() !== footer || !bar?.isConnected || getPreset() !== preset) {
                restore();
            }
        });

        if (manager) {
            observer.observe(manager, { childList: true, subtree: true });
        }

        requestAnimationFrame(() => {
            if (disposed || current !== footer) return;
            bar?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        });
    }

    function dispose() {
        disposed = true;
        restore();
    }

    return { open, restore, dispose };
}
