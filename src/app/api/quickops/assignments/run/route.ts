import { api } from "@/lib/quickops/api";

export async function POST() {
  return api.runAssignment();
}
