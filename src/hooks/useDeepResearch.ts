import { useState, useCallback, useRef } from "react";
import type { DeepResearchResult, ResearchFinding } from "../types/deep-research";

const RESEARCH_API = import.meta.env.VITE_RESEARCH_API || "/api/research";

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return "Unexpected error during research";
}

interface UseDeepResearchReturn {
  result: DeepResearchResult;
  startResearch: (query: string) => Promise<void>;
  cancelResearch: () => void;
  reset: () => void;
}

export function useDeepResearch(): UseDeepResearchReturn {
  const [result, setResult] = useState<DeepResearchResult>(
    { id: "", query: "", status: "idle", findings: [], summary: "" }
  );

  const abortRef = useRef<AbortController | null>(null);

  const startResearch = useCallback(async (query: string) => {
    if (!query.trim()) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setResult({ id: "", query, status: "discovering", findings: [], summary: "" });

    try {
      const response = await fetch(RESEARCH_API,
        { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query }), signal: controller.signal });

      if (!response.ok) {
        throw new Error(`Research failed with status ${response.status}`);
      }

      const data = await response.json();
      setResult({
        id: data.id || crypto.randomUUID(),
        query,
        status: "complete",
        findings: (data.findings ?? []) as ResearchFinding[],
        summary: data.summary ?? "",
      });

    } catch (error: unknown) {
      if (error instanceof Error && error.name === "AbortError") return;
      const errorMsg = getErrorMessage(error);
      setResult((prev) => ({ ...prev, status: "error", error: errorMsg }));
    }
  }, []);

  const cancelResearch = useCallback(() => {
    abortRef.current?.abort();
    setResult((prev) => (prev.status === "idle" ? prev : { ...prev, status: "idle" }));
  }, []);

  const reset = useCallback(() => {
    abortRef.current?.abort();
    setResult({ id: "", query: "", status: "idle", findings: [], summary: "" });
  }, []);

  return { result, startResearch, cancelResearch, reset };
}
