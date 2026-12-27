import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Where pages used to be, for links in mail already sent. Query values are passed through.
  async redirects() {
    return [
      { source: "/parent/classwork/review", destination: "/parent/classwork", permanent: false },
      { source: "/parent/classwork", has: [{ type: "query", key: "class" }], destination: "/parent/curriculum", permanent: false },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
