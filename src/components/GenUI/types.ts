export interface GenUISchema {
  id: string;
  version: string;
  name: string;
  description?: string;
  layers: GenUILayer[];
}

export interface GenUILayer {
  type: 'ai_generation' | 'declarative_schema' | 'react_rendering' | 'interactive_state' | 'secure_tool_execution';
  config: Record<string, unknown>;
  dependencies?: string[];
}

export interface ComponentRegistryEntry {
  id: string;
  name: string;
  schemaVersion: string;
  componentPath: string;
  propsSchema: Record<string, unknown>;
  dependencies?: string[];
  slots?: Array<{name: string; required: boolean; description: string}>;
  events?: Array<{name: string; payloadType: string; description: string}>;
}

export interface TemplateEngineConfig {
  templateDir: string;
  cacheEnabled: boolean;
  maxCacheSize: number;
}

export type GenGUIState = 'idle' | 'generating' | 'rendering' | 'interactive' | 'executing';

export interface GenerationConstraints {
  maxLayers?: number;
  allowedTypes?: string[];
  requiredConfigKeys?: string[];
}

export interface GeneratedComponent {
  schema: GenUISchema;
  confidence: number;
  warnings: string[];
}

export type ValidationErrorSeverity = 'error' | 'warning';

export interface ValidationError {
  path: string;
  message: string;
  severity: ValidationErrorSeverity;
}

export interface GenUIHookReturn {
  state: GenGUIState;
  schema: GenUISchema | null;
  registry: ComponentRegistryEntry[];
  templateEngine: { getState(): GenGUIState };
  generate: (prompt: string, constraints?: GenerationConstraints) => Promise<GeneratedComponent>;
  render: () => Promise<string>;
}
