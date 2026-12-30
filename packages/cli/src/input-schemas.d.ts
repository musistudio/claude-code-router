export type Schema = {
  type?: string;
  $ref?: string;
  properties?: Record<string, Schema>;
  required?: string[];
  additionalProperties?: Schema | false;
  items?: Schema;
  enum?: unknown[];
  pattern?: string;
  const?: unknown;
  anyOf?: Schema[];
};
declare const schemas: Record<string, Schema>;
export default schemas;
