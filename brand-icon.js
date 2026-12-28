import { openSheet } from './sheet.js';

const KEY = 'ruru_folio_brand_icon_v1';
const TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

function readImage(file) {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const image = new Image();
        image.onload = () => {
            URL.revokeObjectURL(url);
            resolve(image);
        };
        image.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error('图片无法读取，请选择 PNG、WebP 或 JPEG'));
        };
        image.src = url;
    });
}

async function prepareImage(file) {
    if (!TYPES.has(file.type)) throw new Error('请选择 PNG、WebP 或 JPEG 图片');
    if (!file.size || file.size > 15 * 1024 * 1024) throw new Error('请选择不超过 15MB 的图片');
    const image = await readImage(file);
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    if (!width || !height) throw new Error('图片尺寸异常');
    const ratio = Math.min(1, 256 / width, 256 / height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('当前浏览器无法处理图片');
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const result = canvas.toDataURL('image/png');
    canvas.width = 1;
    canvas.height = 1;
    if (!result.startsWith('data:image/png;base64,') || result.length > 500000) throw new Error('图标处理失败，请换一张图片');
    return result;
}

export function createBrandIcon({ host, button, notify, isBusy, getBubble, bubbleReact }) {
    let disposed = false;
    let serial = 0;
    let sheet = null;
    let current = '';
    const picture = button.querySelector('img');
    const fallback = button.querySelector('svg');

    function paint(value) {
        current = typeof value === 'string' && value.startsWith('data:image/png;base64,') && value.length <= 500000 ? value : '';
        if (current) picture.src = current;
        else picture.removeAttribute('src');
        picture.hidden = !current;
        fallback.hidden = Boolean(current);
        fallback.style.display = current ? 'none' : '';
        button.classList.toggle('folio-has-picture', Boolean(current));
        button.title = '自定义图标与兔兔气泡';
    }

    function load() {
        try { paint(localStorage.getItem(KEY)); }
        catch { paint(''); }
    }

    function close() {
        serial++;
        sheet?.close();
        sheet = null;
    }

    function open(event) {
        event.preventDefault();
        event.stopPropagation();
        if (disposed || isBusy()) return;
        close();
        const ticket = ++serial;
        const panel = openSheet({
            host,
            title: '图标与气泡',
            subtitle: '仅保存在这台设备',
            onClose() {
                if (sheet === panel) {
                    sheet = null;
                    serial++;
                }
            }
        });
        sheet = panel;
        const preview = document.createElement('div');
        preview.className = 'folio-icon-preview';
        if (current) {
            const image = document.createElement('img');
            image.src = current;
            image.alt = '当前图标';
            preview.appendChild(image);
        } else {
            const svg = fallback.cloneNode(true);
            svg.removeAttribute('hidden');
            svg.style.display = '';
            preview.appendChild(svg);
        }
        panel.body.appendChild(preview);
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/png,image/webp,image/jpeg,.png,.webp,.jpg,.jpeg';
        input.hidden = true;
        panel.body.appendChild(input);
        const section = panel.section();
        const choose = panel.item(section, current ? '从相册更换图片' : '从相册选择图片', 'fa-image', () => {
            input.value = '';
            input.click();
        }, { arrow: true });
        panel.item(section, '恢复默认图标', 'fa-rotate-left', () => {
            if (disposed || ticket !== serial) return;
            try {
                localStorage.removeItem(KEY);
                paint('');
                close();
                notify('已恢复默认图标');
            } catch { notify('图标恢复失败，请检查浏览器储存'); }
        }, { disabled: !current });
        const note = document.createElement('div');
        note.className = 'fp-note';
        note.textContent = '支持透明 PNG、WebP 和 JPEG。图片完整显示，不裁切、不上传，也不会随预设导出。';
        panel.body.appendChild(note);
        const companion = getBubble?.();
        if (companion) {
            try {
                companion.settingsPanel(panel);
            } catch (error) {
                console.warn('[Folio] 气泡设置暂不可用', error);
            }
        }
        input.addEventListener('change', async () => {
            const file = input.files?.[0];
            if (!file || disposed || ticket !== serial) return;
            choose.disabled = true;
            try {
                const value = await prepareImage(file);
                if (disposed || ticket !== serial || !panel.overlay.isConnected) return;
                localStorage.setItem(KEY, value);
                paint(value);
                close();
                bubbleReact?.('picture');
                notify('图标已更新');
            } catch (error) {
                if (!disposed && ticket === serial) notify(error?.name === 'QuotaExceededError' ? '本机储存空间不足，原图标仍保留' : error.message);
            } finally {
                if (choose.isConnected) choose.disabled = false;
            }
        });
    }

    function onStorage(event) {
        if (event.key === KEY || event.key === null) load();
    }

    function onError() {
        picture.hidden = true;
        fallback.hidden = false;
        fallback.style.display = '';
    }

    picture.addEventListener('error', onError);
    button.addEventListener('click', open);
    window.addEventListener('storage', onStorage);
    load();
    return {
        close,
        dispose() {
            disposed = true;
            close();
            picture.removeEventListener('error', onError);
            button.removeEventListener('click', open);
            window.removeEventListener('storage', onStorage);
        }
    };
}
