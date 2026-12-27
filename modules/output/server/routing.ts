import {
  OUTPUT_JOB_TYPES,
  type OutputJobType,
  type OutputLine,
  type OutputRule,
  type OutputTarget,
} from '@mcrs/shared';

/** What one target gets of a job: the target and its lines. */
export interface Route {
  target: OutputTarget;
  lines: OutputLine[];
}

const same = (a: string, b: string) =>
  a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

/**
 * Which target gets which lines of a job (spec 13.5).
 *
 * - Only targets that accept the job type get anything.
 * - Without any rule, every such target gets the whole job: a single printer or display works without
 *   setting anything up.
 * - With rules, a target gets only what its rules for this job type send it: a rule without
 *   `category` sends every line, one with `category` the lines whose category or sub-category has that
 *   name (any case). A receipt always goes whole.
 * - A target that ends up with no lines gets nothing.
 */
export function route(
  type: OutputJobType,
  lines: readonly OutputLine[],
  rules: readonly OutputRule[],
  targets: readonly OutputTarget[],
): Route[] {
  const routes: Route[] = [];
  for (const target of targets) {
    if (!target.accepts.includes(type)) continue;
    let chosen: OutputLine[];
    if (rules.length === 0) chosen = [...lines];
    else {
      const own = rules.filter((rule) => rule.target === target.id && rule.job === type);
      if (own.length === 0) continue;
      chosen =
        type === 'receipt' || own.some((rule) => rule.category === undefined)
          ? [...lines]
          : lines.filter((line) =>
              own.some((rule) => line.path.some((name) => same(name, rule.category!))),
            );
    }
    if (chosen.length > 0) routes.push({ target, lines: chosen });
  }
  return routes;
}

/** The rules from the settings, with anything malformed left out. */
export function rulesOf(values: Record<string, unknown> | null): OutputRule[] {
  const rules = values?.rules;
  if (!Array.isArray(rules)) return [];
  return rules.filter(
    (rule): rule is OutputRule =>
      typeof rule === 'object' &&
      rule !== null &&
      typeof (rule as OutputRule).target === 'string' &&
      OUTPUT_JOB_TYPES.includes((rule as OutputRule).job) &&
      ((rule as OutputRule).category === undefined ||
        typeof (rule as OutputRule).category === 'string'),
  );
}
