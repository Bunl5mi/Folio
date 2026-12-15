(() => {
    'use strict';

    const VERSION = '0.2.1';
    const INSTANCE = '__ruruFolioExtension';

    const LIST = '#completion_prompt_manager_list';
    const PRESET = '#settings_preset_openai';

    window.__folioExtensionDiagnostic?.destroy?.();
    window[INSTANCE]?.destroy?.();

    let destroyed = false;
    let managerModule = null;
    let groupModule = null;
    let mainModule = null;

    let current = null;
    let nativeList = null;
    let observer = null;
    let listObserver = null;
    let timer = 0;
    let revision = 0;
    let preview = false;
    let lastSignature = '';

    const subscriptions = [];
    const folds = new Map();

    const host = document.createElement('section');

    host.id = 'folio-preset-root';

    host.innerHTML = `
        <div class="folio-toolbar">
            <div class="folio-toolbar-title">
                <strong>Folio</strong>
                <span class="folio-summary">
                    正在读取预设
                </span>
            </div>

            <button type="button"
                class="folio-fold-all"
                hidden>
                全部展开
            </button>

            <button type="button"
                class="folio-view">
                分组预览
            </button>
        </div>

        <div class="folio-warning" hidden></div>

        <div class="folio-preview" hidden>
            <div class="folio-items"></div>
        </div>
    `;

    const find = selector => host.querySelector(selector);

    const summary = find('.folio-summary');
    const viewButton = find('.folio-view');
    const foldButton = find('.folio-fold-all');
    const warning = find('.folio-warning');
    const previewArea = find('.folio-preview');
    const itemsArea = find('.folio-items');

    function create(tag, cls, text) {
        const node = document.createElement(tag);

        if (cls) node.className = cls;

        if (text !== undefined) {
            node.textContent = text;
        }

        return node;
    }

    function manager() {
        return managerModule?.promptManager || null;
    }

    function presetName() {
        const select = document.querySelector(PRESET);

        return String(
            select?.selectedOptions?.[0]
                ?.textContent?.trim() ||
            manager()?.serviceSettings
                ?.preset_settings_openai ||
            select?.value ||
            ''
        );
    }

    function nativeRows(list = nativeList) {
        if (!list) return [];

        return [...list.children].filter(row =>
            row.classList.contains(
                'completion_prompt_manager_prompt'
            ) &&
            !row.classList.contains(
                'ui-sortable-placeholder'
            )
        );
    }

    function rowId(row) {
        return String(
            row.getAttribute('data-pm-identifier') || ''
        );
    }

    function setWarning(text = '') {
        warning.hidden = !text;
        warning.textContent = text;
    }

    function restoreNative() {
        nativeList?.classList.remove(
            'folio-native-hidden'
        );

        previewArea.hidden = true;
        foldButton.hidden = true;
        viewButton.textContent = '分组预览';
    }

    function showPreview() {
        if (!current || !nativeList?.isConnected) {
            restoreNative();
            return;
        }

        nativeList.classList.add(
            'folio-native-hidden'
        );

        previewArea.hidden = false;
        foldButton.hidden = !current.groups.length;
        viewButton.textContent = '原生条目';

        const disabled = current.groups.filter(
            group => !group.enabled
        ).length;

        setWarning(
            disabled
                ? `预览模式 · ${disabled} 个分组原设为关闭，当前未接管生成。`
                : '预览模式 · 编辑、开关与排序请切回原生条目。'
        );
    }

    function foldKey(group) {
        return JSON.stringify([
            current.preset,
            group.id
        ]);
    }

    function isFolded(group) {
        return folds.get(foldKey(group)) ??
            group.collapsed;
    }

    function refreshFoldButton() {
        if (!current) return;

        const all = current.groups.every(
            group => isFolded(group)
        );

        foldButton.textContent =
            all ? '全部展开' : '全部收起';
    }

    function promptRow(prompt, member = false) {
        const row = create(
            'div',
            'folio-prompt' +
            (member ? ' folio-member' : '') +
            (!prompt.enabled ? ' folio-disabled' : '')
        );

        row.dataset.promptId = prompt.id;

        const status = create(
            'span',
            'folio-prompt-status'
        );

        status.setAttribute(
            'aria-label',
            prompt.enabled ? '条目开启' : '条目关闭'
        );

        status.title =
            prompt.enabled ? '条目开启' : '条目关闭';

        const name = create(
            'span',
            'folio-prompt-name',
            prompt.name
        );

        const tokens = create(
            'span',
            'folio-tokens',
            prompt.tokens
        );

        row.append(status, name, tokens);

        return row;
    }

    function groupRow(group) {
        const wrapper = create(
            'section',
            'folio-group'
        );

        wrapper.dataset.groupId = group.id;

        wrapper.classList.toggle(
            'folio-group-disabled',
            !group.enabled
        );

        const header = create(
            'button',
            'folio-group-heading'
        );

        header.type = 'button';

        const arrow = create(
            'span',
            'folio-chevron'
        );

        arrow.innerHTML = `
    <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 256 256"
        fill="none"
        stroke="currentColor"
        stroke-width="28"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true">
        <path
            d="M160,208L80,128L160,48"
            transform="rotate(180 128 128)"
        />
    </svg>
`;


        const name = create(
            'span',
            'folio-group-name',
            group.name
        );

        const enabledCount = group.children.filter(
            prompt => prompt.enabled
        ).length;

        const count = create(
            'span',
            'folio-group-count',
            `${enabledCount}/${group.children.length}`
        );

        header.append(arrow, name, count);

        if (!group.enabled) {
            header.appendChild(
                create(
                    'span',
                    'folio-off-label',
                    '原设关闭'
                )
            );
        }

        const body = create(
            'div',
            'folio-group-body'
        );

        function applyFold() {
            const collapsed = isFolded(group);

            header.setAttribute(
                'aria-expanded',
                String(!collapsed)
            );

            wrapper.classList.toggle(
                'folio-open',
                !collapsed
            );

            if (!collapsed && !body.childElementCount) {
                const fragment =
                    document.createDocumentFragment();

                for (const prompt of group.children) {
                    fragment.appendChild(
                        promptRow(prompt, true)
                    );
                }

                body.appendChild(fragment);
            }

            body.hidden = collapsed;
        }

        header.addEventListener('click', () => {
            if (!current ||
                current.preset !== presetName()) {
                scheduleSync(0);
                return;
            }

            folds.set(
                foldKey(group),
                !isFolded(group)
            );

            applyFold();
            refreshFoldButton();
        });

        wrapper.append(header, body);

        applyFold();

        return wrapper;
    }

    function render() {
        if (!current) return;

        const fragment =
            document.createDocumentFragment();

        for (const item of current.items) {
            fragment.appendChild(
                item.type === 'group'
                    ? groupRow(item.group)
                    : promptRow(item.prompt)
            );
        }

        itemsArea.replaceChildren(fragment);

        summary.textContent =
            `${current.promptCount} 条 · ` +
            `${current.groups.length} 组 · ` +
            `${current.independentCount} 独立`;

        refreshFoldButton();

        if (preview) {
            showPreview();
        } else {
            restoreNative();
            setWarning('');
        }
    }

    function readModel() {
        const pm = manager();

        if (!pm?.serviceSettings ||
            pm.activeCharacter == null) {
            throw new Error('正在等待原生管理器');
        }

        const preset = presetName();

        if (!preset) {
            throw new Error('正在识别当前预设');
        }

        const order = pm.getPromptOrderForCharacter(
            pm.activeCharacter
        );

        const rows = nativeRows();

        if (!Array.isArray(order) ||
            !order.length ||
            !rows.length) {
            throw new Error('正在等待原生条目');
        }

        const ids = order.map(item =>
            String(item?.identifier || '')
        );

        if (
            ids.length !== rows.length ||
            ids.some((id, index) =>
                !id || id !== rowId(rows[index])
            ) ||
            new Set(ids).size !== ids.length
        ) {
            throw new Error('正在同步预设条目顺序');
        }

        const counts =
            pm.tokenHandler?.getCounts?.() || {};

        const prompts = order.map((entry, index) => {
            const id = ids[index];

            const source = pm.getPromptById(id);

            if (!source) {
                throw new Error('正在等待条目数据');
            }

            const nativeToken = rows[index]
                .querySelector(
                    '.prompt_manager_prompt_tokens'
                )
                ?.textContent?.trim();

            return {
                id,
                name: String(
                    source.name || '未命名条目'
                ),
                enabled: entry.enabled !== false,
                tokens: counts[id] != null
                    ? String(counts[id])
                    : nativeToken || '-'
            };
        });

        return groupModule.buildModel(
            pm.serviceSettings,
            prompts,
            preset
        );
    }

    function sync(ticket, attempt = 0) {
        if (destroyed || ticket !== revision) return;

        if (!nativeList?.isConnected) {
            restoreNative();
            return;
        }

        try {
            const model = readModel();

            if (
                ticket !== revision ||
                model.preset !== presetName()
            ) return;

            const signature = JSON.stringify(model);

            if (
                !current ||
                signature !== lastSignature
            ) {
                current = model;
                lastSignature = signature;

                render();

            } else if (preview) {
                showPreview();

            } else {
                setWarning('');
            }

            viewButton.disabled = false;

        } catch (error) {
            if (attempt < 5) {
                timer = window.setTimeout(
                    () => sync(ticket, attempt + 1),
                    [80, 160, 320, 600, 1000][attempt]
                );

                return;
            }

            current = null;
            lastSignature = '';

            restoreNative();

            viewButton.disabled = true;

            summary.textContent = '等待同步';

            setWarning(
                error.message + '，暂时使用原生列表。'
            );
        }
    }

    function scheduleSync(delay = 80) {
        if (destroyed) return;

        const ticket = ++revision;

        window.clearTimeout(timer);

        timer = window.setTimeout(
            () => sync(ticket),
            delay
        );
    }

    function resetPreset() {
        if (destroyed) return;

        current = null;
        lastSignature = '';

        restoreNative();

        itemsArea.replaceChildren();

        viewButton.disabled = true;

        summary.textContent = '正在同步预设';

        setWarning('');

        scheduleSync(120);
    }

    function watchList(list) {
        listObserver?.disconnect();

        listObserver = new MutationObserver(records => {
            if (destroyed) return;

            for (const record of records) {
                if (
                    record.type === 'childList' &&
                    record.target === list
                ) {
                    scheduleSync(90);
                    return;
                }

                if (
                    record.type === 'attributes' &&
                    record.target.parentElement === list &&
                    record.target.classList.contains(
                        'completion_prompt_manager_prompt'
                    )
                ) {
                    const before = String(
                        record.oldValue || ''
                    ).split(/\s+/).includes(
                        'completion_prompt_manager_prompt_disabled'
                    );

                    const after =
                        record.target.classList.contains(
                            'completion_prompt_manager_prompt_disabled'
                        );

                    if (before !== after) {
                        scheduleSync(60);
                        return;
                    }
                }
            }
        });

        listObserver.observe(list, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['class'],
            attributeOldValue: true
        });
    }

    function mount() {
        if (destroyed) return;

        const list = document.querySelector(LIST);

        if (list === nativeList) {
            if (list && !host.isConnected) {
                list.before(host);
            }

            return;
        }

        nativeList?.classList.remove(
            'folio-native-hidden'
        );

        listObserver?.disconnect();

        nativeList = list;

        current = null;
        lastSignature = '';

        restoreNative();

        if (!list) {
            host.remove();
            return;
        }

        list.before(host);

        watchList(list);

        scheduleSync(50);
    }

    function onPresetChange(event) {
        if (event.target?.matches?.(PRESET)) {
            resetPreset();
        }
    }

    function subscribeEvents() {
        const context =
            window.SillyTavern?.getContext?.();

        const source =
            context?.eventSource ||
            mainModule?.eventSource;

        const types =
            context?.eventTypes ||
            context?.event_types ||
            mainModule?.event_types ||
            {};

        if (typeof source?.on !== 'function') return;

        const registered = new Set();

        for (const key of [
            'OAI_PRESET_CHANGED_BEFORE',
            'OAI_PRESET_CHANGED_AFTER',
            'PRESET_CHANGED',
            'PRESET_RENAMED',
            'APP_READY'
        ]) {
            const event = types[key];

            if (!event || registered.has(event)) continue;

            registered.add(event);

            const handler = () => {
                if (destroyed) return;

                if (key === 'OAI_PRESET_CHANGED_BEFORE') {
                    resetPreset();
                } else {
                    mount();
                    scheduleSync(60);
                }
            };

            source.on(event, handler);

            subscriptions.push({
                source,
                event,
                handler
            });
        }
    }

    viewButton.addEventListener('click', () => {
        if (!current) return;

        if (current.preset !== presetName()) {
            resetPreset();
            return;
        }

        preview = !preview;

        if (preview) {
            showPreview();
        } else {
            restoreNative();
            setWarning('');
        }
    });

    foldButton.addEventListener('click', () => {
        if (!current) return;

        const next = !current.groups.every(
            group => isFolded(group)
        );

        for (const group of current.groups) {
            folds.set(foldKey(group), next);
        }

        render();
    });

    function destroy() {
        destroyed = true;
        revision++;

        window.clearTimeout(timer);

        observer?.disconnect();
        listObserver?.disconnect();

        document.removeEventListener(
            'change',
            onPresetChange,
            true
        );

        for (const { source, event, handler }
            of subscriptions) {
            try {
                if (typeof source.off === 'function') {
                    source.off(event, handler);
                } else if (
                    typeof source.removeListener === 'function'
                ) {
                    source.removeListener(event, handler);
                }
            } catch {}
        }

        subscriptions.length = 0;

        restoreNative();

        host.remove();

        if (window[INSTANCE]?.destroy === destroy) {
            delete window[INSTANCE];
        }
    }

    async function initialize() {
        try {
            const modules = await Promise.all([
                import('../../../openai.js'),
                import('../../../../script.js'),
                import('./groups.js?v=0.2.0')
            ]);

            if (destroyed) return;

            managerModule = modules[0];
            mainModule = modules[1];
            groupModule = modules[2];

            viewButton.disabled = true;

            document.addEventListener(
                'change',
                onPresetChange,
                true
            );

            subscribeEvents();

            mount();

            observer = new MutationObserver(() => {
                if (destroyed) return;

                if (
                    !nativeList?.isConnected ||
                    !host.isConnected ||
                    document.querySelector(LIST) !== nativeList
                ) {
                    mount();
                }
            });

            observer.observe(document.body, {
                childList: true,
                subtree: true
            });

        } catch (error) {
            console.error('[Folio]', VERSION, error);

            const list = document.querySelector(LIST);

            if (list) {
                list.before(host);

                viewButton.disabled = true;

                summary.textContent = '加载失败';

                setWarning(
                    'Folio 模块未能加载，已保留原生列表。'
                );
            }
        }
    }

    window[INSTANCE] = {
        destroy,
        version: VERSION
    };

    void initialize();
})();
