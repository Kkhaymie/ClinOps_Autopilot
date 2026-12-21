import type { Assessment } from "./portal";

export function analysisLabel(
  state: string | undefined,
  hasAssessment: boolean,
) {
  if (state === "MANUAL_REQUIRED")
    return hasAssessment
      ? "Analysis complete · needs review"
      : "Manual review required";
  return state || "QUEUED";
}

export function distressEvidence(
  assessment: Assessment | undefined,
  sources: string[],
) {
  if (!assessment?.emotional_distress) return [];
  const normalize = (value: string) => value.replace(/\s+/g, " ").trim();
  const originals = sources.map(normalize);
  return [
    ...new Set(
      (assessment.emotional_distress_evidence || [])
        .filter((quote): quote is string => typeof quote === "string")
        .map(normalize)
        .filter(
          (quote) =>
            quote.length > 0 &&
            quote.length <= 500 &&
            originals.some((source) => source.includes(quote)),
        ),
    ),
  ];
}
