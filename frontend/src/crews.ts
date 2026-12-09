import type { Resource, Row, Slot } from "./data";
export function crewCalendar(resources: Resource[], rows: Row[]) {
  const jobs = new Map<string, Slot>();
  for (const row of rows) for (const slot of row.jobs) jobs.set(slot.job, slot);
  const slots = [...jobs.values()].sort(
    (a, b) => a.start - b.start || a.job.localeCompare(b.job),
  );
  return resources
    .filter((r) => r.kind === "crew")
    .map((resource) => ({
      resource,
      slots: slots.filter((s) => s.crew === resource.id),
    }));
}
export function crewRoster(
  calendar: ReturnType<typeof crewCalendar>,
  minute: number,
) {
  return calendar.map(({ resource, slots }) => {
    const active = slots.find((s) => s.start <= minute && minute < s.end);
    const shift = resource.windows.find(([a, b]) => a <= minute && minute < b);
    const next = slots.find((s) => s.start > minute);
    return {
      id: resource.id,
      active,
      shift,
      next,
      status: active ? "作业中" : shift ? "待命" : "非值班",
    };
  });
}
export type CrewState = ReturnType<typeof crewRoster>[number];
