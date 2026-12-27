import { connection } from "next/server";
import { api } from "@/lib/quickops/api";

export async function GET(_req: Request, ctx: RouteContext<"/api/quickops/agents/[id]">) {
  await connection();
  return api.getAgent((await ctx.params).id);
}
