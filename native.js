export function createNativeTools(options) {
    const {
        host,
        notify
    } = options;

    let borrowed = null;
    let placeholder = null;
    let previousParent = null;
    let previousNext = null;
    let disposed = false;

    function findFooter() {
        if (borrowed?.isConnected) {
            return borrowed;
        }

        const manager = document.querySelector(
            '#completion_prompt_manager'
        );

        if (!manager) return null;

        const select = manager.querySelector(
            '#completion_prompt_manager_footer_append_prompt'
        );

        const footer = select?.closest(
            '.completion_prompt_manager_footer'
        );

        if (
            !footer ||
            footer.contains(host) ||
            host.contains(footer)
        ) {
            return null;
        }

        return footer;
    }

    function restore() {
        if (!borrowed) return;

        const footer = borrowed;

        footer.classList.remove(
            'fn-borrowed'
        );

        const manager = document.querySelector(
            '#completion_prompt_manager'
        );

        const replacement = manager
            ? [...manager.querySelectorAll(
                '.completion_prompt_manager_footer'
            )].find(node =>
                node !== footer &&
                node.querySelector(
                    '#completion_prompt_manager_footer_append_prompt'
                )
            )
            : null;

        if (replacement) {
            footer.remove();
        } else if (placeholder?.isConnected) {
            placeholder.replaceWith(footer);
        } else if (
            previousParent?.isConnected
        ) {
            if (
                previousNext &&
                previousNext.parentNode ===
                    previousParent
            ) {
                previousParent.insertBefore(
                    footer,
                    previousNext
                );
            } else {
                previousParent.appendChild(
                    footer
                );
            }
        }

        placeholder?.remove();

        borrowed = null;
        placeholder = null;
        previousParent = null;
        previousNext = null;
    }

    function mount(container) {
        if (disposed) return false;

        restore();

        const footer = findFooter();

        if (!footer || !footer.parentNode) {
            return false;
        }

        previousParent = footer.parentNode;
        previousNext = footer.nextSibling;

        placeholder = document.createComment(
            'Folio'
        );

        footer.before(placeholder);

        borrowed = footer;

        try {
            footer.classList.add(
                'fn-borrowed'
            );

            container.appendChild(footer);

            return true;
        } catch {
            restore();

            notify('原生工具栏暂时无法打开');

            return false;
        }
    }

    function dispose() {
        restore();

        disposed = true;
    }

    return {
        mount,
        restore,
        dispose
    };
}
