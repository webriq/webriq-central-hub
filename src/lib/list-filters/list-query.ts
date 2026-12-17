// Task 665 — the Quick Links Tasks / Desk Tickets list predicates, moved out of the two pages so the export routes
// (`/api/v2/exports/{tasks,tickets}`) filter exactly as the lists do. Behaviour is unchanged from the inline versions.
import { applyListFilters, type ListFilterQuery, type ListFilters } from "./params";
import { ALL_STATUS_VALUES } from "@/lib/tickets/status-filter";

type SearchableQuery<Q> = ListFilterQuery<Q> & { eq: (col: string, val: string) => Q };

/** Title / display-id search; `%`, `,` and parens are stripped because the value goes into a PostgREST `.or()` string. */
function applySearch<Q extends ListFilterQuery<Q>>(query: Q, search: string): Q {
  if (!search) return query;
  const esc = search.replace(/[%,()]/g, "");
  return query.or(`title.ilike.%${esc}%,display_id.ilike.%${esc}%`);
}

export function applyTaskListFilters<Q extends ListFilterQuery<Q>>(
  query: Q,
  opts: { search: string; listFilters: ListFilters; today: string },
): Q {
  return applyListFilters(applySearch(query, opts.search), opts.listFilters, { today: opts.today });
}

export function applyTicketListFilters<Q extends SearchableQuery<Q>>(
  query: Q,
  opts: { statusSelected: string[]; search: string; listFilters: ListFilters; today: string },
): Q {
  let q = query;
  if (opts.statusSelected.length === 0) {
    // Explicit zero-selection ("uncheck everything") — matches the checkbox's literal state.
    q = q.eq("id", "00000000-0000-0000-0000-000000000000");
  } else if (opts.statusSelected.length < ALL_STATUS_VALUES.length) {
    q = q.in("status", opts.statusSelected);
  }
  // Assignee matching mirrors `ticketAssigneeIds()`: the `assignees` array, falling back to the legacy `assignee_id`.
  return applyListFilters(applySearch(q, opts.search), opts.listFilters, { today: opts.today, scalarAssigneeColumn: "assignee_id" });
}
