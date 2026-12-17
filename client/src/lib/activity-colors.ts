/**
 * One palette for activity type, used by the map legend, the globe prongs and
 * anything else that colours by what an entity does.
 */
export type Activity = "Adoption" | "Development" | "Research" | "Education";

export const ACTIVITY_COLOR: Record<Activity, string> = {
  Adoption: "#f59e0b",
  Development: "#22c55e",
  Research: "#38bdf8",
  Education: "#a855f7",
};

/** riskLevel is free text in the database; anything unrecognised reads as Research. */
export function activityOf(riskLevel: string | null | undefined): Activity {
  switch (riskLevel) {
    case "Adoption":
    case "Development":
    case "Education":
      return riskLevel;
    default:
      return "Research";
  }
}

export function activityColor(riskLevel: string | null | undefined): string {
  return ACTIVITY_COLOR[activityOf(riskLevel)];
}
