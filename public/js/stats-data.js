// Keep the exact daily table; only the 90-day visual is paired into 45 bars.
export function chartDays(daily) {
  if (daily.length !== 90) return daily;
  return Array.from({ length: 45 }, (_, i) => ({
    date: daily[i * 2].date,
    endDate: daily[i * 2 + 1].date,
    pageviews: daily[i * 2].pageviews + daily[i * 2 + 1].pageviews,
  }));
}
