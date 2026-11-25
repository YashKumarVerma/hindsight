import { redirect } from "next/navigation"
import { latestSessionId } from "@/lib/queries"

export default async function ConversationsPage() {
  const id = await latestSessionId()
  redirect(id ? `/s/${id}` : "/")
}
