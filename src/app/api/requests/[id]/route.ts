import { connection } from "next/server";
import { api } from "@/lib/queue/api";

export async function GET(_req: Request, ctx: RouteContext<"/api/requests/[id]">) {
  await connection();
  return api.getRequest((await ctx.params).id);
}


export async function PATCH(req: Request, ctx: RouteContext<"/api/requests/[id]">) {
  return api.actOnRequest(req, (await ctx.params).id);
}
