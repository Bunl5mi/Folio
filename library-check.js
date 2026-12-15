function shape(value) {
    if (value === null) return 'null';

    if (Array.isArray(value)) {
        return {
            type: 'array',
            length: value.length
        };
    }

    if (typeof value === 'object') {
        return Object.fromEntries(
            Object.keys(value).map(key => [
                key,
                Array.isArray(value[key])
                    ? 'array'
                    : typeof value[key]
            ])
        );
    }

    return typeof value;
}

function methodSource(pm, name) {
    let target = pm;

    while (target && target !== Object.prototype) {
        const descriptor =
            Object.getOwnPropertyDescriptor(
                target,
                name
            );

        if (
            descriptor &&
            typeof descriptor.value === 'function'
        ) {
            return Function.prototype.toString.call(
                descriptor.value
            );
        }

        target = Object.getPrototypeOf(target);
    }

    return null;
}

export function inspectLibraryManager(pm) {
    if (!pm?.serviceSettings) {
        throw new Error('请先打开预设条目页面');
    }

    const settings = pm.serviceSettings;

    const character = pm.activeCharacter;

    if (character == null) {
        throw new Error('原生管理器尚未就绪');
    }

    const order =
        pm.getPromptOrderForCharacter(character);

    if (!Array.isArray(order)) {
        throw new Error('未找到当前预设排列');
    }

    const prompts = settings.prompts;

    const methods = new Set();

    let target = pm;

    while (target && target !== Object.prototype) {
        for (const name of
            Object.getOwnPropertyNames(target)) {
            const descriptor =
                Object.getOwnPropertyDescriptor(
                    target,
                    name
                );

            if (
                typeof descriptor?.value === 'function' &&
                /prompt|order|save|render/i.test(name)
            ) {
                methods.add(name);
            }
        }

        target = Object.getPrototypeOf(target);
    }

    const relevant = [...methods].filter(name =>
        /addprompt|createprompt|newprompt|insertprompt|appendprompt|add.*order|saveprompt|updateprompt|saveservicesettings|getpromptbyid|getpromptorderforcharacter|setpromptorderforcharacter/i
            .test(name)
    );

    const sources = {};

    for (const name of relevant) {
        const source = methodSource(pm, name);

        if (source) {
            sources[name] = source;
        }
    }

    const samples = [];

    if (Array.isArray(prompts)) {
        const normal = prompts.find(item =>
            item &&
            !item.marker &&
            !item.system_prompt &&
            typeof item.content === 'string'
        );

        const system = prompts.find(item =>
            item?.system_prompt &&
            !item.marker
        );

        const marker = prompts.find(
            item => item?.marker
        );

        if (normal) {
            samples.push({
                kind: '普通提示词',
                fields: shape(normal),
                managerReturnsOriginal:
                    pm.getPromptById(
                        normal.identifier
                    ) === normal,
                parameters: {
                    role: normal.role,
                    injection_position:
                        normal.injection_position,
                    injection_depth:
                        normal.injection_depth,
                    injection_order:
                        normal.injection_order,
                    system_prompt:
                        normal.system_prompt,
                    marker: normal.marker,
                    forbid_overrides:
                        normal.forbid_overrides
                }
            });
        }

        if (system) {
            samples.push({
                kind: '系统提示词',
                fields: shape(system)
            });
        }

        if (marker) {
            samples.push({
                kind: '动态标记',
                fields: shape(marker)
            });
        }
    }

    const slots = Array.isArray(
        settings.prompt_order
    )
        ? settings.prompt_order.filter(item =>
            String(item.character_id) ===
            String(character.id)
        )
        : [];

    const report = {
        storage: {
            promptsIsArray: Array.isArray(prompts),

            promptsCount: Array.isArray(prompts)
                ? prompts.length
                : null,

            promptsFrozen: Array.isArray(prompts)
                ? Object.isFrozen(prompts)
                : null,

            orderLength: order.length,

            orderEntry: shape(order[0]),

            orderFrozen: Object.isFrozen(order),

            matchingOrderSlots: slots.length,

            orderSameReference:
                slots.length === 1 &&
                slots[0].order === order
        },

        samples,

        methods: [...methods].sort(),

        sources
    };

    const sections = [
        'Folio 收藏库接口检测',
        '',
        '【数据结构】',
        JSON.stringify(
            report.storage,
            null,
            2
        ),
        '',
        '【提示词字段】',
        JSON.stringify(
            report.samples,
            null,
            2
        ),
        '',
        '【相关方法】',
        report.methods.join('\n'),
        '',
        '【相关方法定义】'
    ];

    for (const [name, source] of
        Object.entries(report.sources)) {
        sections.push(
            '',
            '--- ' + name + ' ---',
            source
        );
    }

    return sections.join('\n');
}
