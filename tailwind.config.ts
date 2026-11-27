import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        background: "var(--background)",
        foreground: "var(--foreground)",
        black: "#111111",
        white: "#FFFFFF",
        ink: "#111111",
        paper: "#FFFFFF",
        // header red, plus the two steps an error state needs (small text on paper
        // needs a darker red than the ramp's orange-red)
        accent: {
          DEFAULT: "#E5484D",
          ink: "#B3262B",
          soft: "#FCE9EA",
        },
        gray: {
          50: "#FAFAFA",
          100: "#F5F5F5",
          200: "#E5E5E5",
          300: "#D4D4D4",
          400: "#A3A3A3",
          500: "#5E5E5E",
          600: "#4A4A4A",
          700: "#333333",
          800: "#262626",
          900: "#171717",
        },
        pixel: {
          night: "#1E1B4B",
          indigo: "#4338CA",
          violet: "#7C5CFA",
          orange: "#FF7A28",
          sun: "#FFC43C",
        },
      },
    },
  },
  plugins: [],
};
export default config;
