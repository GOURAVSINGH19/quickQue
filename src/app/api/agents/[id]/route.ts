import { connection } from "next/server";
import { api } from "@/lib/queue/api";

export async function GET(_req: Request, ctx: RouteContext<"/api/agents/[id]">) {
  await connection();
  return api.getAgent((await ctx.params).id);
}


export async function PATCH(req: Request, ctx: RouteContext<"/api/agents/[id]">) {
  return api.updateAgent(req, (await ctx.params).id);
}
