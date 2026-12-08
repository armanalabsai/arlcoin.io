// The few schema builders arlActions uses (packages/agentkit/src/index.ts, interface Zod), written
// as JSON Schema with a check, for the AI SDK's jsonSchema(). ARL code does not import zod
// (scripts/check-zod.mjs, GHSA-mrhx-c7xc-m3w5), so this package needs no zod at all.
import { jsonSchema, type Schema } from "ai";

import type { Zod } from "../../agentkit/src/index.ts";

type Json = Record<string, unknown>;
type Check = (value: unknown) => boolean;

export class Node {
  readonly json: Json;
  readonly check: Check;
  readonly required: boolean;
  constructor(json: Json, check: Check, required = true) {
    this.json = json;
    this.check = check;
    this.required = required;
  }
  describe(description: string): Node {
    return new Node({ ...this.json, description }, this.check, this.required);
  }
  optional(): Node {
    return new Node(this.json, (v) => v === undefined || this.check(v), false);
  }
  regex(pattern: RegExp): Node {
    return new Node(
      { ...this.json, pattern: pattern.source },
      (v) => this.check(v) && pattern.test(v as string),
      this.required,
    );
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Builders with the shape arlActions expects. */
export const jsonZod = {
  object(shape: Record<string, unknown>): Node {
    const fields = Object.entries(shape) as [string, Node][];
    return new Node(
      {
        type: "object",
        properties: Object.fromEntries(fields.map(([k, n]) => [k, n.json])),
        required: fields.filter(([, n]) => n.required).map(([k]) => k),
        additionalProperties: false,
      },
      (v) =>
        isRecord(v) &&
        fields.every(([k, n]) => n.check(v[k])) &&
        Object.keys(v).every((k) => k in shape),
    );
  },
  string: () => new Node({ type: "string" }, (v) => typeof v === "string"),
  array: (item: never) =>
    new Node(
      { type: "array", items: (item as Node).json },
      (v) => Array.isArray(v) && v.every((x) => (item as Node).check(x)),
    ),
  record: (_key: never, value: never) =>
    new Node(
      { type: "object", additionalProperties: (value as Node).json },
      (v) => isRecord(v) && Object.values(v).every((x) => (value as Node).check(x)),
    ),
  unknown: () => new Node({}, () => true),
  enum: (values: readonly [string, ...string[]]) =>
    new Node(
      { type: "string", enum: [...values] },
      (v) => typeof v === "string" && values.includes(v),
    ),
} satisfies Zod;

/** An action's schema as an AI SDK schema that checks the model's input before the call. */
export function toSchema(node: unknown): Schema<Record<string, unknown>> {
  const n = node as Node;
  return jsonSchema<Record<string, unknown>>(n.json, {
    validate: (value) =>
      n.check(value)
        ? { success: true, value: value as Record<string, unknown> }
        : { success: false, error: new Error("the input does not match the tool's schema") },
  });
}
