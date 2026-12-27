import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { QuickOpsApp } from "./quickops-app";
import "./quickops.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });

export const metadata: Metadata = {
  title: "QuickOps queue",
  description: "Operational request queue with deterministic assignment",
};

export default function QuickOpsPage() {
  return (
    <div className={`qo ${inter.variable}`}>
      <QuickOpsApp />
    </div>
  );
}
