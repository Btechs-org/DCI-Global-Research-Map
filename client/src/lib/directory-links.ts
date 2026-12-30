/** The address format for a filtered directory, and the counting behind the Research Focus Areas page. */
import type { Contributor, ContributorFilters } from "./taxonomy";

/** Address of the directory filtered to a category, a topic, or both. */
export function directoryHref(filter: { category?: string; topic?: string } = {}): string {
  const params = new URLSearchParams();
  if (filter.category) params.set("category", filter.category);
  if (filter.topic) params.set("topic", filter.topic);
  const query = params.toString();
  return query ? `/entities?${query}` : "/entities";
}

/** The filters carried in a directory address, given its query string. */
export function filtersFromSearch(search: string): ContributorFilters {
  const params = new URLSearchParams(search);
  const filters: ContributorFilters = {};
  const text = params.get("search");
  const category = params.get("category");
  const topic = params.get("topic");
  if (text) filters.search = text;
  if (category) filters.categories = [category];
  if (topic) filters.topics = [topic];
  return filters;
}

/** For each category, how many of its institutions and researchers carry each topic. */
export function topicCountsByCategory(
  contributors: Pick<Contributor, "category_ids" | "topic_slugs">[],
): Map<string, Map<string, number>> {
  const counts = new Map<string, Map<string, number>>();
  for (const c of contributors) {
    for (const category of c.category_ids ?? []) {
      const perTopic = counts.get(category) ?? new Map<string, number>();
      counts.set(category, perTopic);
      for (const topic of c.topic_slugs ?? []) perTopic.set(topic, (perTopic.get(topic) ?? 0) + 1);
    }
  }
  return counts;
}
