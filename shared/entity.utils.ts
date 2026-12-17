import type { Entity, EntityFilters } from "./entity.types";

export function filterEntities(
  entities: readonly Entity[],
  filters: EntityFilters
): Entity[] {
  let result = [...entities];

  // Search filter (matches name, description, or tags)
  if (filters.search) {
    const term = filters.search.toLowerCase().trim();
    if (term) {
      result = result.filter((entity) => {
        const name = entity.name.toLowerCase();
        const description = entity.description.toLowerCase();
        const tags = entity.tags.map((tag) => tag.toLowerCase());
        return (
          name.includes(term) ||
          description.includes(term) ||
          tags.some((tag) => tag.includes(term))
        );
      });
    }
  }

  if (filters.category && filters.category !== "all") {
    result = result.filter((entity) => entity.category === filters.category);
  }

  if (filters.country && filters.country !== "all") {
    result = result.filter((entity) => entity.country === filters.country);
  }

  if (filters.riskLevel && filters.riskLevel !== "all") {
    const target = filters.riskLevel.trim().toLowerCase();
    result = result.filter(
      (entity) =>
        entity.riskLevel &&
        entity.riskLevel.trim().toLowerCase() === target
    );
  }

  if (filters.type && filters.type !== "all") {
    result = result.filter((entity) => entity.type === filters.type);
  }

  return result;
}

/** Unique values for filter options. */
export function getUniqueCountries(entities: readonly Entity[]): string[] {
  const countries = new Set<string>();
  entities.forEach((entity) => {
    if (entity.country) countries.add(entity.country);
  });
  return Array.from(countries).sort();
}

export function getUniqueCategories(entities: readonly Entity[]): string[] {
  const categories = new Set<string>();
  entities.forEach((entity) => {
    if (entity.category) categories.add(entity.category);
  });
  return Array.from(categories).sort();
}

export function getUniqueRiskLevels(entities: readonly Entity[]): string[] {
  const riskLevels = new Set<string>();
  entities.forEach((entity) => {
    if (entity.riskLevel) riskLevels.add(entity.riskLevel);
  });
  return Array.from(riskLevels).sort();
}

export function getUniqueTypes(entities: readonly Entity[]): string[] {
  const types = new Set<string>();
  entities.forEach((entity) => {
    if (entity.type) types.add(entity.type);
  });
  return Array.from(types).sort();
}

export function findEntityById(
  entities: readonly Entity[],
  id: string
): Entity | undefined {
  return entities.find((entity) => entity.id === id);
}
