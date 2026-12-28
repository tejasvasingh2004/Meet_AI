import type { Ajv } from 'ajv';
import type { ResponseFormat } from './mapping.js';
import type { OllamaFormat } from './ollama.js';
import { parseJsonLenient, errorMessage } from '../util/json.js';

export function resolveFormat(rf: ResponseFormat | undefined): OllamaFormat | undefined {
  if (!rf || rf.type === 'text') return undefined;
  if (rf.type === 'json_object') return 'json';
  return rf.json_schema.schema;
}

/** `json` is the content as strict JSON: what the model wrote, minus a code fence or a trailing comma around it. */
export type StructuredCheck = { ok: true; json: string } | { ok: false; error: string };

export function validateStructuredOutput(content: string, rf: ResponseFormat, ajv: Ajv): StructuredCheck {
  let value: unknown;
  let json = content.trim();
  try {
    value = JSON.parse(json);
  } catch {
    try {
      value = parseJsonLenient(json);
      json = JSON.stringify(value);
    } catch (err) {
      return { ok: false, error: `output is not valid JSON: ${errorMessage(err)}` };
    }
  }
  if (rf.type !== 'json_schema') return { ok: true, json };
  const validate = ajv.compile(rf.json_schema.schema);
  if (validate(value)) return { ok: true, json };
  return { ok: false, error: ajv.errorsText(validate.errors) };
}
