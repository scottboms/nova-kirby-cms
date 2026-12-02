const { parseDocument } = require("yaml");

const displayFields = new Set(["buttons", "filelist", "gap", "headline", "info", "line", "pagelist", "stats"]);
const identifier = /^[a-z_][a-z0-9_]*$/i;
const maxBlueprintSize = 512 * 1024;
const maxDepth = 32;

function isMap(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function merge(base, overrides, depth) {
    if (depth >= maxDepth) {
        return overrides;
    }
    const result = Object.assign(Array.isArray(base) ? [] : Object.create(null), base);
    for (const [key, value] of Object.entries(overrides)) {
        result[key] = (isMap(result[key]) && isMap(value)) ||
            (Array.isArray(result[key]) && Array.isArray(value))
            ? merge(result[key], value, depth + 1)
            : value;
    }
    return result;
}

function createReader(fs) {
    const cache = new Map();
    return function read(path) {
        let stamp;
        try {
            const stat = fs.stat(path);
            if (!stat?.isFile() || stat.size > maxBlueprintSize) {
                cache.delete(path);
                return null;
            }
            stamp = [stat.size, +stat.mtime, +stat.ctime].join(":");
            const cached = cache.get(path);
            if (cached?.stamp === stamp) {
                return cached.value;
            }
        } catch {
            cache.delete(path);
            return null;
        }

        let value = null;
        let file;
        try {
            file = fs.open(path, "r");
            const document = parseDocument(file.read(maxBlueprintSize) || "", { merge: true, logLevel: "silent" });
            if (document.errors.length === 0) {
                value = document.toJS({ maxAliasCount: 32 });
            }
        } catch {
            // A missing, unreadable or invalid blueprint cannot contribute fields.
        } finally {
            if (file) {
                file.close();
            }
        }
        if (cache.size >= 128) {
            cache.delete(cache.keys().next().value);
        }
        cache.set(path, { stamp, value });
        return value;
    };
}

function blueprintFields(read, target) {
    const names = new Set();
    const active = new Set();
    let definitions = new Map();
    let remainingReferences = 128;

    function withReference(reference, depth, visit) {
        if (depth >= maxDepth || remainingReferences <= 0 || active.has(reference)
            || !/^[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/i.test(reference)) {
            return;
        }
        remainingReferences--;
        active.add(reference);
        try {
            const props = read(reference + ".yml") ?? read(reference + ".yaml");
            return visit(props, depth + 1);
        } finally {
            active.delete(reference);
        }
    }

    function resolve(props, depth) {
        if (depth >= maxDepth) {
            return null;
        }
        if (typeof props === "string") {
            return withReference(props, depth, resolve);
        }
        if (!isMap(props)) {
            return null;
        }
        const { extends: extension, ...overrides } = props;
        let inherited = Object.create(null);
        for (const ref of Array.isArray(extension) ? extension : [extension]) {
            if (typeof ref === "string") {
                inherited = merge(withReference(ref, depth, resolve) || {}, inherited, depth);
            }
        }
        return merge(inherited, overrides, depth);
    }

    function collectFields(fields, depth) {
        if (depth >= maxDepth || (!isMap(fields) && !Array.isArray(fields))) {
            return;
        }
        for (const [key, entry] of Object.entries(fields)) {
            let name = key;
            let field = entry;
            if (Array.isArray(fields)) {
                name = typeof entry === "string" ? entry : entry?.name;
                if (typeof name === "string" && definitions.has(name.toLowerCase())) {
                    field = definitions.get(name.toLowerCase());
                }
            } else if (field === true && definitions.has(name.toLowerCase())) {
                field = definitions.get(name.toLowerCase());
            }
            if (typeof name !== "string" || field === false || field === undefined) {
                continue;
            }
            const props = field === true || field === null ? {} : resolve(field, depth);
            if (!props) {
                continue;
            }
            const type = props.type ?? name;
            if (type === "group") {
                collectFields(props.fields, depth + 1);
            } else if (!displayFields.has(type)) {
                names.add(name.toLowerCase());
            }
        }
    }

    function collectLayout(layout, depth) {
        const props = resolve(layout, depth);
        if (!props) {
            return;
        }
        collectFields(props.fields, depth + 1);
        for (const key of ["tabs", "columns"]) {
            const children = props[key];
            if (children && typeof children === "object") {
                for (const child of Object.values(children)) {
                    collectLayout(child, depth + 1);
                }
            }
        }
        if (isMap(props.sections)) {
            for (const [name, section] of Object.entries(props.sections)) {
                const sectionProps = resolve(section, depth + 1);
                if ((sectionProps?.type ?? name) === "fields") {
                    collectFields(sectionProps?.fields, depth + 1);
                }
            }
        }
    }

    const root = withReference(target, 0, resolve);
    if (root) {
        const hasLayout = ["tabs", "columns", "sections"].some(key => root[key] != null);
        if (hasLayout && isMap(root.fields)) {
            definitions = new Map(Object.entries(root.fields).map(([name, props]) => [name.toLowerCase(), props]));
            const { fields, ...layout } = root;
            collectLayout(layout, 0);
        } else {
            collectLayout(root, 0);
        }
    }
    return names;
}

function createCompletionSource(catalog, nova) {
    const read = createReader(nova.fs);
    const reserved = Object.fromEntries(["page", "site"].map(receiver => [
        receiver,
        new Set(catalog.sets["kirby.instance." + receiver].values.map(name => name.toLowerCase())),
    ]));

    return function suggest(document, line) {
        const match = /(?<![\w$>])\$(page|site)\s*->\s*([a-z0-9_-]*)$/i.exec(line);
        const workspace = nova.workspace.path;
        if (!match || !workspace || !document.path || !nova.workspace.contains(document.path)) {
            return [];
        }

        const receiver = match[1];
        if (receiver !== "page" && receiver !== "site") {
            return [];
        }
        let target = "site";
        if (receiver === "page") {
            const template = /^site\/templates\/([a-z0-9_-]+)\.php$/i.exec(nova.workspace.relativizePath(document.path));
            if (!template) {
                return [];
            }
            target = "pages/" + template[1];
        }
        const directory = workspace.replace(/\/+$/, "") + "/site/blueprints/";
        const prefix = match[2];
        const names = blueprintFields(path => read(directory + path), target);
        return [...names].sort().filter(name => name.startsWith(prefix.toLowerCase())).map(name => {
            const useContent = !identifier.test(name) || reserved[receiver].has(name);
            const quoted = name.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
            return { name, prefix, useContent, accessor: useContent ? "content()->get('" + quoted + "')" : name + "()" };
        });
    };
}

module.exports = { createCompletionSource };
