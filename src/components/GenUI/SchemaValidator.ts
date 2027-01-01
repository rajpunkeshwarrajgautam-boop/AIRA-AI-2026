import { GenUISchema, ComponentRegistryEntry } from './types';

const VALID_LAYER_TYPES = [
'ai_generation'
, 'declarative_schema', 'react_rendering',
'interactive_state', 'secure_tool_execution'] as const;

export class SchemaValidator {

  validate(schema: GenUISchema): string[] {
    const errors: string[] = [];
    if (!schema.id || typeof schema.id !== 'string') errors.push('id must be a non-empty string');
    if (!schema.version || typeof schema.version !== 'string') errors.push('version must be a non-empty string');
    if (!schema.name || typeof schema.name !== 'string') errors.push('name must be a non-empty string');

    for (const layer of schema.layers) {
      if (!VALID_LAYER_TYPES.includes(layer.type)) errors.push('invalid layer type: ' + layer.type);
      if (typeof layer.config !== 'object') errors.push('layer config must be an object');
      if (layer.dependencies && !Array.isArray(layer.dependencies)) errors.push('dependencies must be an array');
    }
    return errors;
  }

  validateComponent(entry: ComponentRegistryEntry): string[] {
    const errors: string[] = [];
    if (!entry.id || typeof entry.id !== 'string') errors.push('id must be a non-empty string');
    if (!entry.name || typeof entry.name !== 'string') errors.push('name must be a non-empty string');
    if (!entry.schemaVersion || typeof entry.schemaVersion !== 'string') errors.push('schemaVersion must be a non-empty string');
    if (typeof entry.componentPath !== 'string') errors.push('componentPath must be a string');
    if (typeof entry.propsSchema !== 'object') errors.push('propsSchema must be an object');
    return errors;
  }

  resolveDependencies(entries: ComponentRegistryEntry[]): Map<string, string[]> {
    const result = new Map<string, string[]>();
    const entryMap = new Map(entries.map(e => [e.id, e]));

    for (const entry of entries) {
      const deps: string[] = [];
      deps.push(...(entry.dependencies || []));
      result.set(entry.id, deps);
    }
    return result;
  }
}
