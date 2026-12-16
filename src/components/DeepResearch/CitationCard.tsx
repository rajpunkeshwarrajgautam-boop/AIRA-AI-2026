import { ExternalLink, Star } from "lucide-react";

interface CitationCardProps {
  citation: { title: string; url: string; relevanceScore: number; excerpt: string };
}

/** Individual citation display card. */
export function CitationCard({ citation }: CitationCardProps) {
  const scorePercent = Math.round(citation.relevanceScore * 100);

  return (
    <article
      className="rounded-lg border border-claude-border-light bg-white p-4 transition-colors hover:bg-claude-surface2-light dark:border-claude-border-dark dark:bg-stone-900 dark:hover:bg-stone-800"
      aria-label={`Citation: ${citation.title}`}
    >
      <div className="mb-2 flex items-start justify-between gap-3">
        <h4 className="flex-1 text-sm font-semibold text-claude-text-light dark:text-white">
          {citation.title}
        </h4>
        <span className="flex shrink-0 items-center gap-1 rounded-md bg-claude-terracotta-light px-2 py-0.5 text-[11px] font-medium text-claude-accentInk dark:bg-claude-terracotta-dark dark:text-white">
          <Star className="h-3 w-3" />
          {scorePercent}%
        </span>
      </div>

      <p className="mb-2 text-xs leading-relaxed text-claude-text-light dark:text-white">
        {citation.excerpt}
      </p>

      <a
        href={citation.url}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 text-xs font-medium text-claude-accentInk hover:underline dark:text-white"
      >
        <ExternalLink className="h-3 w-3" />
        Source link
      </a>
    </article>
  );
}
