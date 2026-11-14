export type FaqItem = {
  question: string;
  answer: string;
};

export const homeFaq: FaqItem[] = [
  {
    question: "What is Helix AFK?",
    answer:
      "Helix AFK keeps your Minecraft account online on the server you choose. Manage accounts, sessions, and macros from the dashboard, no PC needed.",
  },
  {
    question: "Why did my session disconnect?",
    answer:
      "Most disconnects come from a server restart or a short network drop. Helix reconnects on its own and records what happened in the activity log.",
  },
  {
    question: "How do I get started?",
    answer:
      "Open the dashboard, sign in with a code, choose your plan and server, then press start. Helix keeps the session online from there.",
  },
  {
    question: "Which plan should I choose?",
    answer:
      "Standard covers one account. Advanced adds more accounts and a proxy. Pro and Business add more slots, custom proxies, and priority support.",
  },
];
