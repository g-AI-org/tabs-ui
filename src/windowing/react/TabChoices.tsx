import { Fragment, type ReactNode } from "react";

/** Group the available choices in first-seen order. Keep the original flat layout when ungrouped. */
export function TabChoices<T>({ items, groupOf, children }: {
  items: readonly T[];
  groupOf?: (item: T) => string | undefined;
  children: (item: T) => ReactNode;
}) {
  if (!groupOf) return <>{items.map(children)}</>;
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const name = groupOf(item)?.trim() ?? "";
    const group = groups.get(name);
    if (group) group.push(item);
    else groups.set(name, [item]);
  }
  return <>{[...groups].map(([name, choices]) => name ? (
    <div className="foss-earth-tab-choice-group" role="group" aria-label={name} key={name}>
      <div className="foss-earth-tab-choice-heading" aria-hidden="true">{name}</div>
      {choices.map(children)}
    </div>
  ) : <Fragment key={name}>{choices.map(children)}</Fragment>)}</>;
}
