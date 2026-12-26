import { writeFileSync } from 'node:fs';
import { endpoints } from '@ride/contracts';
import { z } from 'zod';

/** Writes docs/openapi.json from the same registry that the server mounts, so the two cannot drift apart. */
type Json = Record<string, unknown>;
const schema = (s: z.ZodType, io: 'input' | 'output') => { const { $schema: _, ...rest } = z.toJSONSchema(s, { io, unrepresentable: 'any', target: 'openapi-3.0' }) as Json; return rest; };
const params = (s: z.ZodType | undefined, where: 'path' | 'query') => {
  if (!s) return [];
  const j = schema(s, 'input') as { properties?: Record<string, Json>; required?: string[] };
  return Object.entries(j.properties ?? {}).map(([name, sch]) => ({ name, in: where, required: where === 'path' || !!j.required?.includes(name), schema: sch }));
};
const error = { description: 'Refused. `error.code` is stable, `error.message` is Swahili.', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } };

const paths: Record<string, Json> = {};
for (const [id, raw] of Object.entries(endpoints)) {
  const e = raw as { method: string; path: string; audience: string; summary: string; permission?: string; idempotent?: boolean; params?: z.ZodType; query?: z.ZodType; body?: z.ZodType; response: z.ZodType };
  const path = e.path.replace(/:(\w+)/g, '{$1}');
  const op: Json = {
    operationId: id, summary: e.summary, tags: [e.audience], ...(e.audience === 'public' ? { security: [] } : {}),
    ...(e.permission ? { 'x-permission': e.permission } : {}),
    parameters: [...params(e.params, 'path'), ...params(e.query, 'query'), ...(e.idempotent ? [{ name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string' } }] : [])],
    ...(e.body ? { requestBody: { required: true, content: { 'application/json': { schema: schema(e.body, 'input') } } } } : {}),
    responses: { 200: { description: 'OK', content: { 'application/json': { schema: schema(e.response, 'output') } } }, default: error },
  };
  paths[path] = { ...paths[path], [e.method.toLowerCase()]: op };
}
const doc = {
  openapi: '3.0.3',
  info: { title: 'Ride API', version: '0.1.0', description: 'Session cookie per app (ride_rider, ride_driver, ride_admin). Every request that changes something also needs the X-App header. Demo routes under /v1/demo and /v1/sandbox exist only with APP_MODE=demo.' },
  components: {
    securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: 'ride_rider' } },
    schemas: { Error: { type: 'object', required: ['error'], properties: { error: { type: 'object', required: ['code', 'message'], properties: { code: { type: 'string' }, message: { type: 'string' }, details: { type: 'object' } } } } } },
  },
  security: [{ session: [] }],
  paths,
};
writeFileSync(new URL('../docs/openapi.json', import.meta.url), `${JSON.stringify(doc, null, 1)}\n`);
console.log(`docs/openapi.json: ${Object.keys(endpoints).length} operations`);
