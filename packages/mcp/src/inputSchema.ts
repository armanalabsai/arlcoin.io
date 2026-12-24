// The check tools/call runs before a tool: the arguments against the tool's own inputSchema.
// It covers the JSON Schema keywords the ARL tools use (type, properties, required,
// additionalProperties, enum, pattern, minimum, maximum, items, minItems, maxItems); a schema
// without `type` takes any JSON value.

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

const article = (noun: string) => (/^[aeio]/.test(noun) ? `an ${noun}` : `a ${noun}`);

function hasType(type: string, value: unknown): boolean {
  switch (type) {
    case "object":
      return isRecord(value);
    case "array":
      return Array.isArray(value);
    case "string":
      return typeof value === "string";
    case "boolean":
      return typeof value === "boolean";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    default:
      // A type this check does not know is not enforced here; the tool's own checks still run.
      return true;
  }
}

/** The first way `value` does not match `schema`, as a sentence about `path`; undefined if it matches. */
export function inputProblem(schema: unknown, value: unknown, path: string): string | undefined {
  if (!isRecord(schema)) return undefined;
  const type = schema.type;
  if (typeof type === "string" && !hasType(type, value)) {
    return `${path} must be ${article(type)}`;
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((e) => e === value)) {
    return `${path} must be one of ${schema.enum.map((e) => JSON.stringify(e)).join(", ")}`;
  }
  if (typeof value === "string" && typeof schema.pattern === "string") {
    if (!new RegExp(schema.pattern).test(value)) {
      return `${path} does not match ${schema.pattern}`;
    }
  }
  if (typeof value === "number") {
    if (typeof schema.minimum === "number" && value < schema.minimum) {
      return `${path} must be at least ${String(schema.minimum)}`;
    }
    if (typeof schema.maximum === "number" && value > schema.maximum) {
      return `${path} must be at most ${String(schema.maximum)}`;
    }
  }
  if (Array.isArray(value)) {
    if (typeof schema.minItems === "number" && value.length < schema.minItems) {
      return `${path} takes at least ${String(schema.minItems)} items`;
    }
    if (typeof schema.maxItems === "number" && value.length > schema.maxItems) {
      return `${path} takes at most ${String(schema.maxItems)} items`;
    }
    for (const [i, item] of value.entries()) {
      const problem = inputProblem(schema.items, item, `${path}[${String(i)}]`);
      if (problem !== undefined) return problem;
    }
  }
  if (isRecord(value)) {
    const properties = isRecord(schema.properties) ? schema.properties : {};
    const at = (key: string) => (path === "" ? key : `${path}.${key}`);
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (typeof key === "string" && value[key] === undefined) return `${at(key)} is required`;
      }
    }
    for (const [key, v] of Object.entries(value)) {
      if (!Object.hasOwn(properties, key)) {
        if (schema.additionalProperties === false) return `${at(key)} is not an argument`;
        continue;
      }
      const problem = inputProblem(properties[key], v, at(key));
      if (problem !== undefined) return problem;
    }
  }
  return undefined;
}
