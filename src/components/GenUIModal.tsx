import React, { useState, useCallback } from 'react';
import { X, Sparkles, Code2, Layers, AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useAnnounce } from '../hooks/useAnnounce';
import { ComponentRegistry } from './GenUI/ComponentRegistry';
import { SchemaValidator } from './GenUI/SchemaValidator';
import type { GenUISchema, GeneratedComponent, ValidationError } from './GenUI/types';

interface GenUIModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type GenerationStep = 'prompt' | 'validating' | 'generating' | 'reviewing' | 'complete';

const DEFAULT_SCHEMA: GenUISchema = {
  id: 'default-gui',
  version: '1.0.0',
  name: 'Generated Interface',
  description: 'AI-generated declarative UI schema',
  layers: [
    { type: 'ai_generation', config: { model: 'default' } },
    { type: 'declarative_schema', config: { format: 'json' } },
    { type: 'react_rendering', config: { framework: 'react' } },
  ],
};

export const GenUIModal: React.FC<GenUIModalProps> = ({ isOpen, onClose }) => {
  const [prompt, setPrompt] = useState('');
  const [step, setStep] = useState<GenerationStep>('prompt');
  const [schema, setSchema] = useState<GenUISchema | null>(null);
  const [generatedComponent, setGeneratedComponent] = useState<GeneratedComponent | null>(null);
  const [validationErrors, setValidationErrors] = useState<ValidationError[]>([]);
  const [registryEntries, setRegistryEntries] = useState<string[]>([]);

  useFocusTrap({ isActive: isOpen, onEscape: onClose });
  const { announce } = useAnnounce();

  const handleGenerate = useCallback(async () => {
    if (!prompt.trim()) return;

    setStep('validating');
    setValidationErrors([]);

    // Simulate validation phase
    await new Promise((r) => setTimeout(r, 400));

    const validator = new SchemaValidator();
    const draftSchema: GenUISchema = {
      ...DEFAULT_SCHEMA,
      id: `gen-${Date.now()}`,
      name: prompt.slice(0, 40),
    };
    const validationErrorsRaw = validator.validate(draftSchema);

    if (validationErrorsRaw.length > 0) {
      setValidationErrors(validationErrorsRaw.map((msg) => ({ path: 'root', message: msg, severity: 'error' })));
      setStep('prompt');
      return;
    }

    setStep('generating');
    await new Promise((r) => setTimeout(r, 800));

    // Simulate generation with registry integration
    const registry = new ComponentRegistry();
    draftSchema.layers.forEach((layer, idx) => {
      registry.register({
        id: `layer-${idx}`,
        name: layer.type,
        schemaVersion: '1.0.0',
        componentPath: `/generated/layer-${idx}`,
        propsSchema: layer.config,
      });
    });

    setSchema(draftSchema);
    setRegistryEntries(registry.list().map((e) => e.id));
    setGeneratedComponent({ schema: draftSchema, confidence: 0.85, warnings: [] });
    setStep('complete');
    announce('GUI generation complete');
  }, [prompt, announce]);

  const handleReset = useCallback(() => {
    setPrompt('');
    setSchema(null);
    setGeneratedComponent(null);
    setValidationErrors([]);
    setRegistryEntries([]);
    setStep('prompt');
  }, []);

  const handleClose = useCallback(() => {
    handleReset();
    onClose();
  }, [handleReset, onClose]);

  if (!isOpen) return null;

  return (
    <div onClick={(e) => { if (e.target === e.currentTarget) handleClose(); }} className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" role="dialog" aria-modal="true" aria-label="GenGUI Designer">
      <div className="flex h-[85vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-zinc-700 bg-zinc-900 text-zinc-100 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-700 px-6 py-4">
          <div className="flex items-center gap-3">
            <Sparkles className="h-5 w-5 text-violet-400" />
            <h2 className="text-lg font-semibold">GenGUI Designer</h2>
            <span className="rounded-full bg-violet-500/10 px-2.5 py-0.5 text-xs text-violet-300">Beta</span>
          </div>
          <button onClick={handleClose} className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6">
          {step === 'prompt' && (
            <div className="flex flex-col items-center justify-center h-full max-w-xl mx-auto text-center space-y-6">
              <Sparkles className="h-12 w-12 text-violet-400" />
              <div>
                <h3 className="text-xl font-semibold mb-2">Describe your interface</h3>
                <p className="text-sm text-zinc-400">GenGUI will generate a layered React component schema from your description.</p>
              </div>
              <textarea
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="e.g., A dashboard with a sidebar navigation, data table, and real-time metrics cards..."
                className="w-full h-36 resize-none rounded-lg border border-zinc-700 bg-zinc-800 px-4 py-3 text-sm text-zinc-100 placeholder-zinc-500 focus:border-violet-500 focus:outline-none"
              />
              <button
                onClick={handleGenerate}
                disabled={!prompt.trim()}
                className="flex items-center gap-2 rounded-lg bg-violet-600 px-6 py-2.5 text-sm font-medium text-white hover:bg-violet-500 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                <Sparkles className="h-4 w-4" />
                Generate GUI Schema
              </button>
            </div>
          )}

          {step === 'validating' && (
            <div className="flex flex-col items-center justify-center h-full space-y-4">
              <Loader2 className="h-10 w-10 animate-spin text-violet-400" />
              <p className="text-sm text-zinc-400">Validating schema constraints...</p>
            </div>
          )}

          {step === 'generating' && (
            <div className="flex flex-col items-center justify-center h-full space-y-4">
              <Loader2 className="h-10 w-10 animate-spin text-violet-400" />
              <p className="text-sm text-zinc-400">Generating component layers...</p>
            </div>
          )}

          {(step === 'complete' || validationErrors.length > 0) && (
            <div className="space-y-6 max-w-3xl mx-auto">
              {/* Schema Output */}
              {schema && step === 'complete' && (
                <>
                  <div className="flex items-center gap-2 text-emerald-400">
                    <CheckCircle2 className="h-5 w-5" />
                    <span className="text-sm font-medium">Schema generated successfully</span>
                  </div>

                  {/* Schema JSON */}
                  <div className="rounded-lg border border-zinc-700 bg-zinc-950 p-4 overflow-x-auto">
                    <pre className="text-xs text-zinc-300 font-mono whitespace-pre-wrap break-all">
                      {JSON.stringify(schema, null, 2)}
                    </pre>
                  </div>

                  {/* Generated Component Preview */}
                  {generatedComponent && (
                    <div className="space-y-3">
                      <h4 className="text-sm font-medium text-zinc-300 flex items-center gap-2">
                        <Code2 className="h-4 w-4" />
                        Generated Component Metadata
                      </h4>
                      <div className="grid grid-cols-2 gap-4">
                        <div className="rounded-lg border border-zinc-700 bg-zinc-800/50 p-4 space-y-2">
                          <span className="text-xs text-zinc-500 uppercase tracking-wider">Confidence</span>
                          <p className="text-xl font-semibold text-violet-400">{Math.round(generatedComponent.confidence * 100)}%</p>
                        </div>
                        <div className="rounded-lg border border-zinc-700 bg-zinc-800/50 p-4 space-y-2">
                          <span className="text-xs text-zinc-500 uppercase tracking-wider">Layers</span>
                          <p className="text-xl font-semibold">{generatedComponent.schema.layers.length}</p>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Registry Entries */}
                  {registryEntries.length > 0 && (
                    <div className="space-y-3">
                      <h4 className="text-sm font-medium text-zinc-300 flex items-center gap-2">
                        <Layers className="h-4 w-4" />
                        Component Registry ({registryEntries.length})
                      </h4>
                      <div className="flex flex-wrap gap-2">
                        {registryEntries.map((id) => (
                          <span key={id} className="rounded-full bg-zinc-800 border border-zinc-700 px-3 py-1 text-xs text-zinc-300">
                            {id}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Warnings */}
                  {generatedComponent?.warnings.length ? (
                    <div className="space-y-2">
                      {generatedComponent.warnings.map((w, i) => (
                        <div key={`warn-${i}`} className="flex items-start gap-2 rounded-lg border border-amber-700/50 bg-amber-900/10 p-3 text-sm text-amber-300">
                          <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                          {w}
                        </div>
                      ))}
                    </div>
                  ) : null}
                </>
              )}

              {/* Validation Errors */}
              {validationErrors.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-red-400">
                    <AlertCircle className="h-5 w-5" />
                    <span className="text-sm font-medium">Validation failed</span>
                  </div>
                  {validationErrors.map((err, i) => (
                    <div key={`err-${i}`} className="flex items-start gap-2 rounded-lg border border-red-700/50 bg-red-900/10 p-3 text-sm text-red-300">
                      <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                      <span>{err.message}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Actions */}
              <div className="flex justify-end gap-3 pt-2">
                <button onClick={handleReset} className="rounded-lg border border-zinc-700 px-4 py-2 text-sm text-zinc-300 hover:bg-zinc-800 transition-colors">
                  New Design
                </button>
                {step === 'complete' && (
                  <button onClick={handleClose} className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white hover:bg-violet-500 transition-colors">
                    Export Schema
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-zinc-700 px-6 py-3 text-xs text-zinc-500 flex items-center justify-between">
          <span>Powered by GenGUI engine</span>
          <span>{step === 'complete' ? `${registryEntries.length} components registered` : step === 'generating' || step === 'validating' ? 'Processing...' : 'Ready'}</span>
        </div>
      </div>
    </div>
  );
};
