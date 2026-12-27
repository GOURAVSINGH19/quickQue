import { connection } from "next/server";
import { api } from "@/lib/quickops/api";

export async function GET(_req: Request, ctx: RouteContext<"/api/quickops/requests/[id]">) {
  await connection();
  return api.getRequest((await ctx.params).id);
}
