const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createCompletionSource } = require("./blueprint_completions");

const root = "/project";
const article = { path: root + "/site/templates/article.php" };
const snippet = { path: root + "/site/snippets/article.php" };
const catalog = {
    sets: {
        "kirby.instance.page": { values: ["image", "title"] },
        "kirby.instance.site": { values: ["title"] },
    },
};

function fixture(sources) {
    const files = new Map(Object.entries(sources).map(([key, text]) => [
        root + "/site/blueprints/" + key, { text, revision: 1 },
    ]));
    const fs = {
        stat(path) {
            const entry = files.get(path);
            return entry && { size: entry.text.length, mtime: entry.revision, isFile: () => true };
        },
        open(path, mode) {
            assert.equal(mode, "r");
            assert(path.startsWith(root + "/site/blueprints/"));
            return { read: () => files.get(path).text, close() {} };
        },
    };
    const workspace = {
        path: root,
        contains: path => path.startsWith(root + "/"),
        relativizePath: path => path.slice(root.length + 1),
    };
    return { files, suggest: createCompletionSource(catalog, { fs, workspace }) };
}

test("scopes page names to matching templates and site names to the workspace", () => {
    const { suggest } = fixture({
        "pages/article.yml": "fields: {summary: {type: text}}",
        "pages/other.yml": "fields: {other: {type: text}}",
        "site.yaml": "fields: {tagline: {type: text}}",
    });
    assert.deepEqual(suggest(article, "$page->sum").map(item => item.accessor), ["summary()"]);
    assert.deepEqual(suggest(article, "$page->oth"), []);
    assert.deepEqual(suggest(snippet, "$page->"), []);
    assert.deepEqual(suggest(snippet, "$site->tag").map(item => item.accessor), ["tagline()"]);
    assert.deepEqual(suggest({ path: "/another/site/templates/article.php" }, "$site->"), []);
});

test("supports layout, tab, group and field reuse without suggesting nested or removed fields", () => {
    const { suggest } = fixture({
        "pages/article.yml": [
            "extends: [layouts/main, layouts/extra]",
            "tabs:",
            "  content:",
            "    fields:",
            "      suppressed: false",
            "      summary: {extends: fields/summary}",
            "      meta: fields/meta",
            "      sidebar: {type: pagelist}",
            "      broken: fields/missing",
            "  seo: tabs/seo",
        ].join("\n"),
        "layouts/main.yml": "tabs: {content: {fields: {inherited: {type: text}, suppressed: {type: text}}}}",
        "layouts/extra.yml": "tabs: {extra: {fields: {extra: {type: text}}}}",
        "fields/summary.yml": "type: textarea",
        "fields/meta.yml": "type: group\nfields: {authorBio: {type: text}, dishes: {type: structure, fields: {dish: {type: text}}}}",
        "tabs/seo.yml": "columns: [{fields: {seoTitle: {type: text}}}]",
    });
    assert.deepEqual(suggest(article, "$page->").map(item => item.name), [
        "authorbio", "dishes", "extra", "inherited", "seotitle", "summary",
    ]);
});

test("uses content lookup for a collision or a key that cannot be a PHP method", () => {
    const { suggest } = fixture({
        "pages/article.yml": "fields: {Image: {type: text}, my-field: {type: text}}",
        "site.yml": "fields: {title: {type: text}}",
    });
    assert.equal(suggest(article, "$page->im")[0].accessor, "content()->get('image')");
    assert.equal(suggest(article, "$page->my-")[0].accessor, "content()->get('my-field')");
    assert.equal(suggest(article, "$site->tit")[0].accessor, "content()->get('title')");
});

test("reads named root fields, tolerates cycles, and refreshes saved changes", () => {
    const { files, suggest } = fixture({
        "pages/article.yml": [
            "extends: layouts/loop",
            "fields: {summary: {type: text}, unused: {type: text}}",
            "columns: [{fields: [summary]}]",
        ].join("\n"),
        "layouts/loop.yml": "extends: pages/article",
    });
    assert.deepEqual(suggest(article, "$page->").map(item => item.name), ["summary"]);
    const page = root + "/site/blueprints/pages/article.yml";
    files.set(page, { text: "fields: {newfield: {type: text}}", revision: 2 });
    assert.deepEqual(suggest(article, "$page->").map(item => item.name), ["newfield"]);
    files.set(page, { text: "fields: [", revision: 3 });
    assert.deepEqual(suggest(article, "$page->"), []);
});
