import type { FaqItem } from "./faq";

export type FaqGroup = {
  title: string;
  items: FaqItem[];
};

export const faqGroups: FaqGroup[] = [
  {
    title: "Getting started",
    items: [
      {
        question: "What is Helix AFK?",
        answer:
          "Helix AFK is a hosted Minecraft AFK service. It keeps your connected account online on the server you choose, while you manage accounts, sessions, and macros from the website dashboard. You don’t need to leave your computer running.",
      },
      {
        question: "How do I get started?",
        answer:
          "Open the dashboard, sign in with a code, choose your plan and server, then press start. Helix keeps the session online from there.",
      },
      {
        question: "Where do I get updates?",
        answer:
          "Release notes and service updates are posted in the documentation and the Discord community.",
      },
    ],
  },
  {
    title: "Macros & sessions",
    items: [
      {
        question: "What can a macro do?",
        answer:
          "A macro runs a sequence of actions for you, from a single command to a longer routine with waits and conditions.",
      },
      {
        question: "Can I edit a premade macro?",
        answer:
          "Yes. A premade macro is a starting point: open it, change the steps, and save your own version.",
      },
      {
        question: "Can I run more than one session?",
        answer:
          "Yes, up to the account slots included in your plan. Each session runs independently.",
      },
      {
        question: "How do I stop a session?",
        answer:
          "Open the session in the dashboard and press stop. The account leaves the server right away.",
      },
    ],
  },
  {
    title: "Accounts & billing",
    items: [
      {
        question: "Which plan should I choose?",
        answer:
          "Standard covers one account. Advanced adds more accounts and a proxy. Pro and Business add more slots, custom proxies, and priority support.",
      },
      {
        question: "Can I change plans later?",
        answer:
          "Yes. You can move to another plan from the dashboard. The limits of the new plan apply from the next billing period.",
      },
      {
        question: "How do I update billing details?",
        answer:
          "Billing details are managed from your account in the dashboard. Changes apply to the next invoice.",
      },
      {
        question: "Where can I see my limits?",
        answer: "The dashboard shows the accounts, macro slots, and proxies included in your plan.",
      },
    ],
  },
  {
    title: "Troubleshooting",
    items: [
      {
        question: "Why did my session disconnect?",
        answer:
          "Most disconnects come from a server restart or a short network drop. Helix reconnects on its own and records what happened in the activity log.",
      },
      {
        question: "Why is my macro not triggering?",
        answer:
          "Check that the macro is enabled and that the trigger still matches the message or command you expect.",
      },
      {
        question: "How do I check the activity log?",
        answer:
          "Open the account in the dashboard and choose the activity log to see recent events.",
      },
      {
        question: "How do I contact support?",
        answer: "Email support@helixafk.com or ask in the Discord community.",
      },
    ],
  },
];

export const faqFilters = [
  "Getting started",
  "Macros & sessions",
  "Accounts & billing",
  "Troubleshooting",
];
