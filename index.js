(() => {
    'use strict';

    const ENABLE_KEY = 'ruru_folio_enabled_v1';

    const CONTROL = '__ruruFolioControl';

    window[CONTROL]?.destroy?.();

    let enabled = true;

    try {
        enabled = localStorage.getItem(
            ENABLE_KEY
        ) !== 'false';
    } catch {}

    let controlObserver = null;
    let rollDiagnostic = null;
    let controlDestroyed = false;

    const panel = document.createElement('div');

    panel.id = 'folio-extension-control';

    panel.innerHTML = `
        <div class="folio-setting-title">
            <span class="folio-setting-brand">
                Folio
            </span>
            <span class="folio-setting-label">
                预设管理
            </span>
        </div>

        <button
            type="button"
            class="folio-master-switch"
            role="switch"
            aria-label="启用 Folio">
            <span class="folio-master-track">
                <span class="folio-master-thumb"></span>
            </span>
        </button>

        <details class="fr-diagnostic">
            <summary>Roll 排查</summary>
            <div class="fr-diagnostic-body"></div>
        </details>
    `;

    const master = panel.querySelector(
        '.folio-master-switch'
    );

    function updateMaster() {
        master.setAttribute(
            'aria-checked',
            String(enabled)
        );

        master.title = enabled
            ? '关闭 Folio'
            : '开启 Folio';

        panel.classList.toggle(
            'folio-master-off',
            !enabled
        );
    }

    function mountControl() {
        if (panel.isConnected) return;

        const container =
            document.querySelector(
                '#extensions_settings2'
            ) ||
            document.querySelector(
                '#extensions_settings'
            );

        if (container) {
            container.appendChild(panel);
        }
    }

    function controlNotice(text) {
        if (window.toastr?.warning) {
            window.toastr.warning(text);
        } else {
            window.alert(text);
        }
    }

    function changeMaster() {
        const instance = window.__ruruFolioExtension;

        if (instance?.busy) {
            controlNotice('请等待当前操作保存完成');
            return;
        }

        const next = !enabled;

        try {
            localStorage.setItem(
                ENABLE_KEY,
                String(next)
            );
        } catch {
            controlNotice('插件开关状态保存失败');
            return;
        }

        enabled = next;

        if (enabled) {
            startFolio();
        } else {
            instance?.destroy?.();
        }

        updateMaster();
    }

    master.addEventListener(
        'click',
        changeMaster
    );

    updateMaster();
    mountControl();

    const diagnosticDetails = panel.querySelector('.fr-diagnostic');
    const diagnosticBody = panel.querySelector('.fr-diagnostic-body');
    let diagnosticLoading = false;

    diagnosticDetails.addEventListener('toggle', async () => {
        if (!diagnosticDetails.open || diagnosticLoading || rollDiagnostic || controlDestroyed) return;
        diagnosticLoading = true;
        diagnosticBody.textContent = '正在读取酒馆检测接口……';

        try {
            const { createRollDiagnostic } = await import('./roll-diagnostic.js');
            if (controlDestroyed) return;
            rollDiagnostic = createRollDiagnostic({
                root: diagnosticBody,
                getFolioEnabled: () => enabled
            });
        } catch (error) {
            if (!controlDestroyed) {
                diagnosticBody.textContent = '检测模块加载失败：' + error.message;
            }
        } finally {
            diagnosticLoading = false;
        }
    });

    controlObserver = new MutationObserver(() => {
        if (!panel.isConnected) {
            mountControl();
        }
    });

    controlObserver.observe(
        document.documentElement,
        {
            childList: true,
            subtree: true
        }
    );

    window[CONTROL] = {
        destroy() {
            controlDestroyed = true;
            rollDiagnostic?.dispose();
            rollDiagnostic = null;
            controlObserver?.disconnect();

            master.removeEventListener(
                'click',
                changeMaster
            );

            panel.remove();

            window.__ruruFolioExtension?.destroy?.();

            delete window[CONTROL];
        }
    };

    if (enabled) {
        startFolio();
    } else {
        window.__ruruFolioExtension?.destroy?.();
    }

    function startFolio() {


    const VERSION = '0.3.2';
    const INSTANCE = '__ruruFolioExtension';

    const LIST = '#completion_prompt_manager_list';
    const PRESET = '#settings_preset_openai';

    window.__folioExtensionDiagnostic?.destroy?.();
    window[INSTANCE]?.destroy?.();

    let destroyed = false;
    let managerModule = null;
let groupModule = null;
let mainModule = null;
let actionModule = null;
let actions = null;

let operationRevision = 0;
let operationBusy = false;
let pendingRefresh = false;


    let current = null;
    let nativeList = null;
    let observer = null;
    let listObserver = null;
    let timer = 0;
    let revision = 0;
    let recoveryTimer = 0;
    let recoveryCount = 0;
    let manualSync = false;
    let recoverySnapshot = null;
    let recoveryPoll = 0;
    let recoveryRounds = 0;
  
    let lastSignature = '';

    const subscriptions = [];
    const folds = new Map();
    let temporaryFoldDepth = 0;

    function temporaryFoldClick(button) {
        if (!button) return;
        temporaryFoldDepth++;
        try {
            button.click();
        } finally {
            temporaryFoldDepth--;
        }
    }

    function saveManualFolds(groups, value) {
        if (temporaryFoldDepth > 0) return;
        if (!current || current.preset !== presetName() || !groups.length) return;
        if (groups.some(group => !current.groups.includes(group))) return;

        try {
            const storageKey = 'ruru_folio_personal_v2';
            const key = 'preset:' + encodeURIComponent(current.preset);
            const raw = localStorage.getItem(storageKey);
            const data = JSON.parse(raw === null ? '{}' : raw);
            const valid = item => item !== null && typeof item === 'object' && !Array.isArray(item);
            if (!valid(data)) throw new Error('个人分组储存格式异常');
            const record = Object.prototype.hasOwnProperty.call(data, key) ? data[key] : {};
            if (!valid(record)) throw new Error('当前预设的分组记录异常');
            if (record.folded !== undefined && !valid(record.folded)) throw new Error('折叠记录格式异常');

            const folded = { ...(record.folded || {}) };
            for (const group of groups) {
                folded['g:' + group.id] = Boolean(value);
            }

            data[key] = { ...record, folded };
            const written = JSON.stringify(data);
            if (localStorage.getItem(storageKey) !== raw) throw new Error('分组记录已变化');
            localStorage.setItem(storageKey, written);
            if (localStorage.getItem(storageKey) !== written) throw new Error('储存校验失败');

            for (const group of groups) {
                group.collapsed = Boolean(value);
                folds.delete(foldKey(group));
            }
        } catch (error) {
            const message = '折叠状态暂时未能保存：' + error.message;
            if (window.toastr?.warning) window.toastr.warning(message);
            else setWarning(message);
        }
    }


    const host = document.createElement('section');

    host.id = 'folio-preset-root';

    host.innerHTML = `
        <div class="folio-toolbar">
            <div class="folio-toolbar-title">
                <div class="folio-brand-row">
                <button type="button" class="folio-brand-button" aria-label="自定义图标与兔兔气泡" aria-haspopup="dialog">
                    <img class="folio-brand-image" alt="Folio" hidden>
                    <svg class="folio-brand-default" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M16 8.5C12 5.8 7.8 5.5 3.5 6.5V25C8 24 12 24.2 16 27C20 24.2 24 24 28.5 25V6.5C24.2 5.5 20 5.8 16 8.5Z"/>
                        <path d="M16 8.5V27M8 11L12 12M8 15L12 16M20 12L24 11M20 16L24 15"/>
                    </svg>
                </button>
                </div>
                <span class="folio-summary" title="统计已开启的预设固定正文，包含系统提示词，不含聊天历史、角色卡、世界书及其他动态占位内容">
                    正在读取预设
                </span>
            </div>

            <button type="button"
                class="folio-fold-all"
                hidden>
                全部展开
            </button>


        </div>

        <div class="folio-warning" hidden></div>
        <button type="button" class="folio-resync" hidden>
            <span class="fa-solid fa-rotate-right" aria-hidden="true"></span>
            重新同步条目
        </button>

        <section class="folio-recovery" hidden>
            <div class="folio-recovery-head">
                <strong>预设保护模式</strong>
                <span>只读</span>
            </div>
            <div class="folio-recovery-message"></div>
            <details class="folio-recovery-details">
                <summary>查看异常条目</summary>
                <div class="folio-recovery-list"></div>
            </details>
            <div class="folio-recovery-actions">
                <button type="button" class="folio-recovery-backup">导出异常备份</button>
                <button type="button" class="folio-recovery-retry">重新检查</button>
            </div>
        </section>
        <div class="folio-recovery-preview" hidden></div>

        <div class="folio-preview" hidden>
            <div class="folio-items"></div>
        </div>
    `;

    const find = selector => host.querySelector(selector);

    const summary = find('.folio-summary');
    const foldButton = find('.folio-fold-all');
    const warning = find('.folio-warning');
    const resyncButton = find('.folio-resync');
    const recoveryBox = find('.folio-recovery');
    const recoveryMessage = find('.folio-recovery-message');
    const recoveryList = find('.folio-recovery-list');
    const recoveryPreview = find('.folio-recovery-preview');
    const recoveryBackup = find('.folio-recovery-backup');
    const recoveryRetry = find('.folio-recovery-retry');
    const recoveryDetails = find('.folio-recovery-details');
    const previewArea = find('.folio-preview');
    const itemsArea = find('.folio-items');

    let nativeInspectSession = null;

    function closeNativeInspect(restorePosition = true) {
        const session = nativeInspectSession;
        if (!session) return;
        nativeInspectSession = null;

        session.observer?.disconnect();
        window.clearTimeout(session.timeout);
        window.clearInterval(session.monitor);
        document.removeEventListener('keydown', session.keyboard, true);
        session.target.removeEventListener('click', session.clicked, true);
        session.list.classList.remove('folio-inspect-direct');
        session.row.classList.remove('folio-inspect-selected');
        session.target.classList.remove('folio-inspect-original');
        session.bar.remove();
        host.classList.remove('folio-inspect-mode');

        if (
            restorePosition &&
            !destroyed &&
            current &&
            presetName() === session.preset &&
            nativeList === session.list
        ) {
            for (const item of session.positions) {
                if (item.node.isConnected) item.node.scrollTop = item.top;
            }
        }
    }

    function openNativeInspect(result, prompt, preset) {
        closeNativeInspect(false);

        if (
            destroyed ||
            operationBusy ||
            sortingBusy ||
            !current ||
            current.preset !== preset ||
            presetName() !== preset ||
            nativeList !== result.list ||
            manager() !== result.pm ||
            result.pm.activeCharacter !== result.character ||
            result.pm.serviceSettings !== result.settings ||
            !result.target.isConnected ||
            result.row.parentElement !== result.list ||
            !result.row.contains(result.target) ||
            rowId(result.row) !== prompt.id
        ) return;

        const positions = [];
        let parent = host.parentElement;
        while (parent) {
            if (parent.scrollHeight > parent.clientHeight) {
                positions.push({ node: parent, top: parent.scrollTop });
            }
            parent = parent.parentElement;
        }

        const bar = create('section', 'folio-inspect-direct-bar');
        const head = create('div', 'folio-inspect-direct-head');
        const title = create('strong', '', '原生查看');
        const back = create('button', 'folio-inspect-back', '返回 ×');
        back.type = 'button';
        back.setAttribute('aria-label', '返回 Folio 分组');
        head.append(title, back);

        const note = create('div', 'folio-inspect-direct-note', '自动查看未打开，请直接点击下方酒馆原生条目名称。');
        note.setAttribute('role', 'status');
        bar.append(head, note);

        const session = {
            ...result,
            bar,
            positions,
            preset,
            observer: null,
            monitor: 0,
            timeout: 0,
            clicked: null,
            keyboard: null
        };

        nativeInspectSession = session;

        function validSession() {
            return Boolean(
                !destroyed &&
                nativeInspectSession === session &&
                current &&
                current.preset === preset &&
                presetName() === preset &&
                manager() === session.pm &&
                session.pm.activeCharacter === session.character &&
                session.pm.serviceSettings === session.settings &&
                nativeList === session.list &&
                session.list.isConnected &&
                session.row.parentElement === session.list &&
                session.target.isConnected &&
                session.row.contains(session.target) &&
                rowId(session.row) === prompt.id
            );
        }

        function popupVisible() {
            const popup = document.getElementById('completion_prompt_manager_popup');
            const inspect = document.getElementById('completion_prompt_manager_popup_inspect');
            if (!popup || !inspect || !popup.contains(inspect)) return false;
            if (popup.hidden || inspect.hidden || popup.getAttribute('aria-hidden') === 'true') return false;
            const rect = inspect.getBoundingClientRect();
            return Boolean(
                getComputedStyle(popup).visibility !== 'hidden' &&
                getComputedStyle(inspect).visibility !== 'hidden' &&
                rect.width > 0 && rect.height > 0 &&
                rect.bottom > 0 && rect.right > 0 &&
                rect.top < window.innerHeight &&
                rect.left < window.innerWidth
            );
        }

        session.clicked = event => {
            if (!validSession()) {
                event.preventDefault();
                event.stopImmediatePropagation();
                closeNativeInspect(false);
                return;
            }

            note.textContent = '已点击酒馆原生名称，正在等待查看窗口……';
            window.clearTimeout(session.timeout);
            session.timeout = window.setTimeout(() => {
                if (!validSession()) return;
                if (popupVisible()) {
                    closeNativeInspect();
                    return;
                }
                note.textContent = 'I07 · 原生名称已点击，仍未检测到查看窗口。请点返回。';
            }, 1600);
        };

        session.keyboard = event => {
            if (event.key !== 'Escape' || nativeInspectSession !== session) return;
            event.preventDefault();
            event.stopPropagation();
            closeNativeInspect();
        };

        back.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            closeNativeInspect();
        });

        session.target.addEventListener('click', session.clicked, true);
        document.addEventListener('keydown', session.keyboard, true);

        session.row.classList.add('folio-inspect-selected');
        session.target.classList.add('folio-inspect-original');
        session.list.classList.add('folio-inspect-direct');
        host.classList.add('folio-inspect-mode');
        host.appendChild(bar);

        session.observer = new MutationObserver(() => {
            if (nativeInspectSession !== session) return;
            if (!validSession()) closeNativeInspect(false);
        });
        session.observer.observe(session.list, { childList: true, subtree: true });

        session.monitor = window.setInterval(() => {
            if (nativeInspectSession !== session) return;
            if (!validSession()) {
                closeNativeInspect(false);
                return;
            }
            if (popupVisible()) closeNativeInspect();
        }, 120);

        requestAnimationFrame(() => {
            if (!validSession()) return;
            bar.scrollIntoView({ block: 'nearest', behavior: 'auto' });
            session.target.scrollIntoView({ block: 'nearest', behavior: 'auto' });
        });
    }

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

function closeProtectedView() {
    window.clearTimeout(recoveryPoll);
    recoveryPoll = 0;
    recoveryRounds = 0;
    recoverySnapshot = null;
    recoveryBox.hidden = true;
    recoveryPreview.hidden = true;
    recoveryDetails.open = false;
    recoveryList.replaceChildren();
    recoveryPreview.replaceChildren();
    recoveryMessage.textContent = '';
    host.classList.remove('folio-protected');
    nativeList?.classList.remove('folio-native-hidden');
}

function inspectMissingPrompts() {
    const pm = manager();
    const settings = pm?.serviceSettings;
    const character = pm?.activeCharacter;
    const preset = presetName();

    if (!pm || !settings || character == null || !preset || !nativeList?.isConnected) return null;
    if (!Array.isArray(settings.prompts) || !settings.prompts.length) return null;
    if (typeof pm.getPromptOrderForCharacter !== 'function' || typeof pm.getPromptById !== 'function') return null;

    const order = pm.getPromptOrderForCharacter(character);
    if (!Array.isArray(order) || !order.length) return null;

    const ids = order.map(entry => entry?.identifier);
    if (ids.some(id => typeof id !== 'string' || !id.trim())) return null;
    if (new Set(ids).size !== ids.length) return null;

    const originals = new Map();
    const duplicate = new Set();

    for (const source of settings.prompts) {
        const id = source?.identifier;
        if (typeof id !== 'string' || !id) continue;
        if (originals.has(id)) duplicate.add(id);
        else originals.set(id, source);
    }

    const rows = nativeRows();
    const rowMap = new Map();
    const knownIds = new Set(ids);
    for (const row of rows) {
        const id = rowId(row);
        if (!id || rowMap.has(id) || !knownIds.has(id)) return null;
        rowMap.set(id, row);
    }

    const missing = [];
    const prompts = [];
    const counts = pm.tokenHandler?.getCounts?.() || {};

    for (let index = 0; index < order.length; index++) {
        const entry = order[index];
        const id = ids[index];
        if (duplicate.has(id)) return null;

        const lookup = pm.getPromptById(id);
        const original = originals.get(id);

        if (!lookup && !original) {
            missing.push({
                id,
                position: index + 1,
                enabled: entry.enabled !== false,
                visible: rowMap.has(id)
            });
            continue;
        }

        if (!lookup || !original || lookup.identifier !== id) return null;

        prompts.push({
            id,
            name: String(original.name || '未命名条目'),
            enabled: entry.enabled !== false,
            tokens: counts[id] == null ? '-' : String(counts[id]),
            canEdit: false,
            canToggle: false,
            decorations: { leading: [], trailing: [] }
        });
    }

    if (!missing.length || !prompts.length) return null;

    const visibleValid = rows.map(rowId).filter(id => originals.has(id));
    if (visibleValid.length !== prompts.length || visibleValid.some((id, index) => id !== prompts[index].id)) return null;

    if (pm !== manager() || preset !== presetName() || settings !== pm.serviceSettings || character !== pm.activeCharacter) return null;

    return {
        pm,
        settings,
        character,
        preset,
        order,
        prompts,
        missing,
        signature: JSON.stringify([preset, order, prompts.map(item => [item.id, item.name, item.enabled]), missing])
    };
}

function makeProtectedPrompt(prompt) {
    const row = create('div', 'folio-recovery-prompt');
    const name = create('span', 'folio-recovery-name', prompt.name);
    const state = create('span', 'folio-recovery-state', prompt.enabled ? '开启' : '关闭');
    const tokens = create('span', 'folio-recovery-tokens', prompt.tokens);
    if (!prompt.enabled) row.classList.add('folio-recovery-disabled');
    row.append(name, state, tokens);
    return row;
}

function makeProtectedGroup(group) {
    const wrapper = create('details', 'folio-recovery-group');
    const title = create('summary', 'folio-recovery-group-title');
    const name = create('span', 'folio-recovery-name', group.name);
    const enabled = group.children.filter(item => item.enabled).length;
    const count = create('span', 'folio-recovery-count', `${enabled}/${group.children.length}`);
    title.append(name, count);
    wrapper.appendChild(title);
    wrapper.open = !group.collapsed;
    for (const prompt of group.children) {
        wrapper.appendChild(makeProtectedPrompt(prompt));
    }
    return wrapper;
}

function queueProtectedCheck() {
    window.clearTimeout(recoveryPoll);
    const delays = [2000, 4000, 8000, 15000, 30000];
    if (destroyed || !recoverySnapshot || recoveryRounds >= delays.length) return;
    const snapshot = recoverySnapshot;
    const delay = delays[recoveryRounds++];
    recoveryPoll = window.setTimeout(() => {
        recoveryPoll = 0;
        if (destroyed || recoverySnapshot !== snapshot || operationBusy || sortingBusy || manualSync) return;
        if (manager() !== snapshot.pm || presetName() !== snapshot.preset || snapshot.pm.activeCharacter !== snapshot.character || snapshot.pm.serviceSettings !== snapshot.settings) {
            resetPreset();
            return;
        }
        scheduleSync(0);
    }, delay);
}

function showProtectedView() {
    if (destroyed || operationBusy || sortingBusy || !groupModule) return false;
    closeNativeInspect(false);

    try {
        const snapshot = inspectMissingPrompts();
        if (!snapshot) return false;

        const model = groupModule.buildModel(snapshot.settings, snapshot.prompts, snapshot.preset);
        if (!model || model.preset !== snapshot.preset || !Array.isArray(model.items) || !Array.isArray(model.groups)) return false;

        const displayed = [];
        for (const item of model.items) {
            if (item.type === 'prompt') displayed.push(item.prompt.id);
            else if (item.type === 'group' && Array.isArray(item.group?.children)) {
                for (const prompt of item.group.children) displayed.push(prompt.id);
            } else return false;
        }

        const expected = new Set(snapshot.prompts.map(prompt => prompt.id));
        if (displayed.length !== expected.size || new Set(displayed).size !== expected.size || displayed.some(id => !expected.has(id))) return false;

        const same = recoverySnapshot && recoverySnapshot.pm === snapshot.pm && recoverySnapshot.settings === snapshot.settings && recoverySnapshot.character === snapshot.character && recoverySnapshot.signature === snapshot.signature;

        if (!same) {
            const fragment = document.createDocumentFragment();
            for (const item of model.items) {
                fragment.appendChild(item.type === 'group' ? makeProtectedGroup(item.group) : makeProtectedPrompt(item.prompt));
            }

            const problems = document.createDocumentFragment();
            for (const item of snapshot.missing) {
                const row = create('div', 'folio-recovery-problem');
                const position = create('strong', '', `原排列第 ${item.position} 条`);
                const id = create('span', '', item.id);
                const state = create('small', '', `原状态：${item.enabled ? '开启' : '关闭'} · ${item.visible ? '页面仍有残留' : '页面未显示'}`);
                row.append(position, id, state);
                problems.appendChild(row);
            }

            recoveryPreview.replaceChildren(fragment);
            recoveryList.replaceChildren(problems);
            recoveryDetails.open = false;
            recoveryRounds = 0;
        }

        window.clearTimeout(recoveryTimer);
        recoveryTimer = 0;
        tokenCounter?.reset();
        current = null;
        lastSignature = '';
        recoverySnapshot = snapshot;
        previewArea.hidden = true;
        foldButton.hidden = true;
        resyncButton.hidden = true;
        recoveryBox.hidden = false;
        recoveryPreview.hidden = false;
        host.classList.add('folio-protected');
        nativeList.classList.add('folio-native-hidden');
        summary.textContent = `${snapshot.prompts.length} 条 · ${model.groups.length} 组 · ${snapshot.missing.length} 条异常`;
        recoveryMessage.textContent = `有 ${snapshot.missing.length} 条排列记录暂时找不到原件。其余 ${snapshot.prompts.length} 条已尝试按原分组显示，未清理排列或个人分组记录。`;
        setWarning('');
        queueProtectedCheck();
        return true;
    } catch (error) {
        console.warn('[Folio] 只读分组恢复失败', error);
        return false;
    }
}

function exportRecoveryBackup() {
    try {
        const previous = recoverySnapshot;
        if (!previous || destroyed || operationBusy || sortingBusy) throw new Error('请等待当前操作完成');
        const latest = inspectMissingPrompts();
        if (!latest || latest.pm !== previous.pm || latest.settings !== previous.settings || latest.character !== previous.character || latest.signature !== previous.signature) {
            scheduleSync(0);
            throw new Error('预设已经变化，请重新检查');
        }

        const personal = JSON.parse(localStorage.getItem('ruru_folio_personal_v2') || '{}');
        const key = 'preset:' + encodeURIComponent(latest.preset);
        const backup = {
            format: 'folio-recovery-backup',
            schema: 1,
            exportedAt: new Date().toISOString(),
            preset: latest.preset,
            order: latest.order,
            prompts: latest.settings.prompts,
            missing: latest.missing,
            personalRecord: personal?.[key] ?? null
        };

        const text = JSON.stringify(backup, null, 2);
        const blob = new Blob([text], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = create('a');
        link.href = url;
        link.download = `Folio-recovery-${Date.now()}.json`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 30000);
        recoveryMessage.textContent = '已请求下载异常备份，请在手机文件中确认。备份包含提示词正文，请妥善保管。';
    } catch (error) {
        recoveryMessage.textContent = '备份失败：' + error.message;
    }
}

recoveryBackup.addEventListener('click', exportRecoveryBackup);

recoveryRetry.addEventListener('click', () => {
    if (destroyed || operationBusy || sortingBusy || manualSync) return;
    recoveryRounds = 0;
    recoveryMessage.textContent = '正在重新核对原件和排列记录……';
    window.clearTimeout(recoveryPoll);
    recoveryPoll = 0;
    void retryNativeSync();
});

function clearRecovery() {
    if (recoverySnapshot || !recoveryBox.hidden) closeProtectedView();
    window.clearTimeout(recoveryTimer);
    recoveryTimer = 0;
    recoveryCount = 0;
    resyncButton.hidden = true;
}

function queueRecovery(ticket) {
    window.clearTimeout(recoveryTimer);
    const delays = [1500, 3500, 7000];
    if (destroyed || recoveryCount >= delays.length) return;

    const preset = presetName();
    const list = nativeList;
    const wait = delays[recoveryCount++];

    recoveryTimer = window.setTimeout(() => {
        recoveryTimer = 0;
        if (destroyed || ticket !== revision || preset !== presetName() || list !== nativeList || !list?.isConnected) return;
        if (operationBusy || sortingBusy) {
            pendingRefresh = true;
            return;
        }
        sync(ticket, 6);
    }, wait);
}

async function retryNativeSync() {
    if (destroyed || manualSync || operationBusy || sortingBusy) return;
    const pm = manager();
    const preset = presetName();
    const character = pm?.activeCharacter;
    const settings = pm?.serviceSettings;
    if (!pm || character == null || !settings || !preset) {
        scheduleSync(100);
        return;
    }

    manualSync = true;
    resyncButton.disabled = true;
    resyncButton.setAttribute('aria-busy', 'true');
    window.clearTimeout(recoveryTimer);
    recoveryCount = 0;
    summary.textContent = '正在重新同步';

    try {
        const order = pm.getPromptOrderForCharacter(character);
        if (!Array.isArray(order) || !order.length) throw new Error('原生排列暂未就绪');
        const ids = order.map(entry => entry?.identifier);
        if (ids.some(id => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length) {
            throw new Error('原生排列存在空白或重复标识，请先核对预设备份');
        }
        if (ids.some(id => !pm.getPromptById(id))) {
            if (showProtectedView()) return;
            throw new Error('原生排列存在缺失原件，未修改任何数据');
        }
        if (typeof pm.render === 'function') {
            await Promise.race([
                Promise.resolve(pm.render(false)),
                new Promise(resolve => window.setTimeout(resolve, 5000))
            ]);
        }
        if (destroyed || preset !== presetName() || manager() !== pm || pm.activeCharacter !== character || pm.serviceSettings !== settings) return;
        mount();
        scheduleSync(100);
    } catch (error) {
        if (!destroyed && preset === presetName() && manager() === pm && !current) {
            if (recoverySnapshot) {
                closeProtectedView();
                restoreNative();
            }
            summary.textContent = '等待同步';
            setWarning(error.message + '，暂时使用原生列表。');
            resyncButton.hidden = false;
        }
    } finally {
        manualSync = false;
        resyncButton.disabled = false;
        resyncButton.removeAttribute('aria-busy');
    }
}

resyncButton.addEventListener('click', () => {
    void retryNativeSync();
});

function restoreNative() {
    closeNativeInspect(false);
    if (recoverySnapshot || !recoveryBox.hidden) closeProtectedView();
    nativeList?.classList.remove(
        'folio-native-hidden'
    );

    previewArea.hidden = true;
    foldButton.hidden = true;
}

function waitingForPreset() {
    closeNativeInspect(false);
    clearRecovery();
    nativeList?.classList.add(
        'folio-native-hidden'
    );

    previewArea.hidden = true;
    foldButton.hidden = true;
}

function showPreview() {
    if (!current || !nativeList?.isConnected) {
        restoreNative();
        return;
    }

    clearRecovery();

    nativeList.classList.add(
        'folio-native-hidden'
    );

    previewArea.hidden = false;

    foldButton.hidden =
        !current.groups.length;

    if (!generation?.ready) {
        setWarning('分组过滤接口未连接');
    } else if (generation.error) {
        setWarning(generation.error);
    } else {
        setWarning('');
    }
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
function nativeIcon(info) {
    if (info.kind === 'depth') {
        const depth = create(
            'small',
            'folio-injection-depth ' +
            'prompt-manager-injection-depth',
            info.text
        );

        if (info.title) {
            depth.title = info.title;
        }

        return depth;
    }

    const icon = create(
        'span',
        'folio-native-icon'
    );

    for (const name of info.classes || []) {
        icon.classList.add(name);
    }

    if (info.title) {
        icon.title = info.title;
    }

    if (info.role) {
        icon.dataset.role = info.role;
    }

    if (info.overridden) {
        icon.classList.add(
            'prompt-manager-overridden'
        );
    }

    icon.setAttribute('aria-hidden', 'true');

    return icon;
}

function nativeEditIcon() {
    const icon = create(
        'span',
        'folio-native-icon fa-solid fa-pencil'
    );

    icon.setAttribute('aria-hidden', 'true');

    return icon;
}


function updatePromptDisplay(row, prompt) {
    row.classList.toggle(
        'folio-disabled',
        !prompt.enabled
    );

    const button =
        row.querySelector('.folio-switch');

    if (button) {
        button.setAttribute(
            'aria-checked',
            String(prompt.enabled)
        );

        const label = prompt.enabled
            ? '关闭条目'
            : '开启条目';

        button.title = label;

        button.setAttribute(
            'aria-label',
            `${label}：${prompt.name}`
        );
    }

    const tokens = row.querySelector(
        '.folio-tokens'
    );

    if (tokens &&
        tokens.textContent !== prompt.tokens) {
        tokens.textContent = prompt.tokens;
    }
}

function updateGroupCount(group) {
    if (!group) return;

    const wrapper = [...itemsArea.children].find(
        node => node.dataset.groupId === group.id
    );

    if (!wrapper) return;

    const count = wrapper.querySelector(
        '.folio-group-count'
    );

    if (!count) return;

    const enabled = group.children.filter(
        item => item.enabled
    ).length;

    count.textContent =
        `${enabled}/${group.children.length}`;
}

async function togglePrompt(
    prompt,
    group,
    row,
    button
) {
    if (
        destroyed ||
        !actions ||
        operationBusy ||
        !current ||
        !row.isConnected
    ) return;

    const preset = current.preset;

    if (preset !== presetName()) {
        resetPreset();
        return;
    }

    const ticket = ++operationRevision;

    operationBusy = true;
    pendingRefresh = false;

    revision++;

    window.clearTimeout(timer);

    button.disabled = true;

    button.setAttribute('aria-busy', 'true');

    try {
        const enabled = await actions.toggle(
            prompt.id,
            preset,
            prompt.enabled
        );

        if (
            destroyed ||
            ticket !== operationRevision ||
            !current ||
            current.preset !== preset ||
            presetName() !== preset ||
            !row.isConnected
        ) return;

        prompt.enabled = enabled;

        updatePromptDisplay(row, prompt);

        updateGroupCount(group);
        refreshTokenDisplay(current);


        lastSignature = JSON.stringify(current);

    } catch (error) {
        if (
            !destroyed &&
            ticket === operationRevision &&
            current?.preset === preset
        ) {
            setWarning(
                error.message + '，请核对原生条目。'
            );

            pendingRefresh = true;
        }
    } finally {
        button.disabled = false;
        button.removeAttribute('aria-busy');

        if (ticket === operationRevision) {
            operationBusy = false;

            const delay = pendingRefresh ? 70 : 180;

            pendingRefresh = false;

            scheduleSync(delay);
        }
    }
}

function inspectPrompt(prompt, row) {
    if (destroyed || !row.isConnected) return;

    function notice(text) {
        if (window.toastr?.warning) {
            window.toastr.warning(text);
        } else {
            setWarning(text);
        }
    }

    if (!actions || !current || operationBusy || sortingBusy || manualSync) {
        notice('请等待预设同步完成');
        return;
    }

    if (current.preset !== presetName()) {
        resetPreset();
        notice('预设已切换，请重新点击');
        return;
    }

    const belongs = current.items.some(item =>
        item.type === 'prompt'
            ? item.prompt === prompt
            : item.group.children.includes(prompt)
    );

    if (!belongs) {
        scheduleSync(0);
        notice('条目正在更新，请重新点击');
        return;
    }

    const preset = current.preset;
    const instance = actions;
    const name = row.querySelector('.folio-inspect');

    if (name?.getAttribute('aria-busy') === 'true') return;

    name?.setAttribute('aria-busy', 'true');

    async function openInspector() {
        try {
            if (typeof instance.inspect !== 'function') {
                throw new Error('I00 · 查看模块未更新，请刷新酒馆页面');
            }

            const result = await instance.inspect(prompt.id, preset);

            if (
                result?.fallback &&
                !destroyed &&
                instance === actions &&
                row.isConnected &&
                presetName() === preset &&
                !operationBusy &&
                !sortingBusy
            ) {
                openNativeInspect(result, prompt, preset);
            }
        } catch (error) {
            if (
                !destroyed &&
                instance === actions &&
                presetName() === preset
            ) {
                notice(error.message || '无法打开原生提示词查看窗口');
            }
        } finally {
            name?.removeAttribute('aria-busy');
        }
    }

    void openInspector();
}

function editPrompt(prompt) {
    if (
        destroyed ||
        operationBusy ||
        !current ||
        !actions
    ) return;

    if (current.preset !== presetName()) {
        resetPreset();
        return;
    }

    try {
        actions.edit(
            prompt.id,
            current.preset
        );
    } catch (error) {
        setWarning(error.message);
        scheduleSync(100);
    }
}

function promptRow(
    prompt,
    member = false,
    group = null
) {
    const row = create(
        'div',
        'folio-prompt' +
        (member ? ' folio-member' : '')
    );

    row.dataset.promptId = prompt.id;

    const decorations = prompt.decorations || {
    leading: [],
    trailing: []
};

const type = create(
    'span',
    'folio-prompt-type'
);

for (const info of decorations.leading) {
    type.appendChild(nativeIcon(info));
}

const name = create(
    'button',
    'folio-prompt-name folio-inspect'
);

name.type = 'button';
name.title = prompt.name;
name.dataset.inspectVersion = '3';
name.setAttribute('aria-label', '查看提示词：' + prompt.name);
name.setAttribute('aria-haspopup', 'dialog');

const text = create(
    'span',
    'folio-prompt-text',
    prompt.name
);

name.appendChild(text);

for (const info of decorations.trailing) {
    name.appendChild(nativeIcon(info));
}

name.addEventListener('click', event => {
    event.preventDefault();
    event.stopPropagation();

    if (itemsArea.classList.contains('folio-dragging')) return;

    inspectPrompt(prompt, row);
});

    const controls = create(
        'div',
        'folio-prompt-actions'
    );

    if (prompt.canEdit) {
        const edit = create(
            'button',
            'folio-edit'
        );

        edit.type = 'button';

        edit.title = '编辑条目';

        edit.setAttribute(
            'aria-label',
            `编辑：${prompt.name}`
        );

        edit.appendChild(nativeEditIcon());

        edit.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();

            editPrompt(prompt);
        });

        controls.appendChild(edit);
    }

    if (prompt.canToggle) {
        const toggle = create(
            'button',
            'folio-switch'
        );

        toggle.type = 'button';

        toggle.setAttribute('role', 'switch');

        const track = create(
            'span',
            'folio-switch-track'
        );

        const thumb = create(
            'span',
            'folio-switch-thumb'
        );

        track.appendChild(thumb);

        toggle.appendChild(track);

        toggle.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();

            void togglePrompt(
                prompt,
                group,
                row,
                toggle
            );
        });

        controls.appendChild(toggle);
    }

    const tokens = create(
        'span',
        'folio-tokens',
        prompt.tokens
    );

    row.append(type, name, controls, tokens);

drag?.addPromptHandle(row, prompt);

tools?.addPromptMenu(
    row,
    controls,
    prompt,
    group
);



    updatePromptDisplay(row, prompt);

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

const bar = create(
    'div',
    'folio-group-bar'
);

const preset = current.preset;

const toggle = create(
    'button',
    'folio-switch folio-group-switch'
);

toggle.type = 'button';

toggle.setAttribute('role', 'switch');

const track = create(
    'span',
    'folio-switch-track'
);

const thumb = create(
    'span',
    'folio-switch-thumb'
);

track.appendChild(thumb);
toggle.appendChild(track);

function refreshGroupSwitch() {
    const available = Boolean(generation?.ready);

    toggle.disabled = !available;

    try {
        const enabled = generation
            ? generation.enabled(preset, group)
            : group.enabled;

        toggle.setAttribute(
            'aria-checked',
            String(enabled)
        );

        toggle.setAttribute(
            'aria-label',
            `${enabled ? '关闭' : '开启'}分组：${group.name}`
        );

        toggle.title = enabled
            ? '关闭分组'
            : '开启分组';

        wrapper.classList.toggle(
            'folio-group-disabled',
            !enabled
        );

    } catch (error) {
        toggle.disabled = true;
        setWarning(error.message);
    }
}

toggle.addEventListener('click', event => {
    event.preventDefault();
    event.stopPropagation();

    if (
        destroyed ||
        operationBusy ||
        !generation?.ready ||
        !current ||
        current.preset !== preset ||
        presetName() !== preset
    ) {
        setWarning('请等待当前预设同步完成');
        return;
    }

    try {
        const next = !generation.enabled(
            preset,
            group
        );

        generation.setEnabled(
            preset,
            group,
            next
        );

        refreshGroupSwitch();
        refreshTokenDisplay(current);
        tools?.rememberGroups();

        setWarning('');

    } catch (error) {
        setWarning(
            '分组状态保存失败：' + error.message
        );
    }
});

refreshGroupSwitch();

bar.append(header, toggle);

drag?.addGroupHandle(bar, group);

management?.addGroupMenu(
    bar,
    header,
    group
);

tools?.updateGroupTokens(group, bar);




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
        promptRow(prompt, true, group)
    );
}


                body.appendChild(fragment);
                if (!group.children.length) {
                    management?.addEmptyAction(body, header, group);
                }
            }

            body.hidden = collapsed;
        }

        header.addEventListener('click', () => {
            if (!current ||
                current.preset !== presetName()) {
                scheduleSync(0);
                return;
            }

            const next = !isFolded(group);
            folds.set(foldKey(group), next);
            saveManualFolds([group], next);

            applyFold();
            refreshFoldButton();
            tools?.rememberGroups();
        });

        wrapper.append(bar, body);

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

        summary.textContent = tokenModule
            ? tokenModule.summaryText(current, groupIsEnabled)
            : `${current.promptCount} 条 · ${current.groups.length} 组 · … T`;

        refreshFoldButton();

showPreview();

    }

    function readModel() {
    const pm = manager();

    if (pm && generation && !generation.ready) {
        generation.attach(pm);
    }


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
            const visibleIds = rows.map(rowId);
            const visibleSet = new Set(visibleIds);
            const orderSet = new Set(ids);
            const missing = ids.filter(id => !visibleSet.has(id));
            const extra = visibleIds.filter(id => !orderSet.has(id));
            const invalid = ids.filter(id => !id).length;
            const repeated = ids.length - orderSet.size;
            let reason = '原生排列与页面顺序暂不一致';
            if (invalid || repeated) {
                reason = `排列标识异常：空白 ${invalid} 条，重复 ${repeated} 条`;
            } else if (missing.length || extra.length) {
                reason = `原生排列 ${ids.length} 条，页面 ${rows.length} 条，未显示 ${missing.length} 条，额外 ${extra.length} 条`;
                const first = missing[0] || extra[0];
                if (first) {
                    const source = pm.getPromptById(first);
                    reason += ' · ' + (source?.name || '找不到原件：' + first);
                }
            }
            throw new Error(reason);
        }

        const counts =
            pm.tokenHandler?.getCounts?.() || {};

        const prompts = order.map((entry, index) => {
            const id = ids[index];

            const source = pm.getPromptById(id);

            if (!source) {
                throw new Error('正在等待条目数据');
            }

            const controls =
    actionModule.getPromptActions(rows[index]);

return {
    id,
    name: String(
        source.name || '未命名条目'
    ),
    enabled: entry.enabled !== false,
    tokens: counts[id] != null
    ? String(counts[id])
    : (
        rows[index]
            ?.querySelector(
                '.prompt_manager_prompt_tokens'
            )
            ?.textContent
            ?.trim() || '-'
    ),

    canEdit: controls.canEdit,
    canToggle: controls.canToggle,
    decorations: actionModule.getPromptDecorations(
    rows[index]
)

};

        });

        return groupModule.buildModel(
            pm.serviceSettings,
            prompts,
            preset
        );
    }

function modelLayout(model) {
function describe(prompt) {
    return [
        prompt.id,
        prompt.name,
        prompt.decorations,
        prompt.canEdit,
        prompt.canToggle
    ];
}


    return JSON.stringify([
        model.preset,
        model.items.map(item => {
            if (item.type === 'prompt') {
                return [
                    'prompt',
                    describe(item.prompt)
                ];
            }

            const group = item.group;

            return [
                'group',
                group.id,
                group.name,
                group.enabled,
                group.collapsed,
                group.keepEmpty === true,
                group.children.map(describe)
            ];
        })
    ]);
}

function updateExistingModel(next) {
    if (
        !current ||
        modelLayout(current) !== modelLayout(next)
    ) {
        return false;
    }

    const visibleRows = new Map();

    for (const row of itemsArea.querySelectorAll(
        '.folio-prompt[data-prompt-id]'
    )) {
        visibleRows.set(
            row.dataset.promptId,
            row
        );
    }

    function update(previous, latest) {
        const changed =
            previous.enabled !== latest.enabled ||
            previous.tokens !== latest.tokens;

        if (!changed) return;

        previous.enabled = latest.enabled;
        previous.tokens = latest.tokens;

        const row = visibleRows.get(previous.id);

        if (row) {
            updatePromptDisplay(row, previous);
        }
    }

    for (let i = 0; i < current.items.length; i++) {
        const previous = current.items[i];
        const latest = next.items[i];

        if (previous.type === 'prompt') {
            update(
                previous.prompt,
                latest.prompt
            );

            continue;
        }

        const group = previous.group;

        let changed = false;

        for (let j = 0; j < group.children.length; j++) {
            const oldPrompt = group.children[j];
            const newPrompt = latest.group.children[j];

            if (
                oldPrompt.enabled !== newPrompt.enabled
            ) {
                changed = true;
            }

            update(oldPrompt, newPrompt);
        }

        if (changed) {
            updateGroupCount(group);
        }
    }

    return true;
}

function sync(ticket, attempt = 0) {
    if (destroyed || ticket !== revision) {
        return;
    }

    if (!nativeList?.isConnected) {
        restoreNative();
        return;
    }

    try {
        const model = readModel();

        if (
            ticket !== revision ||
            model.preset !== presetName()
        ) {
            return;
        }

        const signature = JSON.stringify(model);

        if (
            !current ||
            signature !== lastSignature
        ) {
            const updated =
                updateExistingModel(model);

            if (!updated) {
                current = model;
                render();
            } else {
                showPreview();
            }

            lastSignature = signature;
        } else {
            showPreview();
        }

        if (tokenCounter) {
            try {
                tokenCounter.sync(current);
            } catch (error) {
                console.warn('[Folio] 统计更新失败', error);
                summary.textContent = `${current.promptCount} 条 · ${current.groups.length} 组 · — T`;
            }
        } else {
            tools?.refreshTokens();
        }
        tools?.rememberGroups();

    } catch (error) {
        if (recoverySnapshot && showProtectedView()) return;

        if (attempt < 6) {
            timer = window.setTimeout(
                () => sync(ticket, attempt + 1),
                [80, 160, 320, 600, 1000, 1600][attempt]
            );

            return;
        }

        current = null;
        lastSignature = '';

        drag?.cancel();
        management?.close();
        tools?.reset();

        if (showProtectedView()) return;

        restoreNative();

        summary.textContent = '等待同步';
        resyncButton.hidden = false;

        setWarning(
            error.message + '，暂时使用原生列表。'
        );

        queueRecovery(ticket);
    }
}


    function scheduleSync(delay = 80) {
    if (destroyed) return;

    if (operationBusy || sortingBusy) {
    pendingRefresh = true;
    return;
}


    const ticket = ++revision;

    window.clearTimeout(timer);

    timer = window.setTimeout(
        () => sync(ticket),
        delay
    );
}


    function resetPreset() {
    if (destroyed) return;
    tokenCounter?.reset();
    brandIcon?.close();
    bubble?.reset();
    closeNativeInspect(false);
    clearRecovery();

    drag?.cancel();
management?.close();
tools?.reset();




    operationRevision++;
    operationBusy = false;
    pendingRefresh = false;

    actions?.dispose();

    if (actionModule) {
        actions = actionModule.createActions({
            getManager: manager,
            getList: () => nativeList,
            getPreset: presetName,
            isValid: () =>
                !destroyed &&
                Boolean(current) &&
                current.preset === presetName()
        });
    }

    current = null;
lastSignature = '';

waitingForPreset();

itemsArea.replaceChildren();

summary.textContent = '正在同步预设';

setWarning('');

scheduleSync(120);

    }

    function watchList(list) {
        listObserver?.disconnect();

        listObserver = new MutationObserver(records => {
            if (destroyed) return;

            for (const record of records) {
                if (record.type === 'childList' || record.type === 'characterData') {
                    const target = record.target.nodeType === Node.TEXT_NODE
                        ? record.target.parentElement
                        : record.target;
                    if (target === list || target?.closest?.('.completion_prompt_manager_prompt')) {
                        scheduleSync(110);
                        return;
                    }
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
            characterData: true,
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
        closeNativeInspect(false);
        clearRecovery();

        tokenCounter?.reset();
        nativeList = list;

current = null;
lastSignature = '';

if (!list) {
    host.remove();
    return;
}

list.before(host);

waitingForPreset();

summary.textContent = '正在读取预设';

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


let generation = null;
let drag = null;
let management = null;
let tools = null;
let tokenCounter = null;
let tokenModule = null;
let brandIcon = null;
let bubble = null;

function bubbleReact(type) {
    if (destroyed || !bubble) return;
    try {
        bubble.react(type);
    } catch (error) {
        console.warn('[Folio] 兔兔互动暂不可用', error);
    }
}

function groupIsEnabled(preset, group) {
    return generation ? generation.enabled(preset, group) : group.enabled !== false;
}

function refreshTokenDisplay(model = current) {
    if (destroyed || !model || current !== model || model.preset !== presetName() || !tokenModule) return;
    const prompts = new Map();
    for (const item of model.items) {
        if (item.type === 'prompt') prompts.set(item.prompt.id, item.prompt);
        else for (const prompt of item.group.children) prompts.set(prompt.id, prompt);
    }
    for (const row of itemsArea.querySelectorAll('.folio-prompt[data-prompt-id]')) {
        const prompt = prompts.get(row.dataset.promptId);
        if (!prompt) continue;
        const node = row.querySelector('.folio-tokens');
        if (node && node.textContent !== prompt.tokens) node.textContent = prompt.tokens;
    }
    const text = tokenModule.summaryText(model, groupIsEnabled);
    if (summary.textContent !== text) summary.textContent = text;
    tools?.refreshTokens();
    for (const element of host.querySelectorAll('.fo-panel[data-folio-total] .fo-subtitle')) {
        if (element.textContent !== text) element.textContent = text;
    }
    for (const panel of host.querySelectorAll('.fo-panel[data-folio-token-group]')) {
        const group = model.groups.find(item => item.id === panel.dataset.folioTokenGroup);
        const detail = panel.querySelector('.fo-subtitle');
        if (!group || !detail) continue;
        const result = tokenModule.groupTotal(model.preset, group, groupIsEnabled);
        const enabled = group.children.filter(item => item.enabled).length;
        const value = `${enabled}/${group.children.length} 条 · ${result.text} T`;
        if (detail.textContent !== value) detail.textContent = value;
    }
}



let sortingBusy = false;





    foldButton.addEventListener('click', () => {
        if (!current || current.preset !== presetName()) {
            scheduleSync(0);
            return;
        }

        const next = !current.groups.every(
            group => isFolded(group)
        );

        for (const group of current.groups) {
            folds.set(foldKey(group), next);
        }

        saveManualFolds(current.groups, next);
        render();
        tools?.rememberGroups();
        bubbleReact(next ? 'fold' : 'unfold');
    });

    function destroy() {
    destroyed = true;
    tokenCounter?.dispose();
    tokenCounter = null;
    brandIcon?.dispose();
    brandIcon = null;
    bubble?.dispose();
    bubble = null;
    closeNativeInspect(false);
    clearRecovery();
    revision++;
    operationRevision++;

    actions?.dispose();
generation?.dispose();
drag?.dispose();
management?.dispose();
tools?.dispose();


    operationBusy = false;
    pendingRefresh = false;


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
    import('./groups.js?compat=dual-1&empty=1'),
    import('./actions.js?v=0.3.2&inspect=3'),
    import('./generation.js'),
import('./drag.js?empty=1'),
import('./management.js?layout=folio-simple-1&empty=1'),
import('./tools.js?layout=folio-simple-1&bubble=1&compat=dual-1&empty=1'),
import('./token-counter.js'),
import('./brand-icon.js?bubble=1')


]);


if (destroyed) return;

managerModule = modules[0];
mainModule = modules[1];
groupModule = modules[2];
actionModule = modules[3];
tokenModule = modules[8];

generation = modules[4].createGeneration({
    getPreset: presetName,
    buildModel: groupModule.buildModel
});

generation.attach(manager());

tokenCounter = tokenModule.createTokenCounter({
    getManager: manager,
    getModel: () => current,
    getPreset: presetName,
    onUpdate: refreshTokenDisplay,
    requestSync() {
        if (!destroyed && nativeList?.isConnected) scheduleSync(40);
    }
});

void import('./bubble.js?layout=round-thought-2').then(module => {
    if (destroyed) return;
    bubble = module.createBubble({
        host,
        row: find('.folio-brand-row'),
        button: find('.folio-brand-button'),
        notify(text) {
            if (window.toastr?.info) window.toastr.info(text);
            else setWarning(text);
        }
    });
}).catch(error => {
    if (!destroyed) console.warn('[Folio] 兔兔气泡加载失败，其他功能仍可使用', error);
});

brandIcon = modules[9].createBrandIcon({
    host,
    button: find('.folio-brand-button'),
    getBubble: () => bubble,
    bubbleReact,
    isBusy: () => destroyed || operationBusy || sortingBusy,
    notify(text) {
        if (window.toastr?.info) window.toastr.info(text);
        else setWarning(text);
    }
});

management = modules[6].createManagement({
    toolbar: find('.folio-toolbar'),

    getPreset: presetName,

    getModel: () => current,

    isBusy: () =>
        destroyed ||
        operationBusy ||
        sortingBusy,

    groupEnabled: (preset, group) =>
        generation.enabled(preset, group),

    refresh() {
    if (destroyed) return;

    lastSignature = '';

    window.clearTimeout(timer);

    const ticket = ++revision;

    sync(ticket);
},


    notify(text) {
        if (window.toastr?.warning) {
            window.toastr.warning(text);
        } else {
            setWarning(text);
        }
    }
});

tools = modules[7].createTools({
    host,
    toolbar: find('.folio-toolbar'),
    itemsArea,
    bubbleReact,
    recalculateTokens() {
        tokenCounter?.recalculate();
    },

    getPresetFolds(preset) {
        const result = [];
        for (const [key, value] of folds) {
            try {
                const pair = JSON.parse(key);
                if (Array.isArray(pair) && pair[0] === preset) result.push([key, value]);
            } catch {}
        }
        return result;
    },

    replacePresetFolds(preset, records) {
        for (const key of [...folds.keys()]) {
            try {
                if (JSON.parse(key)[0] === preset) folds.delete(key);
            } catch {}
        }
        for (const [key, value] of records) {
            const pair = JSON.parse(key);
            if (Array.isArray(pair) && pair[0] === preset && typeof value === 'boolean') {
                folds.set(key, value);
            }
        }
    },

    refreshGroupMemory() {
        if (destroyed || operationBusy || sortingBusy) return;
        closeNativeInspect(false);
        tokenCounter?.reset();
        drag?.cancel();
        management?.close();
        tools?.reset();
        window.clearTimeout(timer);
        current = null;
        lastSignature = '';
        waitingForPreset();
        itemsArea.replaceChildren();
        summary.textContent = '正在重新读取分组';
        const ticket = ++revision;
        sync(ticket);
    },

    clearPresetFolds(preset) {
        for (const key of folds.keys()) {
            try {
                if (JSON.parse(key)[0] === preset) folds.delete(key);
            } catch {}
        }
    },

    buildInsertionModel: groupModule.buildModel,

    setInsertionBusy(value) {
        sortingBusy = value;

        host.classList.toggle(
            'folio-inserting',
            value
        );

        if (value) {
            revision++;

            window.clearTimeout(timer);
        } else {
            pendingRefresh = false;
        }
    },


    getManager: manager,
    getPreset: presetName,
    getModel: () => current,

    isBusy: () =>
        destroyed ||
        operationBusy ||
        sortingBusy,

    groupEnabled: (preset, group) =>
        generation.enabled(preset, group),

    refresh() {
        if (destroyed) return;

        lastSignature = '';

        window.clearTimeout(timer);

        const ticket = ++revision;

        sync(ticket);
    },

    showGroups() {
    if (!current) return;

    showPreview();
},


    expandGroup(group) {
        if (!current || !current.groups.includes(group) || !isFolded(group)) return;

        const wrapper = [...itemsArea.children].find(node =>
            node.dataset.groupId === group.id
        );

        temporaryFoldClick(wrapper?.querySelector('.folio-group-heading'));
    },

getFolded(group) {
    return isFolded(group);
},

restoreFold(group, collapsed) {
    if (!current || !current.groups.includes(group) || isFolded(group) === collapsed) return;

    const wrapper = [...itemsArea.children].find(node =>
        node.dataset.groupId === group.id
    );

    temporaryFoldClick(wrapper?.querySelector('.folio-group-heading'));
},


    notify(text) {
        if (window.toastr?.info) {
            window.toastr.info(text);
        } else {
            setWarning(text);
        }
    }
});


drag = modules[5].createDrag({
    root: itemsArea,
    getManager: manager,
    getModel: () => current,
    getPreset: presetName,
    getList: () => nativeList,
    buildModel: groupModule.buildModel,

    isBusy: () =>
        operationBusy ||
        sortingBusy ||
        destroyed,

    setBusy(value) {
        sortingBusy = value;

        host.classList.toggle(
            'folio-sort-saving',
            value
        );

        if (value) {
            revision++;
            window.clearTimeout(timer);
        }
    },

    refresh() {
        pendingRefresh = false;
        scheduleSync(60);
    },

    notify(text) {
        if (window.toastr?.warning) {
            window.toastr.warning(text);
        } else {
            setWarning(text);
        }
    }
});


actions = actionModule.createActions({
    getManager: manager,
    getList: () => nativeList,
    getPreset: presetName,
    isValid: () =>
        !destroyed &&
        Boolean(current) &&
        current.preset === presetName()
});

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
            if (destroyed) return;

console.error('[Folio]', VERSION, error);


            const list = document.querySelector(LIST);

            if (list) {
    list.before(host);

    restoreNative();

    list.classList.remove(
        'folio-native-hidden'
    );

    summary.textContent = '加载失败';


                setWarning(
    'Folio 加载失败：' +
    String(error?.name || '') +
    ' · ' +
    String(error?.message || error)
);

warning.style.whiteSpace = 'pre-wrap';
warning.style.overflowWrap = 'anywhere';

const detail = document.createElement('textarea');

detail.readOnly = true;

detail.value = String(
    error?.stack || error?.message || error
);

detail.style.cssText = `
    display: block;
    width: 100%;
    height: 150px;
    margin-top: 10px;
    padding: 10px;
    box-sizing: border-box;
    font-size: 12px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    color: inherit;
    background: transparent;
    border: 1px solid currentColor;
    border-radius: 0;
`;

warning.appendChild(detail);

            }
        }
    }

    window[INSTANCE] = {
    destroy,
    version: VERSION,

    get busy() {
        return operationBusy ||
            sortingBusy ||
            Boolean(drag?.saving);
    }
};

void initialize();

    }
})();

