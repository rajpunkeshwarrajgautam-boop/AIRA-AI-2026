import { ComponentRegistryEntry } from './types';

export class ComponentRegistry {
  private entries = new Map<string, ComponentRegistryEntry>();

  /** Register a component entry in the registry. */
  register(entry: ComponentRegistryEntry): void {
    if (!entry.id || typeof entry.id !== 'string') return;
    this.entries.set(entry.id, entry);
  }

  /** Get a registered component by id. */
  get(id: string): ComponentRegistryEntry | undefined {
    return this.entries.get(id);
  }

  /** List all registered components. */
  list(): ComponentRegistryEntry[] {
    return Array.from(this.entries.values());
  }
}