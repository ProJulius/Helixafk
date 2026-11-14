import type { FaqItem } from "./faq";

export type CompareRow = {
  label: string;
  values: [string, string, string, string];
};

export const compareRows: CompareRow[] = [
  { label: "Price", values: ["2.49€", "5.49€", "8.49€", "25.99€"] },
  { label: "Billing period", values: ["Monthly", "Monthly", "Monthly", "Monthly"] },
  { label: "Account Slots", values: ["1", "5", "15", "50"] },
  { label: "Macro Slots", values: ["1", "5", "15", "Unlimited"] },
  {
    label: "Supported Servers",
    values: ["Every server", "Every server", "Every server", "Every server"],
  },
  {
    label: "Support level",
    values: ["Standard", "Standard", "Priority Support", "Priority Support"],
  },
  { label: "Proxy amounts", values: ["0", "1", "Unlimited", "Unlimited"] },
  { label: "Features", values: ["Limited", "All", "All", "All"] },
];

export const pricingFaq: FaqItem[] = [
  {
    question: "Can I change plans later?",
    answer:
      "Yes. You can move to another plan from the dashboard. The limits of the new plan apply from the next billing period.",
  },
  {
    question: "What happens when I reach a limit?",
    answer:
      "Existing sessions keep running. You cannot add another account or macro until you free a slot or move to a larger plan.",
  },
  {
    question: "Is there a refund policy?",
    answer:
      "Refunds are reviewed case by case. Contact support and we will check your purchase against our terms.",
  },
];
