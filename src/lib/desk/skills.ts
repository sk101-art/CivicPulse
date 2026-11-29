/**
 * Which issue categories a field role is qualified for, from the free-text role in the
 * personnel directory. Generalist roles (engineer, supervisor, officer) can take any category;
 * a role that matches no rule is treated as generalist so the desk is never silently blocked.
 */
const ROLE_SKILLS: Array<{ pattern: RegExp; categories: string[] }> = [
  { pattern: /\b(?:drain|sewer|storm\s*water|plumb)/i, categories: ["DRAINAGE", "WATERLOGGING"] },
  { pattern: /\b(?:electric|streetlight|street\s*light|lineman|lighting)/i, categories: ["STREETLIGHTS"] },
  { pattern: /\b(?:road|pothole|asphalt|paving|civil)/i, categories: ["POTHOLES", "ROAD_CUT", "SIDEWALKS", "FOOTPATH"] },
  { pattern: /\b(?:sign|traffic)/i, categories: ["TRAFFIC_SIGNS"] },
  { pattern: /\b(?:tree|horticult|garden|forest)/i, categories: ["TREE_FALL"] },
  { pattern: /\b(?:sanitation|waste|garbage|solid|cleaning|pourakarmika)/i, categories: ["TRASH", "GRAFFITI"] },
];

const GENERALIST = /\b(?:engineer|supervisor|officer|inspector|manager|general|multi)/i;

/** null = qualified for every category. */
export function qualifiedCategories(role: string | null | undefined): Set<string> | null {
  if (!role || GENERALIST.test(role)) return null;
  const cats = new Set<string>();
  for (const rule of ROLE_SKILLS) if (rule.pattern.test(role)) rule.categories.forEach((c) => cats.add(c));
  return cats.size > 0 ? cats : null;
}

export function isSkillMismatch(role: string | null | undefined, category: string): boolean {
  const cats = qualifiedCategories(role);
  return cats !== null && !cats.has(category);
}
