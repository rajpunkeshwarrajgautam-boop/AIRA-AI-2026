import { useState } from "react";

import { Brain, Search, XCircle, Loader2, ChevronDown, ChevronUp } from "lucide-react";

import type { Citation, ResearchFinding } from "../types/deep-research";

import { useDeepResearch } from "../hooks/useDeepResearch";
import { CitationCard, ResearchProgress } from "../components/DeepResearch";

interface DeepResearchPageProps {
  onNavigate?: (page: string) => void;
}

/**
 * Deep Research page component.
 * Provides a UI for initiating and viewing deep research results.
 */
export function DeepResearchPage({ onNavigate }: DeepResearchPageProps) {
  const { result, startResearch, cancelResearch, reset } = useDeepResearch();
  const [query, setQuery] = useState("");
  const [expandedFindings, setExpandedFindings] = useState<Record<number, boolean>>({});

  const isRunning = result.status !== "idle" && result.status !== "complete" && result.status !== "error";
  const canReset = result.status === "complete" || result.status === "error";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim() || isRunning) return;
    await startResearch(query);
  };

  const toggleFinding = (index: number) => {
    setExpandedFindings((prev) => ({ ...prev, [index]: !prev[index] }));
  };

  const getProgress = () => {
    switch (result.status) {
      case "discovering": return { phase: result.status, progress: 20, label: "Discovering sources..." };
      case "analyzing": return { phase: result.status, progress: 50, label: "Analyzing evidence..." };
      case "synthesizing": return { phase: result.status, progress: 80, label: "Synthesizing findings..." };
      default: return null;
    }
  };
  const progress = getProgress();

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <header className="mb-8 text-center">
        <div className="mb-3 flex items-center justify-center gap-2">
          <Brain className="h-7 w-7 text-claude-accentInk" />
          <h1 className="text-3xl font-bold tracking-tight text-claude-text-light dark:text-white">
            Deep Research
          </h1>
        </div>
        <p className="text-sm text-claude-muted-light dark:text-white">
          Enter a research question and AIRA will discover, analyze, and synthesize findings from multiple sources.
        </p>
      </header>
      <form onSubmit={handleSubmit} className="mb-6">
        <div className="flex flex-col gap-3">
          <label htmlFor="deep-research-query" className="sr-only">
            Research query
          </label>
          <textarea
            id="deep-research-query"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="What would you like to research deeply?"
            rows={4}
            disabled={isRunning}
            className="w-full rounded-lg border border-claude-border-light bg-white px-4 py-3 text-sm leading-relaxed shadow-claude-input transition-colors placeholder:text-claude-muted-light focus:border-claude-accentInk focus:outline-none dark:border-claude-border-dark dark:bg-stone-900 dark:text-white disabled:opacity-60"
            aria-describedby="query-help"
          />
          <p id="query-help" className="text-xs text-claude-muted-light dark:text-white">
            Be specific for better results.
          </p>

          <div className="flex items-center justify-end gap-2">
            {canReset && (
              <button type="button" onClick={reset}
                className="rounded-lg border border-claude-border-light px-4 py-2 text-sm font-medium text-claude-text-light transition-colors hover:bg-claude-surface2-light dark:border-claude-border-dark dark:text-white dark:hover:bg-stone-800"
                aria-label="Start a new research">
              <XCircle className="mr-1 inline h-4 w-4" />
              New Research
              </button>
            )}
          </div>
        </div>
      </form>

      {progress && <ResearchProgress phase={progress.phase} progress={progress.progress}
        label={progress.label} isComplete={false} />}

      {result.status === "complete" && result.summary && (
        <section className="mb-6 rounded-xl border border-claude-border-light bg-white p-5 dark:border-claude-border-dark dark:bg-stone-900">
          <h2 className="mb-3 text-lg font-semibold text-claude-text-light dark:text-white">
            Key Findings
          </h2>
          <div className="aira-prose text-sm leading-relaxed text-claude-text-light dark:text-white">
            {result.summary}
          </div>
        </section>
      )}

      {result.status === "complete" && result.findings.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-lg font-semibold text-claude-text-light dark:text-white">
            Detailed Findings
          </h2>
          {result.findings.map((finding, fIdx) => (
            <div key={fIdx} className="rounded-xl border border-claude-border-light bg-white dark:border-claude-border-dark dark:bg-stone-900">
              <button
                type="button"
                onClick={() => toggleFinding(fIdx)}
                className="flex w-full items-center justify-between px-4 py-3 text-left transition-colors hover:bg-claude-surface2-light dark:hover:bg-stone-800"
                aria-expanded={expandedFindings[fIdx] || false}
              >
                <span className="text-sm font-medium text-claude-text-light dark:text-white">
                  {finding.subQuestion}
                </span>
                {(expandedFindings[fIdx] ? <ChevronUp className="h-4 w-4 text-claude-muted-light" /> : <ChevronDown className="h-4 w-4 text-claude-muted-light" />)}
              </button>
              {(expandedFindings[fIdx] || false) && (
                <div className="border-t border-claude-border-light px-4 py-3 dark:border-claude-border-dark">
                  <p className="mb-3 text-sm leading-relaxed text-claude-text-light dark:text-white">
                    {finding.answer}
                  </p>
                  <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-claude-muted-light dark:text-white">
                    Sources
                  </h4>
                  <div className="space-y-3">
                    {finding.citations.map((citation, cIdx) => (
                      <CitationCard key={cIdx} citation={citation} />
                    ))}
                  </div>
                </div>
              )}
            </div>
          ))}
        </section>
      )}

    </div>
  );
}
