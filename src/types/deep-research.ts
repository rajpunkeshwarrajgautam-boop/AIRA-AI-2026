/** Types for the Deep Research feature (W10). */

export interface Citation {
  title: string;
  url: string;
  relevanceScore: number;
  excerpt: string;
}

export interface ResearchFinding {
  subQuestion: string;
  answer: string;
  citations: Citation[];
}

export interface DeepResearchResult {
  id: string;
  query: string;
  status: 'idle' | 'discovering' | 'analyzing' | 'synthesizing' | 'complete' | 'error';
  findings: ResearchFinding[];
  summary: string;
  error?: string;
}

export type DeepResearchPhase = DeepResearchResult['status'];

export interface DeepResearchProgress {
  phase: DeepResearchPhase;
  progress: number;
  label: string;
}
