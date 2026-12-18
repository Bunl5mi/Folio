const DATABASE = 'ruru_folio_memory_v1';
const STORE = 'snapshots';

function database() {
    return new Promise((resolve, reject) => {
        if (!window.indexedDB) {
            reject(new Error('当前浏览器不支持记忆库'));
            return;
        }
        const request = indexedDB.open(DATABASE, 1);
        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains(STORE)) {
                db.createObjectStore(STORE, { keyPath: 'preset' });
            }
        };
        request.onsuccess = () => {
            const db = request.result;
            db.onversionchange = () => db.close();
            resolve(db);
        };
        request.onerror = () => reject(request.error || new Error('打开记忆库失败'));
        request.onblocked = () => reject(new Error('记忆库正在被其他页面占用'));
    });
}

async function execute(mode, callback) {
    const db = await database();
    try {
        return await new Promise((resolve, reject) => {
            const transaction = db.transaction(STORE, mode);
            const store = transaction.objectStore(STORE);
            let output;
            let failure = null;
            transaction.oncomplete = () => resolve(output);
            transaction.onabort = () => reject(failure || transaction.error || new Error('记忆库操作失败'));
            transaction.onerror = () => {};
            try {
                callback(store, value => { output = value; }, error => {
                    failure = error;
                    transaction.abort();
                });
            } catch (error) {
                failure = error;
                transaction.abort();
            }
        });
    } finally {
        db.close();
    }
}

export function listMemories() {
    return execute('readonly', (store, done) => {
        const result = [];
        const request = store.openCursor();
        request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor) {
                done(result.sort((a, b) => b.time - a.time));
                return;
            }
            const item = cursor.value;
            result.push({
                preset: item.preset,
                time: item.time,
                token: item.token,
                groups: item.groups?.length || 0,
                prompts: item.prompts?.length || 0
            });
            cursor.continue();
        };
    });
}

export function getMemory(preset) {
    return execute('readonly', (store, done) => {
        const request = store.get(preset);
        request.onsuccess = () => done(request.result || null);
    });
}

export function putMemory(item, expected, valid) {
    return execute('readwrite', (store, done, fail) => {
        const request = store.get(item.preset);
        request.onsuccess = () => {
            try {
                const previous = request.result;
                if (expected !== undefined && (previous?.token || null) !== expected) {
                    throw new Error('历史记忆已经变化，请重新打开');
                }
                if (valid && !valid()) throw new Error('预设已经变化，取消保存');
                store.put(item);
                done(true);
            } catch (error) {
                fail(error);
            }
        };
    });
}

export function removeMemory(preset, expected) {
    return execute('readwrite', (store, done, fail) => {
        const request = store.get(preset);
        request.onsuccess = () => {
            if (!request.result || request.result.token !== expected) {
                fail(new Error('历史记忆已经变化，请重新打开'));
                return;
            }
            store.delete(preset);
            done(true);
        };
    });
}
