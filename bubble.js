const KEY = 'ruru_folio_bubble_v1';

const DAILY = [
    '兔兔', '喵？', '喵～', '啵啵！', '嗯哼～', '咕噜咕噜',
    '在干嘛呀', '我在呢', '发呆中…', '诶嘿嘿', '探头！',
    '看我看我', '不许看我', '怎么又是你呀', '偷偷看你',
    '今天也很乖', '兔兔报到！', '耳朵动了', '蹦跶蹦跶',
    '我是小兔司', '我不是早餐！', '面包夹兔兔', '不许咬我',
    '耳朵被夹住了', '我是无辜的', '烤得刚刚好', '香香软软',
    '好饿好饿', '饭饭呢？', '想吃草莓', '想吃胡萝卜',
    '面包好香…', '再吃一口', '我才没偷吃', '分我一口嘛',
    '小肚子咕咕', '有零食吗', '想喝牛奶', '饿扁啦…',
    '贴贴嘛', '摸摸头', '抱一下嘛', '想你啦', '啵一个',
    '陪陪我呀', '喜欢你呀', '给你小花', '蹭蹭你', '亲亲我',
    '有点困困', '偷偷打个盹', '呼噜呼噜', '兔力不足…',
    '充电中…', '脑袋空空', '今天也要开心', '慢慢来呀',
    '歇一会儿', '我陪着你', '小兔待机中', '收到收到！'
];

const REPLIES = {
    fold: ['收好啦！', '藏起来啦', '整整齐齐', '全部收好咯'],
    unfold: ['好多好多！', '哗啦啦～', '都出来啦', '让我看看'],
    create: ['又多了一条！', '新朋友来啦', '写好啦！', '兔兔记住啦'],
    favorite: ['偷偷藏好啦', '收藏成功！', '放进口袋啦', '这是宝贝'],
    insert: ['放进去啦', '安排好啦！', '又变多啦', '放好咯'],
    link: ['牵好手啦', '连起来啦', '找到你啦'],
    picture: ['新衣服！', '好看吗？', '换装成功', '是新的我！']
};

function timeLines() {
    const hour = new Date().getHours();
    if (hour < 5) return ['怎么还不睡', '被窝好暖和', '快睡觉啦', '月亮都困啦', '小夜猫子', '晚安呀'];
    if (hour < 11) return ['早安呀～', '起床啦！', '睡醒了吗', '吃早餐了吗', '早上好呀', '今天也加油'];
    if (hour < 14) return ['吃饭饭了吗', '午安呀', '午饭吃什么', '想睡午觉', '午休时间～'];
    if (hour < 18) return ['下午好呀', '要喝水哦', '下午茶呢', '想吃小蛋糕', '伸个懒腰'];
    if (hour < 22) return ['晚上好呀', '今天辛苦啦', '晚饭吃了吗', '抱抱充电', '星星出来啦'];
    return ['早点休息呀', '困困了…', '快钻被窝', '晚安啵啵', '做个好梦'];
}

function cleanLines(value) {
    if (!Array.isArray(value)) return [];
    return [...new Set(value.filter(item => typeof item === 'string').map(item => item.trim()).filter(item => item && Array.from(item).length <= 24))].slice(0, 200);
}

function loadSettings() {
    let data = {};
    try {
        data = JSON.parse(localStorage.getItem(KEY) || '{}') || {};
    } catch {}
    const lines = cleanLines(data.lines);
    return {
        enabled: data.enabled !== false,
        auto: data.auto !== false,
        interactive: data.interactive !== false,
        onlyCustom: data.onlyCustom === true && lines.length > 0,
        lines
    };
}

function node(tag, cls, text) {
    const element = document.createElement(tag);
    if (cls) element.className = cls;
    if (text !== undefined) element.textContent = text;
    return element;
}

export function createBubble({ host, row, button, notify }) {
    let settings = loadSettings();
    let disposed = false;
    let visible = typeof IntersectionObserver !== 'function';
    let timer = 0;
    let observer = null;
    let last = '';
    let previous = [];
    let special = false;
    let pendingReply = '';
    let animation = null;
    let thinkingTimer = 0;
    let thinking = false;
    let ready = false;

    const style = node('link');
    style.rel = 'stylesheet';
    style.href = new URL('./bubble.css?layout=round-thought-2', import.meta.url).href;

    const bubble = node('button', 'fb-talk');
    bubble.type = 'button';
    bubble.hidden = true;
    const shape = node('span', 'fb-shape');
    const cloud = node('span', 'fb-cloud');
    cloud.setAttribute('aria-hidden', 'true');
    const text = node('span', 'fb-text');
    const dots = node('span', 'fb-dots');
    dots.setAttribute('aria-hidden', 'true');
    dots.append(
        node('span', 'fb-dot'),
        node('span', 'fb-dot'),
        node('span', 'fb-dot')
    );
    dots.hidden = true;
    shape.append(cloud, text, dots);
    bubble.appendChild(shape);
    row.appendChild(bubble);

    function save(next) {
        try {
            localStorage.setItem(KEY, JSON.stringify(next));
            settings = next;
            return true;
        } catch {
            notify('气泡设置保存失败，请检查浏览器储存空间');
            return false;
        }
    }

    function cancelThinking() {
        window.clearTimeout(thinkingTimer);
        thinkingTimer = 0;
        thinking = false;
        dots.hidden = true;
        text.hidden = false;
        shape.classList.remove('fb-thinking');
        if (last) {
            bubble.title = last + ' · 点我换一句';
            bubble.setAttribute('aria-label', '兔兔说：' + last + '。点击换一句');
        }
    }

    function stop() {
        window.clearTimeout(timer);
        timer = 0;
        cancelThinking();
    }

    function active() {
        return !disposed && ready && settings.enabled && visible && !document.hidden && row.isConnected && !host.classList.contains('folio-inspect-mode');
    }

    function pick(pool) {
        if (!pool.length) return '兔兔';
        let available = pool.filter(line => line !== last && !previous.includes(line));
        if (!available.length) available = pool.filter(line => line !== last);
        if (!available.length) available = pool;
        return available[Math.floor(Math.random() * available.length)];
    }

    function randomLine() {
        const custom = settings.lines;
        if (settings.onlyCustom && custom.length) return pick(custom);
        const roll = Math.random();
        let pool;
        if (custom.length && roll < .38) pool = custom;
        else if (roll < (custom.length ? .56 : .23)) pool = timeLines();
        else pool = DAILY;
        let result = pick(pool);
        if (result === last) result = pick([...DAILY, ...timeLines(), ...custom]);
        return result;
    }

    function paint(line) {
        if (!line || disposed) return;
        cancelThinking();
        const changed = last !== line;
        if (changed && last) {
            previous.push(last);
            if (previous.length > 5) previous.shift();
        }
        last = line;
        text.textContent = line;
        bubble.title = line + ' · 点我换一句';
        bubble.setAttribute('aria-label', '兔兔说：' + line + '。点击换一句');
        if (changed && active() && typeof text.animate === 'function' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            animation?.cancel();
            animation = text.animate([
                { opacity: 0, transform: 'translateY(2px) scale(.94)' },
                { opacity: .76, transform: 'translateY(0) scale(1)' }
            ], { duration: 280, easing: 'cubic-bezier(.22,1,.36,1)' });
        }
    }

    function think(line, delay = 850) {
        if (disposed || !settings.enabled || !line) return;
        stop();
        animation?.cancel();
        if (!active() || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            paint(line);
            schedule();
            return;
        }
        thinking = true;
        text.hidden = true;
        dots.hidden = false;
        shape.classList.add('fb-thinking');
        bubble.title = '兔兔正在想事情…';
        bubble.setAttribute('aria-label', '兔兔正在想事情，点击换一句');
        thinkingTimer = window.setTimeout(() => {
            thinkingTimer = 0;
            if (disposed || !thinking) return;
            if (!active()) {
                cancelThinking();
                return;
            }
            paint(line);
            schedule();
        }, delay);
    }

    function schedule() {
        stop();
        if (!active()) return;
        if (special) {
            timer = window.setTimeout(() => {
                timer = 0;
                if (!active()) return;
                special = false;
                paint(randomLine());
                schedule();
            }, 5200);
            return;
        }
        if (!settings.auto || (settings.onlyCustom && settings.lines.length === 1)) return;
        timer = window.setTimeout(() => {
            timer = 0;
            if (!active()) return;
            think(randomLine(), 900);
        }, 15000 + Math.floor(Math.random() * 15001));
    }

    function refresh(force = false) {
        if (disposed) return;
        bubble.hidden = !ready || !settings.enabled;
        row.classList.toggle('fb-enabled', ready && settings.enabled);
        if (!settings.enabled) {
            pendingReply = '';
            special = false;
            stop();
            return;
        }
        if (!active()) {
            stop();
            return;
        }
        if (pendingReply && settings.interactive) {
            const value = pendingReply;
            pendingReply = '';
            special = true;
            paint(value);
        } else if (force || !last) {
            special = false;
            think(randomLine(), 800);
            return;
        } else if (thinking) {
            return;
        }
        schedule();
    }

    function next(event) {
        event?.preventDefault();
        event?.stopPropagation();
        if (disposed || !settings.enabled) return;
        pendingReply = '';
        special = false;
        if (thinking) {
            cancelThinking();
            paint(randomLine());
            schedule();
            return;
        }
        think(randomLine(), 720);
    }

    function react(type) {
        if (disposed || !settings.enabled || !settings.interactive || !Object.prototype.hasOwnProperty.call(REPLIES, type)) return;
        const line = pick(REPLIES[type]);
        if (!active()) {
            pendingReply = line;
            return;
        }
        special = true;
        pendingReply = '';
        think(line, 480);
    }

    function onVisibility() {
        if (document.hidden) stop();
        else refresh();
    }

    function onStorage(event) {
        if (event.key !== KEY && event.key !== null) return;
        settings = loadSettings();
        pendingReply = '';
        previous = [];
        special = false;
        refresh(true);
    }

    function settingsPanel(panel) {
        if (disposed) return;
        const section = panel.section('兔兔的碎碎念');
        const toggles = new Map();
        const controls = [];

        function toggle(key, label, symbol) {
            const control = panel.item(section, label, symbol, () => {
                if (disposed || !panel.overlay.isConnected) return;
                if (key === 'onlyCustom' && !settings.lines.length && !settings.onlyCustom) {
                    notify('请先添加至少一句自定义台词');
                    return;
                }
                const nextSettings = { ...settings, [key]: !settings[key] };
                if (!save(nextSettings)) return;
                if (key === 'interactive' && !settings.interactive) {
                    special = false;
                    pendingReply = '';
                }
                syncControls();
                refresh(key === 'onlyCustom' || key === 'enabled' || key === 'interactive');
            });
            control.classList.add('fb-toggle');
            control.setAttribute('role', 'switch');
            const track = node('span', 'fb-track');
            track.setAttribute('aria-hidden', 'true');
            track.appendChild(node('span', 'fb-thumb'));
            control.appendChild(track);
            toggles.set(key, control);
            if (key !== 'enabled') controls.push(control);
        }

        toggle('enabled', '显示兔兔气泡', 'fa-comment');
        toggle('auto', '自动更换台词', 'fa-clock');
        toggle('interactive', '操作互动', 'fa-wand-magic-sparkles');
        toggle('onlyCustom', '只用自定义日常台词', 'fa-heart');

        const details = node('details', 'fp-details fp-advanced fb-editor');
        const title = node('summary');
        const inside = node('div', 'fp-advanced-body');
        const note = node('div', 'fp-note', '每行一句，最多 200 句，每句最多 24 个字符。建议写 2～8 个字，短句显示更漂亮。');
        const area = node('textarea', 'fb-lines');
        area.rows = 6;
        area.maxLength = 12000;
        area.placeholder = '兔兔\n喵～\n好饿好饿\n今天也喜欢你';
        area.value = settings.lines.join('\n');
        area.setAttribute('aria-label', '自定义气泡台词，每行一句');
        area.spellcheck = false;
        const status = node('div', 'fb-status');
        status.setAttribute('role', 'status');
        const footer = node('div', 'fo-footer fb-footer');
        const cancel = node('button', 'fo-cancel', '取消修改');
        const submit = node('button', 'fo-confirm', '保存台词');
        cancel.type = 'button';
        submit.type = 'button';
        footer.append(cancel, submit);
        inside.append(note, area, status, footer);
        details.append(title, inside);
        panel.body.appendChild(details);
        const help = node('div', 'fp-note', '点气泡可以立即换一句。自动更换间隔 15～30 秒。操作互动使用独立台词，关闭后就只说日常台词。所有设置仅保存在当前浏览器。');
        panel.body.appendChild(help);

        function syncControls() {
            for (const [key, control] of toggles) {
                control.setAttribute('aria-checked', String(settings[key]));
            }
            for (const control of controls) control.disabled = !settings.enabled;
            title.textContent = '自定义台词 · ' + settings.lines.length + ' 句';
        }

        function check() {
            const values = area.value.split(/\r?\n/).map(item => item.trim()).filter(Boolean);
            const lines = [...new Set(values)];
            const tooLong = lines.find(item => Array.from(item).length > 24);
            submit.disabled = Boolean(tooLong || lines.length > 200);
            status.textContent = tooLong
                ? '有台词超过 24 个字符，请缩短后保存'
                : lines.length > 200
                    ? '最多可保存 200 句台词'
                    : `${lines.length} / 200 句` + (values.length > lines.length ? ' · 重复台词会自动合并' : '');
            return lines;
        }

        area.addEventListener('input', check);
        cancel.addEventListener('click', () => {
            area.value = settings.lines.join('\n');
            check();
            area.blur();
            details.open = false;
        });
        submit.addEventListener('click', () => {
            if (disposed || !panel.overlay.isConnected) return;
            const lines = check();
            if (submit.disabled) return;
            if (!lines.length && settings.lines.length && !window.confirm('清空自定义台词并恢复内置日常台词？')) return;
            const value = { ...settings, lines, onlyCustom: settings.onlyCustom && lines.length > 0 };
            if (!save(value)) return;
            area.value = lines.join('\n');
            area.blur();
            details.open = false;
            special = false;
            pendingReply = '';
            previous = [];
            syncControls();
            check();
            if (settings.enabled && lines.length) {
                paint(pick(lines));
                refresh();
            } else refresh(true);
            notify(lines.length ? `已保存 ${lines.length} 句兔兔台词` : '已恢复内置日常台词');
        });
        details.addEventListener('toggle', () => {
            if (!details.open) return;
            requestAnimationFrame(() => {
                if (details.isConnected && details.open) details.scrollIntoView({ block: 'nearest' });
            });
        });
        syncControls();
        check();
    }

    bubble.addEventListener('click', next);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('storage', onStorage);
    if (typeof IntersectionObserver === 'function') {
        observer = new IntersectionObserver(entries => {
            if (disposed) return;
            const entry = entries[entries.length - 1];
            if (!entry) return;
            visible = entry.isIntersecting && entry.intersectionRatio > 0;
            refresh();
        }, { threshold: [0, .01] });
        observer.observe(row);
    }
    style.onload = () => {
        if (disposed) return;
        ready = true;
        refresh(true);
    };
    style.onerror = () => {
        if (!disposed) console.warn('[Folio] 兔兔气泡样式未能加载');
    };
    document.head.appendChild(style);
    button.setAttribute('aria-label', '自定义图标与兔兔气泡');

    return {
        settingsPanel,
        react,
        reset() {
            if (disposed) return;
            special = false;
            pendingReply = '';
            refresh(true);
        },
        dispose() {
            disposed = true;
            stop();
            animation?.cancel();
            observer?.disconnect();
            bubble.removeEventListener('click', next);
            document.removeEventListener('visibilitychange', onVisibility);
            window.removeEventListener('storage', onStorage);
            style.onload = null;
            style.onerror = null;
            style.remove();
            bubble.remove();
            row.classList.remove('fb-enabled');
        }
    };
}
