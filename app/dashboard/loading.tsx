import { Skeleton } from "@/components/ui/skeleton"

export default function Loading() {
  return (
    <div className="space-y-4 px-4 py-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-20 rounded-xl" />)}</div>
      <Skeleton className="h-9 w-80" />
      {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => <Skeleton key={i} className="h-10 w-full" />)}
    </div>
  )
}
