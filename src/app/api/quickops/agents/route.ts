import { connection } from "next/server";
import { api } from "@/lib/quickops/api";

export async function GET() {
  await connection();
  return api.listAgents();
}
