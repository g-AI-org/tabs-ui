import { Fragment, type ReactNode } from "react";
import type { WindowTabDefinition } from "../core/types.js";

// A plain group name is also accepted by the standalone dropdown components.
export type PickerGroup = string | Pick<WindowTabDefinition<string>, "pickerGroup" | "pickerSubgroup">;

/** Group the available choices in first-seen order. Keep the original flat layout when ungrouped. */
export function TabChoices<T>({ items, groupOf, children }: {
  items: readonly T[];
  groupOf?: (item: T) => PickerGroup | undefined;
  children: (item: T) => ReactNode;
}) {
  if (!groupOf) return <>{items.map(children)}</>;
  const groups = new Map<string, { direct: T[]; subgroups: Map<string, T[]> }>();
  for (const item of items) {
    const entry = groupOf(item);
    const name = (typeof entry === "string" ? entry : entry?.pickerGroup)?.trim() ?? "";
    const sub = name && typeof entry !== "string" && entry?.pickerSubgroup?.trim();
    let group = groups.get(name);
    if (!group) {
      group = { direct: [], subgroups: new Map() };
      groups.set(name, group);
    }
    if (!sub) group.direct.push(item);
    else {
      const itemsInSubgroup = group.subgroups.get(sub);
      if (itemsInSubgroup) itemsInSubgroup.push(item);
      else group.subgroups.set(sub, [item]);
    }
  }
  return <>{[...groups].map(([name, { direct, subgroups }]) => name ? (
    <div className="foss-earth-tab-choice-group" role="group" aria-label={name} key={name}>
      <div className="foss-earth-tab-choice-heading" aria-hidden="true">{name}</div>
      {direct.map(children)}
      {[...subgroups].map(([sub, choices]) => (
        <div className="foss-earth-tab-choice-group" role="group" aria-label={sub} key={sub}>
          <div className="foss-earth-tab-choice-heading" aria-hidden="true">{sub}</div>
          {choices.map(children)}
        </div>
      ))}
    </div>
  ) : <Fragment key={name}>{direct.map(children)}</Fragment>)}</>;
}
