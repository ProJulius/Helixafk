export type Plan = {
  name: string;
  price: string;
  period: string;
  benefits: string[];
  popular?: boolean;
};

export const plans: Plan[] = [
  {
    name: "Standard",
    price: "2.49€",
    period: "[Monthly]",
    benefits: ["1 Account", "1 Macro slot", "View all perks"],
  },
  {
    name: "Advanced",
    price: "5.49€",
    period: "[Monthly]",
    benefits: ["5 Accounts", "1 proxy", "View all perks"],
  },
  {
    name: "Pro",
    price: "8.49€",
    period: "[Monthly]",
    benefits: ["15 Accounts", "Custom proxies", "View all perks"],
    popular: true,
  },
  {
    name: "Business",
    price: "25.99€",
    period: "[Monthly]",
    benefits: ["50 Accounts", "Unlimited Macros", "View all perks"],
  },
];
