import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        background: "var(--background)",
        foreground: "var(--foreground)",
        mac: {
          sidebar: "rgba(255, 255, 255, 0.4)",
          panel: "rgba(255, 255, 255, 0.6)",
          darkSidebar: "rgba(30, 30, 30, 0.5)",
          darkPanel: "rgba(45, 45, 45, 0.6)",
          border: "rgba(255, 255, 255, 0.2)",
          darkBorder: "rgba(255, 255, 255, 0.1)",
        }
      },
      backdropBlur: {
        mac: "20px",
      }
    },
  },
  plugins: [],
};
export default config;
