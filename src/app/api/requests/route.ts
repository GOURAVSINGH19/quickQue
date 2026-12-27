import { connection } from "next/server";
import { api } from "@/lib/queue/api";

export async function GET(req: Request) {
  await connection();
  return api.listRequests(req);
}

export async function POST(req: Request) {
  return api.createRequest(req);
}
