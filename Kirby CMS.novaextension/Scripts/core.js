"use strict";

const DEFAULT_BLUEPRINT_ROOT = "site/blueprints";
const SUPPORTED_VERSIONS = ["4", "5"];
const PROJECT_SCHEMA_DIRECTORY = ".nova/kirby-blueprints";
const UPSTREAM_SCHEMA_URLS = [
  "https://raw.githubusercontent.com/bnomei/kirby-schema/refs/heads/main/kirby4-blueprints.schema.json",
  "https://raw.githubusercontent.com/bnomei/kirby-schema/refs/heads/main/kirby5-blueprints.schema.json",
];

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseJson(text, label) {
  if (!text || !text.trim()) return {};

  try {
    const value = JSON.parse(text);
    if (!isPlainObject(value)) {
      throw new Error((label || "JSON") + " must contain an object at its root");
    }
    return value;
  } catch (error) {
    if (error && /must contain an object/.test(error.message)) throw error;
    throw new Error((label || "JSON") + " contains invalid JSON: " + error.message);
  }
}

function normalizeBlueprintRoot(value) {
  const root = String(value || DEFAULT_BLUEPRINT_ROOT)
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/\/+$/, "");

  if (!root || root.startsWith("/") || /(^|\/)\.\.(\/|$)/.test(root)) {
    throw new Error("Blueprint Directory must be a path inside the project");
  }

  return root;
}

function majorFromVersion(value) {
  if (typeof value !== "string") return null;
  const match = value.match(/(?:^|[^0-9])([45])(?:\.[0-9xX*]+)?/);
  return match ? match[1] : null;
}

function packageVersion(packages) {
  if (!Array.isArray(packages)) return null;
  const kirby = packages.find((item) => item && item.name === "getkirby/cms");
  return kirby ? majorFromVersion(kirby.version) : null;
}

function detectKirbyVersion(kirbyComposerText, lockText, composerText) {
  if (kirbyComposerText && kirbyComposerText.trim()) {
    const kirbyComposer = parseJson(kirbyComposerText, "kirby/composer.json");
    if (kirbyComposer.name === "getkirby/cms") {
      const detected = majorFromVersion(kirbyComposer.version);
      if (detected) return detected;
    }
  }

  if (lockText && lockText.trim()) {
    const lock = parseJson(lockText, "composer.lock");
    const detected = packageVersion(lock.packages) || packageVersion(lock["packages-dev"]);
    if (detected) return detected;
  }

  if (composerText && composerText.trim()) {
    const composer = parseJson(composerText, "composer.json");
    const requirements = Object.assign({}, composer.require || {}, composer["require-dev"] || {});
    return majorFromVersion(requirements["getkirby/cms"]);
  }

  return null;
}

function assertSupportedVersion(version) {
  const normalized = String(version);
  if (!SUPPORTED_VERSIONS.includes(normalized)) {
    throw new Error("Kirby version must be 4 or 5");
  }
  return normalized;
}

function schemaFilename(version) {
  return "kirby" + assertSupportedVersion(version) + "-blueprints.schema.json";
}

function projectSchemaPath(version) {
  return PROJECT_SCHEMA_DIRECTORY + "/" + schemaFilename(version);
}

function blueprintPatterns(root) {
  const normalized = normalizeBlueprintRoot(root);
  return [normalized + "/**/*.yml", normalized + "/**/*.yaml"];
}

function isManagedSchemaKey(key) {
  if (UPSTREAM_SCHEMA_URLS.includes(key)) return true;
  return /(?:^|\/)\.nova\/kirby-blueprints\/kirby[45]-blueprints\.schema\.json$/.test(key);
}

function schemaMapFrom(configuration) {
  const value = configuration["yaml.schemas"];
  if (value === undefined) return {};
  if (!isPlainObject(value)) {
    throw new Error('The existing "yaml.schemas" setting must be a JSON object');
  }
  return Object.assign({}, value);
}

function withoutManagedSchemas(schemaMap) {
  const result = {};
  Object.keys(schemaMap).forEach((key) => {
    if (!isManagedSchemaKey(key)) result[key] = schemaMap[key];
  });
  return result;
}

function mergeConfiguration(configuration, version, root) {
  if (!isPlainObject(configuration)) {
    throw new Error("Nova configuration must be a JSON object");
  }

  const result = Object.assign({}, configuration);
  const schemas = withoutManagedSchemas(schemaMapFrom(configuration));
  schemas[projectSchemaPath(version)] = blueprintPatterns(root);
  result["yaml.schemas"] = schemas;
  return result;
}

function removeConfiguration(configuration) {
  if (!isPlainObject(configuration)) {
    throw new Error("Nova configuration must be a JSON object");
  }

  const result = Object.assign({}, configuration);
  const schemas = withoutManagedSchemas(schemaMapFrom(configuration));
  if (Object.keys(schemas).length) result["yaml.schemas"] = schemas;
  else delete result["yaml.schemas"];
  return result;
}

function formatConfiguration(configuration) {
  return JSON.stringify(configuration, null, 2) + "\n";
}

module.exports = {
  DEFAULT_BLUEPRINT_ROOT,
  PROJECT_SCHEMA_DIRECTORY,
  SUPPORTED_VERSIONS,
  blueprintPatterns,
  detectKirbyVersion,
  formatConfiguration,
  isManagedSchemaKey,
  majorFromVersion,
  mergeConfiguration,
  normalizeBlueprintRoot,
  parseJson,
  projectSchemaPath,
  removeConfiguration,
  schemaFilename,
};
