import { connection } from "next/server";
import { api } from "@/lib/queue/api";

export async function GET() {
  await connection();
  return api.listAgents();
}

export async function POST(req: Request) {
  return api.createAgent(req);
}
