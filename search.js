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
    } else {
        node.textContent = label;
    }

    return node;
}

function highlight(node, text, keyword) {
    const source = String(text || '');

    if (!keyword) {
        node.textContent = source;
        return;
    }

    const lower = source.toLowerCase();
    const word = keyword.toLowerCase();

    let start = 0;
    let index = lower.indexOf(word);

    while (index !== -1) {
        node.appendChild(
            document.createTextNode(
                source.slice(start, index)
            )
        );

        node.appendChild(
            create(
                'mark',
                'fs-keyword',
                source.slice(index, index + word.length)
            )
        );

        start = index + word.length;

        index = lower.indexOf(word, start);
    }

    node.appendChild(
        document.createTextNode(
            source.slice(start)
        )
    );
}

function excerpt(text, word) {
    const source = String(text || '')
        .replace(/\s+/g, ' ')
        .trim();

    const index = source
        .toLowerCase()
        .indexOf(word.toLowerCase());

    if (index < 0) return '';

    const start = Math.max(0, index - 22);

    const end = Math.min(
        source.length,
        index + word.length + 32
    );

    return (
        (start > 0 ? '…' : '') +
        source.slice(start, end) +
        (end < source.length ? '…' : '')
    );
}

export function createSearch(options) {
    const {
        host,
        toolbar,
        itemsArea,
        getModel,
        getManager,
        getPreset,
        isBusy,
        showGroups,
        expandGroup,
        getFolded,
        restoreFold,
        searchButton,
        closeMenu,
        notify
    } = options;

    let disposed = false;
    let scope = 'name';
    let results = [];
    let position = -1;
    let activeRow = null;
    let sessionModel = null;
    let sessionPreset = '';
    let timer = 0;
    let ticket = 0;
    let resultTop = 0;
    let floating = false;
    let composing = false;

    const openedGroups = new Map();

    const css = document.createElement('link');

    css.rel = 'stylesheet';

    css.href = new URL(
        './search.css',
        import.meta.url
    ).href;

    document.head.appendChild(css);

    const searchBar = create(
        'section',
        'fs-search'
    );

    searchBar.hidden = true;

    const head = create(
        'div',
        'fs-input-wrap'
    );

    const input = create(
        'input',
        'fs-input'
    );

    input.type = 'text';
    input.placeholder = '搜索条目或分组名称';
    input.autocomplete = 'off';
    input.enterKeyHint = 'search';

    const clear = button(
        'fs-clear',
        'fa-circle-xmark',
        '清空关键词'
    );

    clear.hidden = true;

    const dismiss = button(
        'fs-dismiss',
        'fa-xmark',
        '结束搜索'
    );

    head.append(
        icon('fa-magnifying-glass'),
        input,
        clear,
        dismiss
    );

    const tabs = create(
        'div',
        'fs-tabs'
    );

    const scopes = [
        ['name', '名称'],
        ['group', '分组'],
        ['content', '正文'],
        ['all', '全部']
    ];

    for (const [value, label] of scopes) {
        const tab = button(
            'fs-tab',
            null,
            label
        );

        tab.dataset.scope = value;

        tab.addEventListener('click', () => {
            scope = value;

            updateTabs();
            runSearch();
        });

        tabs.appendChild(tab);
    }

    const summary = create(
        'div',
        'fs-summary'
    );

    const list = create(
        'div',
        'fs-results'
    );

    searchBar.append(
        head,
        tabs,
        summary,
        list
    );

    toolbar.after(searchBar);

    const nav = create(
        'div',
        'fs-navigation'
    );

    nav.hidden = true;

    const reopen = button(
        'fs-reopen',
        'fa-magnifying-glass',
        '查看搜索结果'
    );

    const navWord = create(
        'span',
        'fs-nav-word'
    );

    reopen.appendChild(navWord);

    const navCount = create(
        'span',
        'fs-nav-count'
    );

    const previous = button(
        'fs-nav-button',
        'fa-chevron-up',
        '上一个结果'
    );

    const next = button(
        'fs-nav-button',
        'fa-chevron-down',
        '下一个结果'
    );

    const finish = button(
        'fs-nav-button fs-nav-close',
        'fa-xmark',
        '结束搜索'
    );

    nav.append(
        reopen,
        navCount,
        previous,
        next,
        finish
    );

    host.appendChild(nav);

    const shade = create(
        'div',
        'fs-shade'
    );

    shade.hidden = true;

    host.appendChild(shade);

    function usable() {
        return Boolean(
            !disposed &&
            sessionModel &&
            getModel() === sessionModel &&
            getPreset() === sessionPreset &&
            !isBusy()
        );
    }

    function clearHit() {
        activeRow?.classList.remove('fs-hit');
        activeRow = null;
    }

    function updateTabs() {
        for (const tab of tabs.children) {
            tab.setAttribute(
                'aria-pressed',
                String(tab.dataset.scope === scope)
            );
        }

        const placeholders = {
            name: '搜索条目或分组名称',
            group: '搜索分组名称',
            content: '搜索提示词正文',
            all: '搜索名称、分组或正文'
        };

        input.placeholder = placeholders[scope];
    }

    function updateNavigation() {
        navWord.textContent = input.value.trim();

        navCount.textContent =
            `${position + 1}/${results.length}`;

        previous.disabled = results.length < 2;
        next.disabled = results.length < 2;
    }

    function restoreGroups(keepVisible = true) {
        if (
            !sessionModel ||
            getModel() !== sessionModel ||
            getPreset() !== sessionPreset
        ) {
            openedGroups.clear();
            return;
        }

        const anchor = keepVisible &&
            activeRow?.isConnected
                ? activeRow
                : null;

        const activeGroup = anchor?.closest(
            '.folio-group'
        );

        const reference = activeGroup
            ?.querySelector('.folio-group-bar') ||
            anchor;

        const previousTop = reference
            ?.getBoundingClientRect().top;

        let scrollNode = reference?.parentElement;

        while (
            scrollNode &&
            scrollNode !== document.body &&
            scrollNode !== document.documentElement
        ) {
            const style = getComputedStyle(scrollNode);

            if (
                /(auto|scroll)/.test(style.overflowY) &&
                scrollNode.scrollHeight >
                    scrollNode.clientHeight
            ) {
                break;
            }

            scrollNode = scrollNode.parentElement;
        }

        for (const group of openedGroups.values()) {
            if (!getFolded(group)) {
                restoreFold(group, true);
            }
        }

        openedGroups.clear();

        if (
            reference?.isConnected &&
            previousTop !== undefined
        ) {
            const difference =
                reference.getBoundingClientRect().top -
                previousTop;

            if (
                scrollNode &&
                scrollNode !== document.body &&
                scrollNode !== document.documentElement
            ) {
                scrollNode.scrollTop += difference;
            } else {
                window.scrollBy(0, difference);
            }
        }
    }

    function reset(restore = false) {
        ticket++;

        window.clearTimeout(timer);

        if (restore) {
            restoreGroups();
        } else {
            openedGroups.clear();
        }

        clearHit();

        input.blur();
        input.value = '';

        results = [];
        position = -1;
        resultTop = 0;
        floating = false;
        composing = false;

        sessionModel = null;
        sessionPreset = '';

        clear.hidden = true;
        nav.hidden = true;
        shade.hidden = true;
        searchBar.hidden = true;

        searchBar.classList.remove(
            'fs-floating'
        );

        list.replaceChildren();

        summary.textContent = '';

        searchButton.setAttribute(
            'aria-expanded',
            'false'
        );
    }

    function getContent(prompt) {
        try {
            const source = getManager()
                ?.getPromptById(prompt.id);

            return String(source?.content ?? '');
        } catch {
            return '';
        }
    }

    function renderResults() {
        const word = input.value.trim();

        clear.hidden = !word;

        list.replaceChildren();

        if (!word) {
            summary.textContent = '';
            summary.hidden = true;

            return;
        }

        summary.hidden = false;

        summary.textContent =
            `找到 ${results.length} 个结果`;

        if (!results.length) {
            list.appendChild(
                create(
                    'div',
                    'fs-empty',
                    '没有找到相关内容'
                )
            );

            return;
        }

        const fragment =
            document.createDocumentFragment();

        results.forEach((result, index) => {
            const row = button(
                'fs-result',
                null,
                result.name
            );

            row.replaceChildren();

            row.classList.toggle(
                'fs-current',
                index === position
            );

            const top = create(
                'div',
                'fs-result-top'
            );

            const name = create(
                'span',
                'fs-result-name'
            );

            highlight(name, result.name, word);

            const label = result.prompt
                ? result.group?.name || '独立条目'
                : '分组';

            const owner = create(
                'span',
                'fs-result-owner',
                label
            );

            const symbol = result.prompt
                ? 'fa-align-left'
                : 'fa-folder';

            top.append(
                icon(symbol),
                name,
                owner
            );

            row.appendChild(top);

            if (result.snippet) {
                const snippet = create(
                    'div',
                    'fs-snippet'
                );

                highlight(
                    snippet,
                    result.snippet,
                    word
                );

                row.appendChild(snippet);
            }

            row.addEventListener('click', () => {
                choose(index);
            });

            fragment.appendChild(row);
        });

        list.appendChild(fragment);
    }

    function runSearch() {
        window.clearTimeout(timer);

        if (
            searchBar.hidden ||
            disposed ||
            composing
        ) return;

        if (
            getPreset() !== sessionPreset ||
            getModel() !== sessionModel
        ) {
            reset();
            notify('预设已更新，请重新搜索');
            return;
        }

        const word = input.value
            .trim()
            .toLowerCase();

        results = [];
        position = -1;
        resultTop = 0;

        clearHit();

        if (!word) {
            renderResults();
            return;
        }

        const searchNames =
            scope === 'name' ||
            scope === 'all';

        const searchGroups =
            scope === 'name' ||
            scope === 'group' ||
            scope === 'all';

        const searchContent =
            scope === 'content' ||
            scope === 'all';

        function matchPrompt(prompt, group) {
            if (scope === 'group') return;

            const nameMatch =
                searchNames &&
                prompt.name
                    .toLowerCase()
                    .includes(word);

            let snippet = '';

            if (searchContent) {
                const content = getContent(prompt);

                if (
                    content.toLowerCase()
                        .includes(word)
                ) {
                    snippet = excerpt(content, word);
                }
            }

            if (!nameMatch && !snippet) return;

            results.push({
                name: prompt.name,
                prompt,
                group,
                snippet
            });
        }

        for (const item of sessionModel.items) {
            if (item.type === 'prompt') {
                matchPrompt(item.prompt, null);
                continue;
            }

            const group = item.group;

            if (
                searchGroups &&
                group.name
                    .toLowerCase()
                    .includes(word)
            ) {
                results.push({
                    name: group.name,
                    prompt: null,
                    group,
                    snippet: ''
                });
            }

            if (scope !== 'group') {
                for (const prompt of group.children) {
                    matchPrompt(prompt, group);
                }
            }
        }

        renderResults();

        list.scrollTop = 0;
    }

    function locate() {
        if (!usable()) {
            if (
                getModel() !== sessionModel ||
                getPreset() !== sessionPreset
            ) {
                reset();
            }

            notify('请等待预设同步完成');
            return;
        }

        const result = results[position];

        if (!result) return;

        const currentTicket = ++ticket;

        clearHit();

        showGroups();

        if (
            result.prompt &&
            result.group &&
            getFolded(result.group)
        ) {
            if (!openedGroups.has(result.group.id)) {
                openedGroups.set(
                    result.group.id,
                    result.group
                );
            }

            expandGroup(result.group);
        }

        updateNavigation();

        requestAnimationFrame(() => {
            if (
                disposed ||
                currentTicket !== ticket ||
                !usable()
            ) return;

            let node = null;

            if (result.prompt) {
                node = [...itemsArea.querySelectorAll(
                    '.folio-prompt'
                )].find(row =>
                    row.dataset.promptId ===
                    result.prompt.id
                );
            } else {
                const wrapper = [...itemsArea.children]
                    .find(row =>
                        row.dataset.groupId ===
                        result.group.id
                    );

                node = wrapper?.querySelector(
                    '.folio-group-bar'
                );
            }

            if (!node) {
                notify('暂时无法定位该条目');
                return;
            }

            activeRow = node;

            node.classList.add('fs-hit');

            node.scrollIntoView({
                block: 'center',
                inline: 'nearest',
                behavior: window.matchMedia(
                    '(prefers-reduced-motion: reduce)'
                ).matches ? 'auto' : 'smooth'
            });
        });
    }

    function choose(index) {
        if (
            index < 0 ||
            index >= results.length
        ) return;

        if (!usable()) {
            notify('请等待预设同步完成');
            return;
        }

        window.clearTimeout(timer);

        position = index;

        resultTop = list.scrollTop;

        input.blur();

        floating = false;

        searchBar.hidden = true;

        searchBar.classList.remove(
            'fs-floating'
        );

        shade.hidden = true;
        nav.hidden = false;

        searchButton.setAttribute(
            'aria-expanded',
            'false'
        );

        locate();
    }

    function step(direction) {
        if (!results.length) return;

        position = (
            position +
            direction +
            results.length
        ) % results.length;

        locate();
    }

    function reopenResults() {
        if (!usable()) {
            notify('预设已变化，请重新搜索');
            return;
        }

        floating = true;

        nav.hidden = true;
        shade.hidden = false;

        searchBar.classList.add(
            'fs-floating'
        );

        searchBar.hidden = false;

        searchButton.setAttribute(
            'aria-expanded',
            'true'
        );

        renderResults();

        list.scrollTop = resultTop;

        requestAnimationFrame(() => {
            if (!floating) return;

            const row = list.children[position];

            if (!row) return;

            const rect = row.getBoundingClientRect();
            const box = list.getBoundingClientRect();

            if (
                rect.top < box.top ||
                rect.bottom > box.bottom
            ) {
                list.scrollTop +=
                    rect.top - box.top -
                    box.height / 2 +
                    rect.height / 2;
            }
        });
    }

    function openSearch(event) {
        event.preventDefault();
        event.stopPropagation();

        closeMenu();

        if (!nav.hidden) {
            reopenResults();
            return;
        }

        if (!searchBar.hidden) {
            reset(true);
            return;
        }

        const model = getModel();

        if (
            disposed ||
            isBusy() ||
            !model ||
            getPreset() !== model.preset
        ) {
            notify('请等待预设同步完成');
            return;
        }

        sessionModel = model;
        sessionPreset = model.preset;

        showGroups();

        searchBar.hidden = false;

        searchButton.setAttribute(
            'aria-expanded',
            'true'
        );

        updateTabs();
        renderResults();

        input.focus({
            preventScroll: true
        });
    }

    searchButton.addEventListener(
        'click',
        openSearch
    );

    input.addEventListener(
        'compositionstart',
        () => {
            composing = true;
            window.clearTimeout(timer);
        }
    );

    input.addEventListener(
        'compositionend',
        () => {
            composing = false;
            runSearch();
        }
    );

    input.addEventListener('input', () => {
        if (composing) return;

        window.clearTimeout(timer);

        timer = window.setTimeout(
            runSearch,
            120
        );
    });

    input.addEventListener('keydown', event => {
        if (event.isComposing || composing) return;

        if (event.key === 'Enter') {
            event.preventDefault();

            runSearch();

            input.blur();
        }

        if (event.key === 'Escape') {
            event.preventDefault();
            reset(true);
        }
    });

    clear.addEventListener('click', () => {
        input.value = '';

        runSearch();

        input.focus({
            preventScroll: true
        });
    });

    dismiss.addEventListener('click', () => {
        reset(true);
    });

    finish.addEventListener('click', () => {
        reset(true);
    });

    previous.addEventListener(
        'click',
        () => step(-1)
    );

    next.addEventListener(
        'click',
        () => step(1)
    );

    reopen.addEventListener(
        'click',
        reopenResults
    );

    shade.addEventListener('click', () => {
        if (
            position >= 0 &&
            results[position]
        ) {
            resultTop = list.scrollTop;

            floating = false;

            input.blur();

            searchBar.hidden = true;

            searchBar.classList.remove(
                'fs-floating'
            );

            shade.hidden = true;
            nav.hidden = false;
        } else {
            reset(true);
        }
    });

    for (const node of [
        searchBar,
        nav,
        shade
    ]) {
        for (const type of [
            'pointerdown',
            'pointerup',
            'mousedown',
            'mouseup',
            'touchstart',
            'touchend',
            'click'
        ]) {
            node.addEventListener(type, event => {
                event.stopPropagation();
            });
        }
    }

    function dispose() {
        disposed = true;

        reset();

        searchButton.removeEventListener(
            'click',
            openSearch
        );

        searchBar.remove();
        nav.remove();
        shade.remove();
        css.remove();
    }

    updateTabs();

    return {
        searchBar,
        reset,
        dispose
    };
}
