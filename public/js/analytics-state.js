// A board's filters share one visit; entering another view starts a new visit.
export function createNavigationTracker() {
  let version = 0;
  let visit = null;
  return {
    begin(key, excluded = false) {
      if (!visit || visit.key !== key) visit = { key, recorded: false, excluded };
      return { version: ++version, visit };
    },
    isCurrent(ticket) { return ticket?.version === version; },
    complete(ticket, excluded = false) {
      if (ticket?.version !== version || ticket.visit.recorded || ticket.visit.excluded || excluded) return false;
      ticket.visit.recorded = true;
      return true;
    },
  };
}
