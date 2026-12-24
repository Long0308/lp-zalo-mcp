import { FUNCTIONS } from "./functions.js";
import { VERSION } from "./common.js";

export function openapi() {
  const paths = {};
  for (const f of FUNCTIONS) {
    const inBody = Object.keys(f.params).filter((k) => !f.pathParams.includes(k));
    const op = { operationId: f.name, summary: f.summary, tags: [f.level], responses: { 200: { description: "Thành công" }, default: { description: "Lỗi", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } } },
      parameters: f.pathParams.map((k) => ({ name: k, in: "path", required: true, description: f.params[k].description, schema: f.params[k] })) };
    if (["GET", "DELETE"].includes(f.method)) op.parameters.push(...inBody.map((k) => ({ name: k, in: "query", required: f.required.includes(k), description: f.params[k].description, schema: f.params[k] })));
    else if (inBody.length) op.requestBody = { required: true, content: { "application/json": { schema: { type: "object", additionalProperties: false, properties: Object.fromEntries(inBody.map((k) => [k, f.params[k]])), required: f.required.filter((k) => inBody.includes(k)) } } } };
    (paths[f.path] ??= {})[f.method.toLowerCase()] = op;
  }
  return { openapi: "3.1.0", info: { title: "lp-zalo-mcp", version: VERSION, description: "REST cho tài khoản Zalo cá nhân (API không chính thức)" },
    security: [{ bearer: [] }], paths,
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer" } },
      schemas: { Error: { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" } } } } } } } };
}
