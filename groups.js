const GROUP_KEY = 'ruru_folio_personal_v2';

export function readPersonal(name) {
    try {
        const data = JSON.parse(
            localStorage.getItem(GROUP_KEY) || '{}'
        );

        const key = 'preset:' + encodeURIComponent(name);

        return data?.[key] || {};
    } catch {
        return {};
    }
}

export function readEmbedded(settings, ids) {
    const pack = settings?.extensions?.ruruFolio;
    if (!pack || pack.schema !== 1 || !Array.isArray(pack.groups)) return null;

    const available = new Set(ids);
    const assigned = new Set();
    const seen = new Set();
    const groups = [];

    for (const item of pack.groups) {
        if (!item || typeof item.id !== 'string' || !item.id.trim() || seen.has(item.id) || typeof item.name !== 'string' || !item.name.trim() || !Array.isArray(item.members) || typeof item.enabled !== 'boolean' || typeof item.collapsed !== 'boolean') return null;
        seen.add(item.id);

        const members = new Set();
        for (const id of item.members) {
            if (typeof id !== 'string' || !id || members.has(id) || assigned.has(id)) return null;
            members.add(id);
            assigned.add(id);
        }

        const filtered = ids.filter(id => available.has(id) && members.has(id));
        const intentionalEmpty = item.keepEmpty === true && item.members.length === 0;
        if (!filtered.length && !intentionalEmpty) continue;

        groups.push({
            id: 'folio-share:' + item.id,
            name: item.name,
            ids: filtered,
            enabled: item.enabled,
            collapsed: item.collapsed,
            keepEmpty: item.keepEmpty === true,
            imported: true
        });
    }

    return groups;
}

export function readOriginal(settings, ids) {
    const extensions = settings?.extensions || {};

    const embedded = readEmbedded(settings, ids);
    if (embedded?.some(group => group.ids.length > 0)) return embedded;
    const emptyGroups = embedded?.filter(group => group.keepEmpty === true && !group.ids.length) || [];
    if (embedded !== null && extensions.ruruFolio?.groups?.length === 0 && extensions.ruruFolio?.emptyIntent === true) return embedded;

    const sources = [
        extensions.baibaiToolkit?.presetPromptGroups,
        extensions.presetPromptGroups,
        settings?.baibaiToolkit?.presetPromptGroups
    ];

    const groups = [];
    const seen = new Set();

    for (const source of sources) {
        if (!Array.isArray(source?.groups) || !source.prompts || typeof source.prompts !== 'object' || Array.isArray(source.prompts)) continue;
        const mapping = source.prompts;
        seen.clear();
        const ordered = source.groups.map((item, index) => ({ item, index })).sort((a, b) => {
            const first = Number.isFinite(a.item?.order) ? a.item.order : a.index;
            const second = Number.isFinite(b.item?.order) ? b.item.order : b.index;
            return first - second || a.index - b.index;
        });

        for (const { item } of ordered) {
            if (!item?.id) continue;

            const id = String(item.id);

            if (seen.has(id)) continue;

            seen.add(id);

            const members = ids.filter(promptId =>
                String(
                    mapping[promptId]?.groupId ?? ''
                ) === id
            );

            if (!members.length) continue;

            groups.push({
                id: 'original:' + id,
                name: String(
                    item.name || '未命名分组'
                ),
                ids: members,
                enabled: item.enabled !== false,
                collapsed: Boolean(item.collapsed),
                imported: true
            });
        }
        if (groups.length) return [...groups, ...emptyGroups];
    }

    seen.clear();

    const compat = extensions.entryGrouping;

    const entries = Array.isArray(compat)
        ? compat
        : [
            compat?.groups,
            compat?.entries,
            compat?.entryGroups,
            compat?.items
        ].find(Array.isArray) || [];

    const assigned = new Set();

    for (const [index, item] of entries.entries()) {
        if (!item || typeof item !== 'object') continue;

        let members = [];

        if (Array.isArray(item.memberIdentifiers)) {
            const values = new Set(
                item.memberIdentifiers.map(String)
            );

            members = ids.filter(id => values.has(id));

        } else {
            const start = ids.indexOf(
                String(item.startIdentifier || '')
            );

            const end = ids.indexOf(
                String(item.endIdentifier || '')
            );

            if (start < 0 || end < 0) continue;

            const exclusive =
                String(item.mode || '').toLowerCase()
                    === 'exclusive';

            const from =
                Math.min(start, end) + Number(exclusive);

            const to =
                Math.max(start, end) - Number(exclusive);

            if (from <= to) {
                members = ids.slice(from, to + 1);
            }
        }

        members = members.filter(
            id => !assigned.has(id)
        );

        if (!members.length) continue;

        const id = 'compat:' + String(
            item.id || index + '-' + members[0]
        );

        if (seen.has(id)) continue;

        seen.add(id);

        members.forEach(id => assigned.add(id));

        groups.push({
            id,
            name: String(item.name || '未命名分组'),
            ids: members,
            enabled: true,
            collapsed: true,
            imported: true
        });
    }

    return [...groups, ...emptyGroups];
}

export function retainPersonalGroups(record, model, movingIds, targetId = null) {
    if (!Array.isArray(record.custom) || !model?.groups) return;
    const moving = new Set(movingIds);
    if (!moving.size) return;
    const affected = new Set();
    for (const group of model.groups) {
        if (group.imported || group.id === targetId || !group.children.length) continue;
        if (group.children.every(child => moving.has(child.id))) affected.add(group.id);
    }
    if (!affected.size) return;
    record.custom = record.custom.map(group => affected.has(group?.id)
        ? { ...group, keepEmpty: true }
        : group);
}

export function buildModel(settings, prompts, preset, personalOverride = undefined) {
    const ids = prompts.map(item => item.id);

    if (
        ids.some(id => !id) ||
        new Set(ids).size !== ids.length
    ) {
        throw new Error('条目标识存在重复或缺失');
    }

    const personal = personalOverride === undefined
        ? readPersonal(preset)
        : personalOverride;

    const original = readOriginal(settings, ids);

    const removed = new Set(
        Array.isArray(personal.removed)
            ? personal.removed
            : []
    );

    const groups = new Map();
    const owners = new Map();

    for (const group of original) {
        if (removed.has(group.id)) continue;

        groups.set(group.id, {
            id: group.id,
            name: group.name,
            enabled: group.enabled,
            collapsed: group.collapsed,
            keepEmpty: group.keepEmpty === true,
            imported: true,
            children: []
        });

        for (const id of group.ids) {
            owners.set(id, group.id);
        }
    }

    const custom = Array.isArray(personal.custom)
        ? personal.custom
        : [];

    for (const group of custom) {
        if (
            !group?.id ||
            groups.has(group.id) ||
            removed.has(group.id)
        ) continue;

        groups.set(group.id, {
            id: group.id,
            name: String(group.name || '未命名分组'),
            enabled: group.enabled !== false,
            collapsed: group.collapsed === true,
            keepEmpty: group.keepEmpty === true,
            imported: false,
            children: []
        });
    }

    for (const group of groups.values()) {
        const key = 'g:' + group.id;

        const name = personal.names?.[key];

        if (typeof name === 'string' && name.trim()) {
            group.name = name;
        }

        const collapsed = personal.folded?.[key];

        if (typeof collapsed === 'boolean') {
            group.collapsed = collapsed;
        }
    }

    const assignments = personal.assignments || {};

    for (const id of ids) {
        const key = 'p:' + id;

        if (!Object.prototype.hasOwnProperty.call(
            assignments,
            key
        )) continue;

        const next = assignments[key];

        if (next && groups.has(next)) {
            owners.set(id, next);
        } else {
            owners.delete(id);
        }
    }

    const items = [];
    const displayed = new Set();

    for (const prompt of prompts) {
        const group = groups.get(
            owners.get(prompt.id)
        );

        if (!group) {
            items.push({
                type: 'prompt',
                prompt
            });

            continue;
        }

        if (!displayed.has(group.id)) {
            displayed.add(group.id);

            items.push({
                type: 'group',
                group
            });
        }

        group.children.push(prompt);
    }

    for (const group of groups.values()) {
        if (displayed.has(group.id) || group.children.length || !group.keepEmpty) continue;
        displayed.add(group.id);
        items.push({ type: 'group', group });
    }

    const visibleGroups = [...groups.values()]
        .filter(group => group.children.length > 0 || group.keepEmpty === true);

    if (displayed.size !== visibleGroups.length) {
        throw new Error('分组显示数量校验未通过');
    }

    const displayedIds = items.flatMap(item =>
        item.type === 'group'
            ? item.group.children.map(child => child.id)
            : [item.prompt.id]
    );

    if (
        displayedIds.length !== ids.length ||
        new Set(displayedIds).size !== ids.length
    ) {
        throw new Error('分组成员校验未通过');
    }

    return {
        preset,
        items,
        groups: visibleGroups,
        promptCount: ids.length,
        assignedCount: visibleGroups.reduce(
            (sum, group) => sum + group.children.length,
            0
        ),
        independentCount: items.filter(
            item => item.type === 'prompt'
        ).length
    };
}
