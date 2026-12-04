// zod's issues as the harness's problem lines, so a file checked with a zod schema is reported as records.ts reports
// the files it checks: `<file>: <path> is missing`, `<file>: <path> is <value>, not <expected>`, and
// `<file>: <path> isn't a field it takes: <fields>`. Each leaf schema carries what it expects as its error, such as
// `z.string({ error: 'a string' })`.
import { z } from 'zod';

import { Invalid, parseJson } from '../records.ts';

export { Invalid, parseJson };

const shown = (value: unknown) => {
    const json = JSON.stringify(value);
    return json.length > 60 ? `${ json.slice(0, 60) }…` : json;
};

function pathOf(path: readonly PropertyKey[]): string {
    return path.reduce<string>((rendered, key) => typeof key === 'number'
        ? `${ rendered }[${ key }]`
        : rendered ? `${ rendered }.${ String(key) }` : String(key), '');
}

/** The fields of the object schema at `path` in `schema`, or the keys of a record of an enum's, to list what an object takes. */
function fieldsAt(schema: z.ZodType, path: readonly PropertyKey[]): string[] {
    const unwrapped = schema instanceof z.ZodNullable || schema instanceof z.ZodOptional ? schema.unwrap() as z.ZodType : schema;
    if (path.length === 0) {
        if (unwrapped instanceof z.ZodRecord && unwrapped.keyType instanceof z.ZodEnum) {
            return unwrapped.keyType.options.map(String);
        }
        return unwrapped instanceof z.ZodObject ? Object.keys(unwrapped.shape) : [];
    }
    const [ key, ...rest ] = path;
    if (unwrapped instanceof z.ZodObject) {
        const field = (unwrapped.shape as Record<string, z.ZodType>)[String(key)];
        return field ? fieldsAt(field, rest) : [];
    }
    if (unwrapped instanceof z.ZodArray) {
        return fieldsAt(unwrapped.element as z.ZodType, rest);
    }
    if (unwrapped instanceof z.ZodRecord) {
        return fieldsAt(unwrapped.valueType as z.ZodType, rest);
    }
    return [];
}

function linesOf(schema: z.ZodType, issue: z.core.$ZodIssue, file: string): string[] {
    const path = pathOf(issue.path);
    if (issue.code === 'unrecognized_keys') {
        const known = fieldsAt(schema, issue.path);
        return issue.keys.map(key => `${ file }: ${ path ? `${ path }.${ key }` : key } isn't a field it takes: ${ known.join(', ') }`);
    }
    const input = (issue as { input?: unknown }).input;
    return [ input === undefined && issue.code === 'invalid_type'
        ? `${ file }: ${ path || 'the file' } is missing`
        : `${ file }: ${ path || 'the file' } is ${ shown(input) }, not ${ issue.message }` ];
}

/** What's wrong with `value`, the contents of `file`, by `schema`: every problem, or none. */
export function problemsIn(schema: z.ZodType, value: unknown, file: string): string[] {
    const result = schema.safeParse(value, { reportInput: true });
    return result.success ? [] : result.error.issues.flatMap(issue => linesOf(schema, issue, file));
}

/** `value`, the contents of `file`, parsed by `schema`; or an Invalid with every problem, each naming its field and the file. */
export function validated<S extends z.ZodType>(schema: S, value: unknown, file: string): z.infer<S> {
    const result = schema.safeParse(value, { reportInput: true });
    if (! result.success) {
        throw new Invalid(result.error.issues.flatMap(issue => linesOf(schema, issue, file)));
    }
    return result.data;
}
