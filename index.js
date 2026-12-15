(() => {
    'use strict';

    const VERSION = '0.1.0';
    const PANEL_ID = 'folio-extension-panel';
    const INSTANCE = '__folioExtensionDiagnostic';

    window[INSTANCE]?.destroy?.();

    let destroyed = false;
    let running = false;
    let observer = null;
    let report = null;

    const panel = document.createElement('section');

    panel.id = PANEL_ID;

    panel.innerHTML = `
        <details class="folio-ext-shell" open>
            <summary class="folio-ext-heading">
                <span class="folio-ext-brand">Folio</span>
                <span class="folio-ext-version">
                    ${VERSION}
                </span>
                <span class="folio-ext-arrow">⌄</span>
            </summary>

            <div class="folio-ext-body">
                <div class="folio-ext-caption">
                    预设管理 · 环境检测
                </div>

                <div class="folio-ext-status">
                    正在初始化
                </div>

                <div class="folio-ext-results"></div>

                <div class="folio-ext-actions">
                    <button type="button"
                        class="folio-ext-check">
                        重新检测
                    </button>

                    <button type="button"
                        class="folio-ext-copy">
                        复制结果
                    </button>
                </div>

                <textarea
                    class="folio-ext-output"
                    readonly
                    hidden
                    spellcheck="false"
                ></textarea>
            </div>
        </details>
    `;

    const find = selector =>
        panel.querySelector(selector);

    const status = find('.folio-ext-status');
    const results = find('.folio-ext-results');
    const checkButton = find('.folio-ext-check');
    const copyButton = find('.folio-ext-copy');
    const output = find('.folio-ext-output');

    function mount() {
        if (destroyed || panel.isConnected) return;

        const target =
            document.querySelector('#extensions_settings2') ||
            document.querySelector('#extensions_settings');

        if (target) {
            target.appendChild(panel);
        }
    }

    function getContext() {
        try {
            return window.SillyTavern?.getContext?.() || null;
        } catch {
            return null;
        }
    }

    function hasMethod(object, name) {
        try {
            return typeof object?.[name] === 'function';
        } catch {
            return false;
        }
    }

    function storageExists(key) {
        try {
            return localStorage.getItem(key) !== null;
        } catch {
            return null;
        }
    }

    function nativeRows() {
        return document.querySelectorAll(
            '#completion_prompt_manager_list > ' +
            'li.completion_prompt_manager_prompt'
        ).length;
    }

    function addRow(label, value, state = '') {
        const row = document.createElement('div');
        const name = document.createElement('span');
        const result = document.createElement('span');

        row.className = 'folio-ext-row';
        name.className = 'folio-ext-label';
        result.className = 'folio-ext-value';

        if (state) {
            result.dataset.state = state;
        }

        name.textContent = label;
        result.textContent = String(value);

        row.append(name, result);
        results.appendChild(row);
    }

    function addBoolean(label, value) {
        addRow(
            label,
            value ? '可用' : '未找到',
            value ? 'ok' : 'missing'
        );
    }

    function addStorage(label, value) {
        addRow(
            label,
            value === true
                ? '已找到'
                : value === false
                    ? '未找到'
                    : '无法读取',
            value === true ? 'ok' : 'missing'
        );
    }

    async function loadOpenAI() {
        try {
            const module = await import(
                '../../../openai.js'
            );

            return {
                module,
                loaded: true,
                error: null
            };
        } catch (error) {
            return {
                module: null,
                loaded: false,
                error: error?.name || 'ImportError'
            };
        }
    }

        async function loadMain() {
        try {
            const module = await import(
                '../../../../script.js'
            );

            return {
                module,
                loaded: true,
                error: null
            };
        } catch (error) {
            return {
                module: null,
                loaded: false,
                error: error?.name || 'ImportError'
            };
        }
    }

    async function loadPromptManagerModule() {
        try {
            const module = await import(
                '../../../PromptManager.js'
            );

            return {
                module,
                loaded: true,
                error: null
            };
        } catch (error) {
            return {
                module: null,
                loaded: false,
                error: error?.name || 'ImportError'
            };
        }
    }

    function inspectManager(manager) {
        if (!manager) return null;

        const names = [
            'getPromptCollection',
            'isPromptDisabledForActiveCharacter',
            'getPromptOrderForCharacter',
            'getPromptOrderEntry',
            'getPromptById',
            'addPromptOrderForCharacter',
            'removePromptOrderForCharacter',
            'handleEdit',
            'handleInspect',
            'handleDetach',
            'handleToggle',
            'handleTogglePrompt',
            'handleSave',
            'saveServiceSettings',
            'render',
            'renderDebounced',
            'renderPromptManager',
            'renderPromptManagerListItems',
            'makeDraggable',
            'isPromptEditAllowed',
            'isPromptToggleAllowed',
            'isPromptInspectionAllowed',
            'isPromptDeletionAllowed'
        ];

        const methods = {};

        for (const name of names) {
            methods[name] = hasMethod(manager, name);
        }

        let promptCount = null;
        let orderCount = null;

        try {
            const prompts = manager.serviceSettings?.prompts;

            if (Array.isArray(prompts)) {
                promptCount = prompts.length;
            }
        } catch {}

        try {
            if (
                manager.activeCharacter != null &&
                methods.getPromptOrderForCharacter
            ) {
                const order =
                    manager.getPromptOrderForCharacter(
                        manager.activeCharacter
                    );

                if (Array.isArray(order)) {
                    orderCount = order.length;
                }
            }
        } catch {}

        return {
            methods,
            promptCount,
            orderCount,
            hasServiceSettings:
                Boolean(manager.serviceSettings),
            hasActiveCharacter:
                manager.activeCharacter != null,
            hasListElement:
                Boolean(manager.listElement),
            hasTokenHandler:
                Boolean(manager.tokenHandler),
            hasTokenCounts:
                hasMethod(manager.tokenHandler, 'getCounts')
        };
    }

    function inspectGroups(settings) {
        const extensions = settings?.extensions || {};

        const source =
            extensions.baibaiToolkit?.presetPromptGroups ||
            extensions.presetPromptGroups ||
            settings?.baibaiToolkit?.presetPromptGroups;

        const groups = Array.isArray(source?.groups)
            ? source.groups
            : [];

        const assignments =
            source?.prompts &&
            typeof source.prompts === 'object'
                ? source.prompts
                : {};

        return {
            hasBaibaiToolkit:
                Boolean(extensions.baibaiToolkit),

            hasEntryGrouping:
                Boolean(extensions.entryGrouping),

            hasPresetPromptGroups:
                Boolean(source),

            originalGroupCount:
                groups.length,

            originalDisabledGroups:
                groups.filter(
                    group => group?.enabled === false
                ).length,

            originalCollapsedGroups:
                groups.filter(
                    group => group?.collapsed === true
                ).length,

            assignedPromptCount:
                Object.keys(assignments).length
        };
    }

    function inspectEvents(context, main) {
        const source =
            context?.eventSource ||
            main?.eventSource;

        const types =
            context?.eventTypes ||
            context?.event_types ||
            main?.event_types ||
            {};

        const relevantEvents = Object.keys(types)
            .filter(name =>
                /PRESET|PROMPT|COMPLETION|GENERATION|APP_READY/
                    .test(name)
            )
            .sort();

        return {
            available: Boolean(source),
            on: hasMethod(source, 'on'),
            off: hasMethod(source, 'off'),
            once: hasMethod(source, 'once'),
            types: relevantEvents
        };
    }

    function inspectStorage() {
        return {
            archive: storageExists(
                'ruru_prompt_archive_v1'
            ),

            personalGroups: storageExists(
                'ruru_folio_personal_v2'
            ),

            preferences: storageExists(
                'ruru_folio_preferences_v2'
            )
        };
    }

    function addSection(text) {
        const section = document.createElement('div');

        section.className = 'folio-ext-section';
        section.textContent = text;

        results.appendChild(section);
    }

    function renderReport(data) {
        results.replaceChildren();

        addSection('扩展环境');

        addRow(
            '扩展运行状态',
            '正常',
            'ok'
        );

        addBoolean(
            '酒馆上下文',
            data.contextAvailable
        );

        addBoolean(
            'OpenAI 模块',
            data.modules.openai.loaded
        );

        addBoolean(
            '酒馆主模块',
            data.modules.main.loaded
        );

        addBoolean(
            'PromptManager 模块',
            data.modules.promptManager.loaded
        );

        addSection('原生管理器');

        addBoolean(
            '管理器实例',
            Boolean(data.manager)
        );

        addBoolean(
            '原生条目读取',
            Boolean(
                data.manager?.methods
                    ?.getPromptById
            )
        );

        addBoolean(
            '条目排序接口',
            Boolean(
                data.manager?.methods
                    ?.getPromptOrderForCharacter
            )
        );

        addBoolean(
            '原生编辑接口',
            Boolean(
                data.manager?.methods
                    ?.handleEdit
            )
        );

        addBoolean(
            '原生刷新接口',
            Boolean(
                data.manager?.methods
                    ?.render
            )
        );

        addBoolean(
            '原生保存接口',
            Boolean(
                data.manager?.methods
                    ?.saveServiceSettings
            )
        );

        addSection('分组生成接口');

        addBoolean(
            '提示词收集接口',
            Boolean(
                data.manager?.methods
                    ?.getPromptCollection
            )
        );

        addBoolean(
            '条目启用判断',
            Boolean(
                data.manager?.methods
                    ?.isPromptDisabledForActiveCharacter
            )
        );

        addBoolean(
            'Token 统计接口',
            Boolean(
                data.manager?.hasTokenCounts
            )
        );

        addBoolean(
            '事件监听接口',
            data.events.on
        );

        addSection('预设数据');

        addRow(
            '页面原生条目',
            data.page.nativeRows
        );

        addRow(
            '原生提示词数量',
            data.native.promptCount ?? '未读取'
        );

        addRow(
            '管理器排列数量',
            data.manager?.orderCount ?? '未读取'
        );

        addBoolean(
            '柏宝箱分组字段',
            data.groups.hasPresetPromptGroups
        );

        addBoolean(
            '其他分组字段',
            data.groups.hasEntryGrouping
        );

        addRow(
            '原作者分组数量',
            data.groups.originalGroupCount
        );

        addRow(
            '原作者关闭分组',
            data.groups.originalDisabledGroups
        );

        addRow(
            '原作者折叠分组',
            data.groups.originalCollapsedGroups
        );

        addRow(
            '已分组条目数量',
            data.groups.assignedPromptCount
        );

        addSection('旧版数据兼容');

        addStorage(
            '条目收藏库',
            data.storage.archive
        );

        addStorage(
            '个人分组记录',
            data.storage.personalGroups
        );

        addStorage(
            '界面偏好设置',
            data.storage.preferences
        );

        addSection('手机交互');

        addBoolean(
            '原生排序组件',
            data.page.sortable
        );

        addBoolean(
            '触摸拖动接口',
            data.page.pointerEvents
        );

        addBoolean(
            '触摸捕获接口',
            data.page.pointerCapture
        );
    }

    async function runDiagnostic() {
        if (destroyed || running) return;

        running = true;

        checkButton.disabled = true;
        copyButton.disabled = true;

        output.hidden = true;
        output.value = '';

        status.textContent = '正在检测扩展环境…';

        try {
            const [
                openai,
                main,
                promptModule
            ] = await Promise.all([
                loadOpenAI(),
                loadMain(),
                loadPromptManagerModule()
            ]);

            if (destroyed) return;

            const context = getContext();

            const manager =
                openai.module?.promptManager ||
                context?.promptManager ||
                null;

            const settings =
                manager?.serviceSettings ||
                context?.chatCompletionSettings ||
                openai.module?.oai_settings ||
                null;

            const managerInfo = inspectManager(manager);

            const events = inspectEvents(
                context,
                main.module
            );

            report = {
                version: VERSION,

                contextAvailable:
                    Boolean(context),

                modules: {
                    openai: {
                        loaded: openai.loaded,
                        error: openai.error,
                        hasPromptManagerExport:
                            Boolean(
                                openai.module &&
                                'promptManager' in openai.module
                            )
                    },

                    main: {
                        loaded: main.loaded,
                        error: main.error
                    },

                    promptManager: {
                        loaded: promptModule.loaded,
                        error: promptModule.error,
                        hasManagerClass:
                            typeof promptModule.module
                                ?.PromptManager === 'function'
                    }
                },

                manager: managerInfo,

                native: {
                    available: Boolean(settings),

                    promptCount:
                        Array.isArray(settings?.prompts)
                            ? settings.prompts.length
                            : null,

                    hasPromptOrder:
                        Array.isArray(
                            settings?.prompt_order
                        )
                },

                groups: inspectGroups(settings),

                storage: inspectStorage(),

                events,

                page: {
                    nativeRows: nativeRows(),

                    jquery:
                        Boolean(window.jQuery),

                    sortable:
                        typeof window.jQuery?.fn
                            ?.sortable === 'function',

                    pointerEvents:
                        typeof window.PointerEvent
                            === 'function',

                    pointerCapture:
                        typeof Element.prototype
                            .setPointerCapture === 'function'
                }
            };

            renderReport(report);

            status.textContent = managerInfo
                ? '检测完成 · 已找到原生管理器'
                : '检测完成 · 管理器尚未找到';

            copyButton.disabled = false;

        } catch (error) {
            report = {
                version: VERSION,
                error: error?.name || 'DiagnosticError'
            };

            status.textContent = '检测未完成，请复制结果';

            copyButton.disabled = false;

        } finally {
            running = false;
            checkButton.disabled = false;
        }
    }

    async function copyReport() {
        if (!report) return;

        const text = JSON.stringify(
            report,
            null,
            2
        );

        try {
            await navigator.clipboard.writeText(text);

            status.textContent = '检测结果已复制';

        } catch {
            output.value = text;
            output.hidden = false;

            output.focus({
                preventScroll: true
            });

            output.select();

            status.textContent = '请长按下方文字复制';
        }
    }

    checkButton.addEventListener(
        'click',
        runDiagnostic
    );

    copyButton.addEventListener(
        'click',
        copyReport
    );

    copyButton.disabled = true;

    let initialTimer = 0;

    function initialize() {
        if (destroyed) return;

        mount();

        if (!panel.isConnected && document.body) {
            observer = new MutationObserver(() => {
                mount();

                if (panel.isConnected) {
                    observer?.disconnect();
                    observer = null;
                }
            });

            observer.observe(document.body, {
                childList: true,
                subtree: true
            });
        }

        initialTimer = window.setTimeout(() => {
            void runDiagnostic();
        }, 1500);
    }

    function destroy() {
        destroyed = true;

        observer?.disconnect();

        window.clearTimeout(initialTimer);

        document.removeEventListener(
            'DOMContentLoaded',
            initialize
        );

        checkButton.removeEventListener(
            'click',
            runDiagnostic
        );

        copyButton.removeEventListener(
            'click',
            copyReport
        );

        panel.remove();

        if (window[INSTANCE]?.destroy === destroy) {
            delete window[INSTANCE];
        }
    }

    window[INSTANCE] = {
        destroy
    };

    if (document.readyState === 'loading') {
        document.addEventListener(
            'DOMContentLoaded',
            initialize,
            { once: true }
        );
    } else {
        initialize();
    }
})();
