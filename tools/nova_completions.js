// The packager embeds the data from the XML catalog above this entry point.
exports.activate = function () {
    const rulesBySyntax = new Map();
    const blueprintFields = typeof KirbyBlueprints === "undefined"
        ? null
        : KirbyBlueprints.createCompletionSource(catalog, nova);
    for (const definition of catalog.providers) {
        const rule = {
            ...definition,
            expression: new RegExp(`(?:${definition.expression})$`),
            set: catalog.sets[definition.set],
        };
        for (const syntax of definition.syntaxes) {
            if (!rulesBySyntax.has(syntax)) {
                rulesBySyntax.set(syntax, []);
            }
            rulesBySyntax.get(syntax).push(rule);
        }
    }

    for (const [syntax, rules] of rulesBySyntax) {
        const projectFields = syntax !== "yaml" ? blueprintFields : null;
        const triggers = rules.map(rule => rule.trigger || "").join("") + (projectFields ? "-" : "");
        nova.subscriptions.add(nova.assistants.registerCompletionAssistant(syntax, {
            provideCompletionItems(editor, context) {
                const items = complete(editor, context, rules);
                if (projectFields && !context.selectors.some(scope => scope.matches("comment") || scope.matches("string"))) {
                    items.push(...completeBlueprintFields(editor, context, projectFields));
                }
                return items;
            },
        }, { triggerChars: new Charset(triggers) }));
    }
};

function completeBlueprintFields(editor, context, suggest) {
    const position = context.position;
    const target = editor.document;
    const next = target.getTextInRange(new Range(position, Math.min(position + 2, target.length)));
    const items = [];
    for (const { name, prefix, useContent, accessor } of suggest(target, context.line)) {
        if (useContent && next.startsWith("(") && next !== "()") {
            continue;
        }
        const item = new CompletionItem(useContent ? name + " (field)" : name, CompletionItemKind.Method);
        item.filterText = name;
        item.detail = useContent ? accessor : "Blueprint field";
        const end = useContent && next === "()" ? position + 2 : position;
        item.range = new Range(position - prefix.length, end);
        item.insertText = !useContent && next.startsWith("(") ? name : accessor;
        items.push(item);
    }
    return items;
}

function complete(editor, context, rules) {
    const items = [];
    const nextPosition = Math.min(context.position + 1, editor.document.length);
    const next = editor.document.getTextInRange(new Range(context.position, nextPosition));

    for (const rule of rules) {
        const match = rule.expression.exec(context.line);
        if (!match || context.selectors.some(scope =>
            rule.exclude.some(excluded => scope.matches(excluded)))) {
            continue;
        }

        const prefix = match[0];
        const range = new Range(context.position - prefix.length, context.position);
        const { symbol, values } = rule.set;
        const kind = {
            class: CompletionItemKind.Class,
            function: CompletionItemKind.Function,
            method: CompletionItemKind.Method,
        }[symbol] || CompletionItemKind.EnumMember;

        for (const value of values) {
            if (!value.startsWith(prefix)) {
                continue;
            }
            const item = new CompletionItem(value, kind);
            item.range = range;
            if ((symbol === "function" || symbol === "method") && next !== "(") {
                item.insertText = value + "($0)";
                item.insertTextFormat = InsertTextFormat.Snippet;
            }
            items.push(item);
        }
    }
    return items;
}
