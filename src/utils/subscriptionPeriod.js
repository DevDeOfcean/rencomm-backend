export const getSubscriptionEndDate = (startDate, billingPeriod) => {
  const endDate = new Date(startDate);
  const period = String(billingPeriod || "Monthly").toLowerCase();

  if (period.includes("year") || period.includes("annual")) {
    addMonths(endDate, 12);
  } else if (period.includes("quarter")) {
    addMonths(endDate, 3);
  } else if (period.includes("week")) {
    endDate.setDate(endDate.getDate() + 7);
  } else {
    addMonths(endDate, 1);
  }

  return endDate;
};

const addMonths = (date, months) => {
  const day = date.getDate();
  date.setDate(1);
  date.setMonth(date.getMonth() + months);
  const lastDay = new Date(
    date.getFullYear(),
    date.getMonth() + 1,
    0,
  ).getDate();
  date.setDate(Math.min(day, lastDay));
};
