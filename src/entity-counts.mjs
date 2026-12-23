// Count only tickets already visible to the current user, while retaining empty entities.
export function entityCounts(tickets, categories = []) {
  const counts = new Map(categories.map(name => [name, 0]));
  for (const ticket of tickets) {
    const name = ticket.category || 'Sans catégorie';
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'fr'));
}
