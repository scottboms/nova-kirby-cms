// The packager embeds the data from the XML catalog above this entry point.
exports.activate = function () {
    const rulesBySyntax = new Map();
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
        const triggers = rules.map(rule => rule.trigger || "").join("");
        nova.subscriptions.add(nova.assistants.registerCompletionAssistant(syntax, {
            provideCompletionItems(editor, context) {
                return complete(editor, context, rules);
            },
        }, { triggerChars: new Charset(triggers) }));
    }
};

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
