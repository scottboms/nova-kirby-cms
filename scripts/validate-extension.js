"use strict";

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const bundle = path.join(root, "KirbyBlueprints.novaextension");
const manifest = JSON.parse(fs.readFileSync(path.join(bundle, "extension.json"), "utf8"));
const required = [
  "Scripts/main.js",
  "Scripts/core.js",
  "Schemas/kirby4-blueprints.schema.json",
  "Schemas/kirby5-blueprints.schema.json",
  "extension.png",
  "extension@2x.png",
  "README.md",
  "CHANGELOG.md",
  "LICENSE",
  "THIRD_PARTY_NOTICES.md",
];

for (const relative of required) {
  if (!fs.existsSync(path.join(bundle, relative))) throw new Error("Missing bundle file: " + relative);
}

for (const version of ["4", "5"]) {
  const schemaPath = path.join(bundle, "Schemas", `kirby${version}-blueprints.schema.json`);
  const schema = JSON.parse(fs.readFileSync(schemaPath, "utf8"));
  if (!schema.$schema) throw new Error(`Kirby ${version} schema has no $schema declaration`);
}

if (manifest.main !== "main.js") throw new Error("Manifest main must reference Scripts/main.js");
if (manifest.entitlements.process || manifest.entitlements.requests) {
  throw new Error("The companion extension must not request process or network access");
}

const registrations = [];
const sandbox = {
  console,
  exports: {},
  module: { exports: {} },
  require(name) {
    if (name === "core.js") return require(path.join(bundle, "Scripts/core.js"));
    throw new Error("Unexpected Nova require: " + name);
  },
  nova: {
    commands: { register(name) { registrations.push(name); } },
  },
};
vm.runInNewContext(fs.readFileSync(path.join(bundle, "Scripts/main.js"), "utf8"), sandbox, {
  filename: "main.js",
});

for (const command of manifest.commands.extensions) {
  if (!registrations.includes(command.command)) {
    throw new Error("Manifest command is not registered: " + command.command);
  }
}

console.log(`Validated ${manifest.name} ${manifest.version} with ${registrations.length} commands.`);
