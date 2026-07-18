"use strict";

const core = require("core.js");

const CONFIGURE_COMMAND = "com.scottboms.kirby-blueprints.configure";
const REMOVE_COMMAND = "com.scottboms.kirby-blueprints.remove";

function exists(path) {
  return Boolean(nova.fs.stat(path));
}

function readText(path) {
  if (!exists(path)) return null;
  const file = nova.fs.open(path, "r");
  try {
    return file.read() || "";
  } finally {
    file.close();
  }
}

function writeText(path, contents) {
  const file = nova.fs.open(path, "w");
  try {
    file.write(contents);
  } finally {
    file.close();
  }
}

function ensureDirectory(path) {
  if (!exists(path)) nova.fs.mkdir(path);
}

function chooseVersion(workspace) {
  return new Promise((resolve) => {
    workspace.showChoicePalette(
      ["Kirby 5", "Kirby 4"],
      { placeholder: "Could not detect getkirby/cms; choose a version" },
      (choice) => resolve(choice === "Kirby 4" ? "4" : choice === "Kirby 5" ? "5" : null),
    );
  });
}

async function resolveVersion(workspace) {
  const preference = workspace.config.get("kirby-blueprints.version", "string") || "auto";
  if (preference === "4" || preference === "5") return preference;

  const kirbyComposer = readText(nova.path.join(workspace.path, "kirby", "composer.json"));
  const lock = readText(nova.path.join(workspace.path, "composer.lock"));
  const composer = readText(nova.path.join(workspace.path, "composer.json"));
  const detected = core.detectKirbyVersion(kirbyComposer, lock, composer);
  return detected || chooseVersion(workspace);
}

function copyBundledSchema(workspace, version) {
  const novaDirectory = nova.path.join(workspace.path, ".nova");
  const targetDirectory = nova.path.join(workspace.path, core.PROJECT_SCHEMA_DIRECTORY);
  ensureDirectory(novaDirectory);
  ensureDirectory(targetDirectory);

  const filename = core.schemaFilename(version);
  const source = nova.path.join(nova.extension.path, "Schemas", filename);
  const target = nova.path.join(targetDirectory, filename);
  const contents = readText(source);
  if (contents === null) throw new Error("Bundled schema is missing: " + filename);
  writeText(target, contents);
}

async function updateConfiguration(workspace, transform) {
  const novaDirectory = nova.path.join(workspace.path, ".nova");
  const configurationPath = nova.path.join(novaDirectory, "Configuration.json");
  ensureDirectory(novaDirectory);

  if (!exists(configurationPath)) writeText(configurationPath, "{}\n");
  const editor = await workspace.openFile(configurationPath);
  if (!editor) throw new Error("Could not open .nova/Configuration.json");

  const contents = editor.document.getTextInRange(new Range(0, editor.document.length));
  const configuration = core.parseJson(contents, ".nova/Configuration.json");
  const updated = core.formatConfiguration(transform(configuration));

  await editor.edit((edit) => {
    edit.replace(new Range(0, editor.document.length), updated);
  });
}

async function configure(workspace) {
  if (!workspace.path) {
    workspace.showErrorMessage("Open a local Kirby project before configuring blueprint support.");
    return;
  }

  const version = await resolveVersion(workspace);
  if (!version) return;

  const root = workspace.config.get("kirby-blueprints.root", "string") || core.DEFAULT_BLUEPRINT_ROOT;
  const normalizedRoot = core.normalizeBlueprintRoot(root);
  copyBundledSchema(workspace, version);
  await updateConfiguration(workspace, (configuration) =>
    core.mergeConfiguration(configuration, version, normalizedRoot),
  );

  workspace.showInformativeMessage(
    "Kirby " + version + " blueprint support is configured for " + normalizedRoot + ".",
  );
}

async function remove(workspace) {
  if (!workspace.path) {
    workspace.showErrorMessage("Open a local project before removing blueprint support.");
    return;
  }

  await updateConfiguration(workspace, core.removeConfiguration);
  workspace.showInformativeMessage(
    "Kirby blueprint schema mappings were removed. Copied schema files were left in .nova/kirby-blueprints.",
  );
}

function reportError(workspace, error) {
  console.error(error && error.stack ? error.stack : error);
  workspace.showErrorMessage(error && error.message ? error.message : String(error));
}

nova.commands.register(CONFIGURE_COMMAND, (workspace) =>
  configure(workspace).catch((error) => reportError(workspace, error)),
);

nova.commands.register(REMOVE_COMMAND, (workspace) =>
  remove(workspace).catch((error) => reportError(workspace, error)),
);

exports.activate = function () {};
exports.deactivate = function () {};
