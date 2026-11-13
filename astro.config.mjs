// @ts-check
import { defineConfig } from "astro/config";
import mdx from "@astrojs/mdx";
import tailwindcss from "@tailwindcss/vite";

// Canonical origin. Override per environment with SITE_URL.
// TODO: confirm the production domain before launch.
const site = process.env.SITE_URL ?? "https://helixafk.com";

export default defineConfig({
  site,
  integrations: [mdx()],
  vite: {
    plugins: [tailwindcss()],
  },
});
