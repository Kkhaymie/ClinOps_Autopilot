import type { NextConfig } from "next";
const nextConfig: NextConfig = {
  turbopack: { root: process.cwd() },
  async redirects() {
    return [
      { source: "/tmf", destination: "/dashboard", permanent: false },
      { source: "/approvals", destination: "/dashboard", permanent: false },
      { source: "/staff", destination: "/team", permanent: false },
      { source: "/reset-password", destination: "/login", permanent: false },
    ];
  },
};
export default nextConfig;
