"use strict";

const fs = require("node:fs");
const path = require("node:path");

const bundle = path.resolve(__dirname, "..", "KirbyBlueprints.novaextension");
const OVERLAY_PREFIX = "Kirby Blueprints Nova plugin fallback:";

function pluginFallback(kind, knownTypes) {
  return {
    $comment: `${OVERLAY_PREFIX} unknown ${kind} types`,
    type: "object",
    required: ["type"],
    properties: {
      type: {
        type: "string",
        not: { enum: knownTypes.slice().sort() },
      },
    },
    additionalProperties: true,
  };
}

function withoutPreviousOverlay(variants) {
  return variants.filter(
    (variant) =>
      !variant ||
      typeof variant.$comment !== "string" ||
      !variant.$comment.startsWith(OVERLAY_PREFIX),
  );
}

function applyOverlay(schema, version) {
  const sectionRule = schema.$defs.wrappers.sections.patternProperties[".*"];
  const sectionKeyword = Array.isArray(sectionRule.anyOf) ? "anyOf" : "oneOf";
  sectionRule[sectionKeyword] = withoutPreviousOverlay(sectionRule[sectionKeyword]).concat(
    pluginFallback("section", Object.keys(schema.$defs.sections)),
  );

  const fieldVariants =
    version === "5"
      ? schema.$defs.wrapperField.anyOf
      : schema.$defs.wrappers.fields.patternProperties[".*"].anyOf;
  const patchedFields = withoutPreviousOverlay(fieldVariants).concat(
    pluginFallback("field", Object.keys(schema.$defs.fields)),
  );

  if (version === "5") schema.$defs.wrapperField.anyOf = patchedFields;
  else schema.$defs.wrappers.fields.patternProperties[".*"].anyOf = patchedFields;

  schema.$comment =
    "Includes a Kirby Blueprints for Nova overlay that permits unknown plugin field and section types while retaining strict schemas for Kirby core types.";
  return schema;
}

for (const version of ["4", "5"]) {
  const filename = `kirby${version}-blueprints.schema.json`;
  const schemaPath = path.join(bundle, "Schemas", filename);
  const schema = JSON.parse(fs.readFileSync(schemaPath, "utf8"));
  fs.writeFileSync(schemaPath, JSON.stringify(applyOverlay(schema, version), null, 2) + "\n");
  console.log(`Applied plugin fallback overlay to ${filename}`);
}
