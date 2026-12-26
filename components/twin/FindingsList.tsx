"use client";

import { AlertTriangle, Info } from "lucide-react";
import type { Finding } from "@/lib/twin/types";
import { cn } from "@/lib/utils";

interface FindingsListProps {
  findings: Finding[];
  /** The finding whose objects are marked in the scene */
  active?: string | null;
  /** Given: each finding becomes a toggle that marks its objects in the scene */
  onToggle?: (id: string) => void;
  className?: string;
  id?: string;
}

/** What the to-scale model shows that the calculator's numbers alone do not. */
export default function FindingsList({ findings, active = null, onToggle, className, id }: FindingsListProps) {
  if (findings.length === 0) {
    return <p id={id} className={cn("text-xs text-fg-2", className)}>Everything fits at the twin&apos;s clearances.</p>;
  }
  return (
    <ul id={id} className={cn("space-y-1.5", className)}>
      {findings.map((finding) => {
        const Icon = finding.severity === "warn" ? AlertTriangle : Info;
        const body = (
          <>
            <Icon className={cn("mt-0.5 h-3.5 w-3.5 shrink-0", finding.severity === "warn" ? "text-warn" : "text-muted")} aria-hidden />
            <span className="min-w-0">
              <span className="block text-xs font-medium text-fg">
                <span className="sr-only">{finding.severity === "warn" ? "Warning: " : "Note: "}</span>
                {finding.title}
              </span>
              <span className="block text-xs leading-snug text-fg-2">{finding.detail}</span>
            </span>
          </>
        );
        return (
          <li key={finding.id}>
            {onToggle && finding.keys.length > 0 ? (
              <button
                type="button"
                aria-pressed={active === finding.id}
                onClick={() => onToggle(finding.id)}
                className={cn(
                  "flex w-full items-start gap-2 rounded border border-transparent px-1.5 py-1 text-left transition-colors duration-150 hover:border-line",
                  active === finding.id && "border-line-strong bg-surface-2",
                )}
              >
                {body}
              </button>
            ) : (
              <div className="flex items-start gap-2 px-1.5 py-1">{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** "1 warning, 2 notes" */
export function findingsSummary(findings: Finding[]): string {
  const warns = findings.filter((finding) => finding.severity === "warn").length;
  const notes = findings.length - warns;
  const parts: string[] = [];
  if (warns > 0) parts.push(`${warns} warning${warns === 1 ? "" : "s"}`);
  if (notes > 0) parts.push(`${notes} note${notes === 1 ? "" : "s"}`);
  return parts.length > 0 ? parts.join(", ") : "everything fits";
}
